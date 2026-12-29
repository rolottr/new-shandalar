/**
 * New Shandalar — Single Shared Card Art Loader & Cut-Art-Only Policy Enforcer.
 *
 * Design invariants:
 * - Single art-cache owner via Cache API (`sh-art:v3:<rev>`).
 * - Single CORS `fetch(url, { mode: 'cors', redirect: 'error', signal })` -> Blob ->
 *   validated JPEG/image -> Cache API -> `URL.createObjectURL` with LRU cap (24 decoded / 32 MB)
 *   and ref-counted handles so active cards & drag ghosts never get revoked mid-use.
 * - Transient error retry TTL (15s, plus 429/5xx backoff) instead of permanent `failedUrls`.
 * - Bounded 4-concurrent priority queue (`0` visible/zoom, `1` grid/hand, `2` speculative idle —
 *   skipped on hidden page / Save-Data / 2G / offline / pending foreground work).
 * - ABSOLUTE CUT-ART GUARANTEE:
 *     `variantForMode('vector') === 'art_crop'`
 *     `variantForMode('classic') === 'normal'`
 *   No public method accepts a variant override to bypass `'vector'` mode.
 *   Never cross-substitutes `normal` or `border_crop` into `'vector'` mode.
 *   Toggling Card View increments `epoch`, cancels queued & in-flight fetches from the
 *   previous mode immediately, ignores stale decodes, and rebinds all active faces.
 */

import {
  dataAssetUrl,
  scryfallArtCropUrl,
  scryfallBorderCropUrl,
  scryfallNormalUrl,
  shandalar1997DuelUrl,
  shandalar1997PlaymatForColor,
  type CardFallbackArtKey,
  type DuelArenaKey,
} from '../contracts/assets.ts';
import type { ManaColor } from '../contracts/duel-port.ts';
import {
  getCardViewMode,
  subscribeCardViewMode,
  type CardViewMode,
} from './preferences.ts';

export type CardArtVariant = 'art_crop' | 'normal' | 'border_crop';
export type AllowedArtVariant = 'art_crop' | 'normal';
export type ArtLoadPriority = 0 | 1 | 2;
export type CardFrameTone = 'W' | 'U' | 'B' | 'R' | 'G' | 'multi' | 'artifact' | 'land';

export interface CardManifestEntry {
  readonly name: string;
  readonly scryfallId: string;
  readonly oracleId?: string;
  readonly preferredSet?: string;
  readonly microproseCardId?: number | null;
  readonly manaCost: string;
  readonly manaValue: number;
  readonly colors: readonly ManaColor[];
  readonly typeLine: string;
  readonly power?: string | null;
  readonly toughness?: string | null;
  readonly keywords: readonly string[];
  readonly bucket?: string;
  readonly mechanicsTags?: readonly string[];
  readonly notes?: string;
  readonly oracleText?: string;
}

interface Pack0ManifestFile {
  readonly cards: readonly CardManifestEntry[];
}

interface Pack0DisplayFile {
  readonly v: number;
  readonly rev: string;
  readonly count: number;
  readonly rules: readonly string[];
}

export interface CardArtLookupHint {
  readonly cardName: string;
  readonly colors?: readonly ManaColor[];
  readonly typeLine?: string;
  readonly scryfallId?: string;
  readonly preferredSet?: string;
  readonly face?: 'front' | 'back';
  readonly manaCost?: string;
  readonly power?: string | number | null;
  readonly toughness?: string | number | null;
  readonly hidden?: boolean;
  readonly oracleText?: string;
}

export interface PlannedCardArt {
  readonly key: string;
  readonly url: string;
  readonly variant: AllowedArtVariant;
  readonly mode: CardViewMode;
  readonly epoch: number;
}

export interface AcquiredCardArt {
  readonly key: string;
  readonly url: string;
  readonly variant: AllowedArtVariant;
  readonly epoch: number;
  readonly release: () => void;
}

export interface DataUrlResolvers {
  readonly manifestUrl?: () => string;
  readonly displayUrl?: () => string;
  readonly cardsTxtUrl?: () => string;
}

const DEFAULT_PACK_REV = 'e58d9bf9';
const CACHE_NAME_PREFIX = 'sh-art:v3:';
const SCRYFALL_ORIGIN = 'https://cards.scryfall.io';
const MAX_CONCURRENT_VISIBLE = 4;
const MAX_CONCURRENT_CONSTRAINED = 2;
const MAX_SPECULATIVE_ACTIVE = 1;
const FETCH_TIMEOUT_MS = 7000;
const TRANSIENT_ERROR_TTL_MS = 15_000;
const BACKOFF_429_5XX_TTL_MS = 30_000;
const MAX_IDLE_DECODED_ENTRIES = 96;
const MAX_IDLE_DECODED_BYTES = 32 * 1024 * 1024;

export const EXPECTED_FALLBACK_KEYS: readonly CardFallbackArtKey[] = [
  'fallback-white-creature',
  'fallback-white-spell',
  'fallback-blue-creature',
  'fallback-blue-spell',
  'fallback-black-creature',
  'fallback-black-spell',
  'fallback-red-creature',
  'fallback-red-spell',
  'fallback-green-creature',
  'fallback-green-spell',
  'fallback-artifact',
  'fallback-land',
];

export const EXPECTED_ARENA_KEYS: readonly DuelArenaKey[] = [
  'arena-white',
  'arena-blue',
  'arena-black',
  'arena-red',
  'arena-green',
  'arena-arzakon',
];

export const EXPECTED_FALLBACK_ASSETS: readonly string[] = [shandalar1997DuelUrl('cardback')];
export const EXPECTED_ARENA_ASSETS: readonly string[] = [
  shandalar1997PlaymatForColor('W'),
  shandalar1997PlaymatForColor('U'),
  shandalar1997PlaymatForColor('B'),
  shandalar1997PlaymatForColor('R'),
  shandalar1997PlaymatForColor('G'),
  shandalar1997PlaymatForColor('arzakon'),
];

