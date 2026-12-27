/**
 * New Shandalar — Tactile Hand Ordering, Physical Card Lift & Settle Animation.
 *
 * Inspired by Emberturn's `hand.ts`, adapted 100% to 1997 MicroProse Shandalar's
 * real `5:7` classic MTG cards. Only the visual order in hand changes — engine
 * `ObjectId`s and undo checkpoints remain completely untouched.
 */

import type { ObjectId, ObservableCard } from '../contracts/duel-port';

export interface HandLiftRelease {
  readonly anchorId: ObjectId;
  readonly box: DOMRect;
}

export interface ActiveHandLift {
  readonly top: number;
  readonly move: (clientX: number, clientY: number) => void;
  readonly release: () => HandLiftRelease | undefined;
}

/**
 * Maintains the player's custom visual card ordering in hand across draws,
 * casts, discards, and re-renders.
 */
export class HandOrderTracker {
  private order: ObjectId[] = [];

  /** Returns `hand` sorted according to the player's arranged order. */
  apply(hand: readonly ObservableCard[]): ObservableCard[] {
    if (hand.length <= 1) {
      this.order = hand.map((c) => c.objectId);
      return [...hand];
    }

    const byId = new Map<ObjectId, ObservableCard>();
    for (const card of hand) {
      byId.set(card.objectId, card);
      if (!this.order.includes(card.objectId)) {
        this.order.push(card.objectId);
      }
    }

    // Prune cards that have left hand while keeping current order intact
    this.order = this.order.filter((id) => byId.has(id));
    return this.order.map((id) => byId.get(id)!);
  }

  /** Moves `draggedId` to the slot currently occupied by `anchorId`. */
  move(draggedId: ObjectId, anchorId: ObjectId): boolean {
    const from = this.order.indexOf(draggedId);
    const to = this.order.indexOf(anchorId);
    if (from < 0 || to < 0 || from === to) return false;
    this.order.splice(from, 1);
    this.order.splice(to, 0, draggedId);
    return true;
  }

  reset(): void {
    this.order = [];
  }
}

/**
 * Lifts a physical `5:7` 1997 card ghost out of `.sh-hand-zone` while sibling cards
 * smoothly slide aside (`translate`) and the hand rail auto-scrolls near edges.
 */
export function liftHandCard(
  tile: HTMLElement,
  startX: number,
  startY: number,
  overlayHost: HTMLElement,
): ActiveHandLift | null {
  const rail = tile.closest<HTMLElement>('.sh-hand-zone');
  if (!rail) return null;

  const tiles = Array.from(rail.querySelectorAll<HTMLElement>('.sh-hand-card'));
  const from = tiles.indexOf(tile);
  if (from < 0 || tiles.length < 2) return null;

  const tileRect = tile.getBoundingClientRect();
  const railRect = rail.getBoundingClientRect();
  const hostRect = overlayHost.getBoundingClientRect();
  const stride = Math.max(
    40,
    tiles[1].offsetLeft - tiles[0].offsetLeft || tileRect.width + 6,
  );
  const startScroll = rail.scrollLeft;

  const ghost = document.createElement('div');
  ghost.className = 'sh-carried-ghost';
  ghost.setAttribute('aria-hidden', 'true');

  const copy = tile.cloneNode(true) as HTMLElement;
  copy.removeAttribute('data-object-id');
  copy.removeAttribute('data-card-name');
  copy.removeAttribute('data-hand-index');
  copy.classList.remove('is-selected', 'is-lifting');
  copy.style.width = `${tileRect.width}px`;
  copy.style.height = `${tileRect.height}px`;
  ghost.appendChild(copy);
  overlayHost.appendChild(ghost);

  tile.classList.add('is-lifting');
  rail.classList.add('is-sorting');

  let over = from;
  let pointerX = startX;
  let scrollFrame = 0;

  const updateSiblingShifts = (): void => {
    const delta = pointerX - startX + rail.scrollLeft - startScroll;
    const to = Math.max(0, Math.min(tiles.length - 1, from + Math.round(delta / stride)));
    if (to === over) return;
    over = to;
    tiles.forEach((card, index) => {
      const shift =
        index === from
          ? over - from
          : index > from && index <= over
            ? -1
            : index < from && index >= over
              ? 1
              : 0;
      card.style.translate = shift === 0 ? '' : `${shift * stride}px 0`;
    });
  };

  const pumpEdgeScroll = (): void => {
    scrollFrame = 0;
    if (!rail.isConnected || rail.scrollWidth <= rail.clientWidth + 2) return;
    const margin = Math.min(52, railRect.width / 6);
    const edge =
      Math.min(0, pointerX - railRect.left - margin) +
      Math.max(0, pointerX - railRect.right + margin);
    if (!edge) return;
    const prev = rail.scrollLeft;
    rail.scrollLeft += Math.sign(edge) * Math.min(10, Math.ceil(Math.abs(edge) / 4));
    if (rail.scrollLeft !== prev) {
      updateSiblingShifts();
      scrollFrame = requestAnimationFrame(pumpEdgeScroll);
    }
  };

  const positionGhost = (x: number, y: number): void => {
    const left = tileRect.left - hostRect.left + (x - startX);
    const top = tileRect.top - hostRect.top + Math.min(8, Math.max(-36, y - startY)) - 14;
    ghost.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0) scale(1.06) rotate(-1.4deg)`;
  };

  positionGhost(startX, startY);

  return {
    top: railRect.top,
    move(clientX: number, clientY: number): void {
      pointerX = clientX;
      positionGhost(clientX, clientY);
      updateSiblingShifts();
      if (!scrollFrame) {
        scrollFrame = requestAnimationFrame(pumpEdgeScroll);
      }
    },
    release(): HandLiftRelease | undefined {
      const box = copy.getBoundingClientRect();
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
      ghost.remove();
      tile.classList.remove('is-lifting');
      rail.classList.remove('is-sorting');
      for (const t of tiles) t.style.removeProperty('translate');
      const anchorId = tiles[over]?.dataset.objectId;
      return rail.isConnected && anchorId ? { anchorId, box } : undefined;
    },
  };
}

/**
 * Smoothly settles a reordered card from its lifted drop position into its new slot.
 */
export function settleCardIntoHand(
  fromBox: DOMRect,
  targetEl: HTMLElement | null,
  reducedMotion = false,
): void {
  if (!targetEl || reducedMotion || typeof targetEl.animate !== 'function') return;
  const toBox = targetEl.getBoundingClientRect();
  if (toBox.width <= 0 || toBox.height <= 0) return;

  const dx = fromBox.left - toBox.left;
  const dy = fromBox.top - toBox.top;
  if (Math.hypot(dx, dy) < 2) return;

  targetEl.animate(
    [
      { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(1.05)` },
      { transform: 'translate3d(0, 0, 0) scale(1)' },
    ],
    { duration: 190, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  );
}
