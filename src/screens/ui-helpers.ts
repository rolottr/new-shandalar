/**
 * New Shandalar — Authentic 1997 MicroProse UI & Sprite Helpers (`src/screens/ui-helpers.ts`).
 *
 * Uses ONLY real extracted 1997 MicroProse Shandalar assets (`public/assets/shandalar1997/*`)
 * and routes ALL card surfaces through the shared `src/cards` dual-mode renderer
 * (`Classic Full Card` default + live `Vector Frame (Cut Art)` option).
 * Zero AI art, zero emojis, zero speculative card scans.
 */

import { castUrl } from '../cast/atlas.ts';
import './card-hosts.css';
import stones from './interface/stones.webp';
import spells from './interface/spells.webp';
import temple from './interface/temple.webp';
import {
  BASIC_LAND_NAMES,
  RESTRICTED_POWER_CARDS,
  shandalar1997SpriteUrl,
  type CampaignState,
  type ManaColor,
  type Pack0CardEntry,
} from '../contracts/index.ts';
import { getCardSellPrice } from '../content/shops.ts';
import {
  bindCardFacePlaceholders,
  cardArtLoader,
  getCardViewMode,
  mountCardFace,
  renderCardFacePlaceholderHtml,
  renderManaCostPipsHtml,
  type CardFaceDensity,
  type CardFaceHandle,
  type CardFaceModel,
} from '../cards/index.ts';

export {
  bindCardFacePlaceholders,
  cardArtLoader,
  mountCardFace,
  renderCardFacePlaceholderHtml,
  type CardFaceDensity,
  type CardFaceHandle,
  type CardFaceModel,
};

export interface ScreenHandle {
  destroy(): void;
  refresh(): void;
}

export const ALL_MANA_COLORS: readonly ManaColor[] = ['W', 'U', 'B', 'R', 'G'];

export const COLOR_LABELS: Readonly<Record<ManaColor, string>> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
};

/** Classic 1997 16faces.png frame index for each starting wizard color */
export const WIZARD_FACE_INDEX_BY_COLOR: Readonly<Record<ManaColor, number>> = {
  W: 6,
  U: 2,
  B: 8,
  R: 0,
  G: 4,
};

/** Exact frame index inside sprites/amsprite.png (12x17 x 5) */
export const AMULET_FRAME_BY_COLOR: Readonly<Record<ManaColor, number>> = {
  W: 0,
  U: 1,
  B: 2,
  R: 3,
  G: 4,
};

export const COLOR_FRAME_HEX: Readonly<
  Record<ManaColor | 'artifact' | 'land', { border: string; trim: string; bg: string; ink: string }>
> = {
  W: { border: '#d8ceb2', trim: '#f2ead6', bg: '#efe8d5', ink: '#1d1810' },
  U: { border: '#2e649c', trim: '#78addc', bg: '#c9ddec', ink: '#101c28' },
  B: { border: '#3d3442', trim: '#82738c', bg: '#ccc6cf', ink: '#18141c' },
  R: { border: '#9c3a2a', trim: '#d67c68', bg: '#e8cfc7', ink: '#26120e' },
  G: { border: '#2c683d', trim: '#70ab7f', bg: '#cbe0ce', ink: '#102114' },
  artifact: { border: '#7b6c58', trim: '#b8a890', bg: '#dbd2c2', ink: '#1e1912' },
  land: { border: '#7a6345', trim: '#bba27b', bg: '#dfd3bc', ink: '#21180e' },
};

export const BASIC_LAND_BY_COLOR: Readonly<Record<ManaColor, string>> = {
  W: 'Plains',
  U: 'Island',
  B: 'Swamp',
  R: 'Mountain',
  G: 'Forest',
};

const registeredCardIndices = new WeakSet<ReadonlyMap<string, Pack0CardEntry>>();

/**
 * Registers an already-loaded Pack-0 `cardIndex` synchronously with the shared
 * `cardArtLoader` (zero extra network requests). If the player is in Vector mode,
 * also warms the lightweight display rules sidecar once.
 */
export function registerScreenCardIndex(cardIndex: ReadonlyMap<string, Pack0CardEntry>): void {
  if (!registeredCardIndices.has(cardIndex)) {
    registeredCardIndices.add(cardIndex);
    if (cardIndex.size > 0) {
      cardArtLoader.registerManifest(Array.from(cardIndex.values()));
    }
  }
  if (getCardViewMode() === 'vector') {
    void cardArtLoader.ensureDisplayRulesLoaded();
  }
}

/**
 * Builds a complete `CardFaceModel` for any screen card surface from `cardIndex`
 * (falling back to `cardArtLoader.getEntry(cardName)` if `card` was omitted).
 */