export const CLASSIC_FRAME_COLORS: Readonly<
  Record<
    CardFrameTone,
    {
      readonly outer: string;
      readonly frame: string;
      readonly inner: string;
      readonly box: string;
      readonly ink: string;
      readonly accent: string;
    }
  >
> = {
  W: { outer: '#f2eee4', frame: '#dfd4b6', inner: '#b3a37e', box: '#f3ebd8', ink: '#1d160d', accent: '#967b3e' },
  U: { outer: '#f2eee4', frame: '#2a5a96', inner: '#193b69', box: '#d8e6f5', ink: '#111b2a', accent: '#5697db' },
  B: { outer: '#f2eee4', frame: '#38303b', inner: '#1e1921', box: '#d6ceda', ink: '#18131b', accent: '#7c668a' },
  R: { outer: '#f2eee4', frame: '#9e3b28', inner: '#662216', box: '#f0d6cd', ink: '#26100b', accent: '#d96948' },
  G: { outer: '#f2eee4', frame: '#2c643c', inner: '#1a3f25', box: '#d8eadc', ink: '#102216', accent: '#58a86c' },
  multi: { outer: '#f2eee4', frame: '#b48f44', inner: '#6e531e', box: '#f1e4c4', ink: '#21180a', accent: '#e0bc66' },
  artifact: { outer: '#f2eee4', frame: '#8a7459', inner: '#574734', box: '#e3d8c8', ink: '#1f1810', accent: '#b89d7c' },
  land: { outer: '#f2eee4', frame: '#8a7554', inner: '#564730', box: '#e5d8c0', ink: '#1f170c', accent: '#ba9a63' },
};

const svgPlaceholderCache = new Map<string, string>();
let cachedCardBackSvg: string | null = null;

function normalizeKey(name: string): string {
  return name.trim().toLowerCase();
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function variantForMode(mode: CardViewMode): AllowedArtVariant {
  return mode === 'vector' ? 'art_crop' : 'normal';
}

export function buildScryfallUrl(scryfallId: string, variant: CardArtVariant): string {
  const clean = scryfallId.trim().toLowerCase();
  if (variant === 'normal') return scryfallNormalUrl(clean);
  if (variant === 'border_crop') return scryfallBorderCropUrl(clean);
  return scryfallArtCropUrl(clean);
}

export function isAllowedArtUrlForMode(url: string, mode: CardViewMode): boolean {
  const expectedVariant = variantForMode(mode);
  const expectedPrefix = `${SCRYFALL_ORIGIN}/${expectedVariant}/front/`;
  if (!url.startsWith(expectedPrefix)) return false;
  if (mode === 'vector' && (url.includes('/normal/') || url.includes('/border_crop/'))) {
    return false;
  }
  return true;
}

export function classifyCardTone(
  hint: Pick<CardArtLookupHint, 'cardName' | 'colors' | 'typeLine'>,
  entry?: Pick<CardManifestEntry, 'colors' | 'typeLine'>,
): CardFrameTone {
  const tl = (hint.typeLine ?? entry?.typeLine ?? '').toLowerCase();
  const colors = hint.colors?.length ? hint.colors : entry?.colors ?? [];
  if (tl.includes('land')) return 'land';
  if (colors.length > 1) return 'multi';
  if (colors.length === 1) return colors[0];
  if (tl.includes('artifact')) return 'artifact';
  const n = normalizeKey(hint.cardName || '');
  if (n === 'plains' || n === 'island' || n === 'swamp' || n === 'mountain' || n === 'forest') {
    return 'land';
  }
  return 'artifact';
}

export function getFallbackAssetPath(hint: CardArtLookupHint, entry?: CardManifestEntry): string {
  return getInstantSvgPlaceholder(hint, entry);
}

/**
 * Authentic 1997 MicroProse Shandalar Magic: The Gathering Deckmaster card back.
 */
export function getClassicCardBackSvg(): string {
  return shandalar1997DuelUrl('cardback');
}

export function getClassicCardBackFallbackSvg(): string {
  if (cachedCardBackSvg) return cachedCardBackSvg;
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 244 340" width="244" height="340">',
    '<rect width="244" height="340" rx="10" fill="#17110b"/>',
    '<rect x="8" y="8" width="228" height="324" rx="6" fill="#5e3e22" stroke="#8a6539" stroke-width="2"/>',
    '<rect x="16" y="16" width="212" height="308" rx="4" fill="#3c2614" stroke="#22140a" stroke-width="2"/>',
    '<ellipse cx="122" cy="170" rx="84" ry="126" fill="#233658" stroke="#c29b54" stroke-width="5"/>',
    '<ellipse cx="122" cy="170" rx="74" ry="114" fill="none" stroke="#6f552b" stroke-width="2"/>',
    '<ellipse cx="122" cy="170" rx="56" ry="86" fill="#1b2944" stroke="#9e7a3d" stroke-width="1.5"/>',
    '<circle cx="122" cy="118" r="9" fill="#efe4c6" stroke="#18120c" stroke-width="2"/>',
    '<circle cx="164" cy="148" r="9" fill="#4692d8" stroke="#18120c" stroke-width="2"/>',
    '<circle cx="148" cy="202" r="9" fill="#6b527a" stroke="#18120c" stroke-width="2"/>',
    '<circle cx="96" cy="202" r="9" fill="#d95738" stroke="#18120c" stroke-width="2"/>',
    '<circle cx="80" cy="148" r="9" fill="#3f9959" stroke="#18120c" stroke-width="2"/>',
    '<polygon points="122,140 144,170 122,200 100,170" fill="#c79e54" opacity="0.28"/>',
    '</svg>',
  ].join('');
  cachedCardBackSvg = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return cachedCardBackSvg;
}

