import { DUEL_SPEEDS, type DuelSpeedMode } from './pacing';
import type { ManaSymbol } from '../contracts/duel-port';

export interface LocalRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
}

export interface BattlefieldFrameSnapshot {
  readonly rootRect: DOMRect;
  readonly byObjectId: ReadonlyMap<string, LocalRect>;
  readonly faces: readonly LocalRect[];
  readonly playerAvatar: LocalRect | null;
  readonly opponentAvatar: LocalRect | null;
  readonly stackOrigin: LocalRect | null;
}

interface ActiveEffect {
  start: number;
  duration: number;
  impact?: { at: number; deliver: (skipped: boolean) => void };
  update: (t: number, pen: CanvasRenderingContext2D) => void;
}

const COLOR_HEX: Record<ManaSymbol, { primary: number; secondary: number; glow: number }> = {
  W: { primary: 0xffe8a3, secondary: 0xfff8df, glow: 0xd9a84e },
  U: { primary: 0x5cc4ff, secondary: 0xc2ecff, glow: 0x2674c4 },
  B: { primary: 0xb172eb, secondary: 0x451f66, glow: 0x7b3db8 },
  R: { primary: 0xff6b38, secondary: 0xffd066, glow: 0xc92b14 },
  G: { primary: 0x59d97d, secondary: 0xc2ffd2, glow: 0x1e8a3e },
  C: { primary: 0xd9d2c3, secondary: 0xffffff, glow: 0x8f887a },
};

/**
 * Computes DOM bounding rects relative to the duel container for all cards,
 * avatars, and the stack anchor — in the same coordinate system as the effects canvas.
 */
export function frameBattlefield(rootEl: HTMLElement): BattlefieldFrameSnapshot {
  const rootRect = rootEl.getBoundingClientRect();
  const byObjectId = new Map<string, LocalRect>();

  const toLocal = (r: DOMRect): LocalRect => {
    const x = r.left - rootRect.left;
    const y = r.top - rootRect.top;
    return {
      x,
      y,
      width: r.width,
      height: r.height,
      cx: x + r.width * 0.5,
      cy: y + r.height * 0.5,
    };
  };

  const nodes = rootEl.querySelectorAll<HTMLElement>('[data-object-id]');
  for (const el of nodes) {
    const id = el.dataset.objectId;
    if (!id) continue;
    const rect = (el.querySelector('.sh-stack-thumb') ?? el).getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const rail = el.closest<HTMLElement>('.sh-lane, .sh-hand-zone, .sh-stack-cascade');
      const clip = (rail?.clientWidth ? rail : el.closest('.sh-seat-board'))?.getBoundingClientRect();
      if (clip && (rect.left + rect.width / 2 < clip.left || rect.left + rect.width / 2 > clip.right ||
          rect.top + rect.height / 2 < clip.top || rect.top + rect.height / 2 > clip.bottom)) continue;
      byObjectId.set(id, toLocal(rect));
    }
  }

  const findVisibleSeatRect = (seat: 'player' | 'opponent'): LocalRect | null => {
    const els = rootEl.querySelectorAll<HTMLElement>(`[data-seat-target="${seat}"]`);
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return toLocal(r);
    }
    return null;
  };

  const stackEl = Array.from(rootEl.querySelectorAll<HTMLElement>('[data-stack-rail]')).find(el => el.clientWidth);
  const stackRect = (stackEl?.querySelector('.sh-stack-thumb') ?? stackEl)?.getBoundingClientRect();

  return {
    rootRect,
    byObjectId,
    faces: [...byObjectId.values(), ...Array.from(rootEl.querySelectorAll('.sh-zoom-face'),
      el => toLocal(el.getBoundingClientRect()))],
    playerAvatar: findVisibleSeatRect('player'),
    opponentAvatar: findVisibleSeatRect('opponent'),
    stackOrigin: stackRect && stackRect.width > 0 ? toLocal(stackRect) : null,
  };
}

const ink = (color: number) => '#' + color.toString(16).padStart(6, '0');
const clamp = (t: number) => Math.max(0, Math.min(1, t));
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const hitTime = 255;
const strikeTime = 570;

function edge(from: LocalRect, to: LocalRect) {
  const x = to.cx - from.cx;
  const y = to.cy - from.cy;
  const scale = 1 / Math.max(2 * Math.abs(x) / from.width, 2 * Math.abs(y) / from.height, 1);
  return { x: from.cx + x * scale, y: from.cy + y * scale };
}

