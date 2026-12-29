/**
 * New Shandalar — Unified Card Face Host (`Classic Full Card` + lazy `Vector Frame`).
 *
 * Design invariants:
 * - Preserves ALL host attributes, classes, event listeners, and hitboxes
 *   (`.sh-tcard`, `data-object-id`, `data-card-name`, `data-hand-index`, `data-land-stack-key`).
 * - All decorative interior descendants use `pointer-events: none; draggable = false`
 *   so `duel-gestures.ts` drag, sort, long-press, and targeting hit tests stay 100% identical.
 * - Hidden / face-down cards render ONLY the 1997 card back with zero identity in DOM or network.
 * - `'classic'` mode loads ONLY `normal` scans and NEVER imports `vector-face.ts` / `vector-face.css`.
 * - `'vector'` mode lazy-imports `vector-face.ts` + `vector-face.css` and loads ONLY `art_crop`.
 * - Live-subscribes to `subscribeCardViewMode()` so toggling Card View updates every mounted
 *   card face in place (deferring visual swap until `pointerup` if a card is mid-drag!).
 */

import type { ManaColor } from '../contracts/duel-port.ts';
import {
  cardArtLoader,
  getClassicCardBackFallbackSvg,
  getClassicCardBackSvg,
  getInstantSvgPlaceholder,
  type AcquiredCardArt,
  type ArtLoadPriority,
} from './art-loader.ts';
import {
  getCardViewMode,
  subscribeCardViewMode,
  type CardViewMode,
} from './preferences.ts';

export type CardFaceDensity = 'tile' | 'hand' | 'inspect';

export interface CardFaceModel {
  readonly cardName: string;
  readonly scryfallId?: string;
  readonly face?: 'front' | 'back';
  readonly preferredSet?: string;
  readonly manaCost?: string;
  readonly colors?: readonly ManaColor[];
  readonly typeLine?: string;
  readonly oracleText?: string;
  readonly power?: string | number | null;
  readonly toughness?: string | number | null;
  readonly keywords?: readonly string[];
  readonly hidden?: boolean;
}

export interface CardFaceHandle {
  update(nextModel: CardFaceModel, nextDensity?: CardFaceDensity): void;
  dispose(): void;
}

type VectorFaceModule = typeof import('./vector-face.ts');
type VectorFaceInstance = ReturnType<VectorFaceModule['createVectorFace']>;

let vectorModulePromise: Promise<VectorFaceModule> | null = null;
let baseStylesInjected = false;

function loadVectorFaceModule(): Promise<VectorFaceModule> {
  if (!vectorModulePromise) {
    vectorModulePromise = import('./vector-face.ts');
  }
  return vectorModulePromise;
}

function ensureCardFaceBaseStyles(): void {
  if (baseStylesInjected || typeof document === 'undefined') return;
  if (document.getElementById('sh-card-face-base-styles')) {
    baseStylesInjected = true;
    return;
  }
  baseStylesInjected = true;
  const style = document.createElement('style');
  style.id = 'sh-card-face-base-styles';
  style.textContent = `
.sh-cface-root {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}
.sh-cface-root.is-inspect-vector {
  pointer-events: auto;
}
.sh-cface-scan,
.sh-cface-back {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  -webkit-user-drag: none;
  border-radius: inherit;
}
`;
  document.head.appendChild(style);
}

function isDragActiveOnHost(host: HTMLElement): boolean {
  return Boolean(host.closest('.sh-is-dragging, .sh-drag-ghost, [data-drag-ghost="true"]'));
}

function escapeAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Mounts a live-updating unified card face inside `host` without altering `host`'s
 * attributes, classes, dimensions, focusability, or pointer/click handlers.
 */