function placeholderLines(text: string, width: number, limit: number): string[] {
  let remaining = text.trim().replace(/\s+/g, ' ');
  const lines: string[] = [];
  while (remaining.length > width && lines.length < limit - 1) {
    const breakAt = remaining.lastIndexOf(' ', width);
    const end = breakAt > 0 ? breakAt : width;
    lines.push(remaining.slice(0, end));
    remaining = remaining.slice(end).trimStart();
  }
  if (remaining) lines.push(remaining.length > width ? remaining.slice(0, width - 1) + '…' : remaining);
  return lines;
}

/**
 * Generates an authentic `5:7` classic 1997 bordered MTG card SVG placeholder.
 * Renders instantaneously on frame 0 (`naturalWidth = 244 > 0`) while Scryfall
 * `normal` loads in Classic mode, and serves as a readable offline fallback.
 */
export function getInstantSvgPlaceholder(
  hint: CardArtLookupHint,
  entry?: CardManifestEntry,
): string {
  if (hint.hidden) return getClassicCardBackSvg();
  const rules = hint.oracleText ?? entry?.oracleText ?? '';
  const tone = classifyCardTone(hint, entry);
  const name = hint.cardName.trim() || entry?.name || 'Card';
  const manaCost = (hint.manaCost ?? entry?.manaCost ?? '').replace(/[{}]/g, '');
  const typeLine = hint.typeLine || entry?.typeLine || '';
  const power = hint.power ?? entry?.power ?? null;
  const toughness = hint.toughness ?? entry?.toughness ?? null;
  const cacheKey = `${tone}|${name}|${manaCost}|${typeLine}|${power ?? ''}/${toughness ?? ''}|${rules}`;

  const existing = svgPlaceholderCache.get(cacheKey);
  if (existing) return existing;

  const p = CLASSIC_FRAME_COLORS[tone] ?? CLASSIC_FRAME_COLORS.artifact;
  const titleText = escapeXml(placeholderLines(name, manaCost ? 18 : 24, 1)[0]);
  const nameLines = placeholderLines(name, 12, 4);
  const manaText = escapeXml(manaCost.slice(0, 7));
  const typeText = escapeXml(typeLine.length > 30 ? `${typeLine.slice(0, 28)}..` : typeLine);
  const ptText =
    power !== null && toughness !== null ? escapeXml(`${power}/${toughness}`) : '';

  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 244 340" width="244" height="340">',
    `<rect width="244" height="340" rx="9" fill="#17130f"/>`,
    `<rect x="7" y="7" width="230" height="326" rx="5" fill="${p.outer}"/>`,
    `<rect x="13" y="13" width="218" height="314" rx="3" fill="${p.frame}" stroke="#1c1610" stroke-width="1.5"/>`,
    `<rect x="20" y="20" width="204" height="22" fill="${p.box}" stroke="${p.inner}" stroke-width="1.5"/>`,
    `<text x="26" y="35" font-family="Georgia,serif" font-weight="700" font-size="12" fill="${p.ink}">${titleText}</text>`,
    manaText
      ? `<text x="218" y="35" text-anchor="end" font-family="sans-serif" font-weight="700" font-size="11" fill="${p.ink}">${manaText}</text>`
      : '',
    `<rect x="22" y="47" width="200" height="142" fill="${p.inner}" stroke="#1c1610" stroke-width="2"/>`,
    `<rect x="28" y="53" width="188" height="130" fill="#17130f" fill-opacity="0.68" stroke="${p.accent}"/>`,
    ...nameLines.map((line, i) =>
      `<text x="122" y="${126 + 26 * (i - (nameLines.length - 1) / 2)}" text-anchor="middle" font-family="Georgia,serif" font-size="23" font-weight="bold" fill="#fff1d2">${escapeXml(line)}</text>`,
    ),
    `<rect x="20" y="194" width="204" height="20" fill="${p.box}" stroke="${p.inner}" stroke-width="1.5"/>`,
    `<text x="26" y="208" font-family="Georgia,serif" font-size="10.5" fill="${p.ink}">${typeText}</text>`,
    `<rect x="20" y="219" width="204" height="96" fill="${p.box}" stroke="${p.inner}" stroke-width="1.5"/>`,
    ...placeholderLines(rules, 26, ptText ? 4 : 5).map((line, i) =>
      `<text x="26" y="${237 + 16 * i}" font-family="Georgia,serif" font-size="13" fill="${p.ink}">${escapeXml(line)}</text>`,
    ),
    ptText
      ? `<rect x="172" y="294" width="48" height="22" fill="${p.box}" stroke="#1c1610" stroke-width="1.8"/><text x="196" y="309" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="13" fill="${p.ink}">${ptText}</text>`
      : '',
    '</svg>',
  ].join('');

  const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  svgPlaceholderCache.set(cacheKey, dataUri);
  return dataUri;
}

interface NetworkInformationLike {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

function getNetworkInfo(): NetworkInformationLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
}

function isConstrainedNetwork(): boolean {
  const conn = getNetworkInfo();
  if (!conn) return false;
  if (conn.saveData) return true;
  const eff = (conn.effectiveType ?? '').toLowerCase();
  return eff === 'slow-2g' || eff === '2g';
}

function canRunSpeculativeWork(): boolean {
  if (typeof document !== 'undefined' && document.hidden) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (isConstrainedNetwork()) return false;
  return true;
}

interface DecodedEntry {
  readonly key: string;
  readonly url: string;
  readonly variant: AllowedArtVariant;
  readonly objectUrl: string;
  readonly byteSize: number;
  refCount: number;
  lastUsed: number;
  revoked: boolean;
}

