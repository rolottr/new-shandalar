import { castUrl, drawPortrait } from '../cast/atlas.ts';
import './overworld.css';
import '../screens/interface/overworld.css';

import clockwork from '../screens/interface/clockwork.webp';
import clockSky from '../screens/interface/clock-sky.webp?no-inline';
import clockDates from '../screens/interface/clock-dates.webp?no-inline';
import statusCouncil from '../screens/interface/status-council.webp';
import type { ManaColor } from '../contracts/duel-port.ts';
import {
  getPack0ManifestUrl,
  shandalar1997SpriteUrl,
  type Shandalar1997Manifest,
} from '../contracts/assets.ts';
import {
  bindCardFacePlaceholders,
  cardArtLoader,
  getCardViewMode,
  renderCardFacePlaceholderHtml,
  type CardFaceModel,
  type CardManifestEntry,
} from '../cards/index.ts';
import type {
  CampaignState,
  GameOverReason,
  WorldMapState,
} from '../contracts/campaign.ts';
import {
  DIFFICULTY_CONFIGS,
  type AudioManagerPort,
  type EnemyArchetype,
  type Pack0CardEntry,
  type Pack0Manifest,
  type WorldMagicId,
} from '../contracts/content.ts';
import { questDirections } from '../state/quests.ts';
import { PrngManager } from '../state/prng.ts';
import { OverworldRenderer, type TargetingMode } from './overworld-renderer.ts';
import {
  OverworldSimulation,
  type OverworldEncounter,
} from './overworld-sim.ts';
import {
  AMULET_FRAME_INDEX,
  PLAYER_FACE_INDEX,
  WORLD_MAGIC_FRAME_INDEX,
  getEnemy1997Portrait,
  getFrameRectSafe,
  getSpriteSheetMeta,
  loadPixelImage,
  loadShandalar1997Manifest,
  paintSpriteFrameToCanvas,
} from './shandalar1997-sprites.ts';
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  TILE_SIZE,
  buildInitialWorldMapState,
  generateWorldMap,
  type TerrainType,
  type WorldMapData,
} from './worldgen.ts';

const TOUCH_DRAG_START = 14;
const TAP_SLOP = 24;
const TOUCH_TAP_MS = 200;
const TOUCH_HOLD_CONFIRM_FRAMES = 3;
const TOUCH_DEAD_ZONE = 8;
const TOUCH_FULL_SPEED = 28;

export interface OverworldScreenCallbacks {
  onEnterTown: (townId: string) => void;
  onEnterDungeon: (dungeonId: string) => void;
  onStartDuel: (encounter: OverworldEncounter) => void;
  onOpenDeckbuilder: () => void;
  onGameOver: (reason: GameOverReason) => void;
  onPauseMenu: () => void;
  onStateMutated?: () => void;
}

export interface OverworldScreenOptions {
  state: CampaignState;
  callbacks: OverworldScreenCallbacks;
  enemies?: readonly EnemyArchetype[];
  audio?: AudioManagerPort;
  cardIndex?: ReadonlyMap<string, Pack0CardEntry>;
  manifestCards?: readonly CardManifestEntry[];
  cachedMap?: WorldMapData | null;
  onMapGenerated?: (map: WorldMapData) => void;
}

interface WorldMagicMeta {
  id: WorldMagicId;
  name: string;
  mode: 'passive' | 'active';
  amuletColor: ManaColor | null;
  desc: string;
}

/** 5 Active amulet-risking World Magics (top stained-glass row in 1997 ADVINTER) */
const ACTIVE_WORLD_MAGICS: readonly WorldMagicMeta[] = [
  { id: 'conjurers_will', name: "Conjurer's Will", mode: 'active', amuletColor: 'B', desc: 'Risk 1 Black Amulet to edit your deck outdoors.' },
  { id: 'leap_of_fate', name: 'Leap of Fate', mode: 'active', amuletColor: 'U', desc: 'Risk 1 Blue Amulet to teleport anywhere on Shandalar.' },
  { id: 'quickening', name: 'Quickening', mode: 'active', amuletColor: 'G', desc: 'Risk 1 Green Amulet for 6 days of rapid travel.' },
  { id: 'staff_of_thunder', name: 'Staff of Thunder', mode: 'active', amuletColor: 'R', desc: 'Risk 1 Red Amulet to destroy a wandering creature.' },
  { id: 'sword_of_resistance', name: 'Sword of Resistance', mode: 'active', amuletColor: 'W', desc: 'Risk 1 White Amulet to teleport to a besieged town.' },
];

/** 7 Passive World Magics (bottom stained-glass row in 1997 ADVINTER) */
const PASSIVE_WORLD_MAGICS: readonly WorldMagicMeta[] = [
  { id: 'sleight_of_hand', name: 'Sleight of Hand', mode: 'passive', amuletColor: null, desc: 'Swap your ante card once before a duel.' },
  { id: 'hagglers_coin', name: "Haggler's Coin", mode: 'passive', amuletColor: null, desc: 'Towns offer extra cards for sale.' },
  { id: 'amulet_of_swampwalk', name: 'Amulet of Swampwalk', mode: 'passive', amuletColor: null, desc: 'Travel through Swamps at full speed.' },
  { id: 'tome_of_enlightenment', name: 'Tome of Enlightenment', mode: 'passive', amuletColor: null, desc: 'Allow up to 5 copies of non-basic cards in decks.' },
  { id: 'fruit_of_sustenance', name: 'Fruit of Sustenance', mode: 'passive', amuletColor: null, desc: 'Gain Food while traveling through Forests.' },
  { id: 'dwarven_pick', name: 'Dwarven Pick', mode: 'passive', amuletColor: null, desc: 'Travel rapidly through Mountains.' },
  { id: 'ring_of_the_guardian', name: 'Ring of the Guardian', mode: 'passive', amuletColor: null, desc: 'Enemy Wizards need 5 tapped towns for Dominion.' },
];

const ALL_WORLD_MAGICS: readonly WorldMagicMeta[] = [
  ...ACTIVE_WORLD_MAGICS,
  ...PASSIVE_WORLD_MAGICS,
];

const GUILDLORD_META: ReadonlyArray<{
  color: ManaColor;
  name: string;
  castleId: string;
  castleName: string;
}> = [
  { color: 'W', name: "Alsadim K'mer", castleId: 'citadel-of-the-sun', castleName: 'Citadel of the Sun' },
  { color: 'U', name: 'Starcryst', castleId: 'mysthold', castleName: 'Mysthold' },
  { color: 'B', name: 'Skavius Slan', castleId: 'castle-necris', castleName: 'Castle Necris' },
  { color: 'R', name: "Kzzy'n", castleId: 'dragon-mount', castleName: 'Dragon Mount' },
  { color: 'G', name: 'Morgane', castleId: 'wildwood-steading', castleName: 'Wildwood Steading' },
];

// Shade, two midtones and light. For water the lighter pair marks
// the shallow shelf on the sea side of the coastline.
const MINIMAP_COLORS: Record<TerrainType, readonly string[]> = {
  ocean: ['#174760', '#194b64', '#246c81', '#2f7b8b'],
  coast: ['#ba946b', '#c4a477', '#cbac7d', '#d2b686'],
  plains: ['#7b9144', '#8ca14d', '#95a954', '#a2b35e'],
  forest: ['#204832', '#285837', '#326538', '#427537'],
  swamp: ['#483f50', '#535665', '#596069', '#676e70'],
  mountain: ['#725b51', '#88705d', '#957b65', '#a58a74'],
  snow: ['#b2ccdb', '#d6e4e6', '#e5ece5', '#f7f5eb'],
};

const COLOR_DOT_HEX: Record<ManaColor, string> = {
  W: '#fff4cf',
  U: '#3b8eea',
  B: '#9e62d6',
  R: '#e34834',
  G: '#37b55f',
};

let SHARED_CARD_INDEX: Map<string, Pack0CardEntry> | null = null;
let SHARED_CARD_INDEX_PROMISE: Promise<Map<string, Pack0CardEntry>> | null = null;

