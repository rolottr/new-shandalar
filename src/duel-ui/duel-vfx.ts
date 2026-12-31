/**
 * New Shandalar — PixiJS 8 Spell VFX Overlay Layer.
 *
 * Explicit WebGL2 (`preference: 'webgl'`) transparent overlay driven by
 * `frameBattlefield()` DOM bounding rects — zero card text baked in WebGL so
 * DOM cards remain razor-sharp at every HiDPI scale.
 *
 * Effects:
 * - Color-coded spell projectiles (Fireball/Bolt embers, Blue arcane rings,
 *   Black necrotic wisps, White radiant beams, Green thorn surges, Colorless bolts)
 * - Glowing Auto-Tap land rings
 * - Animated floating damage/heal/mana-burn numbers (`tabular-nums` DOM overlay)
 * - 35ms hit-stop + subtle damped screen-shake on big hits (>= 3 dmg)
 * - Counterspell crystalline shatter burst
 * - Synchronized combat clash sparks
 * - Victory/Defeat Ante card transfer shimmer burst
 *
 * Respects `0.5x / 1x / 2x / Instant` speed multiplier and `prefers-reduced-motion`.
 */

import { Application, Container, Graphics } from 'pixi.js';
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
  readonly playerAvatar: LocalRect | null;
  readonly opponentAvatar: LocalRect | null;
  readonly stackOrigin: LocalRect | null;
}

interface ActiveEffect {
  elapsed: number;
  duration: number;
  update: (t: number, dt: number, g: Graphics) => void;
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
 * avatars, and the stack anchor — driving the PixiJS overlay without WebGL text.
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
    playerAvatar: findVisibleSeatRect('player'),
    opponentAvatar: findVisibleSeatRect('opponent'),
    stackOrigin: stackRect && stackRect.width > 0 ? toLocal(stackRect) : null,
  };
}

export class DuelVfxLayer {
  private readonly hostEl: HTMLElement;
  private readonly shakeTargetEl: HTMLElement;
  private readonly canvasWrap: HTMLElement;
  private readonly floaterLayer: HTMLElement;