interface QueuedWaiter {
  readonly resolve: (entry: DecodedEntry | null) => void;
  readonly reserveRef: boolean;
}

interface QueuedArtTask {
  readonly key: string;
  readonly url: string;
  readonly mode: CardViewMode;
  readonly variant: AllowedArtVariant;
  readonly epoch: number;
  priority: ArtLoadPriority;
  readonly waiters: QueuedWaiter[];
}

interface ActiveFetchRecord {
  readonly key: string;
  readonly epoch: number;
  readonly priority: ArtLoadPriority;
  readonly controller: AbortController;
}

interface BoundImageState {
  readonly hint: CardArtLookupHint;
  readonly priority: ArtLoadPriority;
  release?: () => void;
}

export class CardArtLoader {
  private readonly entriesByName = new Map<string, CardManifestEntry>();
  private readonly orderedManifestNames: string[] = [];
  private readonly oracleByName = new Map<string, string>();

  // LRU decoded blob/objectURL cache keyed by `rev/scryfallId/face/variant`
  private readonly decodedCache = new Map<string, DecodedEntry>();
  private lruClock = 0;

  // Transient failure backoff (key -> retry-after epoch ms)
  private readonly retryAfterByKey = new Map<string, number>();

  // Priority queue + in-flight deduplication
  private readonly queuedByKey = new Map<string, QueuedArtTask>();
  private readonly activeTasksByKey = new Map<string, QueuedArtTask>();
  private readonly activeFetches = new Map<string, ActiveFetchRecord>();
  private activeForegroundCount = 0;
  private activeSpeculativeCount = 0;

  // Bound <img> tracking so legacy bindCardImage callers also rebind cleanly on mode toggle
  private readonly boundImages = new WeakMap<HTMLImageElement, BoundImageState>();
  private readonly activeBoundImageSet = new Set<HTMLImageElement>();

  private epoch = 1;
  private packRevision = DEFAULT_PACK_REV;
  private dataResolvers: DataUrlResolvers = {};

  private manifestLoadPromise: Promise<void> | null = null;
  private displayRulesLoadPromise: Promise<void> | null = null;
  private oldCacheCleaned = false;

  constructor() {
    subscribeCardViewMode(() => {
      this.onCardViewModeChanged();
    });
  }

  getEpoch(): number {
    return this.epoch;
  }

  getPackRevision(): string {
    return this.packRevision;
  }

  setPackRevision(rev: string): void {
    const clean = rev.trim();
    if (!clean || clean === this.packRevision) return;
    this.packRevision = clean;
  }

  setDataUrlResolvers(resolvers: DataUrlResolvers): void {
    this.dataResolvers = { ...this.dataResolvers, ...resolvers };
  }

  private getCacheName(): string {
    return `${CACHE_NAME_PREFIX}${this.packRevision}`;
  }

  private onCardViewModeChanged(): void {
    this.epoch += 1;

    // Abort every in-flight fetch from the previous mode immediately
    for (const active of this.activeFetches.values()) {
      try {
        active.controller.abort();
      } catch {
        // Ignore abort errors
      }
    }
    this.activeFetches.clear();

    // Cancel all queued tasks from the previous mode
    for (const task of this.queuedByKey.values()) {
      for (const waiter of task.waiters) waiter.resolve(null);
    }
    this.queuedByKey.clear();
    this.activeTasksByKey.clear();

    // Rebind any legacy <img> elements currently mounted in the DOM
    for (const img of Array.from(this.activeBoundImageSet)) {
      if (!img.isConnected) {
        const prev = this.boundImages.get(img);
        prev?.release?.();
        this.activeBoundImageSet.delete(img);
        continue;
      }
      const state = this.boundImages.get(img);
      if (!state) continue;
      state.release?.();
      state.release = undefined;
      // Clear old src/srcset immediately before rebinding to prevent cross-mode bleed
      img.removeAttribute('srcset');
      this.bindCardImage(img, state.hint, undefined, state.priority);
    }
  }

  registerManifest(entries: readonly CardManifestEntry[]): void {
    this.orderedManifestNames.length = 0;
    for (const entry of entries) {
      const key = normalizeKey(entry.name);
      this.entriesByName.set(key, entry);
      this.orderedManifestNames.push(key);
      if (entry.oracleText !== undefined) {
        this.oracleByName.set(key, entry.oracleText);
      }
    }
  }

  /**
   * Registers Oracle rules text directly (e.g. from the Duel Worker or preloaded JSON)
   * so no extra network fetch of `pack0-display.json` or `pack0_cards.txt` is needed.
   */
  registerOracleTexts(mapOrRawTxt: ReadonlyMap<string, string> | Readonly<Record<string, string>> | string): void {
    if (typeof mapOrRawTxt === 'string') {
      this.parsePack0CardsOracle(mapOrRawTxt);
      return;
    }
    if (mapOrRawTxt instanceof Map) {
      for (const [name, text] of mapOrRawTxt.entries()) {
        this.oracleByName.set(normalizeKey(name), text);
      }
      return;
    }
    for (const [name, text] of Object.entries(mapOrRawTxt)) {
      this.oracleByName.set(normalizeKey(name), text);
    }
  }

  /**
   * Loads `pack0.manifest.json` ONCE (does NOT fetch `pack0_cards.txt`!).
   */
  ensureManifestLoaded(): Promise<void> {
    if (this.entriesByName.size > 0) return Promise.resolve();
    if (!this.manifestLoadPromise) {
      this.manifestLoadPromise = this.fetchManifestInternal();
    }
    return this.manifestLoadPromise;
  }

  /**
   * Lazily loads the compact `pack0-display.json` (~51 KB raw / ~8.9 KB br) rules sidecar
   * indexed in exact manifest order. Only called when rules text is actually displayed
   * (Vector Frame or Card Inspector).
   */
  ensureDisplayRulesLoaded(): Promise<void> {
    if (this.oracleByName.size >= 400) return Promise.resolve();
    if (!this.displayRulesLoadPromise) {
      this.displayRulesLoadPromise = this.fetchDisplayRulesInternal();
    }
    return this.displayRulesLoadPromise;
  }