export function mountCardFace(
  host: HTMLElement,
  initialModel: CardFaceModel,
  initialDensity: CardFaceDensity = 'tile',
): CardFaceHandle {
  ensureCardFaceBaseStyles();

  let model = initialModel;
  let density = initialDensity;
  let disposed = false;
  let renderSeq = 0;
  let deferredSwapListener: (() => void) | null = null;

  let classicArtHandle: AcquiredCardArt | null = null;
  let classicImg: HTMLImageElement | null = null;
  let vectorInstance: VectorFaceInstance | null = null;
  let activeRenderedMode: CardViewMode | 'hidden' | null = null;

  // Reuse or create our single interior wrapper so host children outside `.sh-cface-root`
  // (like battlefield damage badges, counters, or Aura strips) stay completely untouched!
  let root = host.querySelector<HTMLElement>(':scope > .sh-cface-root');
  if (!root) {
    root = document.createElement('div');
    root.className = 'sh-cface-root';
    host.prepend(root);
  }

  const releaseClassicArt = (): void => {
    if (classicArtHandle) {
      classicArtHandle.release();
      classicArtHandle = null;
    }
  };

  const teardownVector = (): void => {
    if (vectorInstance) {
      vectorInstance.dispose();
      vectorInstance = null;
    }
  };

  const teardownClassic = (): void => {
    releaseClassicArt();
    if (classicImg) {
      classicImg.onload = null;
      classicImg.onerror = null;
      classicImg.removeAttribute('src');
      classicImg.remove();
      classicImg = null;
    }
  };

  const clearDeferredSwap = (): void => {
    if (deferredSwapListener) {
      deferredSwapListener();
      deferredSwapListener = null;
    }
  };

  const renderHidden = (): void => {
    teardownVector();
    teardownClassic();
    activeRenderedMode = 'hidden';
    root!.classList.remove('is-inspect-vector');
    root!.dataset.cardRenderMode = 'hidden';

    const backImg = document.createElement('img');
    backImg.className = 'sh-cface-back';
    backImg.alt = 'Face-down card';
    backImg.draggable = false;
    backImg.decoding = 'async';
    backImg.onerror = () => {
      const fb = getClassicCardBackFallbackSvg();
      if (backImg.src !== fb) backImg.src = fb;
    };
    backImg.src = getClassicCardBackSvg();
    root!.replaceChildren(backImg);
  };

  const renderClassic = (seq: number): void => {
    teardownVector();
    root!.classList.remove('is-inspect-vector');
    root!.dataset.cardRenderMode = 'classic';

    if (activeRenderedMode !== 'classic' || !classicImg || !classicImg.isConnected) {
      teardownClassic();
      classicImg = document.createElement('img');
      classicImg.className = 'sh-cface-scan';
      classicImg.draggable = false;
      classicImg.decoding = 'sync';
      root!.replaceChildren(classicImg);
      activeRenderedMode = 'classic';
    }

    const img = classicImg;
    img.alt = model.cardName || 'Magic card';
    img.removeAttribute('srcset');

    const placeholder = () => getInstantSvgPlaceholder(
      { ...model, oracleText: model.oracleText ?? cardArtLoader.getOracleText(model.cardName) },
      cardArtLoader.getEntry(model.cardName),
    );
    img.onerror = () => {
      const instantSvg = placeholder();
      if (img.src !== instantSvg) img.src = instantSvg;
      img.dataset.artState = 'fallback';
    };

    const plan = cardArtLoader.planFaceArt(model, 'classic');
    if (plan && classicArtHandle && classicArtHandle.key === plan.key) {
      if (img.src !== classicArtHandle.url) img.src = classicArtHandle.url;
      img.dataset.artState = 'loaded';
      return;
    }

    releaseClassicArt();
    classicArtHandle = plan && cardArtLoader.acquireCachedArt(plan);
    if (classicArtHandle) {
      img.src = classicArtHandle.url;
      img.dataset.artState = 'loaded';
      return;
    }
    img.src = placeholder();
    img.dataset.artState = 'loading';

    const priority: ArtLoadPriority = density === 'inspect' ? 0 : 1;
    void cardArtLoader.acquireCardArt(model, priority).then((acquired) => {
      if (disposed || seq !== renderSeq || getCardViewMode() !== 'classic') {
        acquired?.release();
        return;
      }
      if (!acquired || acquired.variant !== 'normal') {
        acquired?.release();
        img.src = placeholder();
        img.dataset.artState = 'fallback';
        return;
      }
      releaseClassicArt();
      classicArtHandle = acquired;
      img.src = acquired.url;
      img.dataset.artState = 'loaded';
    });
  };

  const renderVector = (seq: number): void => {
    teardownClassic();
    root!.dataset.cardRenderMode = 'vector';
    root!.classList.toggle('is-inspect-vector', density === 'inspect');

    if (activeRenderedMode === 'vector' && vectorInstance) {
      vectorInstance.update(model, density);
      return;
    }

    // Show neutral local backing immediately while the lazy vector chunk loads (<10ms cached)
    activeRenderedMode = 'vector';
    void loadVectorFaceModule().then((mod) => {
      if (disposed || seq !== renderSeq || getCardViewMode() !== 'vector') return;
      if (vectorInstance) {
        vectorInstance.update(model, density);
      } else {
        vectorInstance = mod.createVectorFace(root!, model, density);
      }
    });
  };

  const renderNow = (): void => {
    if (disposed) return;
    clearDeferredSwap();
    const seq = ++renderSeq;

    if (model.hidden) {
      renderHidden();
      return;
    }

    const mode = getCardViewMode();
    if (mode === 'vector') {
      renderVector(seq);
    } else {
      renderClassic(seq);
    }
  };

  const unsubscribe = subscribeCardViewMode(() => {
    if (disposed) return;
    // If the user is actively dragging this card, `art-loader.ts` has already halted
    // disallowed network I/O; defer the DOM replacement until pointerup/cancel!
    if (isDragActiveOnHost(host) && typeof window !== 'undefined') {
      clearDeferredSwap();
      const onFinish = (): void => {
        clearDeferredSwap();
        renderNow();
      };
      window.addEventListener('pointerup', onFinish, { once: true });
      window.addEventListener('pointercancel', onFinish, { once: true });
      deferredSwapListener = () => {
        window.removeEventListener('pointerup', onFinish);
        window.removeEventListener('pointercancel', onFinish);
      };
      return;
    }
    renderNow();
  });

  renderNow();

  return {
    update: (nextModel, nextDensity) => {
      if (disposed) return;
      model = nextModel;
      if (nextDensity !== undefined) density = nextDensity;
      renderNow();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      renderSeq += 1;
      clearDeferredSwap();
      unsubscribe();
      teardownVector();
      teardownClassic();
      root?.remove();
    },
  };
}

