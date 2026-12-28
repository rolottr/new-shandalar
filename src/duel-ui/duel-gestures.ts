/**
 * New Shandalar — Unified Tactile Gesture Controller (Emberturn-grade feel in 1997 Shandalar).
 *
 * Handles:
 * - Horizontal drag in hand -> physical card lift + smooth sibling reorder (`hand-order.ts`)
 * - Seamless sweep-to-cast (horizontal hand lift sweeping upward clears hand -> drag-play/target!)
 * - Upward drag from hand:
 *     - Non-targeted cards (Lands, Creatures, Artifacts, Global Enchantments): physical 5:7 card ghost + playmat drop glow
 *     - Targeted spells / targeted activated abilities: curved SVG bronze tether + reticle locking onto legal targets
 * - Drag-to-Attack (upward drag on legal attacker -> crimson combat tether)
 * - Drag-to-Block (drag legal blocker onto legal attacker -> sapphire combat tether + lock)
 * - Long-press (425ms) & right-click -> 1997 Card Zoom modal (zero audio unlock in pointerdown!)
 * - Trailing synthetic click suppression after drag/long-press
 */

import type { ObjectId, SeatId } from '../contracts/duel-port';
import { liftHandCard, type ActiveHandLift, type HandLiftRelease } from './hand-order';

export type CardDragIntent =
  | { readonly kind: 'play'; readonly objectId: ObjectId; readonly cardName: string }
  | { readonly kind: 'target'; readonly objectId: ObjectId; readonly cardName: string }
  | { readonly kind: 'attack'; readonly objectId: ObjectId }
  | { readonly kind: 'block'; readonly objectId: ObjectId };

export interface DuelGestureCallbacks {
  readonly isLocked: () => boolean;
  readonly canReorderHand: () => boolean;
  readonly isInHand: (objectId: ObjectId) => boolean;
  readonly classifyDrag: (objectId: ObjectId, upward: boolean) => CardDragIntent | null;
  readonly isValidDropTarget: (
    intent: CardDragIntent,
    targetId: ObjectId | SeatId,
  ) => boolean;
  readonly onArrangeHand: (
    draggedId: ObjectId,
    release: HandLiftRelease,
  ) => void;
  readonly onDropPlayOnTable: (objectId: ObjectId) => void;
  readonly onDropTarget: (
    intent: CardDragIntent,
    targetId: ObjectId | SeatId | null,
    aboveHand: boolean,
  ) => void;
  readonly onLongPressInspect: (objectId: ObjectId) => void;
  readonly onDragStartSfx?: () => void;
  readonly onPointerReleaseUnlock?: () => void;
}

interface ActivePress {
  readonly startX: number;
  readonly startY: number;
  readonly objectId: ObjectId;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly tile: HTMLElement;
  readonly inHand: boolean;
  readonly handRail: HTMLElement | null;
  readonly handOverflows: boolean;
  readonly panStartScrollLeft: number;
  sortArmed: boolean;
  panningHand: boolean;
  held: boolean;
  lifted?: ActiveHandLift;
  dragIntent?: CardDragIntent;
  playGhost?: HTMLElement;
}

const DRAG_DEADZONE_PX = 10;
const TOUCH_SORT_ARM_MS = 180;
const LONG_PRESS_MS = 460;
const LONG_PRESS_CLICK_SUPPRESS_MS = 420;

export class DuelGestureController {
  private readonly root: HTMLElement;
  private readonly callbacks: DuelGestureCallbacks;

  private readonly guideSvg: SVGSVGElement;
  private readonly guideShadow: SVGPathElement;
  private readonly guideTether: SVGPathElement;
  private readonly guideRing: SVGCircleElement;

  private press: ActivePress | null = null;
  private sortArmTimer = 0;
  private holdTimer = 0;
  private suppressedClick = false;
  private suppressClickUntil = 0;
  private lockedTargetEl: HTMLElement | null = null;
  private destroyed = false;