  private async fetchManifestInternal(): Promise<void> {
    if (this.entriesByName.size > 0) return;
    try {
      const url = this.dataResolvers.manifestUrl?.() ?? dataAssetUrl('pack0.manifest.json');
      const res = await fetch(url);
      if (!res.ok) return;
      const data = (await res.json()) as Pack0ManifestFile;
      if (Array.isArray(data?.cards)) {
        this.registerManifest(data.cards);
      }
    } catch {
      // Offline — SVG / local frame backing still renders cleanly.
    }
  }

  private async fetchDisplayRulesInternal(): Promise<void> {
    try {
      await this.ensureManifestLoaded();
      const base =
        typeof import.meta !== 'undefined' &&
        import.meta.env &&
        typeof import.meta.env.BASE_URL === 'string'
          ? import.meta.env.BASE_URL
          : '/';
      const normalizedBase = base.endsWith('/') ? base : `${base}/`;
      const url = this.dataResolvers.displayUrl?.() ?? `${normalizedBase}data/pack0-display.json`;
      const res = await fetch(url);
      if (!res.ok) return;
      const payload = (await res.json()) as Pack0DisplayFile;
      if (!payload || !Array.isArray(payload.rules)) return;
      if (payload.rev) {
        this.setPackRevision(payload.rev);
      }
      const limit = Math.min(payload.rules.length, this.orderedManifestNames.length);
      for (let i = 0; i < limit; i += 1) {
        const key = this.orderedManifestNames[i];
        const text = payload.rules[i];
        if (key !== undefined && typeof text === 'string') {
          this.oracleByName.set(key, text);
        }
      }
    } catch {
      // Optional sidecar — cards remain readable without crashing.
    }
  }