/**
 * Generates lightweight placeholder host markup for HTML-template screens
 * (Town Market, Deck Builder, Dungeon Vault, Overworld Ante dialog, Duel modals).
 * Bind all mounted placeholders with `bindCardFacePlaceholders(root)`.
 */
export function renderCardFacePlaceholderHtml(
  model: Pick<CardFaceModel, 'cardName' | 'scryfallId' | 'hidden'>,
  density: CardFaceDensity = 'tile',
  extraClass = '',
): string {
  const cls = extraClass ? `sh-cface-host ${extraClass}` : 'sh-cface-host';
  if (model.hidden) {
    return `<div class="${cls}" data-card-face-hidden="true" data-card-density="${density}"></div>`;
  }
  const idAttr = model.scryfallId ? ` data-card-scryfall-id="${escapeAttr(model.scryfallId)}"` : '';
  return `<div class="${cls}" data-card-face="${escapeAttr(model.cardName)}"${idAttr} data-card-density="${density}"></div>`;
}

/**
 * Binds every `[data-card-face]` or `[data-card-face-hidden="true"]` host inside `root`,
 * optionally resolving full `CardFaceModel` details from a caller-provided lookup or
 * `cardArtLoader`'s manifest index. Returns a single `dispose()` cleaning up all handles.
 */
export function bindCardFacePlaceholders(
  root: ParentNode,
  resolveModel?: (cardName: string, el: HTMLElement) => CardFaceModel | null | undefined,
  options: { readonly lazyObserve?: boolean; readonly scrollRoot?: Element | null } = {},
): () => void {
  const handles: CardFaceHandle[] = [];
  const hosts = Array.from(
    root.querySelectorAll<HTMLElement>('[data-card-face], [data-card-face-hidden="true"]'),
  );

  const mountOne = (el: HTMLElement): void => {
    if (el.dataset.cardFaceMounted === '1') return;
    el.dataset.cardFaceMounted = '1';

    const rawDensity = el.dataset.cardDensity;
    const density: CardFaceDensity =
      rawDensity === 'inspect' || rawDensity === 'hand' ? rawDensity : 'tile';

    if (el.dataset.cardFaceHidden === 'true') {
      handles.push(mountCardFace(el, { cardName: '', hidden: true }, density));
      return;
    }

    const cardName = el.dataset.cardFace ?? '';
    const custom = resolveModel?.(cardName, el);
    const entry = cardArtLoader.getEntry(cardName);
    const model: CardFaceModel = custom ?? {
      cardName,
      scryfallId: el.dataset.cardScryfallId || entry?.scryfallId,
      preferredSet: entry?.preferredSet,
      manaCost: entry?.manaCost,
      colors: entry?.colors,
      typeLine: entry?.typeLine,
      power: entry?.power ?? null,
      toughness: entry?.toughness ?? null,
      keywords: entry?.keywords,
    };

    handles.push(mountCardFace(el, model, density));
  };

  let observerHandle: { disconnect: () => void } | null = null;
  if (options.lazyObserve && hosts.length > 0) {
    const obs = cardArtLoader.observeVisibleCards(options.scrollRoot ?? null, (el) => {
      if (el instanceof HTMLElement) mountOne(el);
    });
    observerHandle = obs;
    for (const host of hosts) obs.observe(host);
  } else {
    for (const host of hosts) mountOne(host);
  }

  return () => {
    observerHandle?.disconnect();
    for (const h of handles) h.dispose();
    handles.length = 0;
  };
}