function ensureCardIndex(): Promise<Map<string, Pack0CardEntry>> {
  if (SHARED_CARD_INDEX) return Promise.resolve(SHARED_CARD_INDEX);
  if (!SHARED_CARD_INDEX_PROMISE) {
    SHARED_CARD_INDEX_PROMISE = cardArtLoader
      .ensureManifestLoaded()
      .then(async () => {
        const map = new Map<string, Pack0CardEntry>();
        // If cardArtLoader was already hydrated by the session data loader, avoid any second fetch!
        const probe = cardArtLoader.getEntry('Mountain');
        if (probe) {
          SHARED_CARD_INDEX = map;
          return map;
        }
        const res = await fetch(getPack0ManifestUrl());
        const manifest = res.ok ? ((await res.json()) as Pack0Manifest) : null;
        if (manifest?.cards) {
          cardArtLoader.registerManifest(manifest.cards);
          for (const c of manifest.cards) map.set(c.name, c);
        }
        SHARED_CARD_INDEX = map;
        return map;
      })
      .catch(() => {
        const empty = new Map<string, Pack0CardEntry>();
        SHARED_CARD_INDEX = empty;
        return empty;
      });
  }
  return SHARED_CARD_INDEX_PROMISE;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export class OverworldScreen {
  private root: HTMLElement;
  private state: CampaignState;
  private callbacks: OverworldScreenCallbacks;
  private audio?: AudioManagerPort;
  private cardIndex: ReadonlyMap<string, Pack0CardEntry> | null;
  private manifest1997: Shandalar1997Manifest | null = null;

  readonly map: WorldMapData;
  readonly sim: OverworldSimulation;
  private renderer: OverworldRenderer | null = null;

  // Loaded 1997 HUD sprite sheets
  private worldsImg: HTMLImageElement | null = null;
  private amuletsImg: HTMLImageElement | null = null;
  private facesImg: HTMLImageElement | null = null;
  private compassImg: HTMLImageElement | null = null;
  private sunmoonImg: HTMLImageElement | null = null;
  private clockImg: HTMLImageElement | null = null;
  private daysImg: HTMLImageElement | null = null;

  // DOM refs
  private containerEl!: HTMLElement;
  private mapHostEl!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapBaseCanvas: HTMLCanvasElement;
  private siegeBannerEl!: HTMLElement;
  private targetBannerEl!: HTMLElement;
  private toastStackEl!: HTMLElement;
  private encounterOverlayEl!: HTMLElement;
  private questsOverlayEl!: HTMLElement;
  private statusOverlayEl!: HTMLElement;

  // Live state
  private rafId = 0;
  private lastFrameMs = 0;
  private hudRefreshAccum = 0;
  private destroyed = false;
  private activeEncounter: OverworldEncounter | null = null;
  private disposeEncounterCardFaces: (() => void) | null = null;
  private sleightUsedForEncounter = false;
  private lastWmPaintKey = '';
  private lastClockKey = '';

  // Touch & pointer tracking
  private activePointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartZoom = 1;
  private pointerDownPos: { x: number; y: number; time: number; maxDistance: number; holdFrames: number } | null = null;
  private isTouchDragMoving = false;

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;

  constructor(root: HTMLElement, options: OverworldScreenOptions) {
    this.root = root;
    this.state = options.state;
    this.callbacks = options.callbacks;
    this.audio = options.audio;
    if (options.manifestCards && options.manifestCards.length > 0) {
      cardArtLoader.registerManifest(options.manifestCards);
      const map = new Map<string, Pack0CardEntry>();
      for (const c of options.manifestCards) {
        map.set(c.name, c as Pack0CardEntry);
      }
      this.cardIndex = options.cardIndex ?? map;
      SHARED_CARD_INDEX = map;
    } else if (options.cardIndex && options.cardIndex.size > 0) {
      cardArtLoader.registerManifest(Array.from(options.cardIndex.values()));
      this.cardIndex = options.cardIndex;
    } else {
      this.cardIndex = SHARED_CARD_INDEX;
    }

    const prng = new PrngManager(this.state.prng);
    if (
      options.cachedMap &&
      options.cachedMap.seed === this.state.seed &&
      options.cachedMap.width === MAP_WIDTH &&
      options.cachedMap.height === MAP_HEIGHT
    ) {
      this.map = options.cachedMap;
    } else {
      const worldPrng = new PrngManager(this.state.seed);
      this.map = generateWorldMap(this.state.seed, () => worldPrng.stream('worldgen').next());
      options.onMapGenerated?.(this.map);
    }

    if (
      !this.state.world ||
      this.state.world.width !== this.map.width ||
      this.state.world.height !== this.map.height
    ) {
      const prevWorld = this.state.world;
      const worldState: WorldMapState = buildInitialWorldMapState(
        this.map,
        this.state.wizardColor,
        options.enemies,
        () => prng.stream('worldgen').next(),
      );

      // Migrate returning saves from older map dimensions (e.g., 96x72 -> 64x64) cleanly
      // while preserving player's cleared sites, mana-linked/tapped towns, deck, gold, & quests!
      if (prevWorld) {
        const prevTownById = new Map(prevWorld.towns.map((t) => [t.id, t]));
        for (const town of worldState.towns) {
          const old = prevTownById.get(town.id);
          if (old) {
            town.manaLinked = old.manaLinked || this.state.manaLinkedTownIds.includes(town.id);
            town.tappedByColor = old.tappedByColor;
            town.rumorBought = old.rumorBought;
            town.soldCardIndices = [...old.soldCardIndices];
          }
        }
        const prevSiteById = new Map(prevWorld.sites.map((s) => [s.id, s]));
        for (const site of worldState.sites) {
          const old = prevSiteById.get(site.id);
          if (old) {
            site.cleared = old.cleared || this.state.clearedDungeons.includes(site.dungeonId);
            site.discovered = old.discovered || site.cleared;
            site.advantageRevealed = old.advantageRevealed;
            site.expedition = old.expedition;
          }
        }
        worldState.quickeningDaysRemaining = prevWorld.quickeningDaysRemaining;
        worldState.arzakonSanctumUnlocked = prevWorld.arzakonSanctumUnlocked;
      }

      this.state.world = worldState;
      this.state.prng = prng.exportState();
      this.callbacks.onStateMutated?.();
    }

    this.sim = new OverworldSimulation(
      this.map,
      this.state,
      {
        onPauseChange: paused => {
          if (paused) this.clearPointers();
          else this.startTravel();
        },
        onEnterTown: (townId) => this.callbacks.onEnterTown(townId),
        onEnterDungeon: (siteId) => this.callbacks.onEnterDungeon(siteId),
        onEncounter: (enc) => this.openEncounterDialog(enc),
        onGameOver: (reason) => this.callbacks.onGameOver(reason),
        onOpenDeckbuilder: () => this.callbacks.onOpenDeckbuilder(),
        onStateMutated: () => {
          this.refreshHud();
          this.callbacks.onStateMutated?.();
        },
        onToast: (msg, tone) => this.showToast(msg, tone),
        onVfx: (ev) => {
          this.renderer?.pushVfx(ev);
          if (ev.kind === 'siege_start' && ev.targetX !== undefined && ev.targetY !== undefined) {
            this.renderer?.panTemporarilyTo(ev.targetX, ev.targetY, 2.5);
          }
        },
      },
      {
        enemies: options.enemies,
        audio: options.audio,
        encounterRng: () => {
          const val = prng.stream('encounter').next();
          this.state.prng.encounter = prng.stream('encounter').getState();
          return val;
        },
      },
    );

    this.minimapBaseCanvas = this.bakeMinimapBase();
    this.boundKeyDown = (e) => this.handleKeyDown(e);
    this.boundKeyUp = (e) => this.handleKeyUp(e);
    this.boundBlur = () => {
      this.sim.clearInputs();
      this.sim.cancelWalkPath();
      this.clearPointers();
      this.lastFrameMs = performance.now();
    };
  }

  async mount(): Promise<void> {
    this.buildDom();
    this.bindDomEvents();

    const hudSheetsPromise = this.preloadHudSprites();
    this.renderer = new OverworldRenderer(this.mapHostEl, this.sim);
    await Promise.all([this.renderer.init(), hudSheetsPromise]);
    if (this.destroyed) return;

    this.paintStaticHudSprites();
    this.audio?.playMusic('overworld');
    this.sim.syncSanctumUnlock();
    this.refreshHud();
    this.renderMinimap();

    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame((now) => this.tick(now));
  }

  destroy(): void {
    this.destroyed = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    document.removeEventListener('visibilitychange', this.boundBlur);
    this.disposeEncounterCardFaces?.();
    this.disposeEncounterCardFaces = null;
    this.renderer?.destroy();
    this.renderer = null;
    this.containerEl?.remove();
  }

  resumeFromSubscreen(exitedTownId?: string | null, fledEntityId?: string | null): void {
    this.sim.grantReturnGrace(exitedTownId, fledEntityId);
    this.sim.syncSanctumUnlock();
    this.closeEncounterDialog(false);
    if (exitedTownId && !fledEntityId) this.sim.pauseOnExit();
    else this.sim.setPaused(false);
    this.renderer?.snapCameraToPlayer();
    this.refreshHud();
  }

  // ---------------------------------------------------------------------------
  // Authentic 1997 MicroProse HUD Sprites & DOM
  // ---------------------------------------------------------------------------

  private async preloadHudSprites(): Promise<void> {
    this.manifest1997 = await loadShandalar1997Manifest();
    const [worlds, amulets, faces, compass, sunmoon, clock, days] = await Promise.all([
      loadPixelImage(shandalar1997SpriteUrl('worlds')),
      loadPixelImage(shandalar1997SpriteUrl('amsprite')),
      loadPixelImage(castUrl('16faces')),
      loadPixelImage(shandalar1997SpriteUrl('compnew')),
      loadPixelImage(clockSky),
      loadPixelImage(clockwork),
      loadPixelImage(clockDates),
    ]);
    if (this.destroyed) return;
    this.worldsImg = worlds;
    this.amuletsImg = amulets;
    this.facesImg = faces;
    this.compassImg = compass;
    this.sunmoonImg = sunmoon;
    this.clockImg = clock;
    this.daysImg = days;
  }

  private paintStaticHudSprites(): void {
    if (this.facesImg) {
      const faceIdx = PLAYER_FACE_INDEX[this.state.wizardColor] ?? 0;
      this.containerEl.querySelectorAll<HTMLCanvasElement>('[data-sprite="player-face"]').forEach((c) => {
        drawPortrait(c, this.facesImg!, faceIdx);
      });
    }

    // 2. Real 1997 Left/Bottom Command Medallions from `worlds.png` (Deck=48, Map=50, Clues=52, Status=54)
    if (this.worldsImg) {
      const sheet = getSpriteSheetMeta(this.manifest1997, 'worlds');
      const mapFrames: Record<string, number> = {
        'btn-deck': 48,
        'btn-map': 50,
        'btn-quests': 52,
        'btn-menu': 54,
        'icon-ankh': 58,
      };
      for (const [key, frameIdx] of Object.entries(mapFrames)) {
        const rect = getFrameRectSafe(sheet, frameIdx, 52, 54, 12);
        this.containerEl.querySelectorAll<HTMLCanvasElement>(`[data-sprite="${key}"]`).forEach((c) => {
          paintSpriteFrameToCanvas(c, this.worldsImg!, rect, true);
        });
      }
    }

    // 3. Real 1997 5 Pixel Amulet Gems (`amsprite.png` frames 0..4)
    if (this.amuletsImg) {
      const sheet = getSpriteSheetMeta(this.manifest1997, 'amsprite');
      for (const color of ['W', 'U', 'B', 'R', 'G'] as ManaColor[]) {
        const rect = getFrameRectSafe(sheet, AMULET_FRAME_INDEX[color], 12, 17, 5);
        this.containerEl.querySelectorAll<HTMLCanvasElement>(`[data-amulet-canvas="${color}"]`).forEach((c) => {
          paintSpriteFrameToCanvas(c, this.amuletsImg!, rect, false);
        });
      }
    }

    // 4. Real 1997 Brass Compass (`compnew.png` frame 0)
    if (this.compassImg) {
      const sheet = getSpriteSheetMeta(this.manifest1997, 'compnew');
      const rect = getFrameRectSafe(sheet, 0, 55, 88, 5);
      this.containerEl.querySelectorAll<HTMLCanvasElement>('[data-sprite="compass"]').forEach((c) => {
        paintSpriteFrameToCanvas(c, this.compassImg!, rect, true);
      });
    }

    this.paintWorldMagicSprites(true);
    this.paintSunMoonClock(true);
  }

  private paintWorldMagicSprites(force = false): void {
    if (!this.worldsImg) return;
    const key =
      this.state.worldMagics.join(',') +
      '|' +
      (['W', 'U', 'B', 'R', 'G'] as ManaColor[]).map((c) => (this.state.amulets[c] > 0 ? 1 : 0)).join('');
    if (!force && key === this.lastWmPaintKey) return;
    this.lastWmPaintKey = key;

    const sheet = getSpriteSheetMeta(this.manifest1997, 'worlds');
    for (const wm of ALL_WORLD_MAGICS) {
      const baseIdx = WORLD_MAGIC_FRAME_INDEX[wm.id];
      const owned = this.sim.hasWorldMagic(wm.id);
      const canCast = owned && wm.mode === 'active' && (!wm.amuletColor || (this.state.amulets[wm.amuletColor] ?? 0) >= 1);
      // Use real iconic 0..11 frames for all 12 spells (12..23 lit when active & ready);
      // CSS dims unowned slots so all 12 iconic 1997 medallions remain visible (frames 24..35 only exist for 5 actives).
      const frameIdx = canCast ? baseIdx + 12 : baseIdx;
      const rect = getFrameRectSafe(sheet, frameIdx, 52, 54, 12);
      this.containerEl.querySelectorAll<HTMLCanvasElement>(`[data-wm-canvas="${wm.id}"]`).forEach((c) => {
        paintSpriteFrameToCanvas(c, this.worldsImg!, rect, true);
      });
    }
  }

  private paintSunMoonClock(force = false): void {
    if (!this.clockImg && !this.sunmoonImg) return;
    const dayInt = Math.max(1, Math.floor(this.state.day));
    const dayFrac = this.state.day - Math.floor(this.state.day);
    // The painted sheets use the original 67×88 cells and frame order.
    // Day 1 starts at noon. Dates after day 5 use the first plaque with live text.
    const clockFrame = Math.floor(this.state.day * 24) % 8;
    const sunFrame = (Math.floor(dayFrac * 14) + 2) % 14;
    const key = `${clockFrame}:${sunFrame}:${dayInt}`;
    if (!force && key === this.lastClockKey) return;
    this.lastClockKey = key;

    const clockSheet = getSpriteSheetMeta(this.manifest1997, 'clocknew');
    const sunSheet = getSpriteSheetMeta(this.manifest1997, 'sunmoon');
    const daySheet = getSpriteSheetMeta(this.manifest1997, 'daysnew');
    const clockRect = getFrameRectSafe(clockSheet, clockFrame, 67, 88, 9);
    const sunRect = getFrameRectSafe(sunSheet, sunFrame, 67, 88, 8);
    const dayRect = getFrameRectSafe(daySheet, dayInt <= 5 ? dayInt : 0, 67, 88, 7);

    this.containerEl.querySelectorAll<HTMLCanvasElement>('[data-sprite="sunmoon"]').forEach((c) => {
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, c.width, c.height);
      if (this.clockImg) {
        ctx.drawImage(this.clockImg, clockRect.x, clockRect.y, 67, 88, 0, 0, c.width, c.height);
      }
      if (this.sunmoonImg) {
        ctx.drawImage(this.sunmoonImg, sunRect.x, sunRect.y, 67, 88, 0, 0, c.width, c.height);
      }
      if (this.daysImg) {
        ctx.drawImage(this.daysImg, dayRect.x, dayRect.y, 67, 88, 0, 0, c.width, c.height);
      }
      if (dayInt >= 6) {
        // Keep the gold-beveled plaque frame (x=27..41, y=53..74) and render
        // the exact calendar day numeral centered on its royal-blue enamel field (never wrap to 0!).
        const sx = c.width / 67;
        const sy = c.height / 88;
        ctx.fillStyle = '#2d286f';
        ctx.fillRect(Math.round(29 * sx), Math.round(55 * sy), Math.round(11 * sx), Math.round(17 * sy));
        const label = String(dayInt);
        const fontPx = label.length >= 3 ? 7 : label.length === 2 ? 9 : 13;
        ctx.font = `700 ${Math.max(7, Math.round(fontPx * sy))}px "Inter", "MPlantin", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const cx = 34.5 * sx;
        const cy = 64 * sy;
        ctx.fillStyle = '#120d26';
        ctx.fillText(label, cx + 0.8, cy + 0.8);
        ctx.fillStyle = '#efe2bf';
        ctx.fillText(label, cx, cy);
      }
    });
  }

  private buildDom(): void {
    this.root.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'ow-root';
    wrap.dataset.screen = 'overworld';

    wrap.innerHTML = `
      <!-- Left 1997 ADVINTER Vertical Stained-Glass Medallion Strip (Desktop & Fold) -->
      <nav class="ow-left-rail stone-frame" aria-label="Adventure Commands">
        <button type="button" class="ow-medallion-btn" data-action="deck" title="Deck Builder (B)">
          <canvas class="pixel-art" data-sprite="btn-deck" width="44" height="44"></canvas>
          <span>Deck</span>
        </button>
        <button type="button" class="ow-medallion-btn" data-action="overview" title="World Map Overview (M)">
          <canvas class="pixel-art" data-sprite="btn-map" width="44" height="44"></canvas>
          <span>Map</span>
        </button>
        <button type="button" class="ow-medallion-btn" data-action="quests" title="Quests & Rumors (Q)">
          <canvas class="pixel-art" data-sprite="btn-quests" width="44" height="44"></canvas>
          <span>Clues</span>
        </button>
        <button type="button" class="ow-medallion-btn" data-action="menu" title="Save & Options (Esc)">
          <canvas class="pixel-art" data-sprite="btn-menu" width="44" height="44"></canvas>
          <span>Menu</span>
        </button>
        <div class="ow-rail-spacer"></div>
        <button type="button" class="ow-rail-small-btn" data-action="open-status" title="World Status &amp; Spell of Dominion">Status</button>
        <button type="button" class="ow-rail-small-btn" data-action="cycle-speed" data-hud="speed-btn" title="Travel Speed">1x</button>
        <button type="button" class="ow-rail-small-btn" data-action="toggle-pause" data-hud="pause-btn" title="Pause / Resume (Space)">Pause</button>
      </nav>

      <!-- Full-Bleed Real 1997 Isometric Overworld Viewport -->
      <main class="ow-viewport" aria-label="Shandalar Overworld">
        <div class="ow-canvas-host"></div>
        <div class="ow-pause-cue stone-frame" role="status" hidden>
          <strong>Ⅱ Paused</strong> Move or tap the map to resume
          <div data-hud="gate-warning" hidden>Enemy nearby! Move away now for a head start.</div>
        </div>

        <!-- Pulsing Siege Alert Bar (only shown when a town is under siege) -->
        <div class="ow-siege-banner stone-frame" hidden></div>

        <!-- World Magic Map-Targeting Bar (only shown while casting targeting spells) -->
        <div class="ow-target-banner stone-frame" hidden></div>

        <!-- Transient Status Messages -->
        <div class="ow-toast-stack" aria-live="polite"></div>
      </main>

      <!-- Authentic 1997 Bottom ADVINTER Carved-Stone & Stained-Glass HUD Bar (Desktop & Fold) -->
      <footer class="ow-bottom-bar stone-frame" aria-label="Wizard Status Bar">
        <!-- Left: Wizard Portrait + Life / Gold / Food / Day + 5 Pixel Amulets -->
        <div class="ow-bar-wizard">
          <button type="button" class="ow-face-frame stone-inset" data-action="center" title="Center camera on your Wizard (C)">
            <canvas class="ow-face-canvas pixel-art" data-sprite="player-face" width="68" height="84"></canvas>
          </button>
          <div class="ow-vitals-col">
            <div class="ow-wizard-title-line">
              <span class="ow-wizard-name font-display" data-hud="wizard-name"></span>
              <span class="ow-day-readout tabular-nums" data-hud="day">Day 1</span>
            </div>
            <div class="ow-stats-strip tabular-nums">
              <span class="ow-stat-cell stone-inset" title="Life (Base + Mana Links)"><em>Life</em> <strong class="ow-val-life" data-hud="life">14/14</strong></span>
              <span class="ow-stat-cell stone-inset" title="Gold"><em>Gold</em> <strong class="ow-val-gold" data-hud="gold">220</strong></span>
              <span class="ow-stat-cell stone-inset" title="Food (Days)"><em>Food</em> <strong data-hud="food">30</strong></span>
              <span class="ow-stat-cell stone-inset" title="Mana-Linked Towns"><em>Links</em> <strong data-hud="links">0</strong></span>
            </div>
            <div class="ow-amulets-strip tabular-nums">
              ${(['W', 'U', 'B', 'R', 'G'] as ManaColor[])
                .map(
                  (c) => `
                <span class="ow-amulet-cell stone-inset" title="${c} Amulets">
                  <canvas class="ow-amulet-canvas pixel-art" data-amulet-canvas="${c}" width="18" height="25"></canvas>
                  <strong data-amulet="${c}">0</strong>
                </span>`,
                )
                .join('')}
            </div>
          </div>
        </div>

        <!-- Center: Authentic 2-Row 1997 World Magic Stained-Glass Tray (5 Active + 7 Passive) + 5 Castle Shields -->
        <div class="ow-bar-magic">
          <div class="ow-wm-row ow-wm-row--active">
            ${ACTIVE_WORLD_MAGICS.map(
              (wm) => `
              <button type="button" class="ow-wm-slot ow-wm-slot--locked" data-wm="${wm.id}" title="${escapeHtml(wm.name)}: ${escapeHtml(wm.desc)}">
                <canvas class="ow-wm-canvas pixel-art" data-wm-canvas="${wm.id}" width="38" height="40"></canvas>
              </button>`,
            ).join('')}
            <div class="ow-castles-cluster tabular-nums" title="Spell of Dominion — Click any Castle shield to locate">
              ${GUILDLORD_META.map(
                (g) => `
                <button type="button" class="ow-crest ow-crest--${g.color}" data-castle-id="${g.castleId}" title="${escapeHtml(g.castleName)} (${escapeHtml(g.name)})">
                  <span class="ow-crest-gem ow-crest-gem--${g.color}">${g.color}</span>
                  <span class="ow-crest-taps" data-taps="${g.color}">0/3</span>
                </button>`,
              ).join('')}
            </div>
          </div>
          <div class="ow-wm-row ow-wm-row--passive">
            ${PASSIVE_WORLD_MAGICS.map(
              (wm) => `
              <button type="button" class="ow-wm-slot ow-wm-slot--locked" data-wm="${wm.id}" title="${escapeHtml(wm.name)}: ${escapeHtml(wm.desc)}">
                <canvas class="ow-wm-canvas pixel-art" data-wm-canvas="${wm.id}" width="38" height="40"></canvas>
              </button>`,
            ).join('')}
          </div>
        </div>

        <!-- Right: Interactive Parchment Minimap + Real 1997 Brass SunMoon Clock & Compass -->
        <div class="ow-bar-right">
          <div class="ow-minimap-bezel stone-inset" title="Click to travel, Shift+click to scout">
            <canvas class="ow-minimap-canvas pixel-art" width="136" height="102" aria-label="Continent Minimap"></canvas>
          </div>
          <div class="ow-dials-col">
            <button type="button" class="ow-dial-btn ow-dial-btn--clock" data-action="cycle-speed" title="1997 Clockwork Day-Machine — Click to cycle travel speed">
              <canvas class="ow-clock-canvas pixel-art" data-sprite="sunmoon" width="67" height="88"></canvas>
            </button>
            <button type="button" class="ow-dial-btn ow-dial-btn--compass" data-action="center" title="Brass Compass — Center on Wizard">
              <canvas class="ow-compass-canvas pixel-art" data-sprite="compass" width="55" height="88"></canvas>
            </button>
          </div>
        </div>
      </footer>

      <!-- Compact Authentic 1997 Phone Command Dock (visible <= 640px, ZERO web-app top bar!) -->
      <footer class="ow-phone-dock stone-frame" aria-label="Shandalar Controls">
        <div class="ow-phone-vitals tabular-nums">
          <span>Life <strong class="ow-val-life" data-mob="life">14/14</strong></span>
          <span>Gold <strong class="ow-val-gold" data-mob="gold">220</strong></span>
          <span>Food <strong data-mob="food">30</strong></span>
          <span data-mob="day">Day 1</span>
          <button type="button" class="ow-phone-speed" data-action="cycle-speed" data-mob="speed">1x</button>
        </div>
        <div class="ow-phone-icons">
          <button type="button" class="ow-phone-btn" data-action="deck" title="Deck Builder">
            <canvas class="pixel-art" data-sprite="btn-deck" width="36" height="36"></canvas>
            <span>Deck</span>
          </button>
          <button type="button" class="ow-phone-btn" data-action="overview" title="World Map Overview">
            <canvas class="pixel-art" data-sprite="btn-map" width="36" height="36"></canvas>
            <span>Map</span>
          </button>
          <button type="button" class="ow-phone-btn" data-action="quests" title="Quests & Rumors">
            <canvas class="pixel-art" data-sprite="btn-quests" width="36" height="36"></canvas>
            <span>Clues</span>
          </button>
          <button type="button" class="ow-phone-btn" data-action="open-status" title="World Magic, Castles & Map">
            <canvas class="pixel-art" data-sprite="player-face" width="32" height="38"></canvas>
            <span>Magic</span>
          </button>
          <button type="button" class="ow-phone-btn" data-action="menu" title="Save & Menu">
            <canvas class="pixel-art" data-sprite="btn-menu" width="36" height="36"></canvas>
            <span>Menu</span>
          </button>
        </div>
      </footer>

      <!-- Authentic 1997 Encounter / Ante Dialog -->
      <div class="ow-modal-backdrop" data-modal="encounter" hidden></div>

      <!-- Classic 1997 Quests & Rumors Scroll -->
      <div class="ow-modal-backdrop" data-modal="quests" hidden></div>

      <!-- Phone World Magic / Castles / Minimap Classic Stone Sheet -->
      <div class="ow-modal-backdrop" data-modal="status" hidden></div>
    `;

    this.root.appendChild(wrap);
    this.containerEl = wrap;
    this.mapHostEl = wrap.querySelector('.ow-canvas-host')!;
    this.minimapCanvas = wrap.querySelector('.ow-minimap-canvas')!;
    this.siegeBannerEl = wrap.querySelector('.ow-siege-banner')!;
    this.targetBannerEl = wrap.querySelector('.ow-target-banner')!;
    this.toastStackEl = wrap.querySelector('.ow-toast-stack')!;
    this.encounterOverlayEl = wrap.querySelector('[data-modal="encounter"]')!;
    this.questsOverlayEl = wrap.querySelector('[data-modal="quests"]')!;
    this.statusOverlayEl = wrap.querySelector('[data-modal="status"]')!;
  }

  // ---------------------------------------------------------------------------
  // Event Binding
  // ---------------------------------------------------------------------------

  private clearPointers(): void {
    this.activePointers.clear();
    this.pointerDownPos = null;
    this.isTouchDragMoving = false;
  }

  private startTravel(): void {
    // Keep the first frame responsive without applying a previous stall to a new command.
    this.lastFrameMs = Math.max(this.lastFrameMs, performance.now() - 1000 / 60);
  }

  private updateTouchDrag(x: number, y: number, move?: PointerEvent): void {
    const origin = this.pointerDownPos;
    if (!origin || this.renderer?.getTargetingMode()) return;
    const dx = x - origin.x;
    const dy = y - origin.y;
    const distance = Math.hypot(dx, dy);
    if (!this.isTouchDragMoving) {
      // A drag that returned to center can arrive as one coalesced move.
      origin.maxDistance = Math.max(origin.maxDistance, distance);
      for (const point of move?.getCoalescedEvents?.() ?? []) {
        origin.maxDistance = Math.max(origin.maxDistance, Math.hypot(point.clientX - origin.x, point.clientY - origin.y));
      }
      if (distance <= TOUCH_DRAG_START) return;
      if (move && distance <= TAP_SLOP && move.timeStamp - origin.time < TOUCH_TAP_MS) return;
      this.isTouchDragMoving = true;
      this.sim.cancelWalkPath();
      this.sim.setPaused(false);
      this.startTravel();
    }
    const gain = Math.max(0, distance - TOUCH_DEAD_ZONE) / (TOUCH_FULL_SPEED - TOUCH_DEAD_ZONE);
    const scale = Math.min(1, gain) / Math.max(1, distance);
    this.sim.setTouchAnalog(dx * scale, dy * scale);
  }

  private bindDomEvents(): void {
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    document.addEventListener('visibilitychange', this.boundBlur);

    this.containerEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const actionBtn = target.closest<HTMLElement>('[data-action]');
      if (actionBtn) {
        this.handleAction(actionBtn.dataset.mob === 'speed' && this.sim.paused ? 'toggle-pause' : actionBtn.dataset.action ?? '');
        return;
      }

      const wmBtn = target.closest<HTMLElement>('[data-wm]');
      if (wmBtn) {
        this.handleWorldMagicClick(wmBtn.dataset.wm as WorldMagicId);
        return;
      }

      const crestBtn = target.closest<HTMLElement>('[data-castle-id]');
      if (crestBtn) {
        const castleId = crestBtn.dataset.castleId!;
        const castle = this.state.world?.sites.find((s) => s.id === castleId);
        if (castle) {
          this.statusOverlayEl.hidden = true;
          this.renderer?.panTemporarilyTo(castle.x, castle.y, 2.8);
          this.showToast(`Locating ${castle.name}`, 'info');
        }
      }
    });

    this.mapHostEl.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.renderer?.adjustZoom(e.deltaY < 0 ? 1.14 : 0.88);
      },
      { passive: false },
    );

    this.mapHostEl.addEventListener('pointerdown', (e) => {
      if (this.activeEncounter) return;
      this.mapHostEl.setPointerCapture(e.pointerId);
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size >= 2) {
        const pts = Array.from(this.activePointers.values());
        this.pinchStartDist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        this.pinchStartZoom = this.renderer?.targetZoom ?? 0.6;
        this.pointerDownPos = null;
        this.isTouchDragMoving = false;
        this.sim.setTouchAnalog(0, 0);
        return;
      }

      if (e.button === 0) {
        this.pointerDownPos = { x: e.clientX, y: e.clientY, time: e.timeStamp, maxDistance: 0, holdFrames: 0 };
        this.isTouchDragMoving = false;
      }
    });

    this.mapHostEl.addEventListener('pointermove', (e) => {
      if (this.activeEncounter) return;

      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (this.activePointers.size === 2 && this.pinchStartDist > 10) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        this.renderer?.setZoom(this.pinchStartZoom * (dist / this.pinchStartDist));
        return;
      }

      if (e.pointerType === 'touch' && this.activePointers.size === 1 && this.activePointers.has(e.pointerId)) {
        this.updateTouchDrag(e.clientX, e.clientY, e);
        return;
      }

      if (e.pointerType === 'mouse' && this.renderer) {
        const worldPt = this.renderer.screenToWorld(e.clientX, e.clientY);
        if (worldPt) {
          this.renderer.setHoverWorldPos(worldPt);
          if (!this.renderer.getTargetingMode()) {
            const lmId = this.renderer.pickLandmarkAt(worldPt.x, worldPt.y);
            const target = lmId ? this.findLandmarkCoords(lmId) : worldPt;
            this.sim.computeHoverPreview(target.x, target.y);
          }
        }
      }
    });

    const handlePointerEnd = (e: PointerEvent) => {
      if (!this.activePointers.has(e.pointerId)) return;
      const wasSingle = this.activePointers.size === 1 && e.type === 'pointerup';
      this.activePointers.delete(e.pointerId);

      if (this.isTouchDragMoving) {
        this.isTouchDragMoving = false;
        this.sim.setTouchAnalog(0, 0);
      }

      if (wasSingle && this.pointerDownPos && !this.activeEncounter) {
        const origin = this.pointerDownPos;
        const maxDistance = Math.max(origin.maxDistance, Math.hypot(e.clientX - origin.x, e.clientY - origin.y));
        // Classify by the gesture itself, even if pointerup waited behind a frame.
        const heldDrag = origin.maxDistance > TOUCH_DRAG_START && e.timeStamp - origin.time >= TOUCH_TAP_MS;
        if (!heldDrag && maxDistance <= TAP_SLOP && this.renderer) {
          const worldPt = this.renderer.screenToWorld(e.clientX, e.clientY);
          if (worldPt) {
            this.startTravel();
            this.handleMapClick(worldPt.x, worldPt.y);
          }
        }
      }
      this.pointerDownPos = null;
    };

    this.mapHostEl.addEventListener('pointerup', handlePointerEnd);
    this.mapHostEl.addEventListener('pointercancel', handlePointerEnd);
    this.mapHostEl.addEventListener('lostpointercapture', handlePointerEnd);
    this.mapHostEl.addEventListener('pointerleave', () => {
      this.sim.clearHoverPreview();
      this.renderer?.setHoverWorldPos(null);
    });

    this.bindMinimapClicks(this.minimapCanvas);
  }

  private bindMinimapClicks(canvas: HTMLCanvasElement, closeModalOnClick = false): void {
    canvas.addEventListener('click', (e) => {
      if (this.activeEncounter) return;
      const rect = canvas.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const wx = nx * this.map.width * TILE_SIZE;
      const wy = ny * this.map.height * TILE_SIZE;

      if (e.shiftKey) {
        this.renderer?.panTemporarilyTo(wx, wy, 3.0);
        if (closeModalOnClick) this.statusOverlayEl.hidden = true;
        return;
      }

      if (this.renderer?.getTargetingMode()?.kind === 'leap_of_fate') {
        this.executeTargetingClick(wx, wy);
        if (closeModalOnClick) this.statusOverlayEl.hidden = true;
        return;
      }

      const lmId = this.renderer?.pickLandmarkAt(wx, wy, 90) ?? null;
      const dest = lmId ? this.findLandmarkCoords(lmId) : { x: wx, y: wy };
      this.startTravel();
      this.sim.commandWalkTo(dest.x, dest.y, lmId);
      if (closeModalOnClick) this.statusOverlayEl.hidden = true;
    });
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (e.repeat || document.hidden) return;
    if (this.containerEl.closest('[inert]') && e.code !== 'Escape') return;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.renderer?.getTargetingMode()) {
        this.setTargetingMode(null);
        return;
      }
      if (!this.questsOverlayEl.hidden) {
        this.questsOverlayEl.hidden = true;
        return;
      }
      if (!this.statusOverlayEl.hidden) {
        this.statusOverlayEl.hidden = true;
        return;
      }
      if (this.activeEncounter) return;
      this.sim.setPaused(true);
      this.callbacks.onPauseMenu();
      return;
    }

    if (this.activeEncounter || !this.questsOverlayEl.hidden || !this.statusOverlayEl.hidden) return;

    if (e.code === 'Space') {
      e.preventDefault();
      this.sim.togglePause();
      this.refreshHud();
      return;
    }
    if (e.code === 'KeyB' || (e.code === 'KeyD' && e.shiftKey)) {
      e.preventDefault();
      this.handleAction('deck');
      return;
    }
    if (e.code === 'KeyQ') {
      e.preventDefault();
      this.openQuestsModal();
      return;
    }
    if (e.code === 'KeyC') {
      this.renderer?.snapCameraToPlayer();
      return;
    }
    if (e.code === 'KeyM') {
      this.handleAction('overview');
      return;
    }
    if (e.code === 'Equal' || e.code === 'NumpadAdd') {
      this.renderer?.adjustZoom(1.18);
      return;
    }
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
      this.renderer?.adjustZoom(0.84);
      return;
    }

    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      if (e.code.startsWith('Arrow')) e.preventDefault();
      const wasPaused = this.sim.paused;
      this.startTravel();
      this.sim.setKeyState(e.code, true);
      if (wasPaused) this.refreshHud();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (this.sim.isKeyDown(e.code) && !document.hidden && !this.sim.paused) {
      // Account for a short press that ended between animation frames.
      const now = performance.now();
      this.advanceSimulation(e.timeStamp > 0 && e.timeStamp <= now ? e.timeStamp : now);
    }
    this.sim.setKeyState(e.code, false);
  }

  private handleAction(action: string): void {
    switch (action) {
      case 'deck':
        this.sim.setPaused(true);
        this.callbacks.onOpenDeckbuilder();
        break;
      case 'quests':
        this.openQuestsModal();
        break;
      case 'open-status':
        this.openStatusModal();
        break;
      case 'cycle-speed':
        this.sim.cycleSpeed();
        this.refreshHud();
        break;
      case 'toggle-pause':
        this.sim.togglePause();
        this.refreshHud();
        break;
      case 'menu':
        this.sim.setPaused(true);
        this.callbacks.onPauseMenu();
        break;
      case 'center':
        this.renderer?.snapCameraToPlayer();
        break;
      case 'overview':
        this.renderer?.toggleOverviewZoom();
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Phone World Magic, Castles & Parchment Minimap Classic Modal
  // ---------------------------------------------------------------------------

  private openStatusModal(): void {
    this.clearToasts();
    this.sim.setPaused(true);
    const s = this.state;
    const limit = this.sim.getDominionThreshold();
    const castles = s.world?.sites.filter((site) => site.kind === 'castle') ?? [];

    this.statusOverlayEl.innerHTML = `
      <div class="ow-status-dialog stone-frame" role="dialog" aria-modal="true" aria-label="World Status and Spell of Dominion">
        <div class="ow-enc-titlebar">
          <span class="font-display">${escapeHtml(s.wizardName)} — Day ${Math.max(1, Math.floor(s.day))}</span>
          <button type="button" class="ornate-btn ow-mini-btn" data-sclose="1">Close</button>
        </div>
        <div class="ow-status-body">
          <div class="ow-status-hero stone-inset">
            <img class="ow-status-hero-img" src="${statusCouncil}" alt="The Five Wizards of Shandalar" />
          </div>
          <div class="ow-status-dominion">
            <div class="ow-status-section-title font-display">Spell of Dominion</div>
            <div class="ow-status-castles tabular-nums">
              ${GUILDLORD_META.map((g) => {
                const taps = s.townSiegeTaps[g.color] ?? 0;
                const castle = castles.find((c) => c.id === g.castleId);
                const fell = Boolean(castle && (castle.cleared || s.clearedDungeons.includes(castle.dungeonId)));
                return `
                  <button type="button" class="ow-crest ow-crest--${g.color} ${fell ? 'ow-crest--cleared' : ''}" data-castle-id="${g.castleId}" title="${escapeHtml(g.castleName)} (${escapeHtml(g.name)})">
                    <span class="ow-crest-gem ow-crest-gem--${g.color}">${g.color}</span>
                    <span class="ow-crest-taps">${fell ? 'Won' : `${taps}/${limit}`}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
          <div class="ow-status-map-wrap stone-inset">
            <canvas class="ow-status-minimap pixel-art" width="192" height="144"></canvas>
          </div>
          <div class="ow-status-section-title font-display">Elemental Amulets</div>
          <div class="ow-amulets-strip tabular-nums">
            ${(['W', 'U', 'B', 'R', 'G'] as ManaColor[])
              .map(
                (c) => `
              <span class="ow-amulet-cell stone-inset">
                <canvas class="ow-amulet-canvas pixel-art" data-amulet-canvas="${c}" width="18" height="25"></canvas>
                <strong>${s.amulets[c] ?? 0}</strong>
              </span>`,
              )
              .join('')}
          </div>
          <div class="ow-status-section-title font-display">World Magic</div>
          <div class="ow-status-wm-grid">
            ${ALL_WORLD_MAGICS.map((wm) => {
              const owned = this.sim.hasWorldMagic(wm.id);
              const ready = owned && wm.mode === 'active' && (!wm.amuletColor || (s.amulets[wm.amuletColor] ?? 0) >= 1);
              return `
                <button type="button" class="ow-wm-slot ${owned ? 'ow-wm-slot--owned' : 'ow-wm-slot--locked'} ${ready ? 'ow-wm-slot--ready' : ''}" data-wm="${wm.id}" title="${escapeHtml(wm.name)}: ${escapeHtml(wm.desc)}">
                  <canvas class="ow-wm-canvas pixel-art" data-wm-canvas="${wm.id}" width="38" height="40"></canvas>
                </button>
              `;
            }).join('')}
          </div>
          <div class="ow-status-footer">
            <button type="button" class="ornate-btn ow-mini-btn" data-sact="pause">${this.sim.paused ? 'Resume' : 'Pause'}</button>
            <button type="button" class="ornate-btn ow-mini-btn" data-sact="center">Center Wizard</button>
          </div>
        </div>
      </div>
    `;

    this.statusOverlayEl.hidden = false;
    this.paintStaticHudSprites();
    const modalMap = this.statusOverlayEl.querySelector<HTMLCanvasElement>('.ow-status-minimap');
    if (modalMap) {
      this.renderMinimapTo(modalMap);
      this.bindMinimapClicks(modalMap, true);
    }

    this.statusOverlayEl.onclick = (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target === this.statusOverlayEl || target.closest('[data-sclose]')) {
        this.statusOverlayEl.hidden = true;
        if (!this.state.pausedOnExit) this.sim.setPaused(false);
        return;
      }
      const sact = target.closest<HTMLElement>('[data-sact]')?.dataset.sact;
      if (sact === 'pause') {
        this.sim.togglePause();
        this.statusOverlayEl.hidden = true;
        this.refreshHud();
      } else if (sact === 'center') {
        this.renderer?.snapCameraToPlayer();
        this.statusOverlayEl.hidden = true;
        if (!this.state.pausedOnExit) this.sim.setPaused(false);
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Map Clicks & World Magic Targeting
  // ---------------------------------------------------------------------------

  private handleMapClick(worldX: number, worldY: number): void {
    if (this.renderer?.getTargetingMode()) {
      this.executeTargetingClick(worldX, worldY);
      return;
    }

    const enemy = this.renderer?.pickEnemyAt(worldX, worldY + 22, 46);
    if (enemy && this.sim.bountyTarget(enemy.entityId)) {
      this.sim.commandWalkTo(enemy.x, enemy.y, enemy.entityId);
      return;
    }
    const lmId = this.renderer?.pickLandmarkAt(worldX, worldY) ?? null;
    if (lmId) {
      const dest = this.findLandmarkCoords(lmId);
      this.sim.commandWalkTo(dest.x, dest.y, lmId);
      return;
    }

    const path = this.sim.commandWalkTo(worldX, worldY, null);
    if (!path) {
      this.showToast('Cannot walk across deep ocean.', 'warn');
    }
  }

  private handleWorldMagicClick(spellId: WorldMagicId): void {
    const meta = ALL_WORLD_MAGICS.find((m) => m.id === spellId);
    if (!meta) return;

    if (!this.sim.hasWorldMagic(spellId)) {
      this.showToast(`${meta.name}: Learn at a Major City Wizard Guild.`, 'info');
      return;
    }

    if (meta.mode === 'passive') {
      this.showToast(`${meta.name}: ${meta.desc}`, 'info');
      return;
    }

    if (meta.amuletColor && (this.state.amulets[meta.amuletColor] ?? 0) < 1) {
      this.showToast(`Requires 1 ${meta.amuletColor} Amulet to cast ${meta.name}.`, 'warn');
      return;
    }

    this.statusOverlayEl.hidden = true;

    if (spellId === 'quickening' || spellId === 'conjurers_will') {
      const res = this.sim.castWorldMagic(spellId);
      if (!res.ok) this.showToast(res.message, 'warn');
      this.refreshHud();
      return;
    }

    if (spellId === 'leap_of_fate') {
      this.setTargetingMode({ kind: 'leap_of_fate' });
      return;
    }

    if (spellId === 'sword_of_resistance') {
      const besieged = this.state.world?.towns.filter((t) => t.underSiegeByColor !== null) ?? [];
      if (besieged.length === 0) {
        this.showToast('No town is currently under siege.', 'info');
        return;
      }
      if (besieged.length === 1) {
        const res = this.sim.castWorldMagic('sword_of_resistance', { townId: besieged[0]!.id });
        if (!res.ok) this.showToast(res.message, 'warn');
        this.renderer?.snapCameraToPlayer();
        this.refreshHud();
        return;
      }
      this.setTargetingMode({ kind: 'sword_of_resistance' });
      return;
    }

    if (spellId === 'staff_of_thunder') {
      this.setTargetingMode({ kind: 'staff_of_thunder' });
    }
  }

  private setTargetingMode(mode: TargetingMode): void {
    this.renderer?.setTargetingMode(mode);
    if (!mode) {
      this.targetBannerEl.hidden = true;
      return;
    }

    this.sim.setPaused(true);

    if (mode.kind === 'leap_of_fate') {
      this.targetBannerEl.innerHTML = `
        <span><strong>Leap of Fate</strong> (1 Blue Amulet) — Click land on map to teleport.</span>
        <button type="button" class="ornate-btn ow-mini-btn" data-tact="cancel">Cancel</button>
      `;
    } else if (mode.kind === 'sword_of_resistance') {
      this.targetBannerEl.innerHTML = `
        <span><strong>Sword of Resistance</strong> (1 White Amulet) — Click a besieged town.</span>
        <button type="button" class="ornate-btn ornate-btn--primary ow-mini-btn" data-tact="sword-first">Teleport</button>
        <button type="button" class="ornate-btn ow-mini-btn" data-tact="cancel">Cancel</button>
      `;
    } else if (mode.kind === 'staff_of_thunder') {
      this.targetBannerEl.innerHTML = `
        <span><strong>Staff of Thunder</strong> (1 Red Amulet) — Click a creature to destroy.</span>
        <button type="button" class="ornate-btn ornate-btn--danger ow-mini-btn" data-tact="zap-nearest">Strike Nearest</button>
        <button type="button" class="ornate-btn ow-mini-btn" data-tact="cancel">Cancel</button>
      `;
    }

    this.targetBannerEl.hidden = false;
    this.targetBannerEl.onclick = (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-tact]');
      if (!btn) return;
      const act = btn.dataset.tact;
      if (act === 'cancel') {
        this.setTargetingMode(null);
      } else if (act === 'zap-nearest') {
        const res = this.sim.castWorldMagic('staff_of_thunder');
        if (!res.ok) this.showToast(res.message, 'warn');
        this.setTargetingMode(null);
        this.refreshHud();
      } else if (act === 'sword-first') {
        const res = this.sim.castWorldMagic('sword_of_resistance');
        if (!res.ok) this.showToast(res.message, 'warn');
        this.renderer?.snapCameraToPlayer();
        this.setTargetingMode(null);
        this.refreshHud();
      }
    };
  }

  private executeTargetingClick(worldX: number, worldY: number): void {
    const mode = this.renderer?.getTargetingMode();
    if (!mode) return;

    if (mode.kind === 'leap_of_fate') {
      const res = this.sim.castWorldMagic('leap_of_fate', { worldX, worldY });
      if (res.ok) {
        this.renderer?.snapCameraToPlayer();
        this.setTargetingMode(null);
        this.refreshHud();
      } else {
        this.showToast(res.message, 'warn');
      }
    } else if (mode.kind === 'sword_of_resistance') {
      const lmId = this.renderer?.pickLandmarkAt(worldX, worldY, 64);
      const town = this.state.world?.towns.find((t) => t.id === lmId && t.underSiegeByColor);
      if (!town) {
        this.showToast('Select a town under siege.', 'warn');
        return;
      }
      const res = this.sim.castWorldMagic('sword_of_resistance', { townId: town.id });
      if (res.ok) {
        this.renderer?.snapCameraToPlayer();
        this.setTargetingMode(null);
        this.refreshHud();
      } else {
        this.showToast(res.message, 'warn');
      }
    } else if (mode.kind === 'staff_of_thunder') {
      const ent = this.renderer?.pickEnemyAt(worldX, worldY, 56);
      if (!ent) {
        this.showToast('Click directly on a creature, or press Strike Nearest.', 'warn');
        return;
      }
      const res = this.sim.castWorldMagic('staff_of_thunder', { entityId: ent.entityId });
      if (res.ok) {
        this.setTargetingMode(null);
        this.refreshHud();
      } else {
        this.showToast(res.message, 'warn');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Authentic 1997 Encounter / Ante Dialog (Real 1997 Portrait + 5:7 Scryfall Cards)
  // ---------------------------------------------------------------------------

  private openEncounterDialog(enc: OverworldEncounter): void {
    this.clearToasts();
    this.statusOverlayEl.hidden = true;
    this.activeEncounter = enc;
    this.sleightUsedForEncounter = false;
    if (!this.cardIndex && !cardArtLoader.getEntry('Mountain')) {
      void ensureCardIndex().then((idx) => {
        this.cardIndex = idx;
        if (this.activeEncounter && !this.destroyed) {
          this.renderEncounterDialog();
        }
      });
    }
    this.renderEncounterDialog();
    this.encounterOverlayEl.hidden = false;
  }

  private closeEncounterDialog(resumeSim = true): void {
    this.disposeEncounterCardFaces?.();
    this.disposeEncounterCardFaces = null;
    this.activeEncounter = null;
    this.encounterOverlayEl.hidden = true;
    this.encounterOverlayEl.innerHTML = '';
    if (resumeSim) {
      this.sim.setPaused(false);
    }
  }

  private renderAnteCardSlotHtml(label: string, cardName: string | null, highlightNemesis = false): string {
    if (!cardName) {
      return `
        <div class="ow-ante-col">
          <div class="ow-ante-caption">${escapeHtml(label)}</div>
          <div class="ow-ante-card-frame ow-ante-card-empty stone-inset">
            <span>Gold &amp; Spoils</span>
          </div>
        </div>
      `;
    }

    const entry = this.cardIndex?.get(cardName) ?? cardArtLoader.getEntry(cardName);

    return `
      <div class="ow-ante-col">
        <div class="ow-ante-caption ${highlightNemesis ? 'ow-ante-caption--nemesis' : ''}">${escapeHtml(label)}</div>
        <div class="ow-ante-card-frame ${highlightNemesis ? 'ow-ante-card-frame--nemesis' : ''}" title="${escapeHtml(cardName)}">
          ${renderCardFacePlaceholderHtml(
            { cardName, scryfallId: entry?.scryfallId },
            'hand',
            'ow-ante-face-host',
          )}
        </div>
        <div class="ow-ante-card-name">${escapeHtml(cardName)}</div>
      </div>
    `;
  }

  private renderEncounterDialog(): void {
    const enc = this.activeEncounter;
    if (!enc) return;

    const arch = enc.archetype;
    const isArzakon = Boolean(enc.isArzakon || arch.isArzakon);
    const enemyLife = isArzakon
      ? DIFFICULTY_CONFIGS[this.state.difficulty].arzakonStartingLife
      : arch.life + DIFFICULTY_CONFIGS[this.state.difficulty].enemyLifeBonus;

    const canBribe = !enc.isArzakon && !enc.isSiege && !enc.isLair && arch.bribeGold < 99999;
    const hasBribeGold = this.state.gold >= arch.bribeGold;
    const bribeAmulet = arch.bribeAmulet ?? null;
    const hasBribeAmulet = bribeAmulet ? (this.state.amulets[bribeAmulet] ?? 0) >= 1 : false;

    const canSleight =
      this.sim.hasWorldMagic('sleight_of_hand') &&
      !this.sleightUsedForEncounter &&
      Boolean(enc.playerAnteCard) &&
      !enc.isArzakon;

    const canThunder =
      !enc.isArzakon && !enc.isLair &&
      !arch.isBoss &&
      this.sim.hasWorldMagic('staff_of_thunder') &&
      this.state.amulets.R >= 1;

    const canFlee = !enc.isArzakon;

    const enemyStakeLabel =
      enc.nemesisCards.length > 0 ? 'Reclaim Stolen Card' : 'Enemy Ante';
    const enemyStakeCard =
      enc.nemesisCards.length > 0 ? enc.nemesisCards[0]! : enc.enemyAnteCard;

    const noticeHtml =
      enc.nemesisCards.length > 0
        ? `<div class="ow-enc-notice ow-enc-notice--nemesis">
             NEMESIS: This foe carries your stolen <strong>${escapeHtml(enc.nemesisCards.join(', '))}</strong>. Defeat them to reclaim it.
           </div>`
        : enc.isSiege
          ? `<div class="ow-enc-notice ow-enc-notice--siege">
               SIEGE FORCE: Marching on <strong>${escapeHtml(enc.siegeTown?.name ?? 'a town')}</strong>. Defeat them to lift the siege.
             </div>`
          : enc.isArzakon
            ? `<div class="ow-enc-notice ow-enc-notice--arzakon">
                 FINAL BATTLE: Each point of life Arzakon loses banishes him for 10 additional years.
               </div>`
            : '';

    const showAnte = Boolean(enc.playerAnteCard || enemyStakeCard);
    const anteHtml = showAnte
      ? `<div class="ow-enc-ante stone-inset">
           ${this.renderAnteCardSlotHtml('Your Ante', enc.playerAnteCard, false)}
           <div class="ow-ante-vs font-display">VS</div>
           ${this.renderAnteCardSlotHtml(enemyStakeLabel, enemyStakeCard, enc.nemesisCards.length > 0)}
         </div>`
      : '';

    const portraitInfo = getEnemy1997Portrait(arch);
    const portraitMediaHtml =
      portraitInfo.kind === 'standalone'
        ? `<img class="ow-enc-portrait-img" src="${portraitInfo.url}" alt="${escapeHtml(arch.name)}" />`
        : `<canvas class="ow-enc-portrait-img" data-enc-face="${portraitInfo.frameIndex}" width="84" height="104"></canvas>`;

    this.disposeEncounterCardFaces?.();
    this.disposeEncounterCardFaces = null;

    this.encounterOverlayEl.innerHTML = `
      <div class="ow-enc-dialog stone-frame" role="dialog" aria-modal="true" aria-label="Encounter with ${escapeHtml(arch.name)}">
        <div class="ow-enc-titlebar">
          <span class="font-display">${escapeHtml(arch.name)}</span>
          <span class="ow-enc-life tabular-nums">Life ${enemyLife}</span>
        </div>

        <div class="ow-enc-body parchment-panel">
          <div class="ow-enc-header">
            <div class="ow-enc-portrait stone-inset">${portraitMediaHtml}</div>
            <div class="ow-enc-meta">
              <div class="ow-enc-role">${escapeHtml(arch.title)}</div>
              <p class="ow-enc-taunt">"${escapeHtml(arch.flavorQuote)}"</p>
            </div>
          </div>

          ${this.sim.bountyTarget(enc.entity.entityId) ? '<div class="ow-enc-notice">◆ Quest target — win this duel.</div>' : ''}
          ${noticeHtml}
          ${anteHtml}
        </div>

        <div class="ow-enc-actions">
          <button type="button" class="ornate-btn ornate-btn--primary" data-enc="duel">Duel</button>
          ${
            canBribe
              ? `<button type="button" class="ornate-btn" data-enc="bribe-gold" ${hasBribeGold ? '' : 'disabled'}>
                   <span class="ow-btn-inline">Bribe (<span class="tabular-nums">${arch.bribeGold}g</span>)</span>
                 </button>`
              : ''
          }
          ${
            canBribe && bribeAmulet
              ? `<button type="button" class="ornate-btn" data-enc="bribe-amulet" ${hasBribeAmulet ? '' : 'disabled'}>
                   Offer ${bribeAmulet} Amulet
                 </button>`
              : ''
          }
          ${
            canSleight
              ? `<button type="button" class="ornate-btn" data-enc="sleight">Swap Ante</button>`
              : ''
          }
          ${
            canThunder
              ? `<button type="button" class="ornate-btn ornate-btn--danger" data-enc="thunder">Thunder</button>`
              : ''
          }
          ${
            canFlee
              ? `<button type="button" class="ornate-btn" data-enc="flee">Flee</button>`
              : ''
          }
        </div>
      </div>
    `;

    // Paint real 1997 `16faces.png` enemy portrait cleanly
    const faceCanvas = this.encounterOverlayEl.querySelector<HTMLCanvasElement>('[data-enc-face]');
    if (faceCanvas && this.facesImg) {
      const fIdx = Number(faceCanvas.dataset.encFace ?? 0);
      drawPortrait(faceCanvas, this.facesImg, fIdx);
    }

    // Bind unified shared `src/cards` Ante Card Faces (respects Classic Full Card & Vector Cut Art live!)
    if (getCardViewMode() === 'vector') {
      void cardArtLoader.ensureDisplayRulesLoaded();
    }
    this.disposeEncounterCardFaces = bindCardFacePlaceholders(
      this.encounterOverlayEl,
      (cardName): CardFaceModel | null => {
        const entry = this.cardIndex?.get(cardName) ?? cardArtLoader.getEntry(cardName);
        if (!entry) return { cardName };
        return {
          cardName: entry.name,
          scryfallId: entry.scryfallId,
          preferredSet: entry.preferredSet,
          manaCost: entry.manaCost,
          colors: entry.colors,
          typeLine: entry.typeLine,
          power: entry.power ?? null,
          toughness: entry.toughness ?? null,
          keywords: entry.keywords,
        };
      },
    );

    this.encounterOverlayEl.onclick = (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-enc]');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.enc;
      const disengageEncounter = () => {
        if (enc.isLair && enc.lairSite) {
          this.sim.grantReturnGrace(enc.lairSite.id, enc.entity.entityId);
        } else if (enc.isArzakon) {
          this.sim.grantReturnGrace('sanctum-arzakon', enc.entity.entityId);
        } else {
          this.sim.disengageEnemy(enc.entity.entityId, false);
        }
      };

      if (act === 'duel') {
        const chosen = this.activeEncounter;
        this.closeEncounterDialog(false);
        if (chosen) this.callbacks.onStartDuel(chosen);
      } else if (act === 'bribe-gold') {
        this.state.gold = Math.max(0, this.state.gold - arch.bribeGold);
        this.audio?.playSfx('goldCoin');
        disengageEncounter();
        this.showToast(`Paid ${arch.bribeGold} gold. ${arch.name} lets you pass.`, 'info');
        this.closeEncounterDialog(true);
        this.refreshHud();
        this.callbacks.onStateMutated?.();
      } else if (act === 'bribe-amulet' && bribeAmulet) {
        this.state.amulets[bribeAmulet] = Math.max(0, (this.state.amulets[bribeAmulet] ?? 0) - 1);
        disengageEncounter();
        this.showToast(`Offered 1 ${bribeAmulet} Amulet. ${arch.name} withdraws.`, 'info');
        this.closeEncounterDialog(true);
        this.refreshHud();
        this.callbacks.onStateMutated?.();
      } else if (act === 'sleight') {
        const nextAnte = this.sim.pickRandomAnteCardFromActiveDeck(enc.playerAnteCard);
        if (nextAnte) {
          enc.playerAnteCard = nextAnte;
          this.sleightUsedForEncounter = true;
          this.showToast(`Swapped ante card to ${nextAnte}.`, 'gold');
          this.renderEncounterDialog();
        }
      } else if (act === 'thunder') {
        const res = this.sim.castWorldMagic('staff_of_thunder', { entityId: enc.entity.entityId });
        if (res.ok) {
          this.closeEncounterDialog(true);
          this.refreshHud();
        }
      } else if (act === 'flee') {
        disengageEncounter();
        this.showToast(`Fled from ${arch.name}.`, 'info');
        this.closeEncounterDialog(true);
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Classic 1997 Quests & Rumors Scroll Dialog
  // ---------------------------------------------------------------------------

  private openQuestsModal(): void {
    this.clearToasts();
    this.statusOverlayEl.hidden = true;
    this.sim.setPaused(true);
    const quests = this.state.activeQuests;
    const rumors = this.state.knownRumors;
    const nemesis = this.state.nemesisCards;

    const questRows =
      quests.length === 0
        ? `<p class="ow-empty">No active quests. Visit a Village or City Tavern to accept commissions.</p>`
        : quests
            .map((q) => {
              const locId = q.completed ? q.originTownId
                : q.kind === 'slay_roamer' ? q.targetEntityId : q.targetTownId ?? q.targetDungeonId;
              const foe = q.kind === 'slay_roamer' && !q.completed
                ? this.state.world?.roamers.find(r => r.entityId === locId) : undefined;
              const directions = foe?.defeated && foe.respawnDay
                ? `Banished until day ${foe.respawnDay}. Return then to duel this foe.`
                : questDirections(this.state, q);
              return `
                <div class="ow-scroll-row">
                  <div class="ow-scroll-row-head">
                    <strong>${escapeHtml(q.title)}</strong>
                    <span class="tabular-nums">${q.completed ? 'Complete' : `${q.progressCount}/${q.targetCount}`}</span>
                  </div>
                  <p>${escapeHtml(q.description)}</p>
                  <strong>${escapeHtml(directions)}</strong>
                  <div class="ow-scroll-row-foot">
                    <span>Reward: ${q.reward.gold}g${q.reward.manaLinkTownId && !this.state.manaLinkedTownIds.includes(q.reward.manaLinkTownId) ? ' + Mana Link' : ''}${q.reward.amuletColor ? ' + Amulet' : ''}${q.reward.cardName ? ` + ${escapeHtml(q.reward.cardName)}` : ''}</span>
                    ${!locId ? `<button type="button" class="ornate-btn ow-mini-btn" data-dismiss="${escapeHtml(q.id)}">Dismiss</button>` : ''}
                    ${locId && !foe?.defeated ? `
                      <button type="button" class="ornate-btn ow-mini-btn" data-locate="${escapeHtml(locId)}">Locate</button>
                      <button type="button" class="ornate-btn ow-mini-btn" data-walk="${escapeHtml(locId)}">Walk</button>
                    ` : ''}
                  </div>
                </div>
              `;
            })
            .join('');

    const rumorRows =
      rumors.length === 0
        ? `<p class="ow-empty">No dungeon rumors yet. Speak to the Wise Man in any Tavern.</p>`
        : rumors
            .map(
              (r) => `
              <div class="ow-scroll-row">
                <div class="ow-scroll-row-head">
                  <strong>${escapeHtml(r.cardName)}</strong>
                  <span>${escapeHtml(r.dungeonName)}</span>
                </div>
                <p>${escapeHtml(r.hintText)}</p>
                <div class="ow-scroll-row-foot">
                  <span>${r.advantageHint ? `Rule: ${escapeHtml(r.advantageHint)}` : 'Dungeon Vault'}</span>
                  <button type="button" class="ornate-btn ow-mini-btn" data-locate="${r.dungeonId}">Locate</button>
                </div>
              </div>`,
            )
            .join('');

    const nemesisRows =
      nemesis.length === 0
        ? ''
        : `<h3 class="font-display ow-scroll-subhead">Stolen Cards (${nemesis.length})</h3>` +
          nemesis
            .map(
              (n) => `
              <div class="ow-scroll-row">
                <div class="ow-scroll-row-head">
                  <strong>${escapeHtml(n.cardName)}</strong>
                  <span>Held by ${escapeHtml(n.holderName)}</span>
                </div>
                <p>Lost on Day ${Math.max(1, Math.floor(n.lostOnDay))} (${escapeHtml(n.biome)}). Defeat them to reclaim it.</p>
              </div>`,
            )
            .join('');

    this.questsOverlayEl.innerHTML = `
      <div class="ow-quests-dialog stone-frame" role="dialog" aria-modal="true" aria-label="Quests and Rumors">
        <div class="ow-enc-titlebar">
          <span class="font-display">Quests &amp; Rumors</span>
          <button type="button" class="ornate-btn ow-mini-btn" data-qclose="1">Close</button>
        </div>
        <div class="ow-quests-scroll parchment-panel">
          <h3 class="font-display ow-scroll-subhead">Active Quests (${quests.length})</h3>
          ${questRows}
          <h3 class="font-display ow-scroll-subhead">Dungeon Rumors (${rumors.length})</h3>
          ${rumorRows}
          ${nemesisRows}
        </div>
      </div>
    `;
    this.questsOverlayEl.hidden = false;

    this.questsOverlayEl.onclick = (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target === this.questsOverlayEl || target.closest('[data-qclose]')) {
        this.questsOverlayEl.hidden = true;
        if (!this.state.pausedOnExit) this.sim.setPaused(false);
        return;
      }
      const dismissId = target.closest<HTMLElement>('[data-dismiss]')?.dataset.dismiss;
      if (dismissId) {
        this.state.activeQuests = quests.filter(q => q.id !== dismissId);
        this.callbacks.onStateMutated?.();
        this.openQuestsModal();
        return;
      }
      const walkId = target.closest<HTMLElement>('[data-walk]')?.dataset.walk;
      if (walkId) {
        const coords = this.findLandmarkCoords(walkId);
        this.questsOverlayEl.hidden = true;
        this.renderer?.snapCameraToPlayer();
        if (!this.sim.commandWalkTo(coords.x, coords.y, walkId)) {
          this.showToast('No path to this target.', 'warn');
        }
        return;
      }
      const locBtn = target.closest<HTMLElement>('[data-locate]');
      if (locBtn) {
        const id = locBtn.dataset.locate!;
        const coords = this.findLandmarkCoords(id);
        this.questsOverlayEl.hidden = true;
        if (!this.state.pausedOnExit) this.sim.setPaused(false);
        this.renderer?.panTemporarilyTo(coords.x, coords.y, 3.0);
        this.showToast(`Located ${this.findLandmarkLabel(id) ?? 'target'}.`, 'info');
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Main Loop, HUD Refresh & Parchment Minimap
  // ---------------------------------------------------------------------------

  private advanceSimulation(nowMs: number): void {
    if (nowMs <= this.lastFrameMs) return;
    const elapsed = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    if (!document.hidden && !this.root.inert && !this.activeEncounter &&
        this.statusOverlayEl.hidden && this.questsOverlayEl.hidden) {
      this.sim.update(elapsed);
    }
  }

  private tick(nowMs: number): void {
    if (this.destroyed) return;
    const origin = this.pointerDownPos;
    // A stationary thumb sends no further moves. Let queued input drain across
    // frames before steering, even when one long task crossed the tap deadline.
    if (origin && origin.maxDistance > TOUCH_DRAG_START && !this.isTouchDragMoving &&
        nowMs - origin.time >= TOUCH_TAP_MS && ++origin.holdFrames > TOUCH_HOLD_CONFIRM_FRAMES) {
      const [pointer] = this.activePointers.values();
      if (pointer) this.updateTouchDrag(pointer.x, pointer.y);
    }
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.advanceSimulation(nowMs);
    this.renderer?.renderFrame(dtSec);

    this.hudRefreshAccum += dtSec;
    if (this.hudRefreshAccum >= 0.16) {
      this.hudRefreshAccum = 0;
      this.refreshHud();
      this.renderMinimap();
    }

    this.rafId = requestAnimationFrame((t) => this.tick(t));
  }

  private refreshHud(): void {
    const s = this.state;
    const maxLife = s.baseLife + s.manaLinkedTownIds.length;
    const dayInt = Math.max(1, Math.floor(s.day));
    const foodDisp = Math.max(0, Math.ceil(s.food));
    const limit = this.sim.getDominionThreshold();

    const setText = (sel: string, txt: string) => {
      const el = this.containerEl.querySelector(sel);
      if (el && el.textContent !== txt) el.textContent = txt;
    };

    setText('[data-hud="wizard-name"]', s.wizardName);
    setText('[data-hud="day"]', `Day ${dayInt}`);
    setText('[data-hud="life"]', `${Math.round(s.life)}/${maxLife}`);
    setText('[data-hud="gold"]', `${Math.round(s.gold)}`);
    setText('[data-hud="food"]', `${foodDisp}`);
    setText('[data-hud="links"]', `${s.manaLinkedTownIds.length}`);

    setText('[data-mob="life"]', `${Math.round(s.life)}/${maxLife}`);
    setText('[data-mob="gold"]', `${Math.round(s.gold)}`);
    setText('[data-mob="food"]', `${foodDisp}`);
    setText('[data-mob="day"]', `Day ${dayInt}`);
    const cue = this.containerEl.querySelector<HTMLElement>('.ow-pause-cue');
    if (cue) cue.hidden = !this.sim.paused || !!this.activeEncounter || !!this.renderer?.getTargetingMode();
    const warning = cue?.querySelector<HTMLElement>('[data-hud="gate-warning"]');
    if (warning) warning.hidden = !this.sim.waitingEnemyNearby;
    const mobSpeedEl = this.containerEl.querySelector<HTMLElement>('[data-mob="speed"]');
    if (mobSpeedEl) {
      const speedTxt = this.sim.paused ? 'Play' : `${s.speedMultiplier}x`;
      if (mobSpeedEl.textContent !== speedTxt) mobSpeedEl.textContent = speedTxt;
      mobSpeedEl.classList.toggle('ow-phone-speed--paused', this.sim.paused);
    }

    const foodEl = this.containerEl.querySelector('[data-hud="food"]');
    foodEl?.classList.toggle('ow-val-warn', foodDisp <= 5);

    for (const c of ['W', 'U', 'B', 'R', 'G'] as ManaColor[]) {
      setText(`[data-amulet="${c}"]`, `${s.amulets[c] ?? 0}`);
    }

    const castles = s.world?.sites.filter((site) => site.kind === 'castle') ?? [];
    const besiegedColors = new Set(
      (s.world?.towns ?? [])
        .map((t) => t.underSiegeByColor)
        .filter((c): c is ManaColor => c !== null),
    );

    for (const g of GUILDLORD_META) {
      const taps = s.townSiegeTaps[g.color] ?? 0;
      const castle = castles.find((c) => c.id === g.castleId);
      const fell = Boolean(castle && (castle.cleared || s.clearedDungeons.includes(castle.dungeonId)));
      const tapEl = this.containerEl.querySelector(`[data-taps="${g.color}"]`);
      if (tapEl) {
        tapEl.textContent = fell ? 'Won' : `${taps}/${limit}`;
      }
      const btn = this.containerEl.querySelector<HTMLElement>(`[data-castle-id="${g.castleId}"]`);
      btn?.classList.toggle('ow-crest--siege', !fell && besiegedColors.has(g.color));
      btn?.classList.toggle('ow-crest--cleared', fell);
    }

    for (const wm of ALL_WORLD_MAGICS) {
      const owned = this.sim.hasWorldMagic(wm.id);
      const canAfford = !wm.amuletColor || (s.amulets[wm.amuletColor] ?? 0) >= 1;
      this.containerEl.querySelectorAll<HTMLElement>(`[data-wm="${wm.id}"]`).forEach((btn) => {
        btn.classList.toggle('ow-wm-slot--owned', owned);
        btn.classList.toggle('ow-wm-slot--locked', !owned);
        btn.classList.toggle('ow-wm-slot--ready', owned && wm.mode === 'active' && canAfford);
      });
    }
    this.paintWorldMagicSprites(false);
    this.paintSunMoonClock(false);

    setText('[data-hud="speed-btn"]', `${s.speedMultiplier}x`);
    setText('[data-hud="pause-btn"]', this.sim.paused ? 'Play' : 'Pause');

    const besieged = s.world?.towns.filter((t) => t.underSiegeByColor !== null) ?? [];
    if (besieged.length > 0) {
      const primary = besieged[0]!;
      const daysLeft = Math.max(0, Math.ceil(primary.siegeDaysRemaining ?? 0));
      const canSword = this.sim.hasWorldMagic('sword_of_resistance') && s.amulets.W >= 1;
      this.siegeBannerEl.hidden = false;
      this.siegeBannerEl.innerHTML = `
        <span class="ow-siege-text">
          <strong>${escapeHtml(primary.name)}</strong> under siege (<span class="tabular-nums">${daysLeft}d</span>)
        </span>
        <div class="ow-siege-btns">
          <button type="button" class="ornate-btn ow-mini-btn" data-siege-act="focus" data-town="${primary.id}">Locate</button>
          ${canSword ? `<button type="button" class="ornate-btn ornate-btn--primary ow-mini-btn" data-siege-act="sword" data-town="${primary.id}">Teleport</button>` : ''}
        </div>
      `;
      this.siegeBannerEl.onclick = (e) => {
        const b = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-siege-act]');
        if (!b) return;
        const tid = b.dataset.town!;
        const t = s.world?.towns.find((x) => x.id === tid);
        if (b.dataset.siegeAct === 'focus' && t) {
          this.renderer?.panTemporarilyTo(t.x, t.y, 3.0);
        } else if (b.dataset.siegeAct === 'sword') {
          const res = this.sim.castWorldMagic('sword_of_resistance', { townId: tid });
          if (res.ok) this.renderer?.snapCameraToPlayer();
          this.refreshHud();
        }
      };
    } else {
      this.siegeBannerEl.hidden = true;
    }
  }

  private bakeMinimapBase(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 192;
    c.height = 144;
    const ctx = c.getContext('2d')!;
    const { width, height, terrain, decorSeed } = this.map;
    const sx = c.width / width;
    const sy = c.height / height;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const t = terrain[idx]!;
        // Directional relief stays inside each existing tile. Only this
        // cached underpainting uses the map's fixed decorative variation.
        const lit = (x > 0 && terrain[idx - 1] !== t) || (y > 0 && terrain[idx - width] !== t);
        const shade =
          (x + 1 < width && terrain[idx + 1] !== t) || (y + 1 < height && terrain[idx + width] !== t);
        const grain = decorSeed[idx] >> 7;
        const tone = t === 'ocean'
          ? (lit || shade ? 2 : 0) + grain
          : lit ? 3 : shade ? 0 : 1 + grain;
        ctx.fillStyle = MINIMAP_COLORS[t][tone];
        ctx.fillRect(x * sx, y * sy, Math.ceil(sx), Math.ceil(sy));
        if (this.map.roads[idx]! & 1) {
          ctx.fillStyle = '#e8d49f';
          ctx.fillRect(x * sx, y * sy, Math.max(1.4, sx), Math.max(1.4, sy));
        }
      }
    }
    return c;
  }

  private renderMinimap(): void {
    this.renderMinimapTo(this.minimapCanvas);
  }

  private renderMinimapTo(canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d');
    const world = this.state.world;
    if (!ctx || !world) return;

    const w = canvas.width;
    const h = canvas.height;
    const worldW = this.map.width * TILE_SIZE;
    const worldH = this.map.height * TILE_SIZE;

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.minimapBaseCanvas, 0, 0, w, h);

    for (const town of world.towns) {
      const mx = (town.x / worldW) * w;
      const my = (town.y / worldH) * h;
      ctx.beginPath();
      ctx.arc(mx, my, town.kind === 'city' ? 3 : 2, 0, Math.PI * 2);
      ctx.fillStyle = town.underSiegeByColor
        ? '#ff3d24'
        : town.tappedByColor
          ? COLOR_DOT_HEX[town.tappedByColor]
          : town.manaLinked
            ? '#ffe275'
            : '#fff9e6';
      ctx.fill();
      ctx.strokeStyle = '#1b1109';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    for (const site of world.sites) {
      const mx = (site.x / worldW) * w;
      const my = (site.y / worldH) * h;
      if (site.kind === 'castle') {
        ctx.fillStyle = site.cleared ? '#4a7a52' : COLOR_DOT_HEX[site.color];
        ctx.fillRect(mx - 2.5, my - 2.5, 5, 5);
        ctx.strokeStyle = '#140c06';
        ctx.lineWidth = 1;
        ctx.strokeRect(mx - 2.5, my - 2.5, 5, 5);
      } else if (site.kind === 'dungeon') {
        ctx.fillStyle = site.cleared ? 'rgba(90,140,100,0.65)' : '#d9ad52';
        ctx.fillRect(mx - 1.5, my - 1.5, 3, 3);
      }
    }

    for (const r of world.roamers) {
      if (r.defeated) continue;
      const ex = (r.x / worldW) * w;
      const ey = (r.y / worldH) * h;
      ctx.fillStyle = r.nemesisCardIds.length > 0 ? '#ffd24d' : '#d43022';
      ctx.fillRect(ex - 1, ey - 1, 2.2, 2.2);
    }

    if (this.sim.activePath && this.sim.activePath.waypoints.length >= 2) {
      ctx.strokeStyle = 'rgba(255, 232, 130, 0.9)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      this.sim.activePath.waypoints.forEach((pt, i) => {
        const px = (pt.x / worldW) * w;
        const py = (pt.y / worldH) * h;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    const px = (world.playerX / worldW) * w;
    const py = (world.playerY / worldH) * h;
    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#9f6c16';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  private clearToasts(): void {
    if (this.toastStackEl) {
      this.toastStackEl.innerHTML = '';
    }
    document.querySelectorAll('.s97-toast, .screen-toast').forEach((el) => el.remove());
  }

  private showToast(message: string, tone: 'info' | 'warn' | 'danger' | 'gold' = 'info'): void {
    const toast = document.createElement('div');
    toast.className = `ow-toast ow-toast--${tone} stone-frame`;
    toast.textContent = message;
    this.toastStackEl.appendChild(toast);

    while (this.toastStackEl.children.length > 2) {
      this.toastStackEl.firstElementChild?.remove();
    }

    window.setTimeout(() => {
      toast.classList.add('ow-toast--fade');
      window.setTimeout(() => toast.remove(), 250);
    }, 2400);
  }

  private findLandmarkCoords(id: string): { x: number; y: number } {
    const world = this.state.world;
    if (world) {
      const foe = this.sim.bountyTarget(id);
      if (foe) return foe;
      if (id === 'sanctum-arzakon') return world.arzakonSanctumPos;
      const t = world.towns.find((x) => x.id === id);
      if (t) return { x: t.x, y: t.y };
      const s = world.sites.find((x) => x.id === id || x.dungeonId === id);
      if (s) return { x: s.x, y: s.y };
    }
    const lm = this.map.landmarks.find((l) => l.id === id || l.contentId === id);
    if (lm) return { x: lm.worldX, y: lm.worldY };
    return { x: this.map.width * TILE_SIZE * 0.5, y: this.map.height * TILE_SIZE * 0.5 };
  }

  private findLandmarkLabel(id: string): string | null {
    const world = this.state.world;
    if (world) {
      const foe = this.sim.bountyTarget(id);
      if (foe) return this.sim.getEnemyArchetype(foe.archetypeId).name;
      if (id === 'sanctum-arzakon') return "Arzakon's Sanctum";
      const t = world.towns.find((x) => x.id === id);
      if (t) return t.name;
      const s = world.sites.find((x) => x.id === id || x.dungeonId === id);
      if (s) return s.name;
    }
    const lm = this.map.landmarks.find((l) => l.id === id || l.contentId === id);
    return lm ? lm.name : null;
  }
}
