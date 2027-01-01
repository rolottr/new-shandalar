import { drawWeather } from './painted-world/weather';
import { drawWorldProp, landmarkTexture, loadWorldArt } from './painted-world/atlas.ts';
import { paintGround, paintedRoads } from './painted-world/ground.ts';
import wards from './painted-world/wards.webp';
import { Footing, heroStride, strideFor } from '../cast/motion';
import { actorTexture, poseTexture } from '../cast/map-texture.ts';
import { castSheet, castUrl } from '../cast/atlas.ts';
import {
  Application,
  CanvasSource,
  Container,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  TextStyle,
  Texture,
} from 'pixi.js';
import type { ManaColor } from '../contracts/duel-port.ts';
import type {
  Shandalar1997Manifest,
  Shandalar1997SheetEntry,
} from '../contracts/assets.ts';
import type {
  CampaignState,
  OverworldEnemyEntity,
  TownState,
} from '../contracts/campaign.ts';
import type { ComputedPath } from './pathfinding.ts';
import type { OverworldSimulation, OverworldVfxEvent } from './overworld-sim.ts';
import {
  DOME_ROW_BY_COLOR,
  getFrameRectSafe,
  getLandmark1997Sprite,
  getOverworldCreatureSheetName,
  getOverworldSheetMeta,
  getPlayerOverworldSheets,
  loadPixelImage,
  loadShandalar1997Manifest,
  shandalar1997OverworldUrl,
  vectorToDir8,
} from './shandalar1997-sprites.ts';
import { TILE_SIZE, type TerrainType, type WorldMapData } from './worldgen.ts';
import { landmarkVariants } from './painted-world/landmark-crops.ts';

export type TargetingMode =
  | null
  | { kind: 'leap_of_fate' }
  | { kind: 'sword_of_resistance' }
  | { kind: 'staff_of_thunder' };

interface ActiveVfxAnim {
  event: OverworldVfxEvent;
  age: number;
  duration: number;
}

interface LandmarkEntry {
  id: string;
  kind: string;
  color: ManaColor | 'C';
  isoX: number;
  isoY: number;
  priority: number;
  container: Container;
  sprite: Sprite;
  domeSprite: Sprite | null;
  fx: Graphics;
  label: Text;
  labelHalfW: number;
  labelHeight: number;
  sheetName: string;
  frameIdx: number;
  baseScale: number;
  lastCleared: boolean;
  lastStateKey: string;
}

interface CreatureEntry {
  entityId: string;
  sheetName: string;
  color: ManaColor;
  container: Container;
  shadow: Graphics;
  sprite: Sprite;
  marker: Text;
  prevX: number;
  prevY: number;
  dir8: number;
  footing: Footing;
  badge?: string;
  hunted?: boolean;
}

/**
 * Projection scale from simulation coordinates (TILE_SIZE=64) to native 1997 isometric pixel space:
 * 1 sim tile (64x64) = 80x80 iso pixels -> tight 64x64 continent (5120x5120) tiled seamlessly
 * by 80x40 mini-diamonds + real 1997 `cstline1`/`cstline2` feathered shoreline & biome masks!
 */
const ISO_TILE_PX = 80;
const ISO_SCALE = ISO_TILE_PX / TILE_SIZE; // 1.25
const MINI_DIAMOND_W = 80;
const MINI_DIAMOND_H = 40;
const MINI_STEP_Y = 20;
const CST_CELL_W = 83;
const CST_CELL_H = 40;

const CHUNK_COLS = 4;
const CHUNK_ROWS = 4;
const MAX_ROAMER_SHEET_CONCURRENCY = 4;

const MANA_HEX: Record<ManaColor | 'C', number> = {
  W: 0xf7ebc0,
  U: 0x3b8eea,
  B: 0x9b5fd4,
  R: 0xe34532,
  G: 0x37b35e,
  C: 0xd8c394,
};

/** Valid non-empty 3D prop rows per column in `land.png` (5 cols x 12 rows) */
const LAND_PROP_ROWS: Record<number, readonly number[]> = {
  0: [0, 1, 2, 3, 4, 6, 7, 8, 9, 10],         // Swamp dead trees, roots & rocks
  1: [0, 1, 2, 3, 5, 6, 7, 8, 9],             // Coast palms & mossy boulders
  2: [0, 1, 2, 3, 5, 6, 7, 8, 9],             // Forest oak & tall pine trees
  3: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],      // Mountain 3D crags & rocky peaks
  4: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],      // Plains grass tufts & shrubs
};

/** Winter pine subset in `land.png` col 2 for northern/southern snow tundra */
const SNOW_PINE_ROWS = [2, 3, 5, 8, 9] as const;

/** Valid undergrowth & scatter rows per column in `land2.png` (cols 1..4 x rows 0..10) */
const LAND2_PROP_ROWS: Record<number, readonly number[]> = {
  1: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // Dry rocky scrub & pebbles (mountain/swamp)
  2: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // Lush green grass & mossy tufts (forest/plains)
  3: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // Amber heather & wildflower patches (plains/mountain)
  4: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // Golden sand dunes & beach grass (coast)
};

/** Biome overlay priority & real 1997 `cstline1`/`cstline2` sheet mappings (tileIdx: 0=grass, 1=ocean, 2=sand, 3=swamp, 4=mtn, 5=snow) */
const TILE_OVERLAY_RANK = [0, 5, 1, 2, 3, 4] as const;
const OVERLAY_SPECS: ReadonlyArray<{
  tileIdx: number;
  sheet: 'cstline1' | 'cstline2';
  baseFrame: number;
}> = [
  { tileIdx: 2, sheet: 'cstline2', baseFrame: 0 },  // Sand over grass
  { tileIdx: 3, sheet: 'cstline1', baseFrame: 56 }, // Swamp over grass/sand
  { tileIdx: 4, sheet: 'cstline1', baseFrame: 28 }, // Mountain rock over grass/sand/swamp
  { tileIdx: 5, sheet: 'cstline2', baseFrame: 28 }, // Polar snow over lower biomes
  { tileIdx: 1, sheet: 'cstline1', baseFrame: 0 },  // Ocean + golden sandy shoreline over ALL land!
];

/** Module-level cache of baked 1997 isometric terrain chunks so returning from Town/Dungeon/Duel is instant! */
let SHARED_1997_CHUNK_CACHE: {
  seed: number;
  width: number;
  height: number;
  ready: boolean;
  painted: boolean;
  canvases: Array<HTMLCanvasElement | null>;
} | null = null;

export class OverworldRenderer {
  private host: HTMLElement;
  private sim: OverworldSimulation;
  private app: Application | null = null;
  private manifest: Shandalar1997Manifest | null = null;
  private destroyed = false;

  // Scene hierarchy (entities & landmarks share a Y-sorted layer just like 1997 Shandalar!)
  // Landmark labels sit in a dedicated screen-space top layer ABOVE all sprites so neither the
  // wizard nor roaming monsters can ever occlude text, and edge-clipping is clamped/hidden cleanly.
  private worldContainer = new Container();
  private terrainLayer = new Container();
  private weather = new Graphics();
  private nextWeather = 0;
  private readonly scuffs = new Graphics();
  private steps: { x: number; y: number; at: number; terrain: TerrainType }[] = [];
  private leyLineLayer = new Graphics();
  private pathLayer = new Graphics();
  private depthLayer = new Container();
  private vfxLayer = new Graphics();
  private targetLayer = new Graphics();
  private labelLayer = new Container();

  private sheetImages = new Map<string, HTMLImageElement>();
  private wardLoad: Promise<void> | null = null;
  private sheetSources = new Map<string, CanvasSource>();
  private frameTextureCache = new Map<string, Texture>();

  // Camera-viewport priority bounded roamer sheet loader (max 4 concurrent)
  private roamerSheetQueued = new Set<string>();
  private roamerSheetQueue: string[] = [];
  private roamerSheetsInFlight = 0;
  private roamerPrefetchAccum = 0;

  // Terrain chunk sprites & pre-clipped 80x40 mini-diamond stamps from `landtile.png`
  private chunkCanvases: HTMLCanvasElement[] = [];
  private chunkSprites: Sprite[] = [];
  private miniTiles: HTMLCanvasElement[] | null = null;

  // Pooled display objects
  private landmarks = new Map<string, LandmarkEntry>();
  private sortedLandmarks: LandmarkEntry[] = [];
  private creatures = new Map<string, CreatureEntry>();
  private playerContainer = new Container();
  private playerShadowSprite: Sprite | null = null;
  private playerSprite: Sprite | null = null;
  private playerFx = new Graphics();
  private playerDir8 = 0;
  private readonly motion = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly playerStep = new Footing(heroStride);
  private lastX = 0;
  private lastY = 0;
  private playerBodySheet: 'ego_f' | 'ego_m' = 'ego_m';
  private playerShadowSheet: 'sego_f' | 'sego_m' = 'sego_m';

  // Camera state (spring follow + zoom)
  camX = 0;
  camY = 0;
  zoom = 0.72;
  targetZoom = 0.72;
  private manualPanTimer = 0;
  private manualPanX = 0;
  private manualPanY = 0;

  // Dynamic visual state
  private elapsed = 0;
  private vfxAnims: ActiveVfxAnim[] = [];
  private targetingMode: TargetingMode = null;
  private hoverWorldPos: { x: number; y: number } | null = null;

  constructor(host: HTMLElement, sim: OverworldSimulation) {
    this.host = host;
    this.sim = sim;
    const world = sim.state.world;
    if (world) {
      this.lastX = world.playerX;
      this.lastY = world.playerY;
      this.camX = world.playerX * ISO_SCALE;
      this.camY = world.playerY * ISO_SCALE;
    }
    this.zoom = this.getDefaultZoom();
    this.targetZoom = this.zoom;
  }

  getDefaultZoom(): number {
    const w = this.host.clientWidth || window.innerWidth || 1280;
    if (w <= 520) return 0.62; // Chunky, readable 1997 isometric view on Android Phone 390x844!
    if (w <= 900) return 0.64; // Unfolded Fold 768x820
    return 0.76;               // Crisp classic 1997 desktop scale
  }

  async init(): Promise<void> {
    const app = new Application();
    const initAppPromise = app.init({
      preference: 'webgl',
      antialias: false,
      roundPixels: true,
      resolution: Math.min(window.devicePixelRatio || 1, 1.5),
      autoDensity: true,
      backgroundColor: 0x0f5d85,
      resizeTo: this.host,
    });

    const coreLoadPromise = this.preloadCore1997Sheets();
    await Promise.all([initAppPromise, coreLoadPromise]);

    if (this.destroyed) {
      app.destroy(true, { children: true });
      return;
    }

    this.app = app;
    app.canvas.classList.add('overworld-canvas', 'pixel-art');
    this.host.appendChild(app.canvas);

    this.depthLayer.sortableChildren = true;
    this.worldContainer.addChild(
      this.terrainLayer,
      this.weather,
      this.scuffs,
      this.leyLineLayer,
      this.pathLayer,
      this.depthLayer,
      this.vfxLayer,
      this.targetLayer,
    );
    app.stage.addChild(this.worldContainer, this.labelLayer);

    this.buildTerrainChunks();
    this.buildLandmarks();
    this.buildPlayerSprite();

    // Load ONLY roamer sheets visible in the current camera viewport (+ 0.5 viewport lookahead
    // margin) first, with bounded concurrency = 4, instead of eagerly fetching all island roamers!
    this.updateCamera(0.016);
    this.enqueueVisibleRoamerSheets(0.5);
  }