function corners(c: CanvasRenderingContext2D, rect: LocalRect, t: number, color: number) {
  const pad = 2 + 7 * t;
  const length = Math.min(18, rect.width * 0.32) * (1 - 0.6 * t);
  c.beginPath();
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    const a = rect.cx + x * (rect.width / 2 + pad);
    const b = rect.cy + y * (rect.height / 2 + pad);
    c.moveTo(a - x * length, b);
    c.lineTo(a, b);
    c.lineTo(a, b - y * length);
  }
  c.strokeStyle = ink(color);
  c.globalAlpha = 1 - t;
  c.lineWidth = 2.6;
  c.stroke();
}

function shards(c: CanvasRenderingContext2D, t: number, color: number, count: number) {
  c.save();
  c.globalAlpha = 1 - t ** 1.4;
  for (let i = 0; i < count; i++) {
    c.rotate(2 * Math.PI / count);
    const r = 5 + easeOut(t) * (22 + (i % 3) * 13);
    const length = (1 - t) * (18 + i % 4 * 4);
    c.fillStyle = i % 2 ? '#fff4ce' : ink(color);
    c.beginPath();
    c.moveTo(r, 0);
    c.lineTo(r + 3, -3.5 * (1 - t));
    c.lineTo(r + length, 0);
    c.lineTo(r + 3, 1.4 * (1 - t));
    c.fill();
  }
  c.restore();
}

// One demand-driven overlay. No extra WebGL context,
// simulation timers or input locks. All coordinates are CSS pixels.
export class DuelVfxLayer {
  private readonly canvas = document.createElement('canvas');
  private readonly departing = document.createElement('div');
  private readonly floaters = document.createElement('div');
  private readonly motion = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly observer = new ResizeObserver(() => this.resize());
  private readonly animations = new Set<Animation>();
  private effects: ActiveEffect[] = [];
  private masks: readonly LocalRect[] = [];
  private raf = 0;
  private speedScale = 1;
  private cast?: { id: string; from: LocalRect; effect: ActiveEffect };

  constructor(private readonly host: HTMLElement) {
    this.canvas.className = 'sh-vfx-canvas-wrap';
    this.floaters.className = 'sh-vfx-floater-layer';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.floaters.setAttribute('aria-hidden', 'true');
    this.departing.className = 'sh-vfx-departures';
    this.departing.inert = true;
    host.append(this.departing, this.canvas, this.floaters);
    this.motion.addEventListener('change', this.clear);
    this.observer.observe(host);
    this.resize();
  }

  setSpeedMode(mode: DuelSpeedMode) {
    this.speedScale = DUEL_SPEEDS[mode].effectScale;
    if (!this.speedScale) this.clear();
  }

  frame(snapshot: BattlefieldFrameSnapshot) {
    this.masks = snapshot.faces;
  }

  private resize() {
    const density = Math.min(devicePixelRatio, 1.5);
    const w = Math.round(this.host.clientWidth * density);
    const h = Math.round(this.host.clientHeight * density);
    if (w === this.canvas.width && h === this.canvas.height) return;
    this.clear();
    this.canvas.width = w;
    this.canvas.height = h;
    this.canvas.getContext('2d')?.scale(density, density);
  }