export function buildCardFaceModel(
  card: Pack0CardEntry | undefined,
  cardName: string,
): CardFaceModel {
  const entry = card ?? cardArtLoader.getEntry(cardName);
  return {
    cardName,
    scryfallId: entry?.scryfallId,
    preferredSet: entry?.preferredSet,
    manaCost: entry?.manaCost,
    colors: entry?.colors,
    typeLine: entry?.typeLine,
    power: entry?.power ?? null,
    toughness: entry?.toughness ?? null,
    keywords: entry?.keywords,
  };
}

export function escapeHtml(raw: string | number | null | undefined): string {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderManaCost(manaCost: string | undefined): string {
  if (!manaCost) return '';
  return renderManaCostPipsHtml(manaCost, { size: 'sm' });
}

export function renderColorPip(color: ManaColor, size: 'sm' | 'md' = 'md'): string {
  const sizeCls = size === 'sm' ? 's97-mana--sm' : '';
  return `<span class="s97-mana s97-mana--${color} ${sizeCls}" title="${COLOR_LABELS[color]}">${color}</span>`;
}

/**
 * Slices a crisp pixel-art frame from any uniform 1997 MicroProse sprite sheet
 * using CSS background-position & background-size (zero AI art, zero blur).
 */
export function renderSpriteSlice(options: {
  url: string;
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  frameIndex: number;
  displayW: number;
  displayH: number;
  title?: string;
  className?: string;
  smooth?: boolean;
}): string {
  const col = options.frameIndex % options.cols;
  const row = Math.floor(options.frameIndex / options.cols);
  const bgW = options.cols * options.displayW;
  const bgH = options.rows * options.displayH;
  const posX = -col * options.displayW;
  const posY = -row * options.displayH;
  const cls = `pixel-art s97-sprite-slice ${options.className ?? ''}`.trim();
  const titleAttr = options.title
    ? ` title="${escapeHtml(options.title)}" aria-label="${escapeHtml(options.title)}"`
    : '';
  return `<span class="${cls}" role="img"${titleAttr} style="width:${options.displayW}px;height:${options.displayH}px;background-image:url('${escapeHtml(options.url)}');background-size:${bgW}px ${bgH}px;background-position:${posX}px ${posY}px${options.smooth ? ';image-rendering:auto' : ''}"></span>`;
}

/** Authentic 1997 `16faces.png` portrait (137x169 native, cols=7, rows=2). */
export function render1997Portrait(
  frameIndex: number,
  displayW = 96,
  displayH = 118,
  title = 'Wizard Portrait',
  className = '',
): string {
  return renderSpriteSlice({
    url: castUrl('16faces'),
    smooth: true,
    cols: 7,
    rows: 2,
    cellW: 137,
    cellH: 169,
    frameIndex,
    displayW,
    displayH,
    title,
    className: `s97-face-portrait ${className}`.trim(),
  });
}

/** The painted strip keeps the original five amulet slots. */
export function render1997Amulet(color: ManaColor, scale = 1.4): string {
  const w = Math.round(12 * scale);
  const h = Math.round(17 * scale);
  return renderSpriteSlice({
    url: stones,
    className: 'interface-icon',
    cols: 5,
    rows: 1,
    cellW: 12,
    cellH: 17,
    frameIndex: AMULET_FRAME_BY_COLOR[color],
    displayW: w,
    displayH: h,
    title: `${COLOR_LABELS[color]} Amulet`,
  });
}

/** The guild uses the twelve world magic slots and the temple emblem. */
export function render1997WorldsIcon(
  frameIndex: number,
  displayW = 40,
  displayH = 42,
  title?: string,
  className = '',
): string {
  return renderSpriteSlice({
    url: frameIndex === 58 ? temple : spells,
    cols: frameIndex === 58 ? 1 : 12,
    rows: 1,
    cellW: 52,
    cellH: 54,
    frameIndex: frameIndex === 58 ? 0 : frameIndex,
    displayW,
    displayH,
    title,
    className: `interface-icon ${className}`,
  });
}

/**
 * Fallback handler for non-card scene images (`data-fallback-1` / `data-fallback-2`).
 * Card faces no longer use image probes here — they are mounted via `src/cards`.
 */
export function bindImageFallbacks(root: ParentNode): void {
  const imgs = root.querySelectorAll<HTMLImageElement>('img[data-fallback-1]');
  for (const img of imgs) {
    const advance = () => {
      const fb1 = img.dataset.fallback1;
      const fb2 = img.dataset.fallback2;
      if (fb1 && img.src !== fb1 && img.dataset.fbStep !== '1' && img.dataset.fbStep !== '2') {
        img.dataset.fbStep = '1';
        img.src = fb1;
      } else if (fb2 && img.dataset.fbStep !== '2') {
        img.dataset.fbStep = '2';
        img.src = fb2;
      }
    };
    img.addEventListener('error', advance);
    if (img.complete && img.naturalWidth === 0) {
      advance();
    }
  }
}

export function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function countCardInActiveDeck(state: CampaignState, cardName: string): number {
  const deck = state.decks[state.activeDeckIndex];
  if (!deck) return 0;
  return deck.cards.find((c) => c.cardName === cardName)?.count ?? 0;
}

export function getMaxCopiesForCard(state: CampaignState, cardName: string): number {
  if (BASIC_LAND_NAMES.includes(cardName)) return 99;
  if (RESTRICTED_POWER_CARDS.includes(cardName)) return 1;
  return state.worldMagics.includes('tome_of_enlightenment') ? 5 : 4;
}

export function estimateCardSellPrice(card: Pack0CardEntry | undefined, cardName: string): number {
  if (card) return getCardSellPrice(card);
  if (BASIC_LAND_NAMES.includes(cardName)) return 5;
  if (RESTRICTED_POWER_CARDS.includes(cardName)) return 900;
  return 15;
}

export function showScreenToast(
  host: HTMLElement,
  message: string,
  tone: 'info' | 'success' | 'warn' | 'error' = 'info',
): void {
  const existing = host.querySelector('.s97-toast');
  existing?.remove();

  const el = document.createElement('div');
  el.className = `s97-toast s97-toast--${tone}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  host.appendChild(el);

  window.setTimeout(() => {
    el.classList.add('s97-toast--leaving');
    window.setTimeout(() => el.remove(), 200);
  }, 2200);
}

const activeInspectorCloseByHost = new WeakMap<HTMLElement, () => void>();

/**
 * Classic 1997 Full-Frame / Vector-Frame Card Zoom Modal (used on mobile tap-to-zoom
 * and Dungeon Advantage / Vault inspector triggers).
 */
export function openCardInspector(
  host: HTMLElement,
  card: Pack0CardEntry | undefined,
  cardName: string,
  state?: CampaignState | null,
): () => void {
  activeInspectorCloseByHost.get(host)?.();
  host.querySelector('.s97-modal-backdrop--inspector')?.remove();

  const owned = state ? (state.collection[cardName] ?? 0) : 0;
  const inDeck = state ? countCardInActiveDeck(state, cardName) : 0;
  const isRestricted = RESTRICTED_POWER_CARDS.includes(cardName);
  const isBasic = BASIC_LAND_NAMES.includes(cardName);

  const backdrop = document.createElement('div');
  backdrop.className = 's97-modal-backdrop s97-modal-backdrop--inspector';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', `Card Zoom: ${cardName}`);

  backdrop.innerHTML = `
    <div class="s97-stone-window s97-inspector-window">
      <div class="s97-window-bar">
        <span class="font-display">${escapeHtml(cardName)}</span>
        <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="s97-inspector-close">Close</button>
      </div>
      <div class="s97-inspector-body">
        <div class="s97-inspector-card-host" id="s97-inspector-card-host"></div>
        <div class="s97-parchment s97-inspector-meta">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <strong>${escapeHtml(card?.typeLine ?? 'Card')}</strong>
            <span class="s97-mana-row">${renderManaCost(card?.manaCost)}</span>
          </div>
          ${
            card?.power != null && card?.toughness != null
              ? `<div class="tabular-nums">Power / Toughness: <strong>${escapeHtml(card.power)}/${escapeHtml(card.toughness)}</strong></div>`
              : ''
          }
          ${isRestricted ? '<div><strong>Restricted:</strong> Maximum 1 copy per deck.</div>' : ''}
          ${
            state
              ? `<div class="tabular-nums" style="border-top:1px solid #8a7248;padding-top:6px">
                  Owned: <strong>${isBasic ? 'Basic' : owned}</strong> &nbsp;|&nbsp; In Deck: <strong>${inDeck}</strong>
                </div>`
              : ''
          }
        </div>
      </div>
    </div>
  `;

  const faceHost = backdrop.querySelector<HTMLElement>('#s97-inspector-card-host');
  let faceHandle: CardFaceHandle | null = null;
  if (faceHost) {
    faceHandle = mountCardFace(faceHost, buildCardFaceModel(card, cardName), 'inspect');
  }

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKeyDown);
    faceHandle?.dispose();
    faceHandle = null;
    if (activeInspectorCloseByHost.get(host) === close) {
      activeInspectorCloseByHost.delete(host);
    }
    backdrop.remove();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelector('#s97-inspector-close')?.addEventListener('click', close);
  window.addEventListener('keydown', onKeyDown);

  activeInspectorCloseByHost.set(host, close);
  host.appendChild(backdrop);
  return close;
}