  constructor(root: HTMLElement, callbacks: DuelGestureCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.guideSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.guideSvg.setAttribute('class', 'sh-cast-guide');
    this.guideSvg.setAttribute('aria-hidden', 'true');
    this.guideSvg.innerHTML =
      '<path class="sh-guide-shadow"/><path class="sh-guide-tether"/><circle class="sh-guide-ring" r="9"/>';
    this.guideShadow = this.guideSvg.querySelector<SVGPathElement>('.sh-guide-shadow')!;
    this.guideTether = this.guideSvg.querySelector<SVGPathElement>('.sh-guide-tether')!;
    this.guideRing = this.guideSvg.querySelector<SVGCircleElement>('.sh-guide-ring')!;

    this.root.addEventListener('pointerdown', this.onPointerDown);
    document.addEventListener('pointerdown', this.onAnyPointerDownCapture, true);
    document.addEventListener('pointermove', this.onPointerMove, { passive: true });
    document.addEventListener('pointerup', this.onPointerUp);
    document.addEventListener('pointercancel', this.onAbort);
    window.addEventListener('click', this.onWindowClickCapture, true);
    window.addEventListener('blur', this.onAbort);
    window.addEventListener('resize', this.onAbort);
    document.addEventListener('keydown', this.onKeyDown, true);
  }

  /** Returns true when a trailing synthetic click after a drag/long-press should be ignored. */
  consumeSuppressedClick(): boolean {
    if (!this.suppressedClick) return false;
    this.suppressedClick = false;
    return true;
  }

  get isDragging(): boolean {
    return Boolean(this.press?.lifted || this.press?.dragIntent);
  }

  private readonly onAnyPointerDownCapture = (): void => {
    // A genuine new pointerdown always precedes any legitimate next click,
    // so clear any leftover synthetic-click guard from an earlier long-press lift.
    this.suppressClickUntil = 0;
  };