  private readonly clear = () => {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const effect of this.effects) effect.impact?.deliver(true);
    this.effects.length = 0;
    this.departing.replaceChildren();
    this.cast = undefined;
    for (const a of this.animations) a.cancel();
    this.animations.clear();
    this.floaters.replaceChildren();
    this.canvas.getContext('2d')?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  };

  private get scale() {
    return this.motion.matches ? 0 : this.speedScale;
  }

  private readonly tick = (now: number) => {
    this.raf = 0;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.effects = this.effects.filter(fx => {
      const t = clamp((now - fx.start) / fx.duration);
      if (fx.impact && now >= fx.impact.at) {
        fx.impact.deliver(false);
        fx.impact = undefined;
      }
      if (t >= 1) return false;
      c.save();
      fx.update(t, c);
      c.restore();
      return true;
    });
    if (this.effects.length) {
      for (const r of this.masks) c.clearRect(r.x, r.y, r.width, r.height);
      this.raf = requestAnimationFrame(this.tick);
    }
  };

  private add(ms: number, update: ActiveEffect['update']) {
    if (!this.scale) return;
    const effect: ActiveEffect = { start: performance.now(), duration: ms * this.scale, update };
    this.effects.push(effect);
    if (!this.raf) this.raf = requestAnimationFrame(this.tick);
    return effect;
  }

  private animate(el: Element, frames: Keyframe[], ms: number) {
    if (!this.scale) return;
    const animation = el.animate(frames, { duration: ms * this.scale, easing: 'linear' });
    this.animations.add(animation);
    animation.onfinish = animation.oncancel = () => this.animations.delete(animation);
    return animation;
  }

  // Search along the former row first. The survivors may have recentered
  // into the old slot, so the copy must already be clear on its first frame.
  private departureSlot(old: LocalRect): LocalRect | null {
    const field = this.host.querySelector('.sh-felt-lanes')?.getBoundingClientRect();
    if (!field) return null;
    const origin = this.host.getBoundingClientRect();
    const left = field.left - origin.left + 5;
    const right = field.right - origin.left - 5;
    const top = field.top - origin.top + 5;
    const bottom = field.bottom - origin.top - 5;
    const gap = 25; // leave room for a 20px lunge and the contact rim
    const ordered = [...this.masks].sort((a, b) => a.x - b.x);
    for (const scale of [1, 0.82, 0.64, 0.48]) {
      const width = old.width * scale;
      const height = old.height * scale;
      const rows = new Set([old.cy - height / 2, top, bottom - height,
        ...ordered.flatMap(r => [r.y - gap - height, r.y + r.height + gap])]);
      let best: LocalRect | null = null;
      let distance = Infinity;
      for (const y of rows) {
        if (y < top || y + height > bottom) continue;
        const lane = ordered.filter(r => r.y < y + height + gap && r.y + r.height + gap > y);
        let start = left;
        // Project the former center into each unobstructed horizontal span.
        for (let i = 0; i <= lane.length; i++) {
          const end = i === lane.length ? right : Math.min(right, lane[i].x - gap);
          if (end - start >= width) {
            const x = Math.max(start, Math.min(old.cx - width / 2, end - width));
            const cx = x + width / 2;
            const cy = y + height / 2;
            const d = Math.hypot(cx - old.cx, 2 * (cy - old.cy));
            if (d < distance) {
              best = { x, y, width, height, cx, cy };
              distance = d;
            }
          }
          if (i < lane.length) start = Math.max(start, lane[i].x + lane[i].width + gap);
        }
      }
      if (best && (distance <= 1.65 * old.width || scale === 0.48)) return best;
    }
    return null;
  }

  depart(face: HTMLElement, tapped: boolean, old: LocalRect) {
    if (!this.scale) return old;
    const rect = this.departureSlot(old);
    if (!rect) return old;
    this.masks = [...this.masks, rect];
    const shell = document.createElement('div');
    shell.className = 'sh-fallen';
    shell.style.cssText = `left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px`;
    if (tapped) {
      face.style.cssText = `width:${rect.height}px;height:${rect.width}px;transform-origin:top left;transform:translateX(${rect.width}px) rotate(90deg)`;
    }
    shell.append(face);
    this.departing.append(shell);
    const animation = this.animate(shell, [
      { offset: 0, opacity: 1, transform: 'none' },
      { offset: hitTime / strikeTime, opacity: 1, transform: 'none' },
      { offset: 0.53, opacity: 1, transform: 'scale(.94) rotate(-4deg)' },
      { offset: 0.65, opacity: 1, transform: 'scale(1) rotate(2deg)' },
      { offset: 1, opacity: 0, transform: 'translateY(14px) rotate(9deg) scale(.73)' },
    ], strikeTime);
    animation?.addEventListener('finish', () => shell.remove(), { once: true });
    return rect;
  }

  playAutoTapPulse(rects: readonly LocalRect[], color: ManaSymbol) {
    for (const r of rects) this.add(250, (t, c) => corners(c, r, t, COLOR_HEX[color].primary));
  }

  playCounterspellShatter(rect: LocalRect) {
    this.add(340, (t, c) => {
      for (const x of [rect.x, rect.x + rect.width]) {
        c.save();
        c.translate(x, rect.cy);
        shards(c, t, 0x7ad4ff, 9);
        c.restore();
      }
    });
  }

  playCast(id: string, from: LocalRect, to: LocalRect, color: ManaSymbol) {
    this.add(290, (t, c) => corners(c, from, easeOut(t), COLOR_HEX[color].primary));
    const effect = this.travel(from, to, color, 'cast');
    if (effect) this.cast = { id, from, effect };
  }

  playStrike(from: LocalRect, to: LocalRect, color: ManaSymbol, combat: boolean,
    spellId: string | undefined, contact?: (skipped: boolean) => void) {
    // Auto-pass may have already removed the stack. Redirect an unfinished
    // cast from the played card instead of firing two overlapping shots.
    const cast = this.cast;
    if (cast && cast.id === spellId && performance.now() - cast.effect.start < hitTime * this.scale) {
      this.effects = this.effects.filter(effect => effect !== cast.effect);
      from = cast.from;
    }
    const effect = this.travel(from, to, color, combat ? 'combat' : 'spell');
    if (!contact) return;
    if (!effect) return contact(true);
    effect.impact = { at: effect.start + hitTime * this.scale, deliver: contact };
  }

  private travel(from: LocalRect, to: LocalRect, color: ManaSymbol, kind: 'cast' | 'combat' | 'spell') {
    const start = edge(from, to);
    const end = edge(to, from);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    const combat = kind === 'combat';
    const pal = COLOR_HEX[color];
    // Curve towards the open felt, away from the inspection column.
    const arc = (combat ? 0.045 : 0.14) * length * (dy > 0 ? -1 : 1);
    const bend = (p: number) => arc * 4 * p * (1 - p);
    const duration = kind === 'cast' ? 370 : strikeTime;
    return this.add(duration, (t, c) => {
      const ms = t * duration;
      const anticipation = combat ? 106 : 45;
      const progress = clamp((ms - anticipation) / (hitTime - anticipation));
      const head = combat ? progress ** 1.65 : progress * (0.63 + 0.37 * progress);
      const recovery = clamp((ms - hitTime) / (duration - hitTime));
      if (ms < anticipation + 65) corners(c, from, ms / (anticipation + 65), combat ? 0xffbd82 : pal.primary);
      c.globalAlpha = 1;
      c.save();
      c.translate(start.x, start.y);
      c.rotate(Math.atan2(dy, dx));
      if (length > 5 && recovery < 0.6 && ms >= anticipation) {
        const tail = Math.max(0, head - Math.min(0.88, 192 / length) * (1 - recovery / 0.6));
        c.beginPath();
        c.moveTo(length * tail, bend(tail));
        c.quadraticCurveTo(length * (head + tail) / 2, bend(tail) + 2 * arc * (head - tail) * (1 - 2 * tail),
          length * head, bend(head));
        c.lineCap = 'round';
        c.globalAlpha = 1 - recovery / 0.6;
        c.lineWidth = combat ? 10 : 8;
        c.strokeStyle = ink(pal.glow);
        c.stroke();
        c.lineWidth = combat ? 4 : 3;
        c.strokeStyle = ink(pal.secondary);
        c.stroke();
        c.save();
        c.translate(length * head, bend(head));
        c.rotate(Math.atan2(4 * arc * (1 - 2 * head), length));
        const size = Math.min(1.65, Math.max(1.08, from.width / 58));
        c.scale(size, size);
        c.fillStyle = ink(pal.primary);
        c.strokeStyle = '#fff4d8';
        c.beginPath();
        if (combat) {
          c.moveTo(-26, -10); c.lineTo(3, 0); c.lineTo(-26, 10); c.lineTo(-16, 0);
          c.closePath();
          c.moveTo(-37, -8); c.lineTo(-26, 0); c.lineTo(-37, 8);
        } else {
          c.moveTo(-18, 0); c.lineTo(-4, -5); c.lineTo(4, 0); c.lineTo(-4, 5);
          c.moveTo(-15, -6); c.quadraticCurveTo(-25, -10, -38, -3);
          c.moveTo(-15, 6); c.quadraticCurveTo(-25, 10, -38, 3);
        }
        c.fill();
        c.stroke();
        c.restore();
      }
      if (ms >= hitTime) {
        c.translate(length, 0);
        c.globalAlpha = 1;
        if (kind !== 'cast') {
          shards(c, recovery, pal.primary, combat ? 13 : 9);
          c.globalAlpha = (1 - recovery) ** 2;
          c.strokeStyle = ink(pal.secondary);
          c.lineWidth = 4 * (1 - recovery);
          c.beginPath();
          c.arc(0, 0, 6 + 37 * easeOut(recovery), 0, Math.PI * 2);
          c.stroke();
        }
      }
      c.restore();
      if (ms >= hitTime) corners(c, to, recovery, pal.secondary);
    });
  }

  playFloatingNumber(
    target: LocalRect, amount: number, kind: 'damage' | 'heal' | 'mana_burn' | 'prevented',
  ) {
    const badge = document.createElement('div');
    badge.className = `sh-dmg-floater sh-dmg-floater--${kind}${amount >= 3 ? ' is-heavy' : ''}`;
    badge.textContent = kind === 'heal' ? `+${amount}` : kind === 'prevented' ? `Blocked ${amount}`
      : kind === 'mana_burn' ? `-${amount} BURN` : `-${amount}`;
    const pad = kind === 'prevented' || kind === 'mana_burn' ? 58 : 26;
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const x = target.cx;
    const y = target.cy;
    const options = [
      [x, target.y - 28], [x, target.y + target.height + 35],
      [x, target.y + target.height + 73], [x, target.y - 73],
      [target.x + target.width + pad + 7, y], [target.x - pad - 7, y],
    ];
    // A compact avatar can border the zoom dock, life globe and hand.
    // Search outwards into the vacant felt before falling back to its edge.
    for (let d = 72; d < 340; d += 36) {
      options.push([x, y + d], [x + d, y + 80], [x + d, y - 70]);
    }
    const origin = this.host.getBoundingClientRect();
    const blocked = [...this.masks, ...Array.from(
      this.host.querySelectorAll('.sh-profile-box, .sh-felt-status-bar, .sh-controls-dock, .sh-fallen, .sh-dmg-floater'), el => {
        const r = el.getBoundingClientRect();
        return { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height };
      })];
    const [left, top] = options.find(([u, v]) => u > pad && u < w - pad && v > 32 && v < h - 24 &&
      !blocked.some(r => r.width && u + pad > r.x && u - pad < r.x + r.width &&
        v + 22 > r.y && v - 32 < r.y + r.height)) ?? options[1];
    badge.style.left = `${Math.max(pad, Math.min(w - pad, left))}px`;
    badge.style.top = `${Math.max(32, Math.min(h - 24, top))}px`;
    if (this.scale) {
      badge.style.animationDuration = `${720 * this.scale}ms`;
      badge.addEventListener('animationend', () => badge.remove(), { once: true });
    } else {
      badge.style.animation = 'none';
      window.setTimeout(() => badge.remove(), 480);
    }
    this.floaters.append(badge);
  }

  playCardFlight(from: LocalRect, to: LocalRect, target: HTMLElement | null) {
    const face = target?.querySelector('.sh-cface-root');
    if (!face || !this.scale) return;
    this.travel(from, to, 'C', 'cast');
    this.animate(face, [
      { scale: '0.91', offset: 0 }, { scale: '0.96', offset: 0.45 },
      { scale: '1.035', offset: 0.72 }, { scale: '1' },
    ], 325);
  }

  playCombatLunge(attacker: HTMLElement, from: LocalRect, to: LocalRect) {
    const face = attacker.querySelector('.sh-cface-root');
    if (!face || !this.scale) return;
    const dx = to.cx - from.cx;
    const dy = to.cy - from.cy;
    const k = Math.min(20, from.width * 0.24) / Math.max(1, Math.hypot(dx, dy));
    const tapped = attacker.classList.contains('is-tapped');
    // Transfer the backing and combat rim to the moving face. The button
    // remains in place for targeting, keyboard focus and the next input.
    const { boxShadow, backgroundColor, borderRadius } = getComputedStyle(attacker);
    const clear = { boxShadow: 'none', backgroundColor: 'transparent' };
    this.animate(attacker, [clear, clear], strikeTime);
    const pose = (offset: number, distance: number) => ({
      offset, boxShadow, backgroundColor, borderRadius,
      translate: `${(tapped ? dy : dx) * k * distance}px ${(tapped ? -dx : dy) * k * distance}px`,
    });
    this.animate(face, [
      pose(0, 0), pose(0.18, -0.55), pose(0.38, 1), pose(0.49, 1), pose(0.73, -0.16), pose(1, 0),
    ], strikeTime);
  }

  destroy() {
    this.clear();
    this.observer.disconnect();
    this.motion.removeEventListener('change', this.clear);
    this.departing.remove();
    this.canvas.remove();
    this.floaters.remove();
  }
}
