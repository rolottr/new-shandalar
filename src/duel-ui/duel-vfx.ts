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
const hitTime = 230;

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
    const r = 3 + easeOut(t) * (15 + (i % 3) * 9);
    const length = (1 - t) * (11 + i % 4 * 3);
    c.fillStyle = i % 2 ? '#fff4ce' : ink(color);
    c.beginPath();
    c.moveTo(r, 0);
    c.lineTo(r + 3, -2.2 * (1 - t));
    c.lineTo(r + length, 0);
    c.lineTo(r + 3, 1.4 * (1 - t));
    c.fill();
  }
  c.restore();
}

// One demand-driven overlay. No extra WebGL context, cloned card faces,
// simulation timers or input locks. All coordinates are CSS pixels.
export class DuelVfxLayer {
  private readonly canvas = document.createElement('canvas');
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
    host.append(this.canvas, this.floaters);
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
    this.effects.length = 0;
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
    const effect = { start: performance.now(), duration: ms * this.scale, update };
    this.effects.push(effect);
    if (!this.raf) this.raf = requestAnimationFrame(this.tick);
    return effect;
  }

  private animate(el: Element, frames: Keyframe[], ms: number) {
    if (!this.scale) return;
    const animation = el.animate(frames, { duration: ms * this.scale, easing: 'linear' });
    this.animations.add(animation);
    animation.onfinish = animation.oncancel = () => this.animations.delete(animation);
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

  playStrike(from: LocalRect, to: LocalRect, color: ManaSymbol, combat: boolean, spellId?: string) {
    // Auto-pass may have already removed the stack. Redirect an unfinished
    // cast from the played card instead of firing two overlapping shots.
    const cast = this.cast;
    if (cast && cast.id === spellId && performance.now() - cast.effect.start < hitTime * this.scale) {
      this.effects = this.effects.filter(effect => effect !== cast.effect);
      from = cast.from;
    }
    this.travel(from, to, color, combat ? 'combat' : 'spell');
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
    const duration = kind === 'cast' ? 350 : 480;
    return this.add(duration, (t, c) => {
      const ms = t * duration;
      const progress = clamp((ms - 55) / (hitTime - 55));
      const head = combat ? progress ** 1.65 : progress * (0.63 + 0.37 * progress);
      const recovery = clamp((ms - hitTime) / (duration - hitTime));
      if (ms < 120) corners(c, from, ms / 120, combat ? 0xffbd82 : pal.primary);
      c.globalAlpha = 1;
      c.save();
      c.translate(start.x, start.y);
      c.rotate(Math.atan2(dy, dx));
      if (length > 5 && recovery < 0.6) {
        const tail = Math.max(0, head - Math.min(0.65, 145 / length) * (1 - recovery / 0.6));
        c.beginPath();
        c.moveTo(length * tail, bend(tail));
        c.quadraticCurveTo(length * (head + tail) / 2, bend(tail) + 2 * arc * (head - tail) * (1 - 2 * tail),
          length * head, bend(head));
        c.lineCap = 'round';
        c.globalAlpha = 1 - recovery / 0.6;
        c.lineWidth = combat ? 4 : 5;
        c.strokeStyle = ink(pal.glow);
        c.stroke();
        c.lineWidth = 1.7;
        c.strokeStyle = ink(pal.secondary);
        c.stroke();
        c.save();
        c.translate(length * head, bend(head));
        c.rotate(Math.atan2(4 * arc * (1 - 2 * head), length));
        c.fillStyle = ink(pal.primary);
        c.strokeStyle = '#fff4d8';
        c.beginPath();
        if (combat) {
          c.moveTo(-26, -8); c.lineTo(3, 0); c.lineTo(-26, 8); c.lineTo(-16, 0);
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
        if (kind !== 'cast') shards(c, recovery, pal.primary, combat ? 11 : 7);
      }
      c.restore();
      if (ms >= hitTime) corners(c, to, recovery, pal.secondary);
    });
  }

  playFloatingNumber(
    target: LocalRect, amount: number, kind: 'damage' | 'heal' | 'mana_burn' | 'prevented', strike = false,
  ) {
    if (!this.scale) return;
    const badge = document.createElement('div');
    badge.className = `sh-dmg-floater sh-dmg-floater--${kind}${amount >= 3 ? ' is-heavy' : ''}`;
    badge.textContent = kind === 'heal' ? `+${amount}` : kind === 'prevented' ? `Blocked ${amount}`
      : kind === 'mana_burn' ? `-${amount} BURN` : `-${amount}`;
    const pad = kind === 'prevented' || kind === 'mana_burn' ? 58 : 25;
    badge.style.left = `${Math.max(pad, Math.min(this.host.clientWidth - pad, target.cx))}px`;
    // Keep the opponent's life globe and phone turn strip visible.
    const top = target.y > 55 ? target.y - 23 : target.y + target.height + 88;
    badge.style.top = `${top}px`;
    badge.style.animationDuration = `${740 * this.scale}ms`;
    badge.style.animationDelay = `${(strike ? hitTime : 0) * this.scale}ms`;
    badge.addEventListener('animationend', () => badge.remove(), { once: true });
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
    const k = Math.min(10, from.width * 0.14) / Math.max(1, Math.hypot(dx, dy));
    const tapped = attacker.classList.contains('is-tapped');
    const pose = (offset: number, distance: number) => ({
      offset, translate: `${(tapped ? dy : dx) * k * distance}px ${(tapped ? -dx : dy) * k * distance}px`,
    });
    this.animate(face, [
      pose(0, 0), pose(0.23, -0.4), pose(0.43, 1), pose(0.54, 1), pose(0.78, -0.08), pose(1, 0),
    ], 480);
  }

  destroy() {
    this.clear();
    this.observer.disconnect();
    this.motion.removeEventListener('change', this.clear);
    this.canvas.remove();
    this.floaters.remove();
  }
}