  private readonly onWindowClickCapture = (ev: MouseEvent): void => {
    if (ev.detail === 0) {
      this.suppressedClick = false;
      return;
    }
    if (this.suppressClickUntil > 0 && performance.now() < this.suppressClickUntil) {
      this.suppressClickUntil = 0;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
  };

  private readonly onPointerDown = (ev: PointerEvent): void => {
    this.suppressedClick = false;
    if (this.destroyed || ev.button !== 0 || !ev.isPrimary) return;

    const origin = ev.target as Element | null;
    const target = origin?.closest<HTMLElement>('[data-object-id]')
      ?? origin?.closest('.sh-card-slot')?.querySelector<HTMLElement>('[data-object-id]');
    if (!target) return;
    if (target.closest('.sh-modal, .sh-zoom-modal')) return;

    const objectId = target.dataset.objectId;
    if (!objectId) return;

    this.clearActiveGesture();

    const handRail = target.closest<HTMLElement>('.sh-hand-zone');
    const inHand = Boolean(handRail) && this.callbacks.isInHand(objectId);
    const handOverflows = Boolean(
      inHand && handRail && handRail.scrollWidth > handRail.clientWidth + 4,
    );

    this.press = {
      startX: ev.clientX,
      startY: ev.clientY,
      objectId,
      pointerId: ev.pointerId,
      pointerType: ev.pointerType,
      tile: target,
      inHand,
      handRail,
      handOverflows,
      panStartScrollLeft: handRail?.scrollLeft ?? 0,
      sortArmed: false,
      panningHand: false,
      held: false,
    };

    // On an overflowing touch hand, immediate horizontal swipes pan the hand rail,
    // while a brief 180ms stationary press arms tactile hand reordering cleanly
    // before the 460ms long-press Card Zoom threshold!
    if (
      ev.pointerType === 'touch' &&
      handOverflows &&
      this.callbacks.canReorderHand() &&
      (handRail?.childElementCount ?? 0) > 1
    ) {
      this.sortArmTimer = window.setTimeout(() => {
        if (
          this.press &&
          this.press.objectId === objectId &&
          !this.press.held &&
          !this.press.lifted &&
          !this.press.dragIntent &&
          !this.press.panningHand
        ) {
          this.press.sortArmed = true;
          this.press.tile.classList.add('is-sort-armed');
        }
      }, TOUCH_SORT_ARM_MS);
    }

    // Long-press Card Zoom (460ms; never unlocks audio in pointerdown!)
    this.holdTimer = window.setTimeout(() => {
      if (
        this.press &&
        this.press.objectId === objectId &&
        this.press.tile.isConnected &&
        !this.press.lifted &&
        !this.press.dragIntent &&
        !this.press.panningHand
      ) {
        window.clearTimeout(this.sortArmTimer);
        this.sortArmTimer = 0;
        this.press.tile.classList.remove('is-sort-armed');
        this.press.held = true;
        this.suppressedClick = true;
        this.suppressClickUntil = performance.now() + LONG_PRESS_CLICK_SUPPRESS_MS;
        this.callbacks.onLongPressInspect(objectId);
      }
    }, LONG_PRESS_MS);
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    const p = this.press;
    if (!p || p.held || ev.pointerId !== p.pointerId) return;
    if (!p.tile.isConnected && !p.lifted) {
      this.onAbort();
      return;
    }

    const dx = ev.clientX - p.startX;
    const dy = ev.clientY - p.startY;

    // Lateral hand browsing on an overflowing touch hand
    if (p.panningHand && p.handRail) {
      p.handRail.scrollLeft = p.panStartScrollLeft - dx;
      return;
    }

    // Emberturn seamless sweep-to-cast: lifting a card horizontally in hand and sweeping
    // upward past the hand row transitions smoothly into drag-to-play / drag-to-target!
    const sweptOutOfHand = Boolean(p.lifted && dy < -42 && ev.clientY < p.lifted.top - 20);
    if (sweptOutOfHand && p.lifted) {
      p.lifted.release();
      p.lifted = undefined;
    }

    if (!p.dragIntent && !p.lifted && Math.hypot(dx, dy) > DRAG_DEADZONE_PX) {
      window.clearTimeout(this.holdTimer);
      this.holdTimer = 0;
      window.clearTimeout(this.sortArmTimer);
      this.sortArmTimer = 0;
      p.tile.classList.remove('is-sort-armed');

      this.suppressedClick = true;
      const horizontal = !sweptOutOfHand && Math.abs(dx) > Math.abs(dy) * 1.24;
      if (p.inHand && horizontal) {
        // Overflowing touch hand before the 180ms sort-arm hold -> smooth lateral hand pan!
        if (p.pointerType === 'touch' && p.handOverflows && !p.sortArmed && p.handRail) {
          p.panningHand = true;
          this.suppressedClick = true;
          p.handRail.scrollLeft = p.panStartScrollLeft - dx;
          return;
        }

        const shouldReorder =
          this.callbacks.canReorderHand() &&
          p.tile.isConnected &&
          (p.tile.parentElement?.childElementCount ?? 0) > 1;

        if (shouldReorder) {
          const lifted = liftHandCard(p.tile, p.startX, p.startY, this.root);
          if (lifted) {
            this.suppressedClick = true;
            p.lifted = lifted;
            this.callbacks.onDragStartSfx?.();
          } else {
            this.clearActiveGesture();
            return;
          }
        } else {
          this.clearActiveGesture();
          return;
        }
      } else {
        if (this.callbacks.isLocked()) {
          this.clearActiveGesture();
          return;
        }
        const intent = this.callbacks.classifyDrag(p.objectId, dy < 0);
        if (!intent) {
          this.clearActiveGesture();
          return;
        }
        this.suppressedClick = true;
        p.dragIntent = intent;
        this.beginCardDrag(p, intent, ev.clientX, ev.clientY);
        this.callbacks.onDragStartSfx?.();
      }
    }

    if (p.lifted) {
      p.lifted.move(ev.clientX, ev.clientY);
    } else if (p.dragIntent) {
      this.updateCardDrag(p, p.dragIntent, ev.clientX, ev.clientY);
    }
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    const p = this.press;
    if (!p || ev.pointerId !== p.pointerId) return;

    const { held, panningHand, lifted, dragIntent, objectId } = p;
    if (lifted) lifted.move(ev.clientX, ev.clientY);
    const finalLockedTarget = dragIntent
      ? this.resolveTargetUnderPoint(ev.clientX, ev.clientY, dragIntent).id
      : null;
    const onPlaymat = this.isValidPlaymatDropPoint(ev.clientX, ev.clientY);

    const release = this.clearActiveGesture();

    if (held || lifted || dragIntent || panningHand) {
      // A release can generate a second click on a freshly rendered control.
      this.suppressClickUntil = performance.now() + LONG_PRESS_CLICK_SUPPRESS_MS;
    }

    // Unlock Web Audio cleanly on release (never inside pointerdown!)
    if (held || lifted || dragIntent) {
      this.callbacks.onPointerReleaseUnlock?.();
    }

    if (panningHand) return;

    if (release) {
      this.callbacks.onArrangeHand(objectId, release);
      return;
    }

    if (!dragIntent || !p.tile.isConnected || this.callbacks.isLocked()) return;

    if (dragIntent.kind === 'play') {
      if (onPlaymat) {
        this.callbacks.onDropPlayOnTable(dragIntent.objectId);
      }
      return;
    }

    if (dragIntent.kind === 'attack') {
      const movedUp = ev.clientY < p.startY - 26;
      if (movedUp || finalLockedTarget === 'opponent') {
        this.callbacks.onDropTarget(dragIntent, 'opponent', true);
      }
      return;
    }

    // The screen previews a legal drop for confirmation.
    this.callbacks.onDropTarget(dragIntent, finalLockedTarget, onPlaymat);
  };

  private readonly onAbort = (): void => {
    if (this.press) {
      if (this.press.held) {
        this.suppressClickUntil = performance.now() + LONG_PRESS_CLICK_SUPPRESS_MS;
      }
      this.clearActiveGesture();
    }
  };

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && (this.press?.lifted || this.press?.dragIntent)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      this.clearActiveGesture();
    }
  };

  private beginCardDrag(
    p: ActivePress,
    intent: CardDragIntent,
    clientX: number,
    clientY: number,
  ): void {
    p.tile.classList.add('is-drag-origin');

    if (intent.kind === 'play') {
      const rect = p.tile.getBoundingClientRect();
      const ghost = document.createElement('div');
      ghost.className = 'sh-carried-ghost sh-play-ghost';
      ghost.setAttribute('aria-hidden', 'true');
      const copy = p.tile.cloneNode(true) as HTMLElement;
      copy.removeAttribute('data-object-id');
      copy.removeAttribute('data-card-name');
      copy.classList.remove('is-drag-origin', 'is-selected');
      copy.style.width = `${rect.width}px`;
      copy.style.height = `${rect.height}px`;
      ghost.appendChild(copy);
      this.root.appendChild(ghost);
      p.playGhost = ghost;
      this.root.classList.add('is-playmat-drop-ready');
      this.positionPlayGhost(p, clientX, clientY);
      return;
    }

    // Tether + reticle for targeted spells, drag-to-attack, drag-to-block
    this.guideSvg.setAttribute(
      'class',
      `sh-cast-guide sh-cast-guide--${intent.kind}`,
    );
    if (!this.guideSvg.isConnected) {
      this.root.appendChild(this.guideSvg);
    }
    this.updateGuideBeam(p, intent, clientX, clientY);
  }

  private updateCardDrag(
    p: ActivePress,
    intent: CardDragIntent,
    clientX: number,
    clientY: number,
  ): void {
    if (intent.kind === 'play') {
      this.positionPlayGhost(p, clientX, clientY);
      const ready = this.isValidPlaymatDropPoint(clientX, clientY);
      this.root.classList.toggle('is-playmat-drop-armed', ready);
      return;
    }
    this.updateGuideBeam(p, intent, clientX, clientY);
  }

  private positionPlayGhost(p: ActivePress, clientX: number, clientY: number): void {
    if (!p.playGhost) return;
    const rootRect = this.root.getBoundingClientRect();
    const w = p.playGhost.offsetWidth || 96;
    const h = p.playGhost.offsetHeight || 134;
    const left = clientX - rootRect.left - w * 0.5;
    const top = clientY - rootRect.top - h * 0.55;
    p.playGhost.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0) scale(1.04)`;
  }

  private updateGuideBeam(
    p: ActivePress,
    intent: CardDragIntent,
    clientX: number,
    clientY: number,
  ): void {
    const rootRect = this.root.getBoundingClientRect();
    this.guideSvg.setAttribute(
      'viewBox',
      `0 0 ${Math.max(1, Math.round(rootRect.width))} ${Math.max(1, Math.round(rootRect.height))}`,
    );

    const srcRect = p.tile.getBoundingClientRect();
    const ax = srcRect.left - rootRect.left + srcRect.width * 0.5;
    const ay = srcRect.top - rootRect.top + srcRect.height * 0.22;
    const bx = clientX - rootRect.left;
    const by = clientY - rootRect.top;
    const bend = Math.max(-120, Math.min(120, (by - ay) * 0.18));
    const d = `M ${ax.toFixed(1)} ${ay.toFixed(1)} Q ${((ax + bx) * 0.5 + bend).toFixed(1)} ${((ay + by) * 0.5).toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;

    this.guideShadow.setAttribute('d', d);
    this.guideTether.setAttribute('d', d);
    this.guideRing.setAttribute('cx', bx.toFixed(1));
    this.guideRing.setAttribute('cy', by.toFixed(1));

    // Hit-test target card or seat portrait under pointer
    const hit = this.resolveTargetUnderPoint(clientX, clientY, intent);
    if (hit.el !== this.lockedTargetEl) {
      this.lockedTargetEl?.classList.remove('is-target-locked');
      this.lockedTargetEl = hit.el;
      this.lockedTargetEl?.classList.add('is-target-locked');
    }
    this.guideSvg.classList.toggle('is-locked', Boolean(this.lockedTargetEl));
  }

  private resolveTargetUnderPoint(
    clientX: number,
    clientY: number,
    intent: CardDragIntent,
  ): { el: HTMLElement | null; id: ObjectId | SeatId | null } {
    const elUnder = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    if (!elUnder || !this.root.contains(elUnder)) return { el: null, id: null };

    const seatEl = elUnder.closest<HTMLElement>('[data-seat-target]');
    if (seatEl?.dataset.seatTarget) {
      const seatId = seatEl.dataset.seatTarget as SeatId;
      if (this.callbacks.isValidDropTarget(intent, seatId)) {
        return { el: seatEl, id: seatId };
      }
    }

    const permEl = elUnder.closest<HTMLElement>('.sh-lane [data-object-id], .sh-stack-cascade [data-object-id]')
      ?? elUnder.closest('.sh-card-slot')?.querySelector<HTMLElement>('[data-object-id]');
    if (permEl?.dataset.objectId) {
      const oid = permEl.dataset.objectId;
      if (this.callbacks.isValidDropTarget(intent, oid)) {
        return { el: permEl, id: oid };
      }
      if (intent.kind === 'block') return { el: null, id: oid };
    }

    return { el: null, id: null };
  }

  private isValidPlaymatDropPoint(clientX: number, clientY: number): boolean {
    const arena = this.root.querySelector<HTMLElement>('.sh-felt-arena');
    if (!arena) return false;
    const rect = arena.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return false;
    }
    const elUnder = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    if (
      elUnder?.closest(
        '.sh-board-scroll, .sh-battle-log, .sh-felt-side, .sh-phone-topbar, .sh-phone-playerbar, .sh-controls-dock, .sh-hand-wrap, .sh-stone-column, .sh-modal-backdrop, .sh-zoom-modal-backdrop, .sh-target-bar',
      )
    ) {
      return false;
    }
    return true;
  }

  private clearActiveGesture(): HandLiftRelease | undefined {
    window.clearTimeout(this.holdTimer);
    this.holdTimer = 0;
    window.clearTimeout(this.sortArmTimer);
    this.sortArmTimer = 0;

    let release: HandLiftRelease | undefined;
    if (this.press?.lifted) {
      release = this.press.lifted.release();
    }
    if (this.press?.playGhost) {
      this.press.playGhost.remove();
    }
    if (this.press?.tile) {
      this.press.tile.classList.remove('is-drag-origin', 'is-sort-armed');
    }
    this.lockedTargetEl?.classList.remove('is-target-locked');
    this.lockedTargetEl = null;
    this.guideSvg.remove();
    this.root.classList.remove('is-playmat-drop-ready', 'is-playmat-drop-armed');
    this.press = null;
    return release;
  }

  destroy(): void {
    this.destroyed = true;
    this.clearActiveGesture();
    this.root.removeEventListener('pointerdown', this.onPointerDown);
    document.removeEventListener('pointerdown', this.onAnyPointerDownCapture, true);
    document.removeEventListener('pointermove', this.onPointerMove);
    document.removeEventListener('pointerup', this.onPointerUp);
    document.removeEventListener('pointercancel', this.onAbort);
    window.removeEventListener('click', this.onWindowClickCapture, true);
    window.removeEventListener('blur', this.onAbort);
    window.removeEventListener('resize', this.onAbort);
    document.removeEventListener('keydown', this.onKeyDown, true);
  }
}