  destroy(): void {
    this.destroyed = true;
    for (const tex of this.frameTextureCache.values()) {
      tex.destroy(false);
    }
    this.frameTextureCache.clear();
    for (const src of this.sheetSources.values()) {
      src.destroy();
    }
    this.sheetSources.clear();
    for (const sp of this.chunkSprites) {
      sp.texture.destroy(true);
    }
    this.chunkSprites = [];
    this.chunkCanvases = [];

    if (this.app) {
      try {
        this.app.destroy(true, { children: true });
      } catch {
        // Ignore teardown races
      }
      this.app = null;
    }
  }

  setTargetingMode(mode: TargetingMode): void {
    this.targetingMode = mode;
  }

  getTargetingMode(): TargetingMode {
    return this.targetingMode;
  }

  setHoverWorldPos(pos: { x: number; y: number } | null): void {
    this.hoverWorldPos = pos;
  }

  pushVfx(event: OverworldVfxEvent): void {
    this.vfxAnims.push({
      event,
      age: 0,
      duration: event.kind === 'thunder' ? 0.75 : event.kind === 'teleport' ? 0.9 : 1.3,
    });
  }

  adjustZoom(deltaFactor: number): void {
    this.targetZoom = Math.max(0.22, Math.min(1.25, this.targetZoom * deltaFactor));
  }

  setZoom(nextZoom: number): void {
    this.targetZoom = Math.max(0.22, Math.min(1.25, nextZoom));
  }

  toggleOverviewZoom(): void {
    const normal = this.getDefaultZoom();
    this.setZoom(this.targetZoom < normal * 0.65 ? normal : 0.25);
  }

  panTemporarilyTo(simX: number, simY: number, holdSec = 2.4): void {
    this.manualPanX = simX * ISO_SCALE;
    this.manualPanY = simY * ISO_SCALE;
    this.manualPanTimer = holdSec;
  }

  snapCameraToPlayer(): void {
    const world = this.sim.state.world;
    if (!world) return;
    this.manualPanTimer = 0;
    this.camX = world.playerX * ISO_SCALE;
    this.camY = world.playerY * ISO_SCALE;
  }