  private parsePack0CardsOracle(raw: string): void {
    const headerRe = /^@@@@\s+(card|token)\b[^\r\n]*$/gm;
    const markers: Array<{ kind: string; start: number; headerIndex: number }> = [];
    let match: RegExpExecArray | null;
    while ((match = headerRe.exec(raw)) !== null) {
      markers.push({
        kind: match[1] ?? '',
        start: match.index + match[0].length,
        headerIndex: match.index,
      });
    }
    for (let i = 0; i < markers.length; i += 1) {
      const m = markers[i]!;
      if (m.kind !== 'card') continue;
      const end = i + 1 < markers.length ? markers[i + 1]!.headerIndex : raw.length;
      const block = raw.slice(m.start, end);
      let name = '';
      const oracleLines: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('Name:')) {
          name = line.slice(5).trim();
        } else if (line.startsWith('Oracle:')) {
          const text = line.slice(7).trim().replace(/\\n/g, '\n');
          if (text) oracleLines.push(text);
        }
      }
      if (name) {
        this.oracleByName.set(normalizeKey(name), oracleLines.join('\n'));
      }
    }
  }

  getEntry(cardName: string): CardManifestEntry | undefined {
    return this.entriesByName.get(normalizeKey(cardName));
  }

  getOracleText(cardName: string): string | undefined {
    const key = normalizeKey(cardName);
    const hit = this.oracleByName.get(key);
    if (hit !== undefined) return hit;
    return this.entriesByName.get(key)?.oracleText;
  }

  hasOracleTextLoaded(cardName: string): boolean {
    return this.oracleByName.has(normalizeKey(cardName));
  }

  /**
   * Plans the exact allowed Scryfall request for a card under the current mode & epoch.
   * Returns `null` for hidden/face-down cards or cards without a `scryfallId`.
   */
  planFaceArt(
    hint: Pick<CardArtLookupHint, 'cardName' | 'scryfallId' | 'face' | 'hidden'>,
    mode: CardViewMode = getCardViewMode(),
    epoch: number = this.epoch,
  ): PlannedCardArt | null {
    if (hint.hidden) return null;
    const entry = this.getEntry(hint.cardName);
    const scryfallId = (hint.scryfallId ?? entry?.scryfallId ?? '').trim().toLowerCase();
    if (!scryfallId) return null;
    const face = hint.face ?? 'front';
    const variant = variantForMode(mode);
    const url = buildScryfallUrl(scryfallId, variant);
    if (!isAllowedArtUrlForMode(url, mode)) return null;
    return {
      key: `${this.packRevision}/${scryfallId}/${face}/${variant}`,
      url,
      variant,
      mode,
      epoch,
    };
  }

  acquireCachedArt(plan: PlannedCardArt): AcquiredCardArt | null {
    if (this.epoch !== plan.epoch || getCardViewMode() !== plan.mode) return null;
    const cached = this.decodedCache.get(plan.key);
    if (!cached || cached.revoked || cached.variant !== plan.variant) return null;
    cached.refCount += 1;
    cached.lastUsed = ++this.lruClock;
    return this.wrapHandle(cached, plan.epoch);
  }

  /**
   * Acquires a ref-counted decoded object URL for the active `CardViewMode`.
   * Guarantees zero cross-variant substitution and zero `/normal/` requests in `'vector'` mode.
   */
  async acquireCardArt(
    hint: CardArtLookupHint,
    priority: ArtLoadPriority = 1,
  ): Promise<AcquiredCardArt | null> {
    if (hint.hidden) return null;
    const startEpoch = this.epoch;
    const mode = getCardViewMode();

    await this.ensureManifestLoaded();
    if (this.epoch !== startEpoch || getCardViewMode() !== mode) return null;

    const plan = this.planFaceArt(hint, mode, startEpoch);
    if (!plan) return null;

    const cached = this.acquireCachedArt(plan);
    if (cached) return cached;

    // `reserveRef: true` atomically increments `entry.refCount` inside `pumpQueue`
    // BEFORE `evictLruIfNeeded()` runs, preventing premature `blob:` URL revocation.
    const loaded = await this.enqueueLoad(plan, priority, true);
    if (!loaded) return null;
    const handle = this.wrapHandle(loaded, startEpoch);
    if (
      loaded.revoked ||
      this.epoch !== startEpoch ||
      getCardViewMode() !== mode ||
      loaded.variant !== plan.variant
    ) {
      handle.release();
      return null;
    }

    loaded.lastUsed = ++this.lruClock;
    return handle;
  }

  private wrapHandle(entry: DecodedEntry, epoch: number): AcquiredCardArt {
    let released = false;
    return {
      key: entry.key,
      url: entry.objectUrl,
      variant: entry.variant,
      epoch,
      release: () => {
        if (released) return;
        released = true;
        entry.refCount = Math.max(0, entry.refCount - 1);
        entry.lastUsed = ++this.lruClock;
        this.evictLruIfNeeded();
      },
    };
  }

  /**
   * Backward-compatible `<img>` binder.
   * NOTE: `_ignoredVariant` is intentionally ignored — variant is ALWAYS strictly derived
   * from `getCardViewMode()` (`art_crop` in `'vector'`, `normal` in `'classic'`).
   */
  bindCardImage(
    img: HTMLImageElement,
    hint: CardArtLookupHint,
    _ignoredVariant?: CardArtVariant,
    priority: ArtLoadPriority = 1,
  ): void {
    img.draggable = false;
    img.decoding = 'async';
    img.removeAttribute('srcset');

    const prevState = this.boundImages.get(img);
    if (prevState?.release) {
      prevState.release();
      prevState.release = undefined;
    }

    if (hint.hidden) {
      const back = getClassicCardBackSvg();
      img.dataset.artToken = 'hidden';
      img.dataset.artState = 'loaded';
      img.onerror = () => {
        const fb = getClassicCardBackFallbackSvg();
        if (img.src !== fb) img.src = fb;
      };
      if (img.src !== back) img.src = back;
      return;
    }

    const mode = getCardViewMode();
    const variant = variantForMode(mode);
    const epoch = this.epoch;
    const normName = normalizeKey(hint.cardName);
    const token = `${epoch}:${variant}:${normName}`;
    img.dataset.artToken = token;

    const boundState: BoundImageState = { hint, priority };
    this.boundImages.set(img, boundState);
    this.activeBoundImageSet.add(img);

    const entry = this.getEntry(hint.cardName);
    const plan = this.planFaceArt(hint, mode, epoch);
    const cached = plan && this.acquireCachedArt(plan);
    if (cached) {
      boundState.release = cached.release;
      if (img.src !== cached.url) img.src = cached.url;
      img.dataset.artState = 'loaded';
      return;
    }

    const instantSvg = mode === 'classic' ? getInstantSvgPlaceholder(hint, entry) : '';
    img.onerror = () => {
      if (mode === 'classic' && instantSvg && img.src !== instantSvg) {
        img.src = instantSvg;
      }
      img.dataset.artState = 'fallback';
    };

    if (mode === 'classic' && instantSvg) {
      img.src = instantSvg;
    } else if (mode === 'vector') {
      img.removeAttribute('src');
    }
    img.dataset.artState = 'loading';

    void this.acquireCardArt(hint, priority).then((acquired) => {
      if (!acquired) {
        if (img.dataset.artToken === token) {
          if (mode === 'classic') {
            img.src = getInstantSvgPlaceholder(hint, this.getEntry(hint.cardName));
          }
          img.dataset.artState = 'fallback';
        }
        return;
      }
      if (img.dataset.artToken !== token || !img.isConnected) {
        acquired.release();
        return;
      }
      boundState.release?.();
      boundState.release = acquired.release;
      img.src = acquired.url;
      img.dataset.artState = 'loaded';
    });
  }

  /**
   * Speculative / explicit preloader strictly obeying the active `CardViewMode`.
   * Skips priority-2 idle speculation on hidden page, Save-Data, 2G, or offline.
   * NOTE: `_ignoredVariant` is intentionally ignored to enforce the cut-art guarantee.
   */
  preloadCards(
    cards: readonly CardArtLookupHint[],
    _ignoredVariant?: CardArtVariant,
    priority: ArtLoadPriority = 2,
  ): void {
    if (cards.length === 0) return;
    if (priority === 2 && !canRunSpeculativeWork()) return;

    const startEpoch = this.epoch;
    const mode = getCardViewMode();

    const run = (): void => {
      if (this.epoch !== startEpoch || getCardViewMode() !== mode) return;
      if (priority === 2 && !canRunSpeculativeWork()) return;

      void this.ensureManifestLoaded().then(() => {
        if (this.epoch !== startEpoch || getCardViewMode() !== mode) return;
        const maxBatch = priority === 2 ? 2 : cards.length;
        let queued = 0;
        for (const hint of cards) {
          if (queued >= maxBatch) break;
          if (hint.hidden) continue;
          const plan = this.planFaceArt(hint, mode, startEpoch);
          if (!plan) continue;
          if (this.decodedCache.has(plan.key)) continue;
          queued += 1;
          void this.enqueueLoad(plan, priority, false);
        }
      });
    };

    if (priority === 2 && typeof window !== 'undefined') {
      const ric = (window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }).requestIdleCallback;
      if (typeof ric === 'function') {
        ric(run, { timeout: 600 });
      } else {
        window.setTimeout(run, 120);
      }
      return;
    }

    run();
  }

  /**
   * IntersectionObserver helper with one-row margin (`160px 80px`) so grids/lists
   * only request card art as items scroll near the viewport.
   */
  observeVisibleCards(
    root: Element | null,
    onVisible: (el: Element) => void,
    options: { readonly rootMargin?: string; readonly once?: boolean } = {},
  ): {
    readonly observe: (el: Element) => void;
    readonly unobserve: (el: Element) => void;
    readonly disconnect: () => void;
  } {
    const once = options.once !== false;
    if (typeof IntersectionObserver === 'undefined') {
      return {
        observe: (el) => onVisible(el),
        unobserve: () => {},
        disconnect: () => {},
      };
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (once) io.unobserve(entry.target);
          onVisible(entry.target);
        }
      },
      {
        root,
        rootMargin: options.rootMargin ?? '160px 80px',
        threshold: 0.01,
      },
    );

    return {
      observe: (el) => io.observe(el),
      unobserve: (el) => io.unobserve(el),
      disconnect: () => io.disconnect(),
    };
  }

  private enqueueLoad(
    plan: PlannedCardArt,
    priority: ArtLoadPriority,
    reserveRef: boolean,
  ): Promise<DecodedEntry | null> {
    // Re-check policy & epoch before queueing
    if (plan.epoch !== this.epoch || plan.mode !== getCardViewMode()) {
      return Promise.resolve(null);
    }
    if (!isAllowedArtUrlForMode(plan.url, plan.mode)) {
      return Promise.resolve(null);
    }
    if (priority === 2 && !canRunSpeculativeWork()) {
      return Promise.resolve(null);
    }

    const retryAfter = this.retryAfterByKey.get(plan.key);
    if (retryAfter !== undefined && Date.now() < retryAfter) {
      return Promise.resolve(null);
    }

    const cached = this.decodedCache.get(plan.key);
    if (cached && !cached.revoked && cached.variant === plan.variant) {
      if (reserveRef) cached.refCount += 1;
      cached.lastUsed = ++this.lruClock;
      return Promise.resolve(cached);
    }

    return new Promise<DecodedEntry | null>((resolve) => {
      const waiter: QueuedWaiter = { resolve, reserveRef };

      // Attach to already-active fetch if one is running for this exact key & epoch
      const active = this.activeTasksByKey.get(plan.key);
      if (active && active.epoch === plan.epoch && active.variant === plan.variant) {
        active.waiters.push(waiter);
        return;
      }

      const existing = this.queuedByKey.get(plan.key);
      if (existing && existing.epoch === plan.epoch && existing.variant === plan.variant) {
        if (priority < existing.priority) existing.priority = priority;
        existing.waiters.push(waiter);
      } else {
        this.queuedByKey.set(plan.key, {
          key: plan.key,
          url: plan.url,
          mode: plan.mode,
          variant: plan.variant,
          epoch: plan.epoch,
          priority,
          waiters: [waiter],
        });
      }
      this.pumpQueue();
    });
  }

  private pumpQueue(): void {
    const maxTotal = isConstrainedNetwork() ? MAX_CONCURRENT_CONSTRAINED : MAX_CONCURRENT_VISIBLE;
    const allowSpeculative = canRunSpeculativeWork();

    while (this.activeForegroundCount + this.activeSpeculativeCount < maxTotal && this.queuedByKey.size > 0) {
      // Select highest-priority (lowest numeric) eligible queued task
      let best: QueuedArtTask | null = null;
      for (const task of this.queuedByKey.values()) {
        if (task.epoch !== this.epoch || task.mode !== getCardViewMode()) {
          this.queuedByKey.delete(task.key);
          for (const waiter of task.waiters) waiter.resolve(null);
          continue;
        }
        if (task.priority === 2) {
          if (!allowSpeculative) continue;
          if (this.activeSpeculativeCount >= MAX_SPECULATIVE_ACTIVE) continue;
          if (this.activeForegroundCount > 0) continue;
        }
        if (!best || task.priority < best.priority) {
          best = task;
          if (best.priority === 0) break;
        }
      }
      if (!best) break;

      this.queuedByKey.delete(best.key);
      const isSpec = best.priority === 2;
      if (isSpec) {
        this.activeSpeculativeCount += 1;
      } else {
        this.activeForegroundCount += 1;
      }

      const task = best;
      this.activeTasksByKey.set(task.key, task);
      void this.executeFetchTask(task).then((entry) => {
        if (this.activeTasksByKey.get(task.key) === task) {
          this.activeTasksByKey.delete(task.key);
        }
        if (isSpec) {
          this.activeSpeculativeCount = Math.max(0, this.activeSpeculativeCount - 1);
        } else {
          this.activeForegroundCount = Math.max(0, this.activeForegroundCount - 1);
        }

        // Atomically reserve refCount for every acquiring waiter BEFORE running LRU eviction!
        if (entry && !entry.revoked) {
          entry.lastUsed = ++this.lruClock;
          for (const waiter of task.waiters) {
            if (waiter.reserveRef) {
              entry.refCount += 1;
            }
          }
          for (const waiter of task.waiters) {
            waiter.resolve(entry);
          }
        } else {
          for (const waiter of task.waiters) {
            waiter.resolve(null);
          }
        }

        this.evictLruIfNeeded();
        this.pumpQueue();
      });
    }
  }

  private async executeFetchTask(task: QueuedArtTask): Promise<DecodedEntry | null> {
    // Re-check epoch, active mode, and URL variant right before initiating I/O!
    if (task.epoch !== this.epoch || task.mode !== getCardViewMode()) {
      return null;
    }
    if (!isAllowedArtUrlForMode(task.url, task.mode)) {
      return null;
    }

    this.scheduleLegacyCacheCleanup();

    // 1. Check Cache API (`sh-art:v3:<rev>`) first by exact URL
    const cacheName = this.getCacheName();
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(cacheName);
        if (task.epoch !== this.epoch || task.mode !== getCardViewMode()) return null;
        const cachedResp = await cache.match(task.url);
        if (cachedResp && cachedResp.ok && cachedResp.type !== 'opaque') {
          const ct = (cachedResp.headers.get('content-type') ?? '').toLowerCase();
          if (ct.startsWith('image/')) {
            const blob = await cachedResp.blob();
            if (task.epoch !== this.epoch || task.mode !== getCardViewMode()) return null;
            if (blob.size > 0) {
              return this.storeDecodedBlob(task, blob);
            }
          }
        }
      } catch {
        // Cache API denied or unavailable: proceed to single CORS fetch
      }
    }

    // Re-check right before network I/O
    if (task.epoch !== this.epoch || task.mode !== getCardViewMode()) {
      return null;
    }
    if (!isAllowedArtUrlForMode(task.url, task.mode)) {
      return null;
    }

    const controller = new AbortController();
    const record: ActiveFetchRecord = {
      key: task.key,
      epoch: task.epoch,
      priority: task.priority,
      controller,
    };
    this.activeFetches.set(task.key, record);

    const timeoutId =
      typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
        : 0;

    try {
      const resp = await fetch(task.url, {
        mode: 'cors',
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal,
      });

      if (task.epoch !== this.epoch || task.mode !== getCardViewMode()) {
        return null;
      }

      if (!resp.ok || resp.type === 'opaque') {
        const ttl =
          resp.status === 429 || resp.status >= 500
            ? BACKOFF_429_5XX_TTL_MS
            : TRANSIENT_ERROR_TTL_MS;
        this.retryAfterByKey.set(task.key, Date.now() + ttl);
        return null;
      }

      const contentType = (resp.headers.get('content-type') ?? '').toLowerCase();
      if (!contentType.startsWith('image/')) {
        this.retryAfterByKey.set(task.key, Date.now() + TRANSIENT_ERROR_TTL_MS);
        return null;
      }

      const blob = await resp.blob();
      if (task.epoch !== this.epoch || task.mode !== getCardViewMode()) {
        return null;
      }
      if (blob.size === 0) {
        this.retryAfterByKey.set(task.key, Date.now() + TRANSIENT_ERROR_TTL_MS);
        return null;
      }

      // Persist validated image blob into Cache API (`sh-art:v3:<rev>`)
      if (typeof caches !== 'undefined') {
        void caches
          .open(cacheName)
          .then((cache) =>
            cache.put(
              task.url,
              new Response(blob, {
                status: 200,
                headers: { 'Content-Type': contentType },
              }),
            ),
          )
          .catch(() => {
            // Quota exceeded or private mode — memory object URL still works
          });
      }

      this.retryAfterByKey.delete(task.key);
      return this.storeDecodedBlob(task, blob);
    } catch {
      // Aborted due to mode toggle should NOT penalize retry TTL
      if (task.epoch === this.epoch && task.mode === getCardViewMode()) {
        this.retryAfterByKey.set(task.key, Date.now() + TRANSIENT_ERROR_TTL_MS);
      }
      return null;
    } finally {
      if (timeoutId && typeof window !== 'undefined') {
        window.clearTimeout(timeoutId);
      }
      if (this.activeFetches.get(task.key) === record) {
        this.activeFetches.delete(task.key);
      }
    }
  }

  private storeDecodedBlob(task: QueuedArtTask, blob: Blob): DecodedEntry {
    const existing = this.decodedCache.get(task.key);
    if (existing && !existing.revoked) {
      existing.lastUsed = ++this.lruClock;
      return existing;
    }
    const objectUrl = URL.createObjectURL(blob);
    const entry: DecodedEntry = {
      key: task.key,
      url: task.url,
      variant: task.variant,
      objectUrl,
      byteSize: blob.size,
      refCount: 0,
      lastUsed: ++this.lruClock,
      revoked: false,
    };
    this.decodedCache.set(task.key, entry);
    // Eviction runs in `pumpQueue()` AFTER acquiring waiters atomically increment `refCount`.
    return entry;
  }

  private evictLruIfNeeded(): void {
    // Only count and evict IDLE (`refCount === 0`) entries; active mounted faces are NEVER evicted!
    let idleCount = 0;
    let idleBytes = 0;
    for (const candidate of this.decodedCache.values()) {
      if (candidate.refCount === 0 && !candidate.revoked) {
        idleCount += 1;
        idleBytes += candidate.byteSize;
      }
    }

    while (idleCount > MAX_IDLE_DECODED_ENTRIES || idleBytes > MAX_IDLE_DECODED_BYTES) {
      let oldest: DecodedEntry | null = null;
      for (const candidate of this.decodedCache.values()) {
        if (candidate.refCount > 0 || candidate.revoked) continue;
        if (!oldest || candidate.lastUsed < oldest.lastUsed) {
          oldest = candidate;
        }
      }
      if (!oldest) break;
      oldest.revoked = true;
      this.decodedCache.delete(oldest.key);
      idleCount -= 1;
      idleBytes = Math.max(0, idleBytes - oldest.byteSize);
      try {
        URL.revokeObjectURL(oldest.objectUrl);
      } catch {
        // Ignore revoke errors
      }
    }
  }

  private scheduleLegacyCacheCleanup(): void {
    if (this.oldCacheCleaned || typeof caches === 'undefined') return;
    this.oldCacheCleaned = true;
    const currentCache = this.getCacheName();
    void caches
      .keys()
      .then((keys) => {
        for (const key of keys) {
          if (
            key === 'shandalar-card-art-v2' ||
            (key.startsWith(CACHE_NAME_PREFIX) && key !== currentCache)
          ) {
            void caches.delete(key);
          }
        }
      })
      .catch(() => {
        // Ignore Cache API cleanup errors
      });
  }
}

export const cardArtLoader = new CardArtLoader();