  private app: Application | null = null;
  private stageLayer: Container | null = null;
  private gfx: Graphics | null = null;
  private effects: ActiveEffect[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private destroyed = false;
  private hitStopTimer: number | null = null;
  private speedScale = 1; // 1 = 1x, 0.5 = 2x, 0 = instant

  constructor(hostEl: HTMLElement, shakeTargetEl: HTMLElement) {
    this.hostEl = hostEl;
    this.shakeTargetEl = shakeTargetEl;

    this.canvasWrap = document.createElement('div');
    this.canvasWrap.className = 'sh-vfx-canvas-wrap';
    this.canvasWrap.setAttribute('aria-hidden', 'true');

    this.floaterLayer = document.createElement('div');
    this.floaterLayer.className = 'sh-vfx-floater-layer';
    this.floaterLayer.setAttribute('aria-hidden', 'true');

    this.hostEl.appendChild(this.canvasWrap);
    this.hostEl.appendChild(this.floaterLayer);

    void this.initPixi();
  }

  setSpeedMode(mode: DuelSpeedMode): void {
    this.speedScale = DUEL_SPEEDS[mode].effectScale;
  }

  private get reducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  private effectiveDuration(baseMs: number): number {
    if (this.speedScale <= 0 || this.reducedMotion) return 0;
    return Math.max(40, Math.round(baseMs * this.speedScale));
  }

  private async initPixi(): Promise<void> {
    try {
      const app = new Application();
      const rect = this.hostEl.getBoundingClientRect();
      await app.init({
        preference: 'webgl',
        backgroundAlpha: 0,
        antialias: true,
        autoDensity: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        width: Math.max(1, Math.round(rect.width)),
        height: Math.max(1, Math.round(rect.height)),
      });

      if (this.destroyed) {
        app.destroy(true, { children: true });
        return;
      }

      this.app = app;
      app.canvas.className = 'sh-vfx-canvas';
      this.canvasWrap.appendChild(app.canvas);

      this.stageLayer = new Container();
      this.gfx = new Graphics();
      this.stageLayer.addChild(this.gfx);
      app.stage.addChild(this.stageLayer);

      app.ticker.add((ticker) => {
        this.tick(ticker.deltaMS);
      });
      // Stay idle (0% CPU/GPU) until an effect actually spawns!
      app.ticker.stop();

      this.resizeObserver = new ResizeObserver(() => {
        this.resize();
      });
      this.resizeObserver.observe(this.hostEl);
    } catch {
      // Graceful fallback if WebGL is disabled in a constrained environment:
      // floating DOM damage numbers and CSS micro-animations continue cleanly.
      this.app = null;
    }
  }

  resize(): void {
    if (!this.app || this.destroyed) return;
    const rect = this.hostEl.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    this.app.renderer.resize(w, h);
  }

  private tick(dtMs: number): void {
    if (!this.gfx) return;
    this.gfx.clear();
    if (this.effects.length === 0) {
      this.app?.render();
      this.app?.ticker.stop();
      return;
    }

    const remaining: ActiveEffect[] = [];
    for (const fx of this.effects) {
      fx.elapsed += dtMs;
      const t = Math.min(1, fx.elapsed / Math.max(1, fx.duration));
      fx.update(t, dtMs, this.gfx);
      if (t < 1) {
        remaining.push(fx);
      }
    }
    this.effects = remaining;
    if (remaining.length === 0) {
      this.gfx.clear();
      this.app?.render();
      this.app?.ticker.stop();
    }
  }

  private addEffect(durationMs: number, update: ActiveEffect['update']): void {
    const dur = this.effectiveDuration(durationMs);
    if (dur <= 0 || !this.gfx) return;
    this.effects.push({ elapsed: 0, duration: dur, update });
    if (this.app && !this.app.ticker.started) {
      this.app.ticker.start();
    }
  }

  /** Color-coded spell projectile traveling from source rect to target rect. */
  playSpellProjectile(
    from: LocalRect,
    to: LocalRect,
    color: ManaSymbol = 'R',
  ): void {
    const pal = COLOR_HEX[color] ?? COLOR_HEX.C;
    const dx = to.cx - from.cx;
    const dy = to.cy - from.cy;
    const midX = (from.cx + to.cx) * 0.5 - dy * 0.14;
    const midY = (from.cy + to.cy) * 0.5 + dx * 0.14;

    // Seeded deterministic sparks along flight path
    const sparkOffsets = [
      { a: 0.2, r: 9 },
      { a: 1.4, r: 14 },
      { a: 2.6, r: 11 },
      { a: 3.9, r: 16 },
      { a: 5.1, r: 10 },
    ];

    this.addEffect(260, (t, _dt, g) => {
      const ease = 1 - Math.pow(1 - t, 2.2);
      const inv = 1 - ease;
      const x = inv * inv * from.cx + 2 * inv * ease * midX + ease * ease * to.cx;
      const y = inv * inv * from.cy + 2 * inv * ease * midY + ease * ease * to.cy;

      // Trailing ribbon
      const trailT = Math.max(0, ease - 0.24);
      const tInv = 1 - trailT;
      const tx = tInv * tInv * from.cx + 2 * tInv * trailT * midX + trailT * trailT * to.cx;
      const ty = tInv * tInv * from.cy + 2 * tInv * trailT * midY + trailT * trailT * to.cy;

      if (color === 'W') {
        // Radiant beam + golden halo
        g.moveTo(from.cx, from.cy)
          .lineTo(x, y)
          .stroke({ color: pal.primary, width: 6 * (1 - t * 0.4), alpha: 0.78 });
        g.moveTo(from.cx, from.cy)
          .lineTo(x, y)
          .stroke({ color: pal.secondary, width: 2.5, alpha: 0.95 });
        g.circle(x, y, 12 + t * 10).stroke({ color: pal.primary, width: 2, alpha: 1 - t });
      } else if (color === 'U') {
        // Blue arcane concentric rings
        g.moveTo(tx, ty)
          .lineTo(x, y)
          .stroke({ color: pal.primary, width: 4, alpha: 0.8 });
        g.circle(x, y, 10 + Math.sin(t * Math.PI) * 14).stroke({
          color: pal.primary,
          width: 2.5,
          alpha: 0.9 - t * 0.4,
        });
        g.circle(x, y, 5 + t * 18).stroke({
          color: pal.secondary,
          width: 1.5,
          alpha: 0.7 * (1 - t),
        });
      } else if (color === 'B') {
        // Black necrotic spiraling wisps
        for (const s of sparkOffsets) {
          const angle = s.a + t * 7.5;
          const sx = x + Math.cos(angle) * s.r * (1 - t * 0.3);
          const sy = y + Math.sin(angle) * s.r * (1 - t * 0.3);
          g.circle(sx, sy, 4.5 * (1 - t * 0.35)).fill({ color: pal.primary, alpha: 0.75 });
        }
        g.circle(x, y, 9).fill({ color: pal.secondary, alpha: 0.9 });
      } else if (color === 'G') {
        // Green thorn surge
        g.moveTo(tx, ty)
          .lineTo(x, y)
          .stroke({ color: pal.glow, width: 7, alpha: 0.55 });
        g.moveTo(tx, ty)
          .lineTo(x, y)
          .stroke({ color: pal.primary, width: 3.5, alpha: 0.95 });
        for (const s of sparkOffsets) {
          const sx = x + Math.cos(s.a + t * 4) * (s.r * 1.1);
          const sy = y + Math.sin(s.a + t * 4) * (s.r * 1.1);
          g.circle(sx, sy, 3.2).fill({ color: pal.secondary, alpha: 0.85 * (1 - t * 0.4) });
        }
      } else {
        // Red Fireball/Bolt ember streak (and default colorless bolt)
        g.moveTo(tx, ty)
          .lineTo(x, y)
          .stroke({ color: pal.glow, width: 8, alpha: 0.5 });
        g.moveTo(tx, ty)
          .lineTo(x, y)
          .stroke({ color: pal.primary, width: 4, alpha: 0.92 });
        g.circle(x, y, 8).fill({ color: pal.secondary, alpha: 0.95 });
        for (const s of sparkOffsets) {
          const sx = tx + (x - tx) * 0.5 + Math.cos(s.a + t * 9) * s.r;
          const sy = ty + (y - ty) * 0.5 + Math.sin(s.a + t * 9) * s.r;
          g.circle(sx, sy, 2.8).fill({ color: pal.secondary, alpha: 0.9 * (1 - t) });
        }
      }

      // Impact shockwave on arrival
      if (t > 0.72) {
        const impT = (t - 0.72) / 0.28;
        g.circle(to.cx, to.cy, 10 + impT * 38).stroke({
          color: pal.primary,
          width: 3.5 * (1 - impT),
          alpha: 1 - impT,
        });
      }
    });
  }

  /** Glowing Auto-Tap land ring burst when mana is tapped. */
  playAutoTapPulse(rects: readonly LocalRect[], color: ManaSymbol = 'W'): void {
    const pal = COLOR_HEX[color] ?? COLOR_HEX.C;
    for (const r of rects) {
      this.addEffect(240, (t, _dt, g) => {
        const pad = 3 + t * 10;
        g.roundRect(r.x - pad, r.y - pad, r.width + pad * 2, r.height + pad * 2, 10).stroke({
          color: pal.primary,
          width: 3 * (1 - t * 0.5),
          alpha: (1 - t) * 0.9,
        });
      });
    }
  }

  /** Counterspell glass-shatter radial burst over the countered spell. */
  playCounterspellShatter(rect: LocalRect): void {
    const shardAngles = [0.2, 0.9, 1.6, 2.4, 3.1, 3.9, 4.7, 5.5];
    this.addEffect(280, (t, _dt, g) => {
      const ease = 1 - Math.pow(1 - t, 3);
      g.circle(rect.cx, rect.cy, 8 + ease * 46).stroke({
        color: 0x80d4ff,
        width: 3 * (1 - t),
        alpha: 1 - t,
      });
      for (let i = 0; i < shardAngles.length; i++) {
        const ang = shardAngles[i];
        const dist = 8 + ease * (32 + (i % 3) * 14);
        const sx = rect.cx + Math.cos(ang) * dist;
        const sy = rect.cy + Math.sin(ang) * dist;
        const sz = (1 - t) * 7;
        g.moveTo(sx, sy - sz)
          .lineTo(sx + sz * 0.7, sy)
          .lineTo(sx, sy + sz)
          .lineTo(sx - sz * 0.7, sy)
          .closePath()
          .fill({ color: i % 2 === 0 ? 0xe0f7ff : 0x56b8ff, alpha: 1 - t });
      }
    });
  }

  /** Synchronized combat clash burst between attacker and defender/target. */
  playCombatClash(from: LocalRect, to: LocalRect): void {
    const mx = from.cx + (to.cx - from.cx) * 0.65;
    const my = from.cy + (to.cy - from.cy) * 0.65;
    this.addEffect(240, (t, _dt, g) => {
      const ease = 1 - Math.pow(1 - t, 2);
      g.moveTo(from.cx, from.cy)
        .lineTo(mx, my)
        .stroke({ color: 0xff9a52, width: 4 * (1 - t), alpha: 0.7 * (1 - t) });
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI * 2 * i) / 6 + 0.35;
        const len = 10 + ease * 24;
        g.moveTo(mx, my)
          .lineTo(mx + Math.cos(ang) * len, my + Math.sin(ang) * len)
          .stroke({ color: i % 2 === 0 ? 0xffe49e : 0xff6238, width: 2.5 * (1 - t), alpha: 1 - t });
      }
    });
  }

  /** Victory / Defeat Ante card shimmer arc. */
  playAnteTransfer(rect: LocalRect, won: boolean): void {
    const color = won ? 0xf5cc62 : 0xc44b4b;
    this.addEffect(450, (t, _dt, g) => {
      const ease = 1 - Math.pow(1 - t, 2.4);
      g.circle(rect.cx, rect.cy, 16 + ease * 72).stroke({
        color,
        width: 4 * (1 - t),
        alpha: 1 - t,
      });
      for (let i = 0; i < 10; i++) {
        const ang = (Math.PI * 2 * i) / 10 + t * 2.2;
        const dist = 14 + ease * 62;
        g.circle(
          rect.cx + Math.cos(ang) * dist,
          rect.cy + Math.sin(ang) * dist,
          4 * (1 - t * 0.6),
        ).fill({ color: i % 2 === 0 ? 0xfff0b8 : color, alpha: 1 - t });
      }
    });
  }

  /**
   * Animated crisp `tabular-nums` floating damage / heal / mana-burn badge.
   * For heavy damage (>= 3), adds 35ms hit-stop feel + subtle damped screen-shake.
   */
  playFloatingNumber(
    target: LocalRect,
    amount: number,
    kind: 'damage' | 'heal' | 'mana_burn' | 'prevented' = 'damage',
  ): void {
    const label =
      kind === 'heal'
        ? `+${Math.abs(amount)}`
        : kind === 'prevented'
          ? `Blocked ${Math.abs(amount)}`
          : kind === 'mana_burn'
            ? `-${Math.abs(amount)} BURN`
            : `-${Math.abs(amount)}`;

    if (kind === 'damage' && Math.abs(amount) >= 3) {
      this.triggerBigHitJuice();
    }

    const dur = this.effectiveDuration(680);
    if (dur <= 0) return;

    const badge = document.createElement('div');
    badge.className = `sh-dmg-floater sh-dmg-floater--${kind}${Math.abs(amount) >= 3 ? ' is-heavy' : ''}`;
    badge.textContent = label;
    badge.style.left = `${Math.round(target.cx)}px`;
    badge.style.top = `${Math.round(target.cy)}px`;
    badge.style.animationDuration = `${dur}ms`;
    this.floaterLayer.appendChild(badge);

    window.setTimeout(() => {
      badge.remove();
    }, dur + 60);
  }

  /** Crisp physical flight of a newly entered permanent from its hand position to its battlefield slot. */
  playCardFlight(from: LocalRect, to: LocalRect, targetEl: HTMLElement | null): void {
    const dur = this.effectiveDuration(220);
    if (dur <= 0 || !targetEl || typeof targetEl.animate !== 'function') return;
    const dx = from.cx - to.cx;
    const dy = from.cy - to.cy;
    if (Math.hypot(dx, dy) < 12) return;
    targetEl.animate(
      [
        {
          transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(1.12)`,
          opacity: 0.78,
        },
        {
          transform: 'translate3d(0, 0, 0) scale(1)',
          opacity: 1,
        },
      ],
      { duration: dur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }

  /** Crisp physical creature lunge when dealing combat damage (Emberturn impact feel). */
  playCombatLunge(attackerEl: HTMLElement | null, towardTop: boolean): void {
    const dur = this.effectiveDuration(210);
    if (dur <= 0 || !attackerEl || typeof attackerEl.animate !== 'function') return;
    const slot = attackerEl.closest<HTMLElement>('.sh-card-slot') ?? attackerEl;
    const dy = towardTop ? -18 : 18;
    slot.animate(
      [
        { transform: 'translate3d(0, 0, 0) scale(1)' },
        { transform: `translate3d(0, ${dy}px, 0) scale(1.06)`, offset: 0.38 },
        { transform: 'translate3d(0, 0, 0) scale(1)' },
      ],
      { duration: dur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }

  /** 35ms hit-stop micro-freeze + 3px damped screen-shake on big hits (>= 3 dmg). */
  triggerBigHitJuice(): void {
    if (this.speedScale <= 0 || this.reducedMotion) return;
    if (this.hitStopTimer !== null) {
      window.clearTimeout(this.hitStopTimer);
    }
    this.shakeTargetEl.classList.remove('sh-hit-shake');
    this.shakeTargetEl.classList.add('sh-hit-stop');
    this.hitStopTimer = window.setTimeout(() => {
      this.shakeTargetEl.classList.remove('sh-hit-stop');
      void this.shakeTargetEl.offsetWidth;
      this.shakeTargetEl.classList.add('sh-hit-shake');
      this.hitStopTimer = window.setTimeout(() => {
        this.shakeTargetEl.classList.remove('sh-hit-shake');
        this.hitStopTimer = null;
      }, 210);
    }, 35);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.hitStopTimer !== null) {
      window.clearTimeout(this.hitStopTimer);
      this.hitStopTimer = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.effects = [];
    if (this.app) {
      this.app.destroy(true, { children: true });
      this.app = null;
    }
    this.stageLayer = null;
    this.gfx = null;
    this.canvasWrap.remove();
    this.floaterLayer.remove();
  }
}