  /** Convert client viewport coordinates to simulation world pixels (simX, simY). */
  screenToWorld(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.app) return null;
    const rect = this.app.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const isoX = (sx - this.worldContainer.x) / this.zoom;
    const isoY = (sy - this.worldContainer.y) / this.zoom;
    return { x: isoX / ISO_SCALE, y: isoY / ISO_SCALE };
  }

  /**
   * Pick a landmark at simulation coordinates `(simX, simY)`.
   * Uses a full visual-building bounding box covering the entire visible sprite (roof, walls,
   * AND label below) since 1997 landmark sprites are anchored at `(0.5, 0.78)` and extend
   * mostly ABOVE `(lm.x, lm.y)`!
   */
  pickLandmarkAt(simX: number, simY: number, radiusPx?: number): string | null {
    const world = this.sim.state.world;
    if (!world) return null;

    // Minimap / wide radial targeting mode
    if (radiusPx !== undefined && radiusPx >= 70) {
      let bestId: string | null = null;
      let bestDist = radiusPx;
      if (world.arzakonSanctumUnlocked) {
        const d = Math.hypot(simX - world.arzakonSanctumPos.x, simY - world.arzakonSanctumPos.y);
        if (d < bestDist) {
          bestDist = d;
          bestId = 'sanctum-arzakon';
        }
      }
      for (const town of world.towns) {
        const d = Math.hypot(simX - town.x, simY - town.y);
        if (d < bestDist) {
          bestDist = d;
          bestId = town.id;
        }
      }
      for (const site of this.sim.activeSites.values()) {
        const d = Math.hypot(simX - site.x, simY - site.y);
        if (d < bestDist) {
          bestDist = d;
          bestId = site.id;
        }
      }
      return bestId;
    }

    let bestId: string | null = null;
    let bestScore = Infinity;

    const testBox = (
      id: string,
      lx: number,
      ly: number,
      halfW: number,
      topAbove: number,
      botBelow: number,
    ) => {
      const dx = Math.abs(simX - lx);
      const dy = simY - ly;
      if (dx <= halfW && dy >= -topAbove && dy <= botBelow) {
        // Prefer closest visual center (building midpoint is ~38px above base)
        const score = Math.hypot(simX - lx, simY - (ly - 38));
        if (score < bestScore) {
          bestScore = score;
          bestId = id;
        }
      }
    };

    if (world.arzakonSanctumUnlocked) {
      testBox('sanctum-arzakon', world.arzakonSanctumPos.x, world.arzakonSanctumPos.y, 76, 125, 40);
    }
    for (const town of world.towns) {
      if (town.kind === 'city') {
        testBox(town.id, town.x, town.y, 76, 125, 40);
      } else {
        testBox(town.id, town.x, town.y, 74, 115, 38);
      }
    }
    for (const site of this.sim.activeSites.values()) {
      if (site.kind === 'castle') {
        testBox(site.id, site.x, site.y, 76, 125, 40);
      } else {
        testBox(site.id, site.x, site.y, 62, 110, 38);
      }
    }
    return bestId;
  }

  pickEnemyAt(simX: number, simY: number, radiusPx = 42): OverworldEnemyEntity | null {
    const world = this.sim.state.world;
    if (!world) return null;
    let best: OverworldEnemyEntity | null = null;
    let bestD = radiusPx;
    for (const r of world.roamers) {
      if (r.defeated) continue;
      const d = Math.hypot(simX - r.x, simY - r.y);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best;
  }

  renderFrame(dtSec: number): void {
    if (!this.app || this.destroyed) return;
    const dt = Math.min(0.05, Math.max(0.001, dtSec));
    if (!this.motion.matches && !this.sim.paused) this.elapsed += dt;
    this.weather.visible = !this.motion.matches;

    this.updateCamera(dt);
    if (this.elapsed >= this.nextWeather) {
      this.nextWeather = this.elapsed + (dt > 0.035 ? 0.15 : 1 / 15);
      this.weather.clear();
      if (!this.motion.matches) {
        const { width, height } = this.app.screen;
        drawWeather(this.weather, this.sim.map, this.elapsed, ISO_TILE_PX,
          this.camX, this.camY, width / (2 * this.zoom), height / (2 * this.zoom));
        for (const town of this.sim.state.world?.towns ?? []) {
          const x = town.x * ISO_SCALE;
          const y = town.y * ISO_SCALE;
          if (!this.isIsoPointNearCamera(x, y, 0.1)) continue;
          for (let i = 0; i < 9; i++) {
            const t = (this.elapsed / 3.4 + x * 0.012 + i / 9) % 1;
            const drift = t * (16 + 7 * Math.sin(this.elapsed * 2 - 7 * t));
            this.weather.ellipse(x + 13 + drift, y - 36 - 81 * t, 5 + t * 12, 8 + t * 7)
              .fill({ color: 0xf0e3c9, alpha: 0.55 * Math.sin(Math.PI * t) * (1 - t) });
          }
        }
      }
    }
    this.roamerPrefetchAccum += dt;
    if (this.roamerPrefetchAccum >= 0.25) {
      this.roamerPrefetchAccum = 0;
      this.enqueueVisibleRoamerSheets(0.5);
    }
    this.drawLeyLines();
    this.drawPaths();
    this.updateLandmarksVisuals();
    this.updatePlayerVisuals(dt);
    this.updateCreaturesVisuals(dt);
    this.drawVfx(dt);
    this.drawTargetingOverlay();
    this.updateLandmarkLabels();
  }

  // ---------------------------------------------------------------------------
  // 1997 Sprite Sheet Loading & Crisp Nearest-Neighbor Frame Slicing
  // ---------------------------------------------------------------------------

  private async preloadCore1997Sheets(): Promise<void> {
    this.manifest = await loadShandalar1997Manifest();
    const playerSheets = getPlayerOverworldSheets(this.sim.state.wizardColor);
    this.playerBodySheet = playerSheets.body;
    this.playerShadowSheet = playerSheets.shadow;
    const coreSheets = [
      'landtile',
      'land',
      'land2',
      'sland',
      'sland2',
      'roads',
      'cstline1',
      'cstline2',
      'castles1',
      'castles2',
      'locatn01',
      'locatn02',
      'locatn03',
      'locatn04',
      'locatn05',
      'locatn06',
      'locatn07',
      playerSheets.body,
      playerSheets.shadow,
    ];
    const world = this.sim.state.world;
    await Promise.all([
      loadWorldArt(this.sheetImages, coreSheets, name => this.loadOverworldSheet(name)),
      world?.arzakonSanctumUnlocked || world?.towns.some(town => town.tappedByColor)
        ? this.loadWardSheet() : undefined,
    ]);
  }

  private loadWardSheet(): Promise<void> {
    return this.wardLoad ??= loadPixelImage(wards).then(async image => {
      if (this.destroyed) return;
      if (image) this.sheetImages.set('domes1-5', image);
      else await this.loadOverworldSheet('domes1-5');
    });
  }

  private isIsoPointNearCamera(isoX: number, isoY: number, marginScreens = 1.0): boolean {
    const viewW = this.app?.screen.width || this.host.clientWidth || 1280;
    const viewH = this.app?.screen.height || this.host.clientHeight || 800;
    const effectiveZoom = Math.max(0.22, this.zoom);
    const halfW = (viewW / effectiveZoom) * (0.5 + marginScreens);
    const halfH = (viewH / effectiveZoom) * (0.5 + marginScreens);
    return Math.abs(isoX - this.camX) <= halfW && Math.abs(isoY - this.camY) <= halfH;
  }

  /**
   * Enqueues ONLY roamer sheets within the current camera viewport + `marginScreens`
   * ring, prioritized strictly closest-to-camera first (bounded concurrency = 4).
   */
  private enqueueVisibleRoamerSheets(marginScreens = 1.0): void {
    const world = this.sim.state.world;
    if (!world || this.destroyed) return;

    const candidates: Array<{ sheetName: string; distSq: number }> = [];
    const seenThisScan = new Set<string>();

    for (const r of world.roamers) {
      if (r.defeated) continue;
      const isoX = r.x * ISO_SCALE;
      const isoY = r.y * ISO_SCALE;
      if (!this.isIsoPointNearCamera(isoX, isoY, marginScreens)) continue;

      const arch = this.sim.getEnemyArchetype(r.archetypeId);
      const sheetName = getOverworldCreatureSheetName(arch, r.isSiegeArmy);
      if (
        this.sheetImages.has(sheetName) ||
        this.roamerSheetQueued.has(sheetName) ||
        seenThisScan.has(sheetName)
      ) {
        continue;
      }
      seenThisScan.add(sheetName);
      const dx = isoX - this.camX;
      const dy = isoY - this.camY;
      candidates.push({ sheetName, distSq: dx * dx + dy * dy });
    }

    if (candidates.length === 0) return;
    candidates.sort((a, b) => a.distSq - b.distSq);

    for (const c of candidates) {
      this.roamerSheetQueued.add(c.sheetName);
      this.roamerSheetQueue.push(c.sheetName);
    }
    this.pumpRoamerSheetQueue();
  }

  private enqueueSingleRoamerSheet(sheetName: string, highPriority = false): void {
    if (this.destroyed || this.sheetImages.has(sheetName) || this.roamerSheetQueued.has(sheetName)) {
      return;
    }
    this.roamerSheetQueued.add(sheetName);
    if (highPriority) {
      this.roamerSheetQueue.unshift(sheetName);
    } else {
      this.roamerSheetQueue.push(sheetName);
    }
    this.pumpRoamerSheetQueue();
  }

  private pumpRoamerSheetQueue(): void {
    while (
      !this.destroyed &&
      this.roamerSheetsInFlight < MAX_ROAMER_SHEET_CONCURRENCY &&
      this.roamerSheetQueue.length > 0
    ) {
      const sheetName = this.roamerSheetQueue.shift()!;
      if (this.sheetImages.has(sheetName)) {
        this.roamerSheetQueued.delete(sheetName);
        continue;
      }
      this.roamerSheetsInFlight += 1;
      void this.loadOverworldSheet(sheetName)
        .finally(() => {
          this.roamerSheetsInFlight = Math.max(0, this.roamerSheetsInFlight - 1);
          this.roamerSheetQueued.delete(sheetName);
          if (!this.destroyed) {
            this.pumpRoamerSheetQueue();
          }
        });
    }
  }

  private async loadOverworldSheet(name: string): Promise<HTMLImageElement | null> {
    const existing = this.sheetImages.get(name);
    if (existing) return existing;
    const img = await loadPixelImage(castSheet(name) ? castUrl(name) : shandalar1997OverworldUrl(name));
    if (img && !this.destroyed) {
      this.sheetImages.set(name, img);
    }
    return img;
  }

  private getOrCreateSheetSource(name: string): CanvasSource | null {
    const cached = this.sheetSources.get(name);
    if (cached) return cached;
    const img = this.sheetImages.get(name);
    if (!img) {
      if (name === 'domes1-5') void this.loadWardSheet();
      return null;
    }

    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0);
    }
    const actor = castSheet(name);
    const src = new CanvasSource({
      resource: c,
      scaleMode: actor ? 'linear' : 'nearest',
      resolution: actor?.density ?? 1,
    });
    this.sheetSources.set(name, src);
    return src;
  }

  private getSpriteFrameTexture(
    sheetName: string,
    frameIdx: number,
    useFullCell = false,
    variant?: number,
  ): Texture | null {
    const key = variant === undefined
      ? `${sheetName}:${frameIdx}:${useFullCell ? 1 : 0}`
      : `landmark:${variant}`;
    const cached = this.frameTextureCache.get(key);
    if (cached) return cached;

    const atlas = this.sheetImages.get('landmarks');
    const painted = atlas && landmarkTexture(atlas, this.sheetSources, sheetName, frameIdx, variant);
    if (painted) {
      this.frameTextureCache.set(key, painted);
      return painted;
    }

    const src = this.getOrCreateSheetSource(sheetName);
    if (!src) return null;
    const actor = actorTexture(src, sheetName, frameIdx);
    if (actor) {
      this.frameTextureCache.set(key, actor);
      return actor;
    }
    const meta: Shandalar1997SheetEntry | null = getOverworldSheetMeta(this.manifest, sheetName);
    const rect = getFrameRectSafe(meta, frameIdx, 194, 134, 8);
    // The painted fifth white ward fills its cell. The legacy sheet ends in a 3 × 1 marker.
    const fullCell = useFullCell || (sheetName === 'domes1-5' && frameIdx === 24 &&
      this.sheetImages.get(sheetName)?.getAttribute('src') === wards);
    const w = fullCell ? rect.cellW : Math.max(1, rect.w);
    const h = fullCell ? rect.cellH : Math.max(1, rect.h);
    const safeW = Math.min(w, src.pixelWidth - rect.x);
    const safeH = Math.min(h, src.pixelHeight - rect.y);
    if (safeW <= 0 || safeH <= 0) return null;

    const tex = new Texture({
      source: src,
      frame: new Rectangle(rect.x, rect.y, safeW, safeH),
    });
    this.frameTextureCache.set(key, tex);
    return tex;
  }

  // ---------------------------------------------------------------------------
  // Camera
  // ---------------------------------------------------------------------------

  private updateCamera(dt: number): void {
    if (!this.app) return;
    const world = this.sim.state.world;
    if (!world) return;

    const viewW = this.app.screen.width;
    const viewH = this.app.screen.height;
    const worldW = this.sim.map.width * ISO_TILE_PX;
    const worldH = this.sim.map.height * ISO_TILE_PX;

    this.zoom += (this.targetZoom - this.zoom) * Math.min(1, dt * 11);

    let focusX = world.playerX * ISO_SCALE;
    let focusY = world.playerY * ISO_SCALE;

    if (this.manualPanTimer > 0) {
      this.manualPanTimer = Math.max(0, this.manualPanTimer - dt);
      focusX = this.manualPanX;
      focusY = this.manualPanY;
    } else if (this.sim.isMoving) {
      focusX += Math.max(-75, Math.min(75, this.sim.vx * ISO_SCALE * 0.25));
      focusY += Math.max(-75, Math.min(75, this.sim.vy * ISO_SCALE * 0.25));
    }

    const followLerp = Math.min(1, dt * 6.5);
    this.camX += (focusX - this.camX) * followLerp;
    this.camY += (focusY - this.camY) * followLerp;

    const halfViewW = viewW / (2 * this.zoom);
    const halfViewH = viewH / (2 * this.zoom);

    if (halfViewW * 2 >= worldW) {
      this.camX = worldW * 0.5;
    } else {
      this.camX = Math.max(halfViewW, Math.min(worldW - halfViewW, this.camX));
    }

    if (halfViewH * 2 >= worldH) {
      this.camY = worldH * 0.5;
    } else {
      this.camY = Math.max(halfViewH, Math.min(worldH - halfViewH, this.camY));
    }

    this.worldContainer.scale.set(this.zoom);
    this.worldContainer.x = Math.round(viewW * 0.5 - this.camX * this.zoom);
    this.worldContainer.y = Math.round(viewH * 0.5 - this.camY * this.zoom);
  }

  // ---------------------------------------------------------------------------
  // Authentic 1997 Isometric Staggered Diamond + 3D Prop Terrain Baking
  // ---------------------------------------------------------------------------

  private buildTerrainChunks(): void {
    const map = this.sim.map;
    const worldW = map.width * ISO_TILE_PX;  // 5120 on 64x64
    const worldH = map.height * ISO_TILE_PX; // 5120 on 64x64
    const chunkW = Math.ceil(worldW / CHUNK_COLS); // 1280
    const chunkH = Math.ceil(worldH / CHUNK_ROWS); // 1280
    const totalChunks = CHUNK_COLS * CHUNK_ROWS;
    const hasImg = (k: string) => {
      const im = this.sheetImages.get(k);
      return Boolean(im && im.naturalWidth > 0);
    };
    const terrainReady = () =>
      hasImg('land') && hasImg('land2') && hasImg('roads') &&
      (hasImg('materials') || (hasImg('landtile') && hasImg('cstline1') && hasImg('cstline2')));
    const ready = terrainReady();
    const painted = hasImg('materials');

    if (
      !SHARED_1997_CHUNK_CACHE ||
      SHARED_1997_CHUNK_CACHE.seed !== map.seed ||
      SHARED_1997_CHUNK_CACHE.painted !== painted ||
      SHARED_1997_CHUNK_CACHE.width !== map.width ||
      SHARED_1997_CHUNK_CACHE.height !== map.height ||
      (!SHARED_1997_CHUNK_CACHE.ready && ready) ||
      SHARED_1997_CHUNK_CACHE.canvases.length !== totalChunks
    ) {
      SHARED_1997_CHUNK_CACHE = {
        seed: map.seed,
        width: map.width,
        height: map.height,
        ready,
        painted,
        canvases: new Array<HTMLCanvasElement | null>(totalChunks).fill(null),
      };
    }

    // If any core terrain sheet had a transient load hiccup, schedule a clean recovery pass
    if (!ready) {
      window.setTimeout(() => {
        if (this.destroyed) return;
        void this.preloadCore1997Sheets().then(() => {
          if (this.destroyed) return;
          if (!terrainReady()) return;
          this.miniTiles = null;
          this.ensureMiniTiles();
          let cIdx = 0;
          for (let cy = 0; cy < CHUNK_ROWS; cy++) {
            for (let cx = 0; cx < CHUNK_COLS; cx++) {
              const canvas = this.chunkCanvases[cIdx];
              const sprite = this.chunkSprites[cIdx];
              if (canvas && sprite) {
                this.paint1997IsoChunk(canvas, map, cx * chunkW, cy * chunkH);
                sprite.texture.source.update();
                if (SHARED_1997_CHUNK_CACHE && SHARED_1997_CHUNK_CACHE.seed === map.seed) {
                  SHARED_1997_CHUNK_CACHE.canvases[cIdx] = canvas;
                  SHARED_1997_CHUNK_CACHE.ready = true;
                }
              }
              cIdx++;
            }
          }
        });
      }, 650);
    }

    this.ensureMiniTiles();

    const cache = SHARED_1997_CHUNK_CACHE;
    const px = (this.sim.state.world?.playerX ?? map.width * TILE_SIZE * 0.5) * ISO_SCALE;
    const py = (this.sim.state.world?.playerY ?? map.height * TILE_SIZE * 0.5) * ISO_SCALE;
    const deferred: Array<{ idx: number; originX: number; originY: number; w: number; h: number }> = [];

    let idx = 0;
    for (let cy = 0; cy < CHUNK_ROWS; cy++) {
      for (let cx = 0; cx < CHUNK_COLS; cx++) {
        const originX = cx * chunkW;
        const originY = cy * chunkH;
        const w = Math.min(chunkW, worldW - originX);
        const h = Math.min(chunkH, worldH - originY);

        const nearPlayer =
          px >= originX - 950 &&
          px <= originX + w + 950 &&
          py >= originY - 750 &&
          py <= originY + h + 750;

        let canvas = cache.canvases[idx];
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          if (nearPlayer) {
            this.paint1997IsoChunk(canvas, map, originX, originY);
            cache.canvases[idx] = canvas;
          } else {
            const c2 = canvas.getContext('2d');
            if (c2) {
              c2.fillStyle = '#0e588a';
              c2.fillRect(0, 0, w, h);
            }
            deferred.push({ idx, originX, originY, w, h });
          }
        }

        const tex = new Texture({
          source: new CanvasSource({ resource: canvas, scaleMode: painted ? 'linear' : 'nearest' }),
        });
        const sprite = new Sprite(tex);
        sprite.x = originX;
        sprite.y = originY;

        this.chunkCanvases.push(canvas);
        this.chunkSprites.push(sprite);
        this.terrainLayer.addChild(sprite);
        idx++;
      }
    }

    // Bake remaining offscreen chunks swiftly across frames (~10ms each) so continent overview is complete!
    if (deferred.length > 0) {
      let cursor = 0;
      const runNext = () => {
        if (this.destroyed || cursor >= deferred.length) return;
        const job = deferred[cursor++]!;
        const canvas = this.chunkCanvases[job.idx];
        const sprite = this.chunkSprites[job.idx];
        if (canvas && sprite) {
          this.paint1997IsoChunk(canvas, map, job.originX, job.originY);
          sprite.texture.source.update();
          if (
            SHARED_1997_CHUNK_CACHE &&
            SHARED_1997_CHUNK_CACHE.seed === map.seed &&
            SHARED_1997_CHUNK_CACHE.width === map.width
          ) {
            SHARED_1997_CHUNK_CACHE.canvases[job.idx] = canvas;
          }
        }
        if (cursor < deferred.length) {
          window.setTimeout(runNext, 10);
        }
      };
      window.setTimeout(runNext, 16);
    }
  }

  /**
   * Pre-extract 6 crisp 1:1 native-pixel `80x40` diamond tiles from `landtile.png`
   * (`[0]` grass, `[1]` ocean, `[2]` sand, `[3]` swamp, `[4]` rocky mountain, `[5]` snow).
   */
  private ensureMiniTiles(): void {
    if (this.miniTiles) return;
    const landtileImg = this.sheetImages.get('landtile');
    if (!landtileImg) return;

    const tiles: HTMLCanvasElement[] = [];
    for (let i = 0; i < 6; i++) {
      const c = document.createElement('canvas');
      c.width = MINI_DIAMOND_W;
      c.height = MINI_DIAMOND_H;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        ctx.beginPath();
        ctx.moveTo(MINI_DIAMOND_W * 0.5, 0);
        ctx.lineTo(MINI_DIAMOND_W, MINI_DIAMOND_H * 0.5);
        ctx.lineTo(MINI_DIAMOND_W * 0.5, MINI_DIAMOND_H);
        ctx.lineTo(0, MINI_DIAMOND_H * 0.5);
        ctx.closePath();
        ctx.clip();
        // Sample the solid center 80x40 of the 160x80 native diamond at 1:1 pixel ratio!
        ctx.drawImage(
          landtileImg,
          i * 160 + 40,
          20,
          MINI_DIAMOND_W,
          MINI_DIAMOND_H,
          0,
          0,
          MINI_DIAMOND_W,
          MINI_DIAMOND_H,
        );
      }
      tiles.push(c);
    }
    this.miniTiles = tiles;
  }

  /** Smooth deterministic 2D value noise in [-1, 1] for subtle organic coastline & biome contours */
  private static smoothContourNoise(x: number, y: number, seed: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const hash = (ix: number, iy: number): number => {
      let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
    };
    const a = hash(xi, yi);
    const b = hash(xi + 1, yi);
    const c = hash(xi, yi + 1);
    const d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  private rawTileIndexAt(map: WorldMapData, tx: number, ty: number): number {
    if (tx < 0 || tx >= map.width || ty < 0 || ty >= map.height) return 1; // Deep ocean outside bounds
    const idx = ty * map.width + tx;
    const t: TerrainType = map.terrain[idx] ?? 'ocean';
    if (t === 'ocean') return 1;
    if (t === 'coast') return 2;
    if (t === 'swamp') return 3;
    if (t === 'snow') return 5;
    if (t === 'mountain') {
      const elev = map.elevation[idx] ?? 0.5;
      return elev >= 0.62 ? 4 : 0; // Foothills sit on lush grass so 3D crags blend natively!
    }
    return 0; // plains & forest grass base
  }

  /**
   * Continuous bilinear terrain sampler across the 4 surrounding tile centers `(tx+0.5, ty+0.5)`.
   * Advances shorelines & biome boundaries smoothly row-by-row across the 80x40 mini-diamond grid
   * so `cstline1`/`cstline2` curved beach masks hug natural contours with ZERO rectangular terraces!
   */
  private sampleLandTileIndex(map: WorldMapData, isoX: number, isoY: number): number {
    const gx = isoX / ISO_TILE_PX - 0.5;
    const gy = isoY / ISO_TILE_PX - 0.5;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;

    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;

    const t00 = this.rawTileIndexAt(map, x0, y0);
    const t10 = this.rawTileIndexAt(map, x0 + 1, y0);
    const t01 = this.rawTileIndexAt(map, x0, y0 + 1);
    const t11 = this.rawTileIndexAt(map, x0 + 1, y0 + 1);

    if (t00 === t10 && t00 === t01 && t00 === t11) return t00;

    // 1. Continuous bilinear ocean/land boundary with gentle organic coastal contour undulation
    const landness =
      (t00 !== 1 ? w00 : 0) +
      (t10 !== 1 ? w10 : 0) +
      (t01 !== 1 ? w01 : 0) +
      (t11 !== 1 ? w11 : 0);

    if (landness < 0.999) {
      const coastNoise =
        landness > 0.05 && landness < 0.95
          ? OverworldRenderer.smoothContourNoise(gx * 0.65, gy * 0.65, map.seed) * 0.14
          : 0;
      if (landness + coastNoise < 0.48) return 1;
    }

    // 2. Smooth bilinear biome transition among surrounding LAND tiles
    const weights = [0, 0, 0, 0, 0, 0];
    if (t00 !== 1) weights[t00]! += w00;
    if (t10 !== 1) weights[t10]! += w10;
    if (t01 !== 1) weights[t01]! += w01;
    if (t11 !== 1) weights[t11]! += w11;

    const biomeJitter =
      OverworldRenderer.smoothContourNoise(gx * 0.75 + 17.3, gy * 0.75 + 9.1, map.seed ^ 0x51a7) * 0.08;
    let bestIdx = 0;
    let bestW = -1;
    for (const idx of [0, 2, 3, 4, 5]) {
      const val = weights[idx]!;
      if (val <= 0) continue;
      const adjusted = val + (idx === 0 ? biomeJitter : -biomeJitter * 0.5);
      if (adjusted > bestW) {
        bestW = adjusted;
        bestIdx = idx;
      }
    }
    return bestIdx;
  }

  private paint1997IsoChunk(
    canvas: HTMLCanvasElement,
    map: WorldMapData,
    originX: number,
    originY: number,
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    const w = canvas.width;
    const h = canvas.height;
    const miniTiles = this.sheetImages.has('materials') ? null : this.miniTiles;
    const cstline1Img = this.sheetImages.get('cstline1');
    const cstline2Img = this.sheetImages.get('cstline2');
    const materials = this.sheetImages.get('materials');
    const roadsImg = paintedRoads(this.sheetImages.get('roads'), materials);
    const landImg = this.sheetImages.get('land');
    const land2Img = this.sheetImages.get('land2');
    const slandImg = this.sheetImages.get('sland');
    const sland2Img = this.sheetImages.get('sland2');

    // Fill ocean base behind diamonds
    ctx.fillStyle = '#0d5e8c';
    ctx.fillRect(0, 0, w, h);

    // 1. Interlocking 80x40 Staggered Isometric Mini-Diamonds + REAL 1997 `cstline1`/`cstline2`
    // Smooth Coastlines (curved golden beaches!) & Feathered Biome Edges (sand, swamp, rock, snow)!
    if (materials || (miniTiles && miniTiles.length >= 6)) {
      const minRow = Math.floor((originY - MINI_DIAMOND_H) / MINI_STEP_Y);
      const maxRow = Math.ceil((originY + h + MINI_DIAMOND_H) / MINI_STEP_Y);
      const minCol = Math.floor((originX - MINI_DIAMOND_W) / MINI_DIAMOND_W);
      const maxCol = Math.ceil((originX + w + MINI_DIAMOND_W) / MINI_DIAMOND_W);

      const gridRows = maxRow - minRow + 5; // +2 padding top/bottom for 8-neighbor lookup
      const gridCols = maxCol - minCol + 3; // +1 padding left/right
      const rowBase = minRow - 2;
      const colBase = minCol - 1;
      const grid = new Uint8Array(gridRows * gridCols);

      for (let gr = 0; gr < gridRows; gr++) {
        const row = rowBase + gr;
        const stagger = (row & 1) ? MINI_DIAMOND_W * 0.5 : 0;
        const cy = row * MINI_STEP_Y;
        const rowOff = gr * gridCols;
        for (let gc = 0; gc < gridCols; gc++) {
          const col = colBase + gc;
          const cx = col * MINI_DIAMOND_W + stagger;
          grid[rowOff + gc] = this.sampleLandTileIndex(map, cx, cy);
        }
      }

      const stampCstFrame = (
        img: HTMLImageElement,
        frameIdx: number,
        drawX: number,
        drawY: number,
      ) => {
        const sx = (frameIdx % 4) * CST_CELL_W;
        const sy = Math.floor(frameIdx / 4) * CST_CELL_H;
        ctx.drawImage(img, sx, sy, CST_CELL_W, CST_CELL_H, drawX, drawY, CST_CELL_W, CST_CELL_H);
      };

      if (materials) {
        paintGround(ctx, materials, grid, gridCols, colBase, rowBase, originX, originY, map);
      }
      for (let row = minRow; miniTiles && row <= maxRow; row++) {
        const gr = row - rowBase;
        const odd = row & 1;
        const stagger = odd ? MINI_DIAMOND_W * 0.5 : 0;
        const cy = row * MINI_STEP_Y;
        const baseDrawY = Math.round(cy - MINI_DIAMOND_H * 0.5 - originY);

        for (let col = minCol; col <= maxCol; col++) {
          const gc = col - colBase;
          const cx = col * MINI_DIAMOND_W + stagger;
          const baseDrawX = Math.round(cx - MINI_DIAMOND_W * 0.5 - originX);

          const tileIdx = grid[gr * gridCols + gc]!;
          const stamp = miniTiles[tileIdx];
          if (stamp) {
            ctx.drawImage(stamp, baseDrawX, baseDrawY);
          }

          // Ocean doesn't need overlays from lower terrains (ocean IS the highest-priority rim!)
          if (tileIdx === 1) continue;

          const baseRank = TILE_OVERLAY_RANK[tileIdx] ?? 0;
          const nw = grid[(gr - 1) * gridCols + (gc - (odd ? 0 : 1))]!;
          const ne = grid[(gr - 1) * gridCols + (gc + (odd ? 1 : 0))]!;
          const sw = grid[(gr + 1) * gridCols + (gc - (odd ? 0 : 1))]!;
          const se = grid[(gr + 1) * gridCols + (gc + (odd ? 1 : 0))]!;
          const nn = grid[(gr - 2) * gridCols + gc]!;
          const ss = grid[(gr + 2) * gridCols + gc]!;
          const ww = grid[gr * gridCols + (gc - 1)]!;
          const ee = grid[gr * gridCols + (gc + 1)]!;

          // Quick early-out if all 8 neighbors match base terrain (90% of interior tiles!)
          if (
            nw === tileIdx &&
            ne === tileIdx &&
            sw === tileIdx &&
            se === tileIdx &&
            nn === tileIdx &&
            ss === tileIdx &&
            ww === tileIdx &&
            ee === tileIdx
          ) {
            continue;
          }

          const cstDrawX = baseDrawX - 1;
          const cstDrawY = baseDrawY;

          for (const spec of OVERLAY_SPECS) {
            const ovIdx = spec.tileIdx;
            if ((TILE_OVERLAY_RANK[ovIdx] ?? 0) <= baseRank) continue;

            const hasNW = nw === ovIdx;
            const hasNE = ne === ovIdx;
            const hasSW = sw === ovIdx;
            const hasSE = se === ovIdx;
            const hasN = nn === ovIdx;
            const hasS = ss === ovIdx;
            const hasW = ww === ovIdx;
            const hasE = ee === ovIdx;

            if (!hasNW && !hasNE && !hasSW && !hasSE && !hasN && !hasS && !hasW && !hasE) {
              continue;
            }

            const img = spec.sheet === 'cstline1' ? cstline1Img : cstline2Img;
            if (!img) continue;
            const base = spec.baseFrame;

            if (hasNW && hasSW && !hasNE && !hasSE) {
              // Smooth West-side cove/shoreline
              stampCstFrame(img, base + 20, cstDrawX, cstDrawY);
              if (hasE) stampCstFrame(img, base + 22, cstDrawX, cstDrawY);
            } else if (hasNE && hasSE && !hasNW && !hasSW) {
              // Smooth East-side cove/shoreline
              stampCstFrame(img, base + 27, cstDrawX, cstDrawY);
              if (hasW) stampCstFrame(img, base + 15, cstDrawX, cstDrawY);
            } else {
              // North half (NW / NE / N)
              if (hasNW && hasNE) stampCstFrame(img, base + 6, cstDrawX, cstDrawY);
              else if (hasNW) stampCstFrame(img, base + 2, cstDrawX, cstDrawY);
              else if (hasNE) stampCstFrame(img, base + 3, cstDrawX, cstDrawY);
              else if (hasN) stampCstFrame(img, base + 1, cstDrawX, cstDrawY);

              // South half (SW / SE / S)
              if (hasSW && hasSE) stampCstFrame(img, base + 13, cstDrawX, cstDrawY);
              else if (hasSW) stampCstFrame(img, base + 14, cstDrawX, cstDrawY);
              else if (hasSE) stampCstFrame(img, base + 9, cstDrawX, cstDrawY);
              else if (hasS) stampCstFrame(img, base + 8, cstDrawX, cstDrawY);

              // Pure East/West corner tips when neither adjacent edge covers them
              if (!hasNW && !hasSW && hasW) stampCstFrame(img, base + 15, cstDrawX, cstDrawY);
              if (!hasNE && !hasSE && hasE) stampCstFrame(img, base + 22, cstDrawX, cstDrawY);
            }
          }
        }
      }
    }

    // 2. Authentic 1997 `roads.png` (`ROADS.SPR`) Hand-Pixeled Dirt Trails (ZERO vector tubes!)
    // Exact measured 160x80 spoke hub at (80, 34):
    // [0]=X-hub, [1]=NE, [2]=E(+80px), [3]=SE, [4]=S(+46px), [5]=SW, [6]=W(-80px), [7]=NW, [8]=N(-34px)
    if (roadsImg) {
      const ROAD_W = 160;
      const ROAD_H = 80;
      const HUB_X = 80;
      const HUB_Y = 34;

      const stampRoadFrame = (frameIdx: number, centerWorldX: number, centerWorldY: number) => {
        const dx = Math.round(centerWorldX - HUB_X - originX);
        const dy = Math.round(centerWorldY - HUB_Y - originY);
        if (dx + ROAD_W < 0 || dx > w || dy + ROAD_H < 0 || dy > h) return;
        const sx = (frameIdx % 8) * ROAD_W;
        const sy = Math.floor(frameIdx / 8) * ROAD_H;
        ctx.drawImage(roadsImg, sx, sy, ROAD_W, ROAD_H, dx, dy, ROAD_W, ROAD_H);
      };

      const stampedEdges = new Set<string>();
      const nodeDegree = new Map<number, number>();

      for (const seg of map.roadSegments) {
        const pts = seg.tiles;
        if (pts.length < 2) continue;
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[i]!;
          const p1 = pts[i + 1]!;
          const k0 = p0.y * map.width + p0.x;
          const k1 = p1.y * map.width + p1.x;
          const edgeKey = k0 < k1 ? `${k0}-${k1}` : `${k1}-${k0}`;
          if (stampedEdges.has(edgeKey)) continue;
          stampedEdges.add(edgeKey);

          nodeDegree.set(k0, (nodeDegree.get(k0) ?? 0) + 1);
          nodeDegree.set(k1, (nodeDegree.get(k1) ?? 0) + 1);

          // Normalize direction so (a -> b) always goes East, South, SE, or SW
          let a = p0;
          let b = p1;
          if (b.y < a.y || (b.y === a.y && b.x < a.x)) {
            a = p1;
            b = p0;
          }
          const dtx = b.x - a.x;
          const dty = b.y - a.y;
          const ax = (a.x + 0.5) * ISO_TILE_PX;
          const ay = (a.y + 0.5) * ISO_TILE_PX;
          const bx = (b.x + 0.5) * ISO_TILE_PX;
          const by = (b.y + 0.5) * ISO_TILE_PX;

          if (dty === 0 && dtx === 1) {
            // Horizontal W <-> E: [2] or [6] spans exact 80px wiggly dirt trail!
            if (((a.x + a.y) & 1) === 0) {
              stampRoadFrame(2, ax, ay);
            } else {
              stampRoadFrame(6, bx, by);
            }
          } else if (dtx === 0 && dty === 1) {
            // Vertical N <-> S: [4] (46px down) meets [8] (34px up) at exact pixel (ay + 46 === by - 34)!
            stampRoadFrame(4, ax, ay);
            stampRoadFrame(8, bx, by);
          } else if (dtx === 1 && dty === 1) {
            // Diagonal NW -> SE: [3] SE spoke + [8] vertical bridge + [7] NW spoke
            stampRoadFrame(3, ax, ay);
            stampRoadFrame(8, ax + 40, ay + 59);
            stampRoadFrame(7, bx, by);
          } else if (dtx === -1 && dty === 1) {
            // Diagonal NE -> SW: [5] SW spoke + [8] vertical bridge + [1] NE spoke
            stampRoadFrame(5, ax, ay);
            stampRoadFrame(8, ax - 42, ay + 59);
            stampRoadFrame(1, bx, by);
          }
        }
      }

      // Seal road bends, T-junctions & crossroads using ONLY the solid 10x8 dirt core cropped
      // from `roads[0]` center `(75, 30)` — zero diagonal dead-end spurs at T-junctions!
      for (const [tileIdx, deg] of nodeDegree.entries()) {
        if (deg < 2) continue;
        const tx = tileIdx % map.width;
        const ty = (tileIdx - tx) / map.width;
        const dx = Math.round((tx + 0.5) * ISO_TILE_PX - 5 - originX);
        const dy = Math.round((ty + 0.5) * ISO_TILE_PX - 4 - originY);
        if (dx + 10 < 0 || dx > w || dy + 8 < 0 || dy > h) continue;
        ctx.drawImage(roadsImg, 75, 30, 10, 8, dx, dy, 10, 8);
      }
    }

    // 3. Dense Layered 1997 Pixel Terrain Props (`land2.png` undergrowth + `land.png` 3D trees/crags/palms!)
    // Sorted strictly top-to-bottom so lush overlapping canopies & foothills look 1:1 with 1997 SHANDALAR.EXE!
    if (landImg || land2Img) {
      const minTx = Math.max(0, Math.floor((originX - 160) / ISO_TILE_PX));
      const maxTx = Math.min(map.width - 1, Math.ceil((originX + w + 160) / ISO_TILE_PX));
      const minTy = Math.max(0, Math.floor((originY - 140) / ISO_TILE_PX));
      const maxTy = Math.min(map.height - 1, Math.ceil((originY + h + 140) / ISO_TILE_PX));

      const propCellW = 160;
      const propCellH = 105;

      // Fast lookup for exact landmark center tile so trees nestle right up beside buildings without blocking doors
      const landmarkSet = new Set<number>();
      for (const lm of map.landmarks) {
        landmarkSet.add(lm.tileY * map.width + lm.tileX);
      }

      const drawProp = (
        img: HTMLImageElement,
        shad: HTMLImageElement | undefined,
        col: number,
        row: number,
        worldIsoX: number,
        worldIsoY: number,
      ) => {
        const sx = col * propCellW;
        const sy = row * propCellH;
        const drawX = Math.round(worldIsoX - propCellW * 0.5 - originX);
        const drawY = Math.round(worldIsoY - propCellH * 0.72 - originY);
        if (materials) {
          drawWorldProp(ctx, img, img === landImg, col, row, worldIsoX, worldIsoY, drawX, drawY);
          return;
        }
        if (shad) {
          ctx.drawImage(shad, sx, sy, propCellW, propCellH, drawX, drawY, propCellW, propCellH);
        }
        ctx.drawImage(img, sx, sy, propCellW, propCellH, drawX, drawY, propCellW, propCellH);
      };

      // Pass 3a: Ground undergrowth, wildflowers, heather & sand dunes (`land2.png` + `sland2.png`)
      if (land2Img) {
        for (let ty = minTy; ty <= maxTy; ty++) {
          for (let tx = minTx; tx <= maxTx; tx++) {
            const idx = ty * map.width + tx;
            const t = map.terrain[idx]!;
            if (t === 'ocean' || t === 'snow') continue;
            if ((map.roads[idx]! & 1) || landmarkSet.has(idx)) continue;

            const seed = map.decorSeed[idx]!;
            const hash2 = (seed * 37 + tx * 17 + ty * 29) & 255;
            let col = -1;
            let chance = 0;

            if (t === 'forest') {
              col = 2; // Lush forest floor ferns & moss
              chance = 180;
            } else if (t === 'plains') {
              col = (hash2 & 3) === 0 ? 3 : 2; // Meadow clover & wildflowers
              chance = 148;
            } else if (t === 'mountain') {
              col = (hash2 & 1) === 0 ? 1 : 3; // Rocky scrub & highland heather
              chance = 160;
            } else if (t === 'swamp') {
              col = 1; // Thorny bog scrub & stones
              chance = 145;
            } else if (t === 'coast') {
              col = 4; // Golden sand dunes & beach grass
              chance = 145;
            }

            if (col < 0 || hash2 >= chance) continue;
            const rows = LAND2_PROP_ROWS[col]!;
            const row = rows[(seed * 5 + tx * 13 + ty * 7) % rows.length]!;
            const jx = ((hash2 * 11) % 36) - 18;
            const jy = ((hash2 * 17) % 28) - 14;
            drawProp(
              land2Img,
              sland2Img,
              col,
              row,
              (tx + 0.5) * ISO_TILE_PX + jx,
              (ty + 0.5) * ISO_TILE_PX + jy,
            );
          }
        }
      }

      // Pass 3b: Tall 3D 1997 trees, overlapping canopies, mountain crags, palms & deadwoods (`land.png` + `sland.png`)
      if (landImg) {
        for (let ty = minTy; ty <= maxTy; ty++) {
          for (let tx = minTx; tx <= maxTx; tx++) {
            const idx = ty * map.width + tx;
            const t = map.terrain[idx]!;
            if (t === 'ocean') continue;
            if ((map.roads[idx]! & 1) || landmarkSet.has(idx)) continue;

            const seed = map.decorSeed[idx]!;
            const hashB = (seed * 53 + tx * 31 + ty * 19) & 255;
            const baseX = (tx + 0.5) * ISO_TILE_PX;
            const baseY = (ty + 0.5) * ISO_TILE_PX;

            if (t === 'forest') {
              // Lush 1997 woodland: 92% base tree + 58% second overlapping canopy tree!
              if (seed < 236) {
                const rows = LAND_PROP_ROWS[2]!;
                const row1 = rows[(seed * 7 + tx * 3 + ty * 11) % rows.length]!;
                const jx1 = ((seed * 13) % 30) - 15;
                const jy1 = ((seed * 19) % 24) - 12;
                drawProp(landImg, slandImg, 2, row1, baseX + jx1 - 10, baseY + jy1 - 8);
              }
              if (hashB < 150) {
                const rows = LAND_PROP_ROWS[2]!;
                const row2 = rows[(hashB * 5 + tx * 7 + ty * 3) % rows.length]!;
                const jx2 = ((hashB * 17) % 28) - 14;
                const jy2 = ((hashB * 23) % 20) - 10;
                drawProp(landImg, slandImg, 2, row2, baseX + jx2 + 14, baseY + jy2 + 8);
              }
            } else if (t === 'mountain') {
              // Rugged 1997 mountain crags + foothill pines on lower slopes!
              const elev = map.elevation[idx] ?? 0.5;
              if (seed < 228) {
                const rows = LAND_PROP_ROWS[3]!;
                const row = rows[(seed * 7 + tx * 3 + ty * 11) % rows.length]!;
                const jx = ((seed * 13) % 28) - 14;
                const jy = ((seed * 19) % 22) - 11;
                drawProp(landImg, slandImg, 3, row, baseX + jx, baseY + jy);
              }
              if (elev < 0.62 && hashB < 86) {
                const pRow = SNOW_PINE_ROWS[(hashB + tx + ty) % SNOW_PINE_ROWS.length]!;
                drawProp(landImg, slandImg, 2, pRow, baseX + 16, baseY + 10);
              }
            } else if (t === 'swamp') {
              if (seed < 196) {
                const rows = LAND_PROP_ROWS[0]!;
                const row = rows[(seed * 7 + tx * 3 + ty * 11) % rows.length]!;
                const jx = ((seed * 13) % 28) - 14;
                const jy = ((seed * 19) % 22) - 11;
                drawProp(landImg, slandImg, 0, row, baseX + jx, baseY + jy);
              }
            } else if (t === 'coast') {
              if (seed < 142) {
                const rows = LAND_PROP_ROWS[1]!;
                const row = rows[(seed * 7 + tx * 3 + ty * 11) % rows.length]!;
                const jx = ((seed * 13) % 28) - 14;
                const jy = ((seed * 19) % 22) - 11;
                drawProp(landImg, slandImg, 1, row, baseX + jx, baseY + jy);
              }
            } else if (t === 'snow') {
              if (seed < 150) {
                if ((hashB & 3) === 0) {
                  const rows = LAND_PROP_ROWS[3]!;
                  const row = rows[(seed + tx * 5) % rows.length]!;
                  drawProp(landImg, slandImg, 3, row, baseX + ((seed % 20) - 10), baseY + ((hashB % 16) - 8));
                } else {
                  const pRow = SNOW_PINE_ROWS[(seed + tx * 3 + ty * 7) % SNOW_PINE_ROWS.length]!;
                  drawProp(landImg, slandImg, 2, pRow, baseX + ((seed % 24) - 12), baseY + ((hashB % 18) - 9));
                }
              }
            } else if (t === 'plains') {
              // Sunlit meadow grass tufts + scattered solitary oaks/trees so plains feel alive!
              if (seed < 134) {
                const rows = LAND_PROP_ROWS[4]!;
                const row = rows[(seed * 7 + tx * 3 + ty * 11) % rows.length]!;
                const jx = ((seed * 13) % 28) - 14;
                const jy = ((seed * 19) % 22) - 11;
                drawProp(landImg, slandImg, 4, row, baseX + jx, baseY + jy);
              } else if (hashB < 46) {
                const rows = LAND_PROP_ROWS[2]!;
                const row = rows[(hashB + tx * 3) % rows.length]!;
                drawProp(landImg, slandImg, 2, row, baseX + ((hashB % 24) - 12), baseY + ((seed % 18) - 9));
              }
            }
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Authentic 1997 Landmarks, Walking Hooded Wizard, & Animated Monsters
  // ---------------------------------------------------------------------------

  private buildLandmarks(): void {
    const viewW = this.app?.screen.width || this.host.clientWidth || 1280;
    const labelStyle = new TextStyle({
      fontFamily: '"Goudy Medieval", "Cinzel", Georgia, serif',
      fontSize: viewW <= 520 ? 11 : 12,
      fontWeight: '700',
      fill: 0xfff5d4,
      stroke: { color: 0x100804, width: 3 },
      dropShadow: { color: 0x000000, alpha: 0.95, blur: 1, distance: 1 },
    });

    const priorityByKind: Record<string, number> = {
      sanctum: 5,
      castle: 4,
      city: 3,
      village: 2,
      dungeon: 1,
      lair: 0,
    };

    for (const lm of this.sim.map.landmarks) {
      if (lm.kind === 'lair' && !this.sim.activeSites.has(lm.id)) continue;
      const isoX = Math.round(lm.worldX * ISO_SCALE);
      const isoY = Math.round(lm.worldY * ISO_SCALE);
      const spec = getLandmark1997Sprite(lm.kind, lm.color, lm.id, false);
      const variant = landmarkVariants.get(`${spec.sheet}:${spec.frame}:${lm.name}`);
      const tex = this.getSpriteFrameTexture(spec.sheet, spec.frame, false, variant);

      const container = new Container();
      container.x = isoX;
      container.y = isoY;
      container.zIndex = isoY;

      const fx = new Graphics();
      const sprite = new Sprite(tex ?? Texture.EMPTY);
      sprite.anchor.set(0.5, 0.78);
      sprite.scale.set(spec.scale);

      let domeSprite: Sprite | null = null;
      if (lm.kind === 'village' || lm.kind === 'city' || lm.kind === 'sanctum') {
        domeSprite = new Sprite(Texture.EMPTY);
        domeSprite.anchor.set(0.5, 0.74);
        domeSprite.scale.set(0.82);
        domeSprite.visible = false;
      }

      if (domeSprite) {
        container.addChild(fx, sprite, domeSprite);
      } else {
        container.addChild(fx, sprite);
      }
      this.depthLayer.addChild(container);

      const label = new Text({ text: lm.name, style: labelStyle });
      label.anchor.set(0.5, 0);
      label.visible = false;
      this.labelLayer.addChild(label);

      const entry: LandmarkEntry = {
        id: lm.id,
        kind: lm.kind,
        color: lm.color,
        isoX,
        isoY,
        priority: priorityByKind[lm.kind] ?? 0,
        container,
        sprite,
        domeSprite,
        fx,
        label,
        labelHalfW: Math.ceil(label.width * 0.5),
        labelHeight: Math.ceil(label.height),
        sheetName: spec.sheet,
        frameIdx: spec.frame,
        baseScale: spec.scale,
        lastCleared: false,
        lastStateKey: '',
      };

      this.landmarks.set(lm.id, entry);
      this.sortedLandmarks.push(entry);
    }

    this.sortedLandmarks.sort((a, b) => b.priority - a.priority);

    // Re-measure label widths once web fonts finish loading so edge clamping stays pixel-exact
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (this.destroyed) return;
        for (const entry of this.sortedLandmarks) {
          entry.label.style = labelStyle;
          entry.labelHalfW = Math.ceil(entry.label.width * 0.5);
          entry.labelHeight = Math.ceil(entry.label.height);
        }
      });
    }
  }

  private updateLandmarkLabels(): void {
    if (!this.app) return;
    const viewW = this.app.screen.width;
    const viewH = this.app.screen.height;
    const padX = 10;
    const padTop = 10;
    const padBottom = 8;
    const isOverview = this.zoom < 0.36;

    const placed: Array<{ l: number; r: number; t: number; b: number }> = [];

    for (const entry of this.sortedLandmarks) {
      const label = entry.label;
      if (!entry.container.visible) {
        label.visible = false;
        continue;
      }
      if (isOverview && entry.priority < 3) {
        label.visible = false;
        continue;
      }

      const anchorScreenX = this.worldContainer.x + entry.isoX * this.zoom;
      const anchorScreenY = this.worldContainer.y + entry.isoY * this.zoom;
      const labelY = Math.round(anchorScreenY + Math.max(8, Math.round(14 * this.zoom)));
      const halfW = entry.labelHalfW;
      const h = entry.labelHeight;

      // Hide labels whose landmark sits off-screen or barely peeks past the viewport edge
      // so partial/clipped labels ("Drag...", "Mound of t...", "...ke") never appear.
      const anchorInsetX = Math.min(44, Math.max(24, Math.round(halfW * 0.55)));
      if (
        anchorScreenX < anchorInsetX ||
        anchorScreenX > viewW - anchorInsetX ||
        anchorScreenY < 26 ||
        labelY < padTop ||
        labelY + h > viewH - padBottom
      ) {
        label.visible = false;
        continue;
      }

      const minCenterX = padX + halfW;
      const maxCenterX = viewW - padX - halfW;
      if (minCenterX > maxCenterX) {
        label.visible = false;
        continue;
      }
      const clampedX = Math.round(Math.max(minCenterX, Math.min(maxCenterX, anchorScreenX)));

      // Prevent overlapping text between closely spaced landmarks (higher-priority sites win)
      const l = clampedX - halfW - 3;
      const r = clampedX + halfW + 3;
      const t = labelY - 2;
      const b = labelY + h + 2;
      let collides = false;
      for (const p of placed) {
        if (l < p.r && r > p.l && t < p.b && b > p.t) {
          collides = true;
          break;
        }
      }
      if (collides) {
        label.visible = false;
        continue;
      }

      placed.push({ l, r, t, b });
      label.x = clampedX;
      label.y = labelY;
      label.visible = true;
    }
  }

  private buildPlayerSprite(): void {
    const shadowTex = this.getSpriteFrameTexture(this.playerShadowSheet, 0, true);
    const bodyTex = this.getSpriteFrameTexture(this.playerBodySheet, 0, true);

    this.playerShadowSprite = new Sprite(shadowTex ?? Texture.EMPTY);
    this.playerShadowSprite.anchor.set(85 / 194, 75 / 134);
    this.playerShadowSprite.scale.set(1.55);

    this.playerSprite = new Sprite(bodyTex ?? Texture.EMPTY);
    this.playerSprite.anchor.set(85 / 194, 75 / 134);
    this.playerSprite.scale.set(1.55);

    this.playerContainer.addChild(this.playerFx, this.playerShadowSprite, this.playerSprite);
    this.depthLayer.addChild(this.playerContainer);
  }

  private updatePlayerVisuals(dt: number): void {
    const world = this.sim.state.world;
    if (!world || !this.playerSprite || !this.playerShadowSprite) return;

    const isoX = world.playerX * ISO_SCALE;
    const isoY = world.playerY * ISO_SCALE;
    this.playerContainer.x = Math.round(isoX);
    this.playerContainer.y = Math.round(isoY);
    this.playerContainer.zIndex = Math.round(isoY + 4);

    const dx = world.playerX - this.lastX;
    const dy = world.playerY - this.lastY;
    this.lastX = world.playerX;
    this.lastY = world.playerY;
    const distance = Math.hypot(dx, dy) * ISO_SCALE / this.playerSprite.scale.x;
    const lastPhase = this.playerStep.phase;
    // Boosted travel can cover a whole stride between renders without teleporting.
    this.playerStep.advance(distance, dt, this.sim.isMoving);
    if (distance > 0.01 && (this.sim.isMoving || distance < heroStride)) this.playerDir8 = vectorToDir8(dx, dy);
    // Crossings, rather than equal frame numbers, survive dropped frames.
    const phase = this.playerStep.phase;
    if (this.motion.matches || distance >= heroStride) this.steps.length = 0;
    else if (distance > 0 && (phase < lastPhase || (lastPhase < 0.5 && phase >= 0.5))) {
      const tile = Math.floor(world.playerY / TILE_SIZE) * this.sim.map.width + Math.floor(world.playerX / TILE_SIZE);
      const side = phase < 0.5 ? 1 : -1;
      const direction = Math.atan2(dy, dx);
      this.steps.push({
        x: isoX + 9 * Math.cos(direction) - side * 4 * Math.sin(direction),
        y: isoY + 4 * Math.sin(direction),
        at: this.elapsed, terrain: this.sim.map.terrain[tile],
      });
    }
    this.drawSteps();
    const pose = this.playerStep.frame(this.elapsed, this.motion.matches);
    const body = this.sheetImages.get(this.playerBodySheet);
    if (body) this.playerSprite.texture = poseTexture(
      body, this.playerBodySheet, this.playerDir8, pose, this.sheetSources, this.frameTextureCache,
    );
    const shadow = this.getSpriteFrameTexture(this.playerShadowSheet, this.playerDir8 * 5, true);
    if (shadow) this.playerShadowSprite.texture = shadow;
    this.playerShadowSprite.alpha = 1;

    // Subtle Quickening emerald ground ring only when Quickening spell is active
    this.playerFx.clear();
    if (world.quickeningDaysRemaining > 0) {
      const r = 24 + Math.sin(this.elapsed * 8) * 3;
      this.playerFx.ellipse(0, 0, r, r * 0.5);
      this.playerFx.stroke({ width: 2.5, color: 0x4ae880, alpha: 0.85 });
    }
  }

  private drawSteps() {
    this.scuffs.clear();
    while (this.steps.length && this.elapsed - this.steps[0].at > 0.29) this.steps.shift();
    for (const step of this.steps) {
      const t = (this.elapsed - step.at) / 0.29;
      const { x, y, terrain } = step;
      if (terrain === 'swamp' || terrain === 'ocean') {
        this.scuffs.ellipse(x, y, 4 + t * 11, 2 + t * 5)
          .stroke({ width: 1.5, color: 0xc3ebee, alpha: 0.62 * (1 - t) });
      } else {
        const color = terrain === 'snow' ? 0xfffcf4 : terrain === 'forest' ? 0xc4bd58 : 0xe7be82;
        for (let i = -1; i <= 1; i++) {
          const lift = (i === 0 ? 9 : 5) * 4 * t * (1 - t);
          this.scuffs.ellipse(x + i * (3 + 9 * t), y - lift, 2.8 - t, 1.8 - t)
            .fill({ color, alpha: 0.76 * (1 - t) });
        }
      }
    }
  }

  private updateCreaturesVisuals(dt: number): void {
    const state = this.sim.state;
    const world = state.world;
    if (!world) return;

    const activeIds = new Set<string>();
    let markerStyle: TextStyle | undefined;
    for (const r of world.roamers) {
      if (r.defeated) continue;
      activeIds.add(r.entityId);

      let entry = this.creatures.get(r.entityId);
      const isoX = r.x * ISO_SCALE;
      const isoY = r.y * ISO_SCALE;
      const nearCamera = this.isIsoPointNearCamera(isoX, isoY, 0.5);

      if (!entry) {
        const arch = this.sim.getEnemyArchetype(r.archetypeId);
        const color: ManaColor = arch.colors[0] ?? 'R';
        const sheetName = getOverworldCreatureSheetName(arch, r.isSiegeArmy);
        if (nearCamera) {
          this.enqueueSingleRoamerSheet(sheetName, this.isIsoPointNearCamera(isoX, isoY, 0.15));
        }

        const container = new Container();
        const shadow = new Graphics();
        const sprite = new Sprite(Texture.EMPTY);
        sprite.anchor.set(85 / 194, 84 / 134);
        const scale = sheetName.startsWith('dg_') ? 1.15 : r.isSiegeArmy ? 1.48 : 1.38;
        sprite.scale.set(scale);

        markerStyle ??= new TextStyle({
          fontFamily: '"Goudy Medieval", "Cinzel", serif',
          fontSize: 15,
          fontWeight: '700',
          fill: 0xffdc55,
          stroke: { color: 0x1a0c04, width: 3 },
        });
        const marker = new Text({ text: '', style: markerStyle });
        marker.anchor.set(0.5);
        marker.y = -58;
        marker.visible = false;

        container.addChild(shadow, sprite, marker);
        this.depthLayer.addChild(container);

        entry = {
          entityId: r.entityId,
          sheetName,
          color,
          container,
          shadow,
          sprite,
          marker,
          prevX: r.x,
          prevY: r.y,
          dir8: 0,
          footing: new Footing(strideFor(sheetName), (r.x * 0.131 + r.y * 0.217) % 1),
        };
        this.creatures.set(r.entityId, entry);
      } else if (nearCamera && !this.sheetImages.has(entry.sheetName)) {
        this.enqueueSingleRoamerSheet(entry.sheetName, this.isIsoPointNearCamera(isoX, isoY, 0.15));
      }

      const dx = r.x - entry.prevX;
      const dy = r.y - entry.prevY;
      const moved = Math.hypot(dx, dy);
      entry.prevX = r.x;
      entry.prevY = r.y;

      const travel = moved * ISO_SCALE / entry.sprite.scale.x;
      entry.footing.advance(travel, dt);
      if (moved > 0.01 && travel < entry.footing.stride) entry.dir8 = vectorToDir8(dx, dy);

      entry.container.x = Math.round(isoX);
      entry.container.y = Math.round(isoY);
      entry.container.zIndex = Math.round(isoY + 2);
      entry.container.visible = nearCamera;
      if (!nearCamera) continue;

      const body = this.sheetImages.get(entry.sheetName);
      if (body) {
        const pose = entry.footing.frame(this.elapsed, this.motion.matches, false);
        entry.sprite.texture = poseTexture(
          body, entry.sheetName, entry.dir8, pose, this.sheetSources, this.frameTextureCache,
        );
      }

      const hasNemesis =
        r.nemesisCardIds.length > 0 ||
        state.nemesisCards.some((n) => n.holderEnemyId === r.entityId);

      const badge = hasNemesis ? 'NEMESIS' : r.isSiegeArmy ? 'SIEGE' : r.chasing ? '!' : '';
      // Keep the tessellated shadow while only the actor's position changes.
      const hunted = state.activeQuests.some(q =>
        !q.completed && q.kind === 'slay_roamer' && q.targetEntityId === r.entityId
      );
      if (badge === entry.badge && hunted === entry.hunted) continue;
      entry.hunted = hunted;
      entry.badge = badge;
      entry.shadow.clear();
      entry.shadow.ellipse(0, 2, 20, 9.5);
      entry.shadow.fill({ color: 0x000000, alpha: 0.34 });
      if (badge) {
        entry.shadow.ellipse(0, 2, 22, 10.5);
        entry.shadow.stroke(hasNemesis
          ? { width: 2, color: 0xf2c94c, alpha: 0.85 }
          : { width: 1.8, color: 0xd93a2b, alpha: 0.78 });
      }
      entry.marker.scale.set(hunted ? 1.35 : 1);
      entry.marker.y = hunted ? -78 : -58;
      entry.marker.text = hunted ? `◆ ${this.sim.getEnemyArchetype(r.archetypeId).name}` : badge;
      entry.marker.visible = hunted || !!badge;
    }

    for (const [id, entry] of this.creatures.entries()) {
      if (!activeIds.has(id)) {
        this.depthLayer.removeChild(entry.container);
        entry.container.destroy({ children: true });
        this.creatures.delete(id);
      }
    }
  }

  private updateLandmarksVisuals(): void {
    const state: CampaignState = this.sim.state;
    const world = state.world;
    if (!world) return;

    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 4.0);
    const domeAnimStep = Math.floor(this.elapsed * 4) % 5;

    const questTargetIds = new Set<string>();
    for (const q of state.activeQuests) {
      if (!q.completed) {
        if (q.targetTownId) questTargetIds.add(q.targetTownId);
        if (q.targetDungeonId) questTargetIds.add(q.targetDungeonId);
      } else {
        questTargetIds.add(q.originTownId);
      }
    }
    for (const r of state.knownRumors) {
      questTargetIds.add(r.dungeonId);
    }

    const townById = new Map<string, TownState>(world.towns.map((t) => [t.id, t]));
    const siteById = this.sim.activeSites;

    for (const entry of this.landmarks.values()) {
      if (entry.id === 'sanctum-arzakon') {
        entry.container.visible = world.arzakonSanctumUnlocked;
        if (world.arzakonSanctumUnlocked && entry.domeSprite) {
          const dTex = this.getSpriteFrameTexture('domes1-5', domeAnimStep, false);
          if (dTex) entry.domeSprite.texture = dTex;
          entry.domeSprite.visible = true;
        }
        continue;
      }

      const town = townById.get(entry.id);
      if (town) {
        const hasQuest = questTargetIds.has(town.id);
        const linked = town.manaLinked || state.manaLinkedTownIds.includes(town.id);
        const isAnimated = Boolean(town.underSiegeByColor || town.tappedByColor || hasQuest);
        const stateKey = `t:${town.underSiegeByColor ?? ''}:${town.tappedByColor ?? ''}:${linked}:${hasQuest}`;

        if (!isAnimated && entry.lastStateKey === stateKey) continue;
        entry.lastStateKey = stateKey;

        entry.fx.clear();
        if (town.tappedByColor && entry.domeSprite) {
          // Authentic 1997 Wizard-tapped energy dome (`domes1-5.png`)!
          const domeRow = DOME_ROW_BY_COLOR[town.tappedByColor];
          const dTex = this.getSpriteFrameTexture('domes1-5', domeRow * 5 + domeAnimStep, false);
          if (dTex) entry.domeSprite.texture = dTex;
          entry.domeSprite.visible = true;
        } else if (entry.domeSprite) {
          entry.domeSprite.visible = false;
        }

        if (town.underSiegeByColor) {
          const rx = 56 + pulse * 14;
          entry.fx.ellipse(0, 0, rx, rx * 0.5);
          entry.fx.stroke({ width: 3.5, color: 0xff4526, alpha: 0.92 });
        } else if (linked) {
          entry.fx.ellipse(0, 2, 54, 27);
          entry.fx.stroke({ width: 2.2, color: 0xf5d26a, alpha: 0.85 });
        }

        if (hasQuest) {
          this.drawQuestDiamond(entry.fx, 0, -92 - Math.sin(this.elapsed * 5) * 4);
        }
        continue;
      }

      const site = siteById.get(entry.id);
      if (site) {
        const isCleared = site.cleared || state.clearedDungeons.includes(site.dungeonId);
        // Swap Elemental Castles from intact -> ruined 1997 sprite when conquered!
        if (site.kind === 'castle' && isCleared !== entry.lastCleared) {
          entry.lastCleared = isCleared;
          const spec = getLandmark1997Sprite('castle', site.color, site.id, isCleared);
          const tex = this.getSpriteFrameTexture(spec.sheet, spec.frame, false);
          if (tex) entry.sprite.texture = tex;
        }

        const hasQuest = !isCleared && (questTargetIds.has(site.id) || questTargetIds.has(site.dungeonId));
        const stateKey = `s:${isCleared}:${hasQuest}`;
        if (!hasQuest && entry.lastStateKey === stateKey) continue;
        entry.lastStateKey = stateKey;

        entry.fx.clear();
        entry.sprite.alpha = isCleared && site.kind !== 'castle' ? 0.62 : 1.0;

        if (hasQuest) {
          this.drawQuestDiamond(entry.fx, 0, -96 - Math.sin(this.elapsed * 5) * 4);
        }
      }
    }
  }

  private drawQuestDiamond(g: Graphics, x: number, y: number): void {
    g.moveTo(x, y - 10);
    g.lineTo(x + 8, y);
    g.lineTo(x, y + 10);
    g.lineTo(x - 8, y);
    g.closePath();
    g.fill({ color: 0xffe066 });
    g.stroke({ width: 2, color: 0x201206 });
  }

  private drawLeyLines(): void {
    const g = this.leyLineLayer;
    g.clear();
    const world = this.sim.state.world;
    if (!world) return;

    const pulse = 0.6 + 0.3 * Math.sin(this.elapsed * 3.0);

    for (const town of world.towns) {
      const color = town.tappedByColor ?? town.underSiegeByColor;
      if (!color) continue;
      const castle = world.sites.find((s) => s.kind === 'castle' && s.color === color);
      if (!castle) continue;

      const cx = castle.x * ISO_SCALE;
      const cy = castle.y * ISO_SCALE;
      const tx = town.x * ISO_SCALE;
      const ty = town.y * ISO_SCALE;
      const midX = (cx + tx) * 0.5 + (ty - cy) * 0.12;
      const midY = (cy + ty) * 0.5 - (tx - cx) * 0.12;
      const hex = MANA_HEX[color];

      if (town.tappedByColor) {
        g.moveTo(cx, cy);
        g.quadraticCurveTo(midX, midY, tx, ty);
        g.stroke({ width: 4, color: hex, alpha: 0.78 * pulse });
      } else if (town.underSiegeByColor) {
        const steps = 14;
        for (let i = 0; i <= steps; i++) {
          const u = ((i / steps) + this.elapsed * 0.18) % 1;
          const inv = 1 - u;
          const bx = inv * inv * cx + 2 * inv * u * midX + u * u * tx;
          const by = inv * inv * cy + 2 * inv * u * midY + u * u * ty;
          g.circle(bx, by, 4);
        }
        g.fill({ color: 0xe84024, alpha: 0.88 });
      }
    }
  }

  /** Clean subtle golden dotted footsteps along smooth A* path (zero hover tooltips!) */
  private drawPaths(): void {
    const g = this.pathLayer;
    g.clear();

    const drawFootsteps = (path: ComputedPath, isPreview: boolean, startIdx: number) => {
      const pts = path.waypoints;
      if (pts.length < 2) return;

      const safeDots: Array<{ x: number; y: number }> = [];
      const dangerDots: Array<{ x: number; y: number }> = [];

      for (let i = Math.max(0, startIdx - 1); i < pts.length - 1; i++) {
        const ax = pts[i]!.x * ISO_SCALE;
        const ay = pts[i]!.y * ISO_SCALE;
        const bx = pts[i + 1]!.x * ISO_SCALE;
        const by = pts[i + 1]!.y * ISO_SCALE;
        const isDanger = path.dangerSegments[i] ?? false;
        const dist = Math.hypot(bx - ax, by - ay);
        const step = isPreview ? 26 : 24;
        const count = Math.max(1, Math.floor(dist / step));

        for (let s = 1; s <= count; s++) {
          const t = s / count;
          const pt = { x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
          if (this.playerContainer && Math.abs(pt.x - this.playerContainer.x) < 23 &&
              pt.y > this.playerContainer.y - 72 && pt.y < this.playerContainer.y + 12) continue;
          if (isDanger) dangerDots.push(pt);
          else safeDots.push(pt);
        }
      }

      const r = isPreview ? 3.2 : 4.0;
      const all = [...safeDots, ...dangerDots];
      if (all.length > 0) {
        for (const d of all) g.circle(d.x, d.y, r + 1.5);
        g.fill({ color: 0x160e06, alpha: isPreview ? 0.5 : 0.65 });
      }
      if (safeDots.length > 0) {
        for (const d of safeDots) g.circle(d.x, d.y, r);
        g.fill({ color: isPreview ? 0xf5d982 : 0xffe88c, alpha: isPreview ? 0.78 : 0.95 });
      }
      if (dangerDots.length > 0) {
        for (const d of dangerDots) g.circle(d.x, d.y, r);
        g.fill({ color: 0xe64532, alpha: 0.92 });
      }

      const dest = pts[pts.length - 1]!;
      g.ellipse(dest.x * ISO_SCALE, dest.y * ISO_SCALE, 10, 5);
      g.stroke({ width: 2.2, color: path.passesEnemyAggro ? 0xe64532 : 0xffe484, alpha: isPreview ? 0.75 : 0.95 });
    };

    if (this.sim.activePath) {
      drawFootsteps(this.sim.activePath, false, this.sim.activeWaypointIdx);
    }
    if (this.sim.hoverPreviewPath && !this.targetingMode) {
      drawFootsteps(this.sim.hoverPreviewPath, true, 1);
    }
  }

  private drawVfx(dt: number): void {
    const g = this.vfxLayer;
    if (this.motion.matches) this.vfxAnims.length = 0;
    if (this.vfxAnims.length === 0) {
      g.clear();
      return;
    }
    g.clear();

    const alive: ActiveVfxAnim[] = [];
    for (const anim of this.vfxAnims) {
      anim.age += dt;
      if (anim.age >= anim.duration) continue;
      alive.push(anim);

      const p = anim.age / anim.duration;
      const inv = 1 - p;
      const ev = anim.event;
      const x1 = ev.x * ISO_SCALE;
      const y1 = ev.y * ISO_SCALE;

      if (ev.kind === 'thunder' && ev.targetX !== undefined && ev.targetY !== undefined) {
        const x2 = ev.targetX * ISO_SCALE;
        const y2 = ev.targetY * ISO_SCALE;
        g.moveTo(x1, y1 - 30);
        for (let i = 1; i < 7; i++) {
          const t = i / 7;
          const jitter = (i % 2 === 0 ? 1 : -1) * 22 * inv;
          g.lineTo(x1 + (x2 - x1) * t + jitter, y1 - 30 + (y2 - y1) * t - jitter * 0.5);
        }
        g.lineTo(x2, y2 - 20);
        g.stroke({ width: 5 * inv + 1, color: 0xff623b, alpha: inv });
        g.ellipse(x2, y2, 24 + p * 60, (24 + p * 60) * 0.5);
        g.stroke({ width: 4 * inv, color: 0xffd27d, alpha: inv });
      } else if (ev.kind === 'teleport' && ev.targetX !== undefined && ev.targetY !== undefined) {
        const x2 = ev.targetX * ISO_SCALE;
        const y2 = ev.targetY * ISO_SCALE;
        const hex = MANA_HEX[ev.color ?? 'U'];
        g.ellipse(x1, y1, 18 + p * 68, (18 + p * 68) * 0.5);
        g.stroke({ width: 3.5 * inv, color: hex, alpha: inv });
        g.ellipse(x2, y2, 65 * inv + 10, (65 * inv + 10) * 0.5);
        g.stroke({ width: 4 * inv, color: 0xffffff, alpha: inv });
      } else {
        const hex = MANA_HEX[ev.color ?? 'W'];
        g.ellipse(x1, y1, 20 + p * 90, (20 + p * 90) * 0.5);
        g.stroke({ width: 4 * inv, color: hex, alpha: inv });
      }
    }
    this.vfxAnims = alive;
  }

  private drawTargetingOverlay(): void {
    const g = this.targetLayer;
    g.clear();
    if (!this.targetingMode) return;
    const world = this.sim.state.world;
    if (!world) return;

    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 6);

    if (this.targetingMode.kind === 'sword_of_resistance') {
      for (const town of world.towns) {
        if (!town.underSiegeByColor) continue;
        const rx = 62 + pulse * 12;
        g.ellipse(town.x * ISO_SCALE, town.y * ISO_SCALE, rx, rx * 0.5);
        g.stroke({ width: 4, color: 0xf8f0d0, alpha: 0.95 });
      }
    } else if (this.targetingMode.kind === 'staff_of_thunder') {
      for (const r of world.roamers) {
        if (r.defeated) continue;
        const rx = 38 + pulse * 9;
        g.ellipse(r.x * ISO_SCALE, r.y * ISO_SCALE, rx, rx * 0.5);
        g.stroke({ width: 3.5, color: 0xff5a3c, alpha: 0.92 });
      }
    } else if (this.targetingMode.kind === 'leap_of_fate' && this.hoverWorldPos) {
      const tx = Math.floor(this.hoverWorldPos.x / TILE_SIZE);
      const ty = Math.floor(this.hoverWorldPos.y / TILE_SIZE);
      const valid =
        tx >= 0 &&
        tx < this.sim.map.width &&
        ty >= 0 &&
        ty < this.sim.map.height &&
        Boolean(this.sim.map.walkable[ty * this.sim.map.width + tx]);

      const col = valid ? 0x56b4ff : 0xe34b3b;
      const hx = this.hoverWorldPos.x * ISO_SCALE;
      const hy = this.hoverWorldPos.y * ISO_SCALE;
      g.ellipse(hx, hy, 32 + pulse * 6, (32 + pulse * 6) * 0.5);
      g.stroke({ width: 3.5, color: col, alpha: 0.92 });
    }
  }
}
