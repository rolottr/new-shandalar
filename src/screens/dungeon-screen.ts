/**
 * New Shandalar — Authentic 1997 MicroProse Isometric Dungeon & Castle Crawl (`dungeon-screen.ts`).
 *
 * Painted interiors use the original 64x64 frames for registration and fallback.
 * - Accurate 4-sided 1997 wall topology (NW/NE tall back walls + SW/SE low front cutaway walls)
 * - Continuous wall-respecting directional movement (WASD/Arrows), obstacle-aware BFS click/tap
 *   pathfinding around walls & corridors, guardian barrier enforcement, and `[1]-[4]` chamber hotkeys.
 */

import { interiorArt, type RegisterDetail } from './depths/interior-art.ts';
import {
  getCompactShandalarManifest,
  shandalar1997FrameRect,
} from '../contracts/assets.ts';
import {
  COLOR_NAME_MAP,
  DIFFICULTY_CONFIGS,
  RESTRICTED_POWER_CARDS,
  shandalar1997ScreenUrl,
  shandalar1997SpriteUrl,
  type AudioManagerPort,
  type CampaignState,
  type DungeonDef,
  type DungeonProgressState,
  type DungeonRoomDef,
  type EnemyArchetype,
  type ManaColor,
  type Pack0CardEntry,
} from '../contracts/index.ts';
import { Footing, heroHeight, heroStride, poseStrip } from '../cast/motion';
import { castUrl, drawActor, drawGuardian, drawGuildlord } from '../cast/atlas.ts';
import { namedOpponents } from '../cast/opponents.ts';
import { campaignStore } from '../state/index.ts';
import { advanceTravel } from '../state/travel-time.ts';
import {
  DUNGEON_PLAYER_RADIUS,
  buildDungeonMap,
  computeActiveGuardianTileKeys,
  computeGuardianBlockedPassages,
  findDungeonTilePath,
  resolveDungeonMove,
  screenInputToDungeonGridDir,
  screenToDungeonGrid,
  tileKey,
  validateDungeonReachability,
  type DungeonGridPos,
  type DungeonTile,
  type DungeonTileWalls,
} from './dungeon-navigation.ts';
import {
  AMULET_FRAME_BY_COLOR,
  COLOR_LABELS,
  WIZARD_FACE_INDEX_BY_COLOR,
  bindCardFacePlaceholders,
  buildCardFaceModel,
  escapeHtml,
  openCardInspector,
  registerScreenCardIndex,
  renderCardFacePlaceholderHtml,
  renderColorPip,
  showScreenToast,
  type ScreenHandle,
} from './ui-helpers.ts';
import { paintRoomPlaque } from './interface/caption.ts';

export interface DungeonScreenProps {
  readonly container: HTMLElement;
  readonly state: CampaignState;
  readonly dungeon: DungeonDef;
  readonly progress: DungeonProgressState;
  readonly cardIndex: ReadonlyMap<string, Pack0CardEntry>;
  readonly audio: AudioManagerPort;
  readonly resolveEnemy?: (enemyId: string) => EnemyArchetype | undefined;
  readonly vaultTreasureCards?: readonly string[];
  onMoveToRoom(roomId: string): void | Promise<void>;
  onStartRoomDuel(room: DungeonRoomDef): void | Promise<void>;
  onClaimShrineHeal(room: DungeonRoomDef, healAmount: number): void | Promise<void>;
  onClaimAmulet(room: DungeonRoomDef, color: ManaColor): void | Promise<void>;
  onClaimCorridorGold?(room: DungeonRoomDef, gold: number): void | Promise<void>;
  onOpenVault(room: DungeonRoomDef, treasureCards: readonly string[]): void | Promise<void>;
  onRetreat(): void | Promise<void>;
  onChallengeArzakon?(): void | Promise<void>;
}

interface ProjectedPropHitbox {
  readonly roomId: string;
  readonly tile: DungeonTile;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface RenderEntity {
  readonly depth: number;
  readonly draw: (ctx: CanvasRenderingContext2D) => void;
}

const GUARDIAN_SHEET_BY_COLOR: Readonly<Record<ManaColor, string>> = {
  W: 'w_kht',
  U: 'bu_mwz',
  B: 'bk_kht',
  R: 'r_mwz',
  G: 'g_lrd',
};

const CASTLE_SHEET_BY_COLOR: Readonly<Record<ManaColor, string>> = {
  W: 'dungeonw',
  U: 'dungeonu',
  B: 'dungeonb',
  R: 'dungeonr',
  G: 'dungeong',
};

/** Thematic mapping of all 12 Treasure Dungeons across all 3 real 1997 tilesets:
 *  dungeon1 = earthen stalactite caverns, dungeon2 = grey stone spiderweb crypts,
 *  dungeon3 = volcanic obsidian-lava halls. */
const TREASURE_DUNGEON_SHEET_BY_ID: Readonly<Record<string, 'dungeon1' | 'dungeon2' | 'dungeon3'>> = {
  'mound-of-the-warrior-kings': 'dungeon1',
  'cave-of-the-ice-worm': 'dungeon1',
  'altar-of-the-cyclops': 'dungeon1',
  'lost-mines-of-suret': 'dungeon1',
  'ruins-of-su-chan': 'dungeon2',
  'azars-crypt': 'dungeon2',
  'soulchant-monastery': 'dungeon2',
  'arjonots-tomb': 'dungeon2',
  'paths-of-chronus': 'dungeon3',
  'dungeons-of-graaz-keep': 'dungeon3',
  'tower-of-whim': 'dungeon3',
  'vault-of-the-maker': 'dungeon3',
};

/** Matches Overworld female portrait indices so Dungeon & Overworld share ego_f / ego_m. */
const FEMALE_WIZARD_FACE_INDICES = new Set<number>([0, 2, 3, 6, 9]);

const DIRECTIONAL_KEYS = new Set<string>([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'w',
  'W',
  'a',
  'A',
  's',
  'S',
  'd',
  'D',
]);

const WALK_SPEED_TILES_PER_SEC = 4.6;
const GUARDIAN_TOAST_COOLDOWN_MS = 1600;

function getScreenDirectionLabel(dx: number, dy: number): string {
  if (Math.abs(dx) >= Math.abs(dy) * 1.6) {
    return dx >= 0 ? 'East' : 'West';
  }
  if (Math.abs(dy) >= Math.abs(dx) * 1.6) {
    return dy >= 0 ? 'South' : 'North';
  }
  const ns = dy < 0 ? 'North' : 'South';
  const ew = dx >= 0 ? 'East' : 'West';
  return `${ns}-${ew}`;
}

/** Maps a screen-space vector (dx, dy) to ego_m 8-direction index (0=S,1=SW,2=W,3=NW,4=N,5=NE,6=E,7=SE). */
function vectorToEgoDir(dx: number, dy: number): number {
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI; // 0=E, 90=S, 180=W, -90=N
  const shifted = (deg - 90 + 360 + 22.5) % 360;
  return Math.floor(shifted / 45) % 8;
}

/**
 * Selects the exact 1997 MicroProse `DUNGEON*.SPR` back-wall frame for `(nw, ne)`.
 * Verified pixel-by-pixel across all 8 sheets (`dungeon1..3`, `dungeonw/u/b/r/g`):
 * - Frame 0 / 4: floor only
 * - Frame 1 / 5 / 25 / 29: NE (top-right) tall wall
 * - Frame 2 / 6 / 26 / 30: NW (top-left) tall wall
 * - Frame 3 / 7 / 27 / 31: BOTH NW + NE tall back walls
 */
function selectBackWallFrame(
  walls: DungeonTileWalls,
  isVisitedRoom: boolean,
  gx: number,
  gy: number,
): number {
  const { nw, ne } = walls;
  let frame = 0;
  if (nw && ne) frame = 3;
  else if (ne) frame = 1;
  else if (nw) frame = 2;

  if (isVisitedRoom && frame > 0) {
    const variant = Math.abs(gx + gy) % 2;
    if (frame === 1) return variant === 0 ? 25 : 29;
    if (frame === 2) return variant === 0 ? 26 : 30;
    return variant === 0 ? 27 : 31;
  }

  return frame;
}

/**
 * Selects the exact 1997 MicroProse `DUNGEON*.SPR` low front cutaway wall overlay for `(sw, se)`.
 * - Frame 13: SE (bottom-right) low cutaway wall
 * - Frame 14: SW (bottom-left) low cutaway wall
 * - Frame 15: BOTH SW + SE low cutaway walls
 */
function selectFrontCutawayFrame(walls: DungeonTileWalls): number | null {
  if (walls.sw && walls.se) return 15;
  if (walls.se) return 13;
  if (walls.sw) return 14;
  return null;
}

export function mountDungeonScreen(props: DungeonScreenProps): ScreenHandle {
  let destroyed = false;
  let revealedVaultCards: readonly string[] | null = null;
  let hoveredTileKey: string | null = null;
  let propHitboxes: ProjectedPropHitbox[] = [];
  let rafId = 0;
  let lastFrameMs = 0;
  let disposeVaultFaces: (() => void) | null = null;
  let activeInspectorClose: (() => void) | null = null;

  // Last viewport projection parameters for exact screen <-> grid inverse mapping
  let projOriginX = 0;
  let projOriginY = 0;
  let projScale = 1;

  registerScreenCardIndex(props.cardIndex);

  // Synchronous compiled 1997 sprite geometry (zero runtime manifest.json HTTP fetch!)
  const compactManifest = getCompactShandalarManifest();

  const disposeVaultCardFaces = () => {
    disposeVaultFaces?.();
    disposeVaultFaces = null;
  };

  const getState = (): CampaignState => campaignStore.getState() ?? props.state;
  const getProgress = (st: CampaignState): DungeonProgressState =>
    st.currentDungeon && st.currentDungeon.dungeonId === props.dungeon.id
      ? st.currentDungeon
      : props.progress;

  const roomById = new Map<string, DungeonRoomDef>();
  for (const room of props.dungeon.rooms) {
    roomById.set(room.id, room);
  }

  // Build single source of truth for walkable floor tiles, explicit passages, and 4-sided wall masks
  const isoMap = buildDungeonMap(props.dungeon);
  const reachability = validateDungeonReachability(isoMap, props.dungeon.rooms);
  if (!reachability.valid) {
    console.warn(
      `[dungeon] Unreachable rooms in ${props.dungeon.id}:`,
      reachability.unreachableRoomIds,
    );
  }

  // Initialize continuous wizard position on a guaranteed walkable floor tile
  const initialProg = getProgress(getState());
  const initialStartPos =
    isoMap.roomGridPos.get(initialProg.currentRoomId) ??
    isoMap.roomGridPos.get(isoMap.entranceRoomId) ?? { gx: 0, gy: 0 };
  let playerX = initialStartPos.gx;
  let playerY = initialStartPos.gy;
  let lastStandingTileKey = tileKey(Math.round(playerX), Math.round(playerY));
  let wizardDir = 7; // Facing SE down the dungeon corridor initially
  let isWalking = false;
  const footing = new Footing(heroStride);
  const strips = new Map<number, HTMLCanvasElement>();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let lastTravel = -Infinity;
  let sceneTime = 0;
  let registerDetail: RegisterDetail | undefined;
  let paintDetails: (() => void) | undefined;
  const foreground = document.createElement('canvas');
  let footstepDistAccum = 0;
  let lastGuardianToastMs = 0;

  // Movement inputs & active obstacle-aware BFS path
  const keysDown = new Set<string>();
  let walkPath: DungeonGridPos[] = [];
  let walkPathIdx = 0;
  let pathGoalKey: string | null = null;

  // Pick authentic 1997 dungeon / color-castle tileset
  const dungeonColor: ManaColor =
    props.dungeon.color === 'procedural'
      ? (props.state.wizardColor ?? 'B')
      : props.dungeon.color;
  const isCastle = props.dungeon.category === 'castle' || props.progress.isCastle;
  const sheetName = isCastle
    ? CASTLE_SHEET_BY_COLOR[dungeonColor]
    : TREASURE_DUNGEON_SHEET_BY_ID[props.dungeon.id] ??
      `dungeon${(((props.dungeon.index % 3) + 3) % 3) + 1}`;
  const dungeonSheetUrl = shandalar1997SpriteUrl(sheetName);
  const caveBgUrl = shandalar1997ScreenUrl('cavebkgd');
  const wizardFaceIdx = WIZARD_FACE_INDEX_BY_COLOR[props.state.wizardColor];
  const isFemaleWizard = FEMALE_WIZARD_FACE_INDICES.has(wizardFaceIdx);
  const egoSheetName = isFemaleWizard ? 'ego_f' : 'ego_m';
  const segoSheetName = isFemaleWizard ? 'sego_f' : 'sego_m';
  const egoUrl = castUrl(egoSheetName);
  const segoUrl = castUrl(segoSheetName);
  const amspriteUrl = shandalar1997SpriteUrl('amsprite');
  const worldsUrl = shandalar1997SpriteUrl('worlds');

  const spriteCache = new Map<string, HTMLImageElement>();
  const getSprite = (url: string): HTMLImageElement | null => {
    const existing = spriteCache.get(url);
    if (existing) return existing.complete && existing.naturalWidth > 0 ? existing : null;
    const img = new Image();
    img.decoding = 'sync';
    img.src = url;
    img.onload = () => drawCanvas();
    spriteCache.set(url, img);
    return null;
  };

  const art = interiorArt(sheetName, isCastle, getSprite);

  // Preload core 1997 sheets immediately
  getSprite(dungeonSheetUrl);
  getSprite(caveBgUrl);
  const guildUrl = castUrl('guild');
  getSprite(egoUrl);
  getSprite(segoUrl);
  getSprite(amspriteUrl);
  getSprite(worldsUrl);
  getSprite(castUrl(GUARDIAN_SHEET_BY_COLOR[dungeonColor]));

  const buildVisibilitySets = (prog: DungeonProgressState) => {
    const currentRoom = roomById.get(prog.currentRoomId) ?? props.dungeon.rooms[0]!;
    const visitedSet = new Set(prog.visitedRoomIds);
    visitedSet.add(currentRoom.id);
    if (props.dungeon.rooms[0]) visitedSet.add(props.dungeon.rooms[0].id);
    const clearedSet = new Set(prog.clearedRoomIds);
    const scoutedSet = new Set<string>();
    for (const vid of visitedSet) {
      const r = roomById.get(vid);
      if (r) {
        for (const c of r.connections) {
          if (!visitedSet.has(c)) scoutedSet.add(c);
        }
      }
    }
    const guardianBlocked = computeGuardianBlockedPassages(
      isoMap,
      props.dungeon.rooms,
      visitedSet,
      clearedSet,
    );
    return { currentRoom, visitedSet, clearedSet, scoutedSet, guardianBlocked };
  };

  const getTileVisibility = (
    tile: DungeonTile,
    visitedSet: ReadonlySet<string>,
    scoutedSet: ReadonlySet<string>,
  ): 'visited' | 'scouted' | 'shrouded' => {
    if (tile.roomId) {
      if (visitedSet.has(tile.roomId)) return 'visited';
      if (scoutedSet.has(tile.roomId)) return 'scouted';
      return 'shrouded';
    }
    if (tile.edgePairs.length > 0) {
      let anyScouted = false;
      for (const [a, b] of tile.edgePairs) {
        if (visitedSet.has(a) && visitedSet.has(b)) return 'visited';
        if (visitedSet.has(a) || visitedSet.has(b)) anyScouted = true;
      }
      if (anyScouted) return 'scouted';
    }
    // If the player is physically standing on a corridor tile, ensure it is always lit
    if (Math.round(playerX) === tile.gx && Math.round(playerY) === tile.gy) {
      return 'visited';
    }
    return 'shrouded';
  };

  const pickVaultCards = (st: CampaignState): readonly string[] => {
    if (props.vaultTreasureCards && props.vaultTreasureCards.length > 0) {
      return props.vaultTreasureCards;
    }
    const site = st.world?.sites.find((s) => s.id === props.progress.siteId);
    if (site && site.treasureCardNames.length > 0) {
      return site.treasureCardNames;
    }
    return props.dungeon.treasurePool.slice(0, 1);
  };

  const formatRuleSummary = (): string => {
    const parts: string[] = [];
    const mods = props.dungeon.modifiers;
    if (mods.lifeLossesCarryOver !== false) parts.push('Life carries over');
    if (mods.oneDeckForAllDuels !== false) parts.push('One deck');
    if (mods.forbiddenColors && mods.forbiddenColors.length > 0) {
      parts.push(`No ${mods.forbiddenColors.map((c) => COLOR_LABELS[c]).join('/')}`);
    }
    if (mods.forbiddenCardTypes && mods.forbiddenCardTypes.length > 0) {
      parts.push(`No ${mods.forbiddenCardTypes.join('/')}`);
    }
    return parts.join(' | ');
  };

  const dungeonSheetMeta = compactManifest.sprites[sheetName];
  const dungeonTileW =
    dungeonSheetMeta && 'cellW' in dungeonSheetMeta ? dungeonSheetMeta.cellW : 64;
  const dungeonTileH =
    dungeonSheetMeta && 'cellH' in dungeonSheetMeta ? dungeonSheetMeta.cellH : 64;
  const dungeonCols =
    dungeonSheetMeta && 'cols' in dungeonSheetMeta ? dungeonSheetMeta.cols : 12;
  const dungeonFrameCount =
    dungeonSheetMeta && 'frameCount' in dungeonSheetMeta ? dungeonSheetMeta.frameCount : 60;

  const drawDungeonTileFrame = (
    ctx: CanvasRenderingContext2D,
    sheet: HTMLImageElement,
    frameIdx: number,
    centerX: number,
    diamondCenterY: number,
    scale: number,
  ) => {
    if (art.drawFrame(ctx, frameIdx, centerX, diamondCenterY, scale, sceneTime, registerDetail)) return;
    const rect = shandalar1997FrameRect(
      {
        cellW: dungeonTileW,
        cellH: dungeonTileH,
        cols: dungeonCols,
        frameCount: dungeonFrameCount,
      },
      frameIdx,
    );
    const dw = rect.cellW * scale;
    const dh = rect.cellH * scale;
    // Open floor diamond sits at y=32..63 inside 64x64 cell -> diamond center is at y=48
    ctx.drawImage(
      sheet,
      rect.x,
      rect.y,
      rect.cellW,
      rect.cellH,
      Math.round(centerX - (rect.cellW / 2) * scale),
      Math.round(diamondCenterY - rect.cellH * 0.75 * scale),
      Math.round(dw),
      Math.round(dh),
    );
  };

  /**
   * Draws ONLY the upper tall-wall half-polygon (NW or NE) of a tile frame without
   * redrawing any floor diamond pixels, so walls strictly in front of the wizard
   * cleanly occlude the wizard's sprite in 3D isometric order.
   */
  const drawClippedTallWallHalf = (
    ctx: CanvasRenderingContext2D,
    sheet: HTMLImageElement,
    frameIdx: number,
    centerX: number,
    diamondCenterY: number,
    scale: number,
    side: 'nw' | 'ne',
  ) => {
    const destX = Math.round(centerX - (dungeonTileW / 2) * scale);
    const destY = Math.round(diamondCenterY - dungeonTileH * 0.75 * scale);
    const halfW = (dungeonTileW / 2) * scale;
    const fullW = dungeonTileW * scale;
    const topY = (dungeonTileH * 0.5) * scale; // y = 32 (diamond top vertex)
    const midY = (dungeonTileH * 0.75) * scale; // y = 48 (diamond left/right corners)

    ctx.save();
    ctx.beginPath();
    if (side === 'nw') {
      ctx.moveTo(destX, destY);
      ctx.lineTo(destX + halfW, destY);
      ctx.lineTo(destX + halfW, destY + topY);
      ctx.lineTo(destX, destY + midY);
    } else {
      ctx.moveTo(destX + halfW, destY);
      ctx.lineTo(destX + fullW, destY);
      ctx.lineTo(destX + fullW, destY + midY);
      ctx.lineTo(destX + halfW, destY + topY);
    }
    ctx.closePath();
    ctx.clip();
    drawDungeonTileFrame(ctx, sheet, frameIdx, centerX, diamondCenterY, scale);
    ctx.restore();
  };

  const getStandingTile = (): DungeonTile | undefined =>
    isoMap.tiles.get(tileKey(Math.round(playerX), Math.round(playerY)));

  const getStandingRoom = (): DungeonRoomDef | null => {
    const t = getStandingTile();
    return t?.roomId ? roomById.get(t.roomId) ?? null : null;
  };

  const syncDomTelemetry = (prog: DungeonProgressState) => {
    const screenEl = props.container.querySelector<HTMLElement>('[data-screen="dungeon"]');
    if (!screenEl) return;
    const standingRoom = getStandingRoom();
    screenEl.dataset.playerGx = playerX.toFixed(3);
    screenEl.dataset.playerGy = playerY.toFixed(3);
    screenEl.dataset.playerTileX = String(Math.round(playerX));
    screenEl.dataset.playerTileY = String(Math.round(playerY));
    screenEl.dataset.currentRoom = prog.currentRoomId;
    screenEl.dataset.standingRoom = standingRoom?.id ?? '';
    screenEl.dataset.pathLength = String(Math.max(0, walkPath.length - walkPathIdx));
  };

  const updatePose = () => {
    const now = performance.now();
    sceneTime = motion.matches ? 0 : now / 1000;
    footing.rest = (now - lastTravel) / 1000;
    if (footing.rest > 0.38) footing.phase = 0;
  };

  const drawCanvas = () => {
    if (destroyed) return;
    updatePose();
    paintDetails = undefined;
    const canvas = props.container.querySelector<HTMLCanvasElement>('#s97-dungeon-canvas');
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(260, parent.clientWidth);
    const height = Math.max(240, parent.clientHeight);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const stage = canvas.getContext('2d');
    if (!stage) return;
    let ctx = stage;
    // At rest save only small rectangles beneath animated details. Walls
    // and captions above the hero are composited back in their original order.
    const details: Array<Parameters<RegisterDetail>> = [];
    registerDetail = !motion.matches && !isWalking ? (...args) => details.push(args) : undefined;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = false;

    art.drawBackground(ctx, width, height, dpr, getSprite(caveBgUrl));

    const st = getState();
    const prog = getProgress(st);
    const { visitedSet, clearedSet, scoutedSet } = buildVisibilitySets(prog);
    const standingTile = getStandingTile();
    const standingRoom = getStandingRoom();
    const standingTileKey = standingTile?.key ?? tileKey(Math.round(playerX), Math.round(playerY));
    const blockedByGuardian = Boolean(
      standingRoom &&
        (standingRoom.kind === 'guardian' || standingRoom.kind === 'boss') &&
        !clearedSet.has(standingRoom.id),
    );
    const adjacentSet = new Set<string>(
      standingRoom
        ? standingRoom.connections
        : (standingTile?.edgePairs.flatMap(([a, b]) => [a, b]) ?? []),
    );

    // 2. Compute responsive isometric scale & camera centering
    let minIsoX = Infinity;
    let maxIsoX = -Infinity;
    let minIsoY = Infinity;
    let maxIsoY = -Infinity;
    for (const t of isoMap.sortedTiles) {
      const ix = (t.gx - t.gy) * 32;
      const iy = (t.gx + t.gy) * 16;
      if (ix < minIsoX) minIsoX = ix;
      if (ix > maxIsoX) maxIsoX = ix;
      if (iy < minIsoY) minIsoY = iy;
      if (iy > maxIsoY) maxIsoY = iy;
    }

    const rawW = Math.max(128, maxIsoX - minIsoX + 96);
    const rawH = Math.max(96, maxIsoY - minIsoY + 104);
    const padX = Math.max(24, width * 0.06);
    const padY = Math.max(28, height * 0.08);
    const fitScale = Math.min((width - padX * 2) / rawW, (height - padY * 2) / rawH);
    const isNarrowPhone = width <= 520;
    const scale = isNarrowPhone
      ? Math.max(1.05, Math.min(1.65, fitScale * 1.35))
      : Math.max(1.0, Math.min(2.15, fitScale));

    // On Desktop/Fold center the entire dungeon; on narrow Phone smoothly bias camera toward the Wizard
    const midIsoX = (minIsoX + maxIsoX) / 2;
    const midIsoY = (minIsoY + maxIsoY) / 2;
    const curIsoX = (playerX - playerY) * 32;
    const curIsoY = (playerX + playerY) * 16;
    const focusIsoX = isNarrowPhone ? midIsoX * 0.35 + curIsoX * 0.65 : midIsoX;
    const focusIsoY = isNarrowPhone ? midIsoY * 0.35 + curIsoY * 0.65 : midIsoY;

    const originX = width / 2 - focusIsoX * scale;
    const originY = height / 2 - focusIsoY * scale + 10 * scale;
    projOriginX = originX;
    projOriginY = originY;
    projScale = scale;

    const project = (gx: number, gy: number) => ({
      sx: originX + (gx - gy) * 32 * scale,
      sy: originY + (gx + gy) * 16 * scale,
    });

    const dungeonSheet = getSprite(dungeonSheetUrl);
    const egoImg = getSprite(egoUrl);
    const segoImg = getSprite(segoUrl);
    const amspriteImg = getSprite(amspriteUrl);
    const worldsImg = getSprite(worldsUrl);

    propHitboxes = [];
    const pendingCaptions: {
      caption: string;
      sx: number;
      sy: number;
      isCurrent: boolean;
      kind: DungeonRoomDef['kind'];
    }[] = [];

    // Precompute per-tile render state and group tiles by isometric depth band `d = gx + gy`
    interface TileRenderInfo {
      readonly tile: DungeonTile;
      readonly sx: number;
      readonly sy: number;
      readonly lit: 'visited' | 'scouted' | 'shrouded';
      readonly walls: DungeonTileWalls;
      readonly backFrame: number;
      readonly frontFrame: number | null;
    }

    const tilesByDepth = new Map<number, TileRenderInfo[]>();
    let minDepth = Infinity;
    let maxDepth = -Infinity;

    // 3. PASS 1: Draw all floors & back walls in strict painter's order (`gx + gy` ascending)
    for (const tile of isoMap.sortedTiles) {
      const { sx, sy } = project(tile.gx, tile.gy);
      const lit = getTileVisibility(tile, visitedSet, scoutedSet);
      const walls = isoMap.wallMasks.get(tile.key) ?? { nw: true, ne: true, se: true, sw: true };
      const backFrame = selectBackWallFrame(walls, lit === 'visited' && Boolean(tile.roomId), tile.gx, tile.gy);
      const frontFrame = lit === 'shrouded' ? null : selectFrontCutawayFrame(walls);

      const d = tile.gx + tile.gy;
      if (d < minDepth) minDepth = d;
      if (d > maxDepth) maxDepth = d;
      let list = tilesByDepth.get(d);
      if (!list) {
        list = [];
        tilesByDepth.set(d, list);
      }
      list.push({ tile, sx, sy, lit, walls, backFrame, frontFrame });

      if (dungeonSheet) {
        if (lit === 'shrouded') {
          drawDungeonTileFrame(ctx, dungeonSheet, 20, sx, sy, scale);
        } else if (lit === 'scouted') {
          ctx.save();
          ctx.globalAlpha = 0.62;
          drawDungeonTileFrame(ctx, dungeonSheet, backFrame, sx, sy, scale);
          ctx.restore();
        } else {
          drawDungeonTileFrame(ctx, dungeonSheet, backFrame, sx, sy, scale);
        }
      } else {
        ctx.fillStyle = lit === 'visited' ? '#5c4e3e' : '#241e18';
        ctx.beginPath();
        ctx.moveTo(sx, sy - 16 * scale);
        ctx.lineTo(sx + 32 * scale, sy);
        ctx.lineTo(sx, sy + 16 * scale);
        ctx.lineTo(sx - 32 * scale, sy);
        ctx.closePath();
        ctx.fill();
      }

      // Highlight only the tile the wizard actually stands on, hovered walkable tile, active destination, or reachable scouted chamber
      const isStandingTile = tile.key === standingTileKey;
      const isHovered = hoveredTileKey === tile.key && lit !== 'shrouded';
      const isGoalTile = pathGoalKey === tile.key && walkPath.length > walkPathIdx;
      const canStepScoutedRoom =
        Boolean(tile.roomId) &&
        lit === 'scouted' &&
        adjacentSet.has(tile.roomId!) &&
        !blockedByGuardian;

      if (isStandingTile || isHovered || isGoalTile || canStepScoutedRoom) {
        ctx.save();
        ctx.strokeStyle = isStandingTile
          ? '#f4d278'
          : isHovered || isGoalTile
            ? '#ffe294'
            : 'rgba(232, 199, 118, 0.72)';
        ctx.lineWidth = isStandingTile || isHovered || isGoalTile ? 2.2 : 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy - 15 * scale);
        ctx.lineTo(sx + 30 * scale, sy);
        ctx.lineTo(sx, sy + 15 * scale);
        ctx.lineTo(sx - 30 * scale, sy);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }

    const collect = registerDetail;
    registerDetail = undefined;
    // 4. PASS 2: Depth-banded entities, wizard, foreground tall-wall occlusion, and front cutaway walls
    const wizardTileX = Math.round(playerX);
    const wizardTileY = Math.round(playerY);
    const wizardBand = wizardTileX + wizardTileY;
    const wizardExactDepth = playerX + playerY;

    const currentTileHasActiveFoe = (() => {
      const t = isoMap.tiles.get(tileKey(wizardTileX, wizardTileY));
      if (!t?.roomId) return false;
      const r = roomById.get(t.roomId);
      if (!r) return false;
      return (r.kind === 'guardian' || r.kind === 'boss') && !clearedSet.has(r.id);
    })();

    const drawWizardSprite = (targetCtx: CanvasRenderingContext2D) => {
      const { sx: baseWx, sy: wy } = project(playerX, playerY);
      const wx = currentTileHasActiveFoe && !isWalking ? baseWx - 10 * scale : baseWx;
      const frameIdx = wizardDir * 5;
      const dw = Math.round(40 * scale * 0.92);
      const dh = Math.round(56 * scale * 0.92);
      const dx = Math.round(wx - dw / 2);
      // Feet pixel sits at y=51 inside 56px crop -> anchor feet squarely at ground contact `wy`
      const dy = Math.round(wy - 50 * scale * 0.92);

      if (segoImg) {
        targetCtx.save();
        targetCtx.globalAlpha = 0.45;
        drawActor(targetCtx, segoImg, segoSheetName, frameIdx, dx + 2, dy + 2, dw, dh);
        targetCtx.restore();
      }
      if (egoImg) {
        const row = Math.min(wizardDir, 8 - wizardDir);
        let strip = strips.get(row);
        if (!strip) {
          // A corridor advances 32 pixels across and 16 down per tile.
          strip = poseStrip(egoImg, egoSheetName, row, Math.atan2(32, 16));
          strips.set(row, strip);
        }
        const pose = footing.frame(sceneTime, motion.matches);
        targetCtx.save();
        targetCtx.imageSmoothingEnabled = true;
        targetCtx.translate(wx, wy);
        targetCtx.scale((wizardDir > 4 ? -1 : 1) * scale * 0.92, scale * 0.92);
        targetCtx.drawImage(strip, pose * 88, 0, 88, heroHeight * 2, -22, -51, 44, heroHeight);
        targetCtx.restore();
      }
    };

    for (let d = minDepth; d <= maxDepth; d++) {
      const band = tilesByDepth.get(d);
      if (!band) continue;

      // 4a. Foreground tall back wall occlusion: if a tall back wall on a tile at depth `d`
      // sits strictly in front of the wizard's plane, clip-draw only that tall wall half on top.
      if (dungeonSheet && d > wizardBand) {
        for (const info of band) {
          if (info.lit === 'shrouded') continue;
          const prevAlpha = ctx.globalAlpha;
          if (info.lit === 'scouted') ctx.globalAlpha = 0.62;
          if (info.walls.nw && playerX < info.tile.gx - 0.5) {
            drawClippedTallWallHalf(
              ctx,
              dungeonSheet,
              info.backFrame,
              info.sx,
              info.sy,
              scale,
              'nw',
            );
          }
          if (info.walls.ne && playerY < info.tile.gy - 0.5) {
            drawClippedTallWallHalf(
              ctx,
              dungeonSheet,
              info.backFrame,
              info.sx,
              info.sy,
              scale,
              'ne',
            );
          }
          ctx.globalAlpha = prevAlpha;
        }
      }

      // 4b. Collect and depth-sort all entities standing in depth band `d`
      const entities: RenderEntity[] = [];

      for (const info of band) {
        const { tile, sx, sy, lit } = info;
        if (!tile.roomId) continue;
        const room = roomById.get(tile.roomId)!;
        const isCurrent = standingRoom?.id === room.id;
        const isCleared = clearedSet.has(room.id);
        const canStep = adjacentSet.has(room.id) && (!blockedByGuardian || visitedSet.has(room.id));

        if (lit === 'scouted' && canStep && dungeonSheet) {
          entities.push({
            depth: tile.gx + tile.gy,
            draw: (c) => {
              drawDungeonTileFrame(c, dungeonSheet, 9, sx, sy, scale * 0.94);
            },
          });
        }

        if (lit !== 'visited') continue;

        if (room.kind === 'vault' && dungeonSheet && !prog.vaultOpened && !isCleared) {
          propHitboxes.push({
            roomId: room.id,
            tile,
            x: sx - 22 * scale,
            y: sy - 20 * scale,
            w: 44 * scale,
            h: 32 * scale,
          });
          entities.push({
            depth: tile.gx + tile.gy,
            draw: (c) => drawDungeonTileFrame(c, dungeonSheet, 8, sx, sy, scale),
          });
        } else if (room.kind === 'corridor' && room.rewardGold && !isCleared && dungeonSheet) {
          propHitboxes.push({
            roomId: room.id,
            tile,
            x: sx - 16 * scale,
            y: sy - 16 * scale,
            w: 32 * scale,
            h: 26 * scale,
          });
          entities.push({
            depth: tile.gx + tile.gy,
            draw: (c) => drawDungeonTileFrame(c, dungeonSheet, 10, sx, sy, scale),
          });
        } else if ((room.kind === 'shrine' || room.kind === 'fountain') && !isCleared && worldsImg) {
          const aw = Math.round(25 * scale);
          const ah = Math.round(26 * scale);
          const ax = Math.round(sx - aw / 2);
          const ay = Math.round(sy - ah + 10 * scale);
          propHitboxes.push({ roomId: room.id, tile, x: ax, y: ay, w: aw, h: ah });
          entities.push({
            depth: tile.gx + tile.gy,
            draw: (c) => {
              if (art.drawRelic(c, 3, ax, ay, aw, ah)) return;
              c.drawImage(worldsImg, 10 * 52, 4 * 54, 52, 54, ax, ay, aw, ah);
            },
          });
        } else if (room.kind === 'amulet_alcove' && !isCleared && amspriteImg) {
          const aColor: ManaColor = room.amuletColor ?? dungeonColor;
          const fIdx = AMULET_FRAME_BY_COLOR[aColor];
          const aw = Math.round(12 * scale * 1.45);
          const ah = Math.round(17 * scale * 1.45);
          const ax = Math.round(sx - aw / 2);
          const ay = Math.round(sy - ah + 4 * scale);
          propHitboxes.push({ roomId: room.id, tile, x: ax, y: ay, w: aw, h: ah });
          entities.push({
            depth: tile.gx + tile.gy,
            draw: (c) => {
              if (art.drawRelic(c, 4 + fIdx, ax, ay, aw, ah)) return;
              c.drawImage(amspriteImg, fIdx * 12, 0, 12, 17, ax, ay, aw, ah);
            },
          });
        } else if ((room.kind === 'guardian' || room.kind === 'boss') && !isCleared) {
          const wizardSharingTile =
            wizardTileX === tile.gx && wizardTileY === tile.gy && !isWalking;
          const offsetX = wizardSharingTile ? 10 * scale : 0;

          if (room.kind === 'boss' && isCastle && dungeonSheet) {
            propHitboxes.push({
              roomId: room.id,
              tile,
              x: sx + offsetX - 18 * scale,
              y: sy - 38 * scale,
              w: 36 * scale,
              h: 44 * scale,
            });
            entities.push({
              depth: tile.gx + tile.gy + 0.05,
              draw: (c) => {
                const leaders = getSprite(guildUrl);
                if (leaders) drawGuildlord(c, leaders, dungeonColor, sx + offsetX, sy, scale * 1.05);
                else drawDungeonTileFrame(c, dungeonSheet, 48, sx + offsetX, sy, scale * 1.05);
              },
            });
          } else {
            const enemy = room.enemyId ? props.resolveEnemy?.(room.enemyId) : undefined;
            const enemyColor: ManaColor = enemy?.colors[0] ?? dungeonColor;
            const guardian = GUARDIAN_SHEET_BY_COLOR[enemyColor];
            const monsterSheet = getSprite(castUrl(guardian));
            const named = isCurrent && enemy ? namedOpponents.get(enemy.name)?.guardian : undefined;
            const figure = named ? getSprite(castUrl(named)) : null;
            const mw = Math.round(54 * scale * 0.78);
            const mh = Math.round(72 * scale * 0.78);
            const mx = Math.round(sx + offsetX - mw / 2);
            const my = Math.round(sy - mh + 9 * scale);
            propHitboxes.push({ roomId: room.id, tile, x: mx, y: my, w: mw, h: mh });
            if (monsterSheet) {
              entities.push({
                depth: tile.gx + tile.gy + 0.05,
                draw: (c) => figure
                  ? drawGuardian(c, figure, mx, my, mw, mh)
                  : drawActor(c, monsterSheet, guardian, 0, mx, my, mw, mh),
              });
            }
          }
        }

        // Queue room caption for final top pass so walls never cover room labels
        const caption =
          room.kind === 'entrance'
            ? room.label
            : room.kind === 'vault'
              ? prog.vaultOpened
                ? 'Vault (Open)'
                : 'Vault'
              : room.kind === 'boss'
                ? isCleared
                  ? 'Throne'
                  : isCastle
                    ? 'Guildlord'
                    : 'Vault Guardian'
                : room.kind === 'guardian'
                  ? isCleared
                    ? 'Cleared'
                    : 'Guardian'
                  : room.kind === 'shrine' || room.kind === 'fountain'
                    ? isCleared
                      ? 'Shrine'
                      : 'Healing Shrine'
                    : room.kind === 'amulet_alcove'
                      ? isCleared
                        ? 'Alcove'
                        : 'Amulet'
                      : '';
        if (caption) {
          pendingCaptions.push({ caption, sx, sy, isCurrent, kind: room.kind });
        }
      }

      if (d === wizardBand) {
        entities.push({
          depth: wizardExactDepth,
          draw: collect ? () => {
            const { sx, sy } = project(playerX, playerY);
            collect(sx - 35 * scale, sy - 53 * scale, 65 * scale, 68 * scale, drawWizardSprite);
            if (foreground.width !== canvas.width || foreground.height !== canvas.height) {
              foreground.width = canvas.width;
              foreground.height = canvas.height;
            }
            ctx = foreground.getContext('2d')!;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.imageSmoothingEnabled = false;
          } : drawWizardSprite,
        });
      }

      entities.sort((a, b) => a.depth - b.depth);
      for (const ent of entities) {
        ent.draw(ctx);
      }

      // 4c. Draw authentic 1997 low front cutaway walls (SW / SE) for tiles in depth band `d`
      if (dungeonSheet) {
        for (const info of band) {
          if (info.frontFrame === null) continue;
          if (info.lit === 'scouted') {
            ctx.save();
            ctx.globalAlpha = 0.62;
            drawDungeonTileFrame(ctx, dungeonSheet, info.frontFrame, info.sx, info.sy, scale);
            ctx.restore();
          } else {
            drawDungeonTileFrame(ctx, dungeonSheet, info.frontFrame, info.sx, info.sy, scale);
          }
        }
      }
    }

    // 5. PASS 3: Draw all room captions ABOVE every wall & sprite, clamped inside [8, width - 8]
    const captionPad = 8;
    for (const item of pendingCaptions) {
      if (item.sx < -24 || item.sx > width + 24 || item.sy < -24 || item.sy > height + 24) {
        continue;
      }
      ctx.save();
      const fontSize = Math.max(10, Math.min(12, Math.round(10.5 * scale)));
      ctx.font = `700 ${fontSize}px "Atkinson Hyperlegible", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const tw = ctx.measureText(item.caption).width;
      const pillPadX = 4;
      const pillH = fontSize + 4;
      const pillW = Math.min(Math.max(24, width - captionPad * 2), Math.round(tw + pillPadX * 2));
      let x = item.sx - pillW / 2;
      let y = item.sy + 16 * scale - 1;
      // Stacked rooms share an isometric column. Keep their upper label on
      // the left lip of the tile, clear of the lower room's head and staff.
      if (pendingCaptions.some((other) => other.sx === item.sx && other.sy > item.sy)) {
        x = item.sx - 24 * scale - pillW;
        y = item.sy + 8 * scale;
        if (x < captionPad) {
          x = item.sx - pillW / 2;
          y = item.sy - 51 * scale - pillH;
        } else {
          // A short brass rule joins the plaque to its own floor diamond.
          ctx.beginPath();
          ctx.moveTo(x + pillW - 1, y + pillH / 2);
          ctx.lineTo(item.sx - 11 * scale, item.sy + 7 * scale);
          ctx.strokeStyle = item.isCurrent ? '#ffe19a' : '#cabb96';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      } else if (item.kind === 'guardian' && item.sx < captionPad) {
        x = item.sx + 24 * scale;
        y = item.sy - 10 * scale;
      } else if (item.kind === 'entrance' && isCastle && pendingCaptions.length > 1) {
        if (isNarrowPhone) y = item.sy - 51 * scale - pillH;
        else x = Math.min(x, item.sx + 34 * scale - pillW);
      } else if (item.kind === 'vault' && y + pillH > height - captionPad) {
        x = item.sx + 22 * scale;
      }
      const pillX = Math.max(captionPad, Math.min(width - captionPad - pillW, Math.round(x)));
      const pillY = Math.max(captionPad, Math.min(height - captionPad - pillH, Math.round(y)));
      paintRoomPlaque(ctx, pillX, pillY, pillW, pillH, item.isCurrent);
      ctx.fillStyle = item.isCurrent ? '#f4d686' : '#e6d8be';
      ctx.fillText(item.caption, pillX + pillW / 2, pillY + 2, pillW - pillPadX * 2);
      ctx.restore();
    }

    ctx.restore();
    if (collect && ctx !== stage) {
      stage.restore();
      const patches = details.map(([x, y, w, h]) => {
        const left = Math.floor(x * dpr);
        const top = Math.floor(y * dpr);
        const under = document.createElement('canvas');
        under.width = Math.ceil(w * dpr) + 2;
        under.height = Math.ceil(h * dpr) + 2;
        under.getContext('2d')!.drawImage(canvas, -left, -top);
        return { left, top, under };
      });
      stage.drawImage(foreground, 0, 0);
      paintDetails = () => {
        updatePose();
        stage.save();
        stage.beginPath();
        for (const { left, top, under } of patches) {
          stage.drawImage(under, left, top);
          stage.rect(left, top, under.width, under.height);
        }
        stage.clip();
        stage.scale(dpr, dpr);
        for (const [, , , , paint] of details) paint(stage, sceneTime);
        stage.resetTransform();
        stage.drawImage(foreground, 0, 0);
        stage.restore();
      };
      paintDetails();
    }
    syncDomTelemetry(prog);
  };

  const notifyGuardianBlocked = () => {
    const now = performance.now();
    if (now - lastGuardianToastMs < GUARDIAN_TOAST_COOLDOWN_MS) return;
    lastGuardianToastMs = now;
    showScreenToast(props.container, 'Defeat the chamber guardian before advancing.', 'warn');
  };

  const enterRoomIfChanged = (roomId: string): boolean => {
    const st = getState();
    const prog = getProgress(st);
    if (prog.currentRoomId === roomId) return false;
    prog.currentRoomId = roomId;
    if (!prog.visitedRoomIds.includes(roomId)) {
      prog.visitedRoomIds.push(roomId);
    }
    void props.onMoveToRoom(roomId);
    refreshActionBarInPlace();
    return true;
  };

  const stepSimulation = (dtSec: number) => {
    const st = getState();
    const prog = getProgress(st);
    const { guardianBlocked } = buildVisibilitySets(prog);

    // 1. Resolve continuous keyboard directional input (WASD / Arrow keys)
    let ix = 0;
    let iy = 0;
    if (keysDown.has('ArrowUp') || keysDown.has('w') || keysDown.has('W')) iy -= 1;
    if (keysDown.has('ArrowDown') || keysDown.has('s') || keysDown.has('S')) iy += 1;
    if (keysDown.has('ArrowLeft') || keysDown.has('a') || keysDown.has('A')) ix -= 1;
    if (keysDown.has('ArrowRight') || keysDown.has('d') || keysDown.has('D')) ix += 1;

    const startX = playerX;
    const startY = playerY;
    let movedDist = 0;

    if (ix !== 0 || iy !== 0) {
      // Manual directional input cancels any active click-to-move route cleanly
      walkPath = [];
      walkPathIdx = 0;
      pathGoalKey = null;

      const dir = screenInputToDungeonGridDir(ix, iy);
      const step = WALK_SPEED_TILES_PER_SEC * dtSec;
      const prevX = playerX;
      const prevY = playerY;
      const res = resolveDungeonMove(
        isoMap,
        playerX,
        playerY,
        dir.gx * step,
        dir.gy * step,
        guardianBlocked,
        DUNGEON_PLAYER_RADIUS,
      );
      playerX = res.x;
      playerY = res.y;
      movedDist = Math.hypot(playerX - prevX, playerY - prevY);

      if (movedDist > 1e-4) {
        const mdx = playerX - prevX;
        const mdy = playerY - prevY;
        wizardDir = vectorToEgoDir((mdx - mdy) * 32, (mdx + mdy) * 16);
      } else {
        wizardDir = vectorToEgoDir(ix, iy);
      }

      if (res.hitGuardianBarrier) {
        notifyGuardianBlocked();
      }
    } else if (walkPathIdx < walkPath.length) {
      // 2. Follow obstacle-aware BFS corridor waypoints tile-by-tile
      let remaining = WALK_SPEED_TILES_PER_SEC * dtSec;
      while (remaining > 1e-4 && walkPathIdx < walkPath.length) {
        const wp = walkPath[walkPathIdx]!;
        const dx = wp.gx - playerX;
        const dy = wp.gy - playerY;
        const dist = Math.hypot(dx, dy);

        if (dist <= remaining) {
          const prevX = playerX;
          const prevY = playerY;
          const res = resolveDungeonMove(
            isoMap,
            playerX,
            playerY,
            dx,
            dy,
            guardianBlocked,
            DUNGEON_PLAYER_RADIUS,
          );
          playerX = res.x;
          playerY = res.y;
          const actual = Math.hypot(playerX - prevX, playerY - prevY);
          movedDist += actual;
          remaining -= dist;

          if (actual > 1e-4) {
            wizardDir = vectorToEgoDir(
              (playerX - prevX - (playerY - prevY)) * 32,
              (playerX - prevX + (playerY - prevY)) * 16,
            );
          }

          if (Math.hypot(wp.gx - playerX, wp.gy - playerY) <= 0.04) {
            walkPathIdx += 1;
          } else {
            // Path was obstructed mid-walk (e.g. guardian barrier); halt cleanly
            if (res.hitGuardianBarrier) notifyGuardianBlocked();
            walkPath = [];
            walkPathIdx = 0;
            pathGoalKey = null;
            break;
          }
        } else {
          const prevX = playerX;
          const prevY = playerY;
          const res = resolveDungeonMove(
            isoMap,
            playerX,
            playerY,
            (dx / dist) * remaining,
            (dy / dist) * remaining,
            guardianBlocked,
            DUNGEON_PLAYER_RADIUS,
          );
          playerX = res.x;
          playerY = res.y;
          const actual = Math.hypot(playerX - prevX, playerY - prevY);
          movedDist += actual;
          if (actual > 1e-4) {
            wizardDir = vectorToEgoDir(
              (playerX - prevX - (playerY - prevY)) * 32,
              (playerX - prevX + (playerY - prevY)) * 16,
            );
          } else {
            if (res.hitGuardianBarrier) notifyGuardianBlocked();
            walkPath = [];
            walkPathIdx = 0;
            pathGoalKey = null;
          }
          remaining = 0;
        }
      }

      if (walkPathIdx >= walkPath.length) {
        walkPath = [];
        walkPathIdx = 0;
        pathGoalKey = null;
      }
    }

    isWalking = movedDist > 1e-4;
    if (isWalking) {
      const dx = playerX - startX;
      const dy = playerY - startY;
      if (performance.now() - lastTravel > 380) footing.phase = 0;
      footing.advance(Math.hypot((dx - dy) * 32, (dx + dy) * 16) / 0.92, dtSec);
      lastTravel = performance.now();
      footstepDistAccum += movedDist;
      if (footstepDistAccum >= 1.15) {
        footstepDistAccum = 0;
        props.audio.playSfx('footstep');
      }
    }

    // Sync room persistence and refresh footer immediately on any room <-> corridor transition
    const curTileKey = tileKey(Math.round(playerX), Math.round(playerY));
    const curTile = isoMap.tiles.get(curTileKey);
    const tileChanged = curTileKey !== lastStandingTileKey;
    if (tileChanged) {
      lastStandingTileKey = curTileKey;
    }
    let roomChanged = false;
    if (curTile?.roomId) {
      roomChanged = enterRoomIfChanged(curTile.roomId);
    }
    if (tileChanged && !roomChanged) {
      refreshActionBarInPlace();
    }
  };

  const hasActiveMotion = (): boolean =>
    keysDown.size > 0 || walkPathIdx < walkPath.length;

  const ensureSimLoop = () => {
    if (rafId || destroyed) return;
    lastFrameMs = performance.now();
    const tick = (now: number) => {
      if (destroyed) {
        rafId = 0;
        return;
      }
      const dt = (now - lastFrameMs) / 1000;
      lastFrameMs = Math.max(lastFrameMs, now);
      const wasWalking = isWalking;
      let moved = false;
      if (document.hidden || revealedVaultCards || props.container.inert ||
          props.container.querySelector('.s97-modal-backdrop--inspector')) {
        onWindowBlur();
      } else {
        advanceTravel(dt, 1, seconds => {
          stepSimulation(seconds);
          moved ||= isWalking;
          return !destroyed && hasActiveMotion();
        });
      }
      if (destroyed) return;
      if (hasActiveMotion()) {
        if (moved || wasWalking) drawCanvas();
        rafId = window.requestAnimationFrame(tick);
      } else {
        isWalking = false;
        drawCanvas();
        rafId = 0;
      }
    };
    rafId = window.requestAnimationFrame(tick);
  };

  /**
   * Routes the wizard along obstacle-aware corridor tiles to `targetTile`.
   * Never cuts through walls, corners, or undefeated guardians.
   */
  const walkToTile = (targetTile: DungeonTile): boolean => {
    const st = getState();
    const prog = getProgress(st);
    const { clearedSet, guardianBlocked } = buildVisibilitySets(prog);
    const activeGuardianTiles = computeActiveGuardianTileKeys(
      isoMap,
      props.dungeon.rooms,
      clearedSet,
    );

    const startPos: DungeonGridPos = {
      gx: Math.round(playerX),
      gy: Math.round(playerY),
    };
    const result = findDungeonTilePath(
      isoMap,
      startPos,
      { gx: targetTile.gx, gy: targetTile.gy },
      guardianBlocked,
      activeGuardianTiles,
    );

    if (result.waypoints.length >= 2) {
      walkPath = [...result.waypoints];
      walkPathIdx = 1;
      pathGoalKey = targetTile.key;
      props.audio.playSfx('footstep');
      ensureSimLoop();
      return true;
    }

    if (result.waypoints.length === 1) {
      // Already on target tile — gently center on tile center if slightly off-center
      if (Math.hypot(targetTile.gx - playerX, targetTile.gy - playerY) > 0.08) {
        walkPath = [{ gx: targetTile.gx, gy: targetTile.gy }];
        walkPathIdx = 0;
        pathGoalKey = targetTile.key;
        ensureSimLoop();
        return true;
      }
      return false;
    }

    if (result.blockedByGuardian) {
      notifyGuardianBlocked();
    }
    return false;
  };

  const walkToRoom = (targetRoomId: string) => {
    const targetPos = isoMap.roomGridPos.get(targetRoomId);
    if (!targetPos) return;
    const tile = isoMap.tiles.get(tileKey(targetPos.gx, targetPos.gy));
    if (!tile) return;
    walkToTile(tile);
  };

  /**
   * Resolves a canvas pointer position to a walkable dungeon tile, strictly rejecting
   * solid wall and cavern void clicks.
   */
  const hitTestWalkableTile = (
    canvas: HTMLCanvasElement,
    clientX: number,
    clientY: number,
  ): DungeonTile | null => {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;

    // 1. Exact isometric diamond floor test
    const grid = screenToDungeonGrid(mx, my, projOriginX, projOriginY, projScale);
    const exactTile = isoMap.tiles.get(tileKey(grid.tileX, grid.tileY));
    if (exactTile) {
      return exactTile;
    }

    // 2. Allow clicking directly on a visible chamber prop / guardian sprite whose head rises above its floor diamond
    for (let i = propHitboxes.length - 1; i >= 0; i--) {
      const box = propHitboxes[i]!;
      if (mx >= box.x && mx <= box.x + box.w && my >= box.y && my <= box.y + box.h) {
        return box.tile;
      }
    }

    // Clicked on a solid wall or empty cavern void
    return null;
  };

  const renderVaultRevealModal = (): string => {
    if (!revealedVaultCards || revealedVaultCards.length === 0) return '';
    return `
      <div class="s97-modal-backdrop" role="dialog" aria-modal="true" aria-label="Vault Treasure">
        <div class="s97-stone-window s97-vault-window">
          <div class="s97-window-bar">
            <span>Ancient Vault Unsealed</span>
          </div>
          <div class="s97-buycards-bg s97-vault-body">
            <div class="s97-vault-cards">
              ${revealedVaultCards
                .map((cardName) => {
                  const card = props.cardIndex.get(cardName);
                  const isRestricted = RESTRICTED_POWER_CARDS.includes(cardName);
                  return `
                    <div class="s97-vault-card" data-inspect-card="${escapeHtml(cardName)}">
                      ${renderCardFacePlaceholderHtml(buildCardFaceModel(card, cardName), 'inspect')}
                      <div style="padding-top:5px;font-family:var(--font-display);font-size:0.82rem;color:var(--s97-gold)">
                        ${escapeHtml(cardName)}${isRestricted ? ' (Restricted)' : ''}
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
            <p style="margin:0;font-size:0.86rem;color:var(--s97-ink)">
              Added to your Spellbook collection.
            </p>
            <button type="button" class="s97-btn s97-btn--primary" id="vault-reveal-close-btn">
              Take Card
            </button>
          </div>
        </div>
      </div>
    `;
  };

  const renderActionArea = (
    st: CampaignState,
    prog: DungeonProgressState,
    standingRoom: DungeonRoomDef | null,
    standingTile: DungeonTile | undefined,
    visitedSet: ReadonlySet<string>,
    clearedSet: ReadonlySet<string>,
    guardianBlocked: ReadonlyMap<string, string>,
  ): string => {
    const isTouchOrNarrow =
      (props.container.clientWidth || window.innerWidth) <= 680 ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);

    // Plain corridor tile: show clean corridor status & reachable nearby exits — zero remote room actions!
    if (!standingRoom) {
      const corridorDesc = isTouchOrNarrow
        ? 'Tap a floor chamber or choose a nearby exit below.'
        : 'Choose a direction, click a chamber, or press 1-4 / WASD.';
      const curGrid: DungeonGridPos = standingTile
        ? { gx: standingTile.gx, gy: standingTile.gy }
        : { gx: Math.round(playerX), gy: Math.round(playerY) };
      const activeGuardianTiles = computeActiveGuardianTileKeys(
        isoMap,
        props.dungeon.rooms,
        clearedSet,
      );

      const candidateIds = new Set<string>();
      for (const [a, b] of standingTile?.edgePairs ?? []) {
        candidateIds.add(a);
        candidateIds.add(b);
      }
      const reachableNearby: DungeonRoomDef[] = [];
      for (const cid of candidateIds) {
        const room = roomById.get(cid);
        const targetPos = isoMap.roomGridPos.get(cid);
        if (!room || !targetPos) continue;
        const path = findDungeonTilePath(
          isoMap,
          curGrid,
          targetPos,
          guardianBlocked,
          activeGuardianTiles,
        );
        if (path.waypoints.length >= 2) {
          reachableNearby.push(room);
        }
      }

      return `
        <footer class="s97-dungeon-actionbar">
          <div class="s97-dungeon-chamber-info">
            <div class="s97-dungeon-chamber-name">Stone Corridor</div>
            <div class="s97-dungeon-chamber-desc">${escapeHtml(corridorDesc)}</div>
          </div>
          <div class="s97-dungeon-action-btns">
            ${reachableNearby
              .map((r, idx) => {
                const targetGrid = isoMap.roomGridPos.get(r.id) ?? curGrid;
                const isoDx = (targetGrid.gx - targetGrid.gy) - (curGrid.gx - curGrid.gy);
                const isoDy = (targetGrid.gx + targetGrid.gy) - (curGrid.gx + curGrid.gy);
                const dir = getScreenDirectionLabel(isoDx, isoDy);
                const targetLabel = visitedSet.has(r.id) ? r.label : 'Unexplored';
                const keyTag = idx < 4 ? `[${idx + 1}] ` : '';
                return `<button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" data-move-room="${escapeHtml(r.id)}" data-move-idx="${idx + 1}">${keyTag}${escapeHtml(dir)}: ${escapeHtml(targetLabel)}</button>`;
              })
              .join('')}
          </div>
        </footer>
      `;
    }

    const isCleared = clearedSet.has(standingRoom.id);
    const isBossRoom = standingRoom.kind === 'boss';
    const enemy =
      (standingRoom.enemyId ? props.resolveEnemy?.(standingRoom.enemyId) : undefined) ??
      (isBossRoom && props.dungeon.bossId ? props.resolveEnemy?.(props.dungeon.bossId) : undefined);
    const isGuardian = standingRoom.kind === 'guardian' || isBossRoom;
    const allCastlesCleared =
      st.stats.castlesCleared >= 5 || Boolean(st.world?.arzakonSanctumUnlocked);

    let desc = isTouchOrNarrow
      ? 'Tap a floor chamber or corridor button below to explore.'
      : 'Click any open chamber or press 1-4 / WASD to explore.';
    let primaryBtn = '';

    if (prog.isCastle && prog.bossDefeated && isBossRoom) {
      desc = allCastlesCleared
        ? 'All five Elemental Castles have fallen. Arzakon awaits at his Sanctum.'
        : `${props.dungeon.name} has been freed (${Math.min(5, st.stats.castlesCleared)}/5 Castles freed).`;
      primaryBtn =
        allCastlesCleared && props.onChallengeArzakon
          ? '<button type="button" class="s97-btn s97-btn--primary" id="dungeon-arzakon-btn">Confront Arzakon</button>'
          : '<button type="button" class="s97-btn s97-btn--primary" id="dungeon-victory-exit-btn">Leave Castle</button>';
    } else if (isGuardian && !isCleared) {
      const name = enemy?.name ?? standingRoom.label;
      const enemyLifeBonus = DIFFICULTY_CONFIGS[st.difficulty]?.enemyLifeBonus ?? 0;
      const life = (enemy?.life ?? (isBossRoom ? 20 : 12)) + enemyLifeBonus;
      desc = `${name} (${life} Life) blocks the passage onward.`;
      primaryBtn = `<button type="button" class="s97-btn s97-btn--danger" id="dungeon-engage-btn" ${prog.carryOverLife <= 0 ? 'disabled' : ''}>${
        isBossRoom ? `Challenge ${escapeHtml(name)}` : `Fight ${escapeHtml(name)}`
      }</button>`;
    } else if ((standingRoom.kind === 'shrine' || standingRoom.kind === 'fountain') && !isCleared) {
      const amt = standingRoom.healAmount ?? 8;
      desc = `A luminous stone basin restores up to +${amt} carry-over life.`;
      primaryBtn = `<button type="button" class="s97-btn s97-btn--primary" id="dungeon-heal-btn">Drink from Shrine (+${amt} Life)</button>`;
    } else if (standingRoom.kind === 'amulet_alcove' && !isCleared) {
      const color: ManaColor = standingRoom.amuletColor ?? dungeonColor;
      desc = `A ${COLOR_LABELS[color]} Mana Amulet rests upon the stone floor.`;
      primaryBtn = `<button type="button" class="s97-btn s97-btn--primary" id="dungeon-amulet-btn">Take ${COLOR_LABELS[color]} Amulet</button>`;
    } else if (standingRoom.kind === 'vault' && !prog.vaultOpened && !isCleared) {
      desc = 'An ancient gilded vault chest holds forbidden Power Nine magic.';
      primaryBtn =
        '<button type="button" class="s97-btn s97-btn--primary" id="dungeon-vault-btn">Open Vault Chest</button>';
    } else if (
      standingRoom.kind === 'corridor' &&
      standingRoom.rewardGold &&
      standingRoom.rewardGold > 0 &&
      !isCleared
    ) {
      desc = `A hidden cache holds ${standingRoom.rewardGold} Gold.`;
      primaryBtn = `<button type="button" class="s97-btn s97-btn--primary" id="dungeon-gold-btn">Take ${standingRoom.rewardGold} Gold</button>`;
    } else if (isCleared) {
      desc = isTouchOrNarrow
        ? 'Chamber secured. Tap a connected chamber to proceed.'
        : 'Chamber secured. Choose a connected corridor or press 1-4 / WASD.';
    }

    const blockedByGuardian = isGuardian && !isCleared;
    const adjacentMoves = standingRoom.connections
      .map((cid) => roomById.get(cid))
      .filter((r): r is DungeonRoomDef => Boolean(r))
      .filter((r) => !blockedByGuardian || visitedSet.has(r.id));

    const curGrid = isoMap.roomGridPos.get(standingRoom.id) ?? { gx: 0, gy: 0 };

    return `
      <footer class="s97-dungeon-actionbar">
        <div class="s97-dungeon-chamber-info">
          <div class="s97-dungeon-chamber-name">${escapeHtml(standingRoom.label)}</div>
          <div class="s97-dungeon-chamber-desc">${escapeHtml(desc)}</div>
        </div>
        <div class="s97-dungeon-action-btns">
          ${primaryBtn}
          ${adjacentMoves
            .map((r, idx) => {
              const targetGrid = isoMap.roomGridPos.get(r.id) ?? curGrid;
              const isoDx = (targetGrid.gx - targetGrid.gy) - (curGrid.gx - curGrid.gy);
              const isoDy = (targetGrid.gx + targetGrid.gy) - (curGrid.gx + curGrid.gy);
              const dir = getScreenDirectionLabel(isoDx, isoDy);
              const targetLabel = visitedSet.has(r.id) ? r.label : 'Unexplored';
              const keyTag = idx < 4 ? `[${idx + 1}] ` : '';
              return `<button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" data-move-room="${escapeHtml(r.id)}" data-move-idx="${idx + 1}">${keyTag}${escapeHtml(dir)}: ${escapeHtml(targetLabel)}</button>`;
            })
            .join('')}
        </div>
      </footer>
    `;
  };

  const wireActionBarEvents = (st: CampaignState, standingRoom: DungeonRoomDef | null) => {
    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-move-room]')) {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.moveRoom;
        if (targetId && targetId !== standingRoom?.id) {
          walkToRoom(targetId);
        }
      });
    }

    if (!standingRoom) return;

    props.container.querySelector('#dungeon-victory-exit-btn')?.addEventListener('click', () => {
      if (getStandingRoom()?.id !== standingRoom.id) return;
      void props.onRetreat();
    });

    props.container.querySelector('#dungeon-arzakon-btn')?.addEventListener('click', () => {
      if (getStandingRoom()?.id !== standingRoom.id) return;
      void props.onChallengeArzakon?.();
    });

    props.container.querySelector('#dungeon-engage-btn')?.addEventListener('click', () => {
      if (getStandingRoom()?.id !== standingRoom.id) return;
      void props.onStartRoomDuel(standingRoom);
    });

    props.container.querySelector('#dungeon-heal-btn')?.addEventListener('click', async () => {
      if (getStandingRoom()?.id !== standingRoom.id) return;
      const amt = standingRoom.healAmount ?? 8;
      await props.onClaimShrineHeal(standingRoom, amt);
      props.audio.playSfx('heal');
      showScreenToast(props.container, `Restored +${amt} life.`, 'success');
      refreshActionBarInPlace();
      drawCanvas();
    });

    props.container.querySelector('#dungeon-amulet-btn')?.addEventListener('click', async () => {
      if (getStandingRoom()?.id !== standingRoom.id) return;
      const color: ManaColor = standingRoom.amuletColor ?? dungeonColor;
      await props.onClaimAmulet(standingRoom, color);
      props.audio.playSfx('goldCoin');
      showScreenToast(props.container, `Taken ${COLOR_LABELS[color]} Amulet.`, 'success');
      refreshActionBarInPlace();
      drawCanvas();
    });

    props.container.querySelector('#dungeon-gold-btn')?.addEventListener('click', async () => {
      if (getStandingRoom()?.id !== standingRoom.id) return;
      const gold = standingRoom.rewardGold ?? 0;
      if (gold <= 0) return;
      await props.onClaimCorridorGold?.(standingRoom, gold);
      props.audio.playSfx('goldCoin');
      showScreenToast(props.container, `Collected ${gold} Gold.`, 'success');
      refreshActionBarInPlace();
      drawCanvas();
    });

    props.container.querySelector('#dungeon-vault-btn')?.addEventListener('click', async () => {
      if (getStandingRoom()?.id !== standingRoom.id) return;
      const cards = pickVaultCards(st);
      props.audio.playSfx('chestOpen');
      await props.onOpenVault(standingRoom, cards);
      revealedVaultCards = cards;
      render();
    });
  };

  /**
   * Updates the bottom action bar and topbar life display in place without tearing
   * down the active `<canvas>`, keeping continuous movement silky smooth.
   */
  const refreshActionBarInPlace = () => {
    if (destroyed) return;
    const st = getState();
    const prog = getProgress(st);
    const maxLife = Math.max(1, st.baseLife + st.manaLinkedTownIds.length);
    const { visitedSet, clearedSet, guardianBlocked } = buildVisibilitySets(prog);
    const standingTile = getStandingTile();
    const standingRoom = getStandingRoom();

    const lifeEl = props.container.querySelector<HTMLElement>('#dungeon-life-readout');
    if (lifeEl) {
      lifeEl.textContent = `${Math.round(prog.carryOverLife)}/${maxLife}`;
    }

    const oldFooter = props.container.querySelector('.s97-dungeon-actionbar');
    if (oldFooter) {
      const tpl = document.createElement('template');
      tpl.innerHTML = renderActionArea(
        st,
        prog,
        standingRoom,
        standingTile,
        visitedSet,
        clearedSet,
        guardianBlocked,
      ).trim();
      const nextFooter = tpl.content.firstElementChild;
      if (nextFooter) {
        oldFooter.replaceWith(nextFooter);
        wireActionBarEvents(st, standingRoom);
      }
    }
    syncDomTelemetry(prog);
  };

  const render = () => {
    if (destroyed) return;
    disposeVaultCardFaces();
    const st = getState();
    const prog = getProgress(st);
    const maxLife = Math.max(1, st.baseLife + st.manaLinkedTownIds.length);
    const { currentRoom, visitedSet, clearedSet, guardianBlocked } = buildVisibilitySets(prog);

    // Ensure wizard stands on a walkable tile (handles reload/resync cleanly)
    if (!isoMap.tiles.has(tileKey(Math.round(playerX), Math.round(playerY)))) {
      const safePos =
        isoMap.roomGridPos.get(currentRoom.id) ??
        isoMap.roomGridPos.get(isoMap.entranceRoomId) ?? { gx: 0, gy: 0 };
      playerX = safePos.gx;
      playerY = safePos.gy;
    }
    lastStandingTileKey = tileKey(Math.round(playerX), Math.round(playerY));
    const standingTile = getStandingTile();
    const standingRoom = getStandingRoom();

    const ruleSummary = formatRuleSummary();
    const advantageCardExists = props.cardIndex.has(prog.advantagePermanent);
    const colorWord = COLOR_NAME_MAP[dungeonColor];

    props.container.innerHTML = `
      <main
        class="s97-screen"
        data-screen="dungeon"
        data-dungeon-color="${colorWord}"
        data-dungeon-sheet="${escapeHtml(sheetName)}"
        data-wizard-sprite="${escapeHtml(egoSheetName)}"
      >
        <header class="s97-dungeon-topbar">
          <div class="s97-town-title-group">
            ${renderColorPip(dungeonColor)}
            <h1>${escapeHtml(props.dungeon.name)}</h1>
            <span class="s97-stone-inset s97-town-tag">
              ${prog.isCastle ? 'Castle' : 'Dungeon'}
            </span>
          </div>

          <div class="s97-dungeon-rule-line" data-testid="dungeon-advantage-plaque">
            <span>
              Rule:
              ${
                advantageCardExists
                  ? `<button type="button" class="s97-dungeon-rule-btn" data-inspect-card="${escapeHtml(prog.advantagePermanent)}">${escapeHtml(prog.advantagePermanent)}</button>`
                  : `<strong>${escapeHtml(prog.advantagePermanent)}</strong>`
              }
              in effect${ruleSummary ? ` | ${escapeHtml(ruleSummary)}` : ''}
            </span>
          </div>

          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="s97-stat-cell tabular-nums">
              Life <strong id="dungeon-life-readout">${Math.round(prog.carryOverLife)}/${maxLife}</strong>
            </span>
            <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="dungeon-retreat-btn">
              Leave Dungeon
            </button>
          </div>
        </header>

        <section class="s97-dungeon-stage" data-testid="dungeon-map-canvas">
          <canvas id="s97-dungeon-canvas" class="s97-dungeon-canvas" aria-label="1997 Isometric Dungeon Map"></canvas>
        </section>

        ${renderActionArea(st, prog, standingRoom, standingTile, visitedSet, clearedSet, guardianBlocked)}
        ${renderVaultRevealModal()}
      </main>
    `;

    // Mount revealed vault reward card faces ONLY when the Vault modal is open (never preload unseen vault rewards!)
    if (revealedVaultCards && revealedVaultCards.length > 0) {
      const vaultModal = props.container.querySelector<HTMLElement>('.s97-vault-window');
      if (vaultModal) {
        disposeVaultFaces = bindCardFacePlaceholders(
          vaultModal,
          (cardName) => buildCardFaceModel(props.cardIndex.get(cardName), cardName),
        );
      }
    }

    wireStaticEvents(st, standingRoom);
    drawCanvas();
  };

  const wireStaticEvents = (st: CampaignState, standingRoom: DungeonRoomDef | null) => {
    const canvas = props.container.querySelector<HTMLCanvasElement>('#s97-dungeon-canvas');

    canvas?.addEventListener('mousemove', (e) => {
      const hit = hitTestWalkableTile(canvas, e.clientX, e.clientY);
      const liveProg = getProgress(getState());
      const { visitedSet, scoutedSet } = buildVisibilitySets(liveProg);
      const validHover =
        hit && getTileVisibility(hit, visitedSet, scoutedSet) !== 'shrouded' ? hit.key : null;
      canvas.style.cursor = validHover ? 'pointer' : 'default';
      if (validHover !== hoveredTileKey) {
        hoveredTileKey = validHover;
        drawCanvas();
      }
    });

    canvas?.addEventListener('mouseleave', () => {
      canvas.style.cursor = 'default';
      if (hoveredTileKey !== null) {
        hoveredTileKey = null;
        drawCanvas();
      }
    });

    canvas?.addEventListener('click', (e) => {
      const hit = hitTestWalkableTile(canvas, e.clientX, e.clientY);
      if (!hit) {
        // Clicked on a solid wall or empty cavern void: safely ignore without entering walls
        return;
      }

      const liveProg = getProgress(getState());
      const { visitedSet, scoutedSet } = buildVisibilitySets(liveProg);
      const vis = getTileVisibility(hit, visitedSet, scoutedSet);
      if (vis === 'shrouded') {
        return;
      }

      const liveStandingRoom = getStandingRoom();
      const playerTileX = Math.round(playerX);
      const playerTileY = Math.round(playerY);
      if (
        liveStandingRoom &&
        hit.roomId === liveStandingRoom.id &&
        hit.gx === playerTileX &&
        hit.gy === playerTileY
      ) {
        const primaryBtn = props.container.querySelector<HTMLButtonElement>(
          '#dungeon-engage-btn, #dungeon-heal-btn, #dungeon-amulet-btn, #dungeon-vault-btn, #dungeon-gold-btn',
        );
        primaryBtn?.click();
        return;
      }

      walkToTile(hit);
    });

    wireActionBarEvents(st, standingRoom);

    for (const el of props.container.querySelectorAll<HTMLElement>('[data-inspect-card]')) {
      el.addEventListener('click', () => {
        const name = el.dataset.inspectCard;
        if (name) {
          activeInspectorClose = openCardInspector(
            props.container,
            props.cardIndex.get(name),
            name,
            getState(),
          );
        }
      });
    }

    props.container.querySelector('#dungeon-retreat-btn')?.addEventListener('click', () => {
      void props.onRetreat();
    });

    props.container.querySelector('#vault-reveal-close-btn')?.addEventListener('click', () => {
      revealedVaultCards = null;
      render();
    });
  };

  const onResize = () => drawCanvas();

  const onWindowBlur = () => {
    keysDown.clear();
    walkPath = [];
    walkPathIdx = 0;
    pathGoalKey = null;
    lastFrameMs = performance.now();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (destroyed || document.hidden || props.container.inert) return;
    if (props.container.querySelector('.s97-modal-backdrop--inspector')) return;
    if (revealedVaultCards) {
      if (e.key === 'Escape' || e.key === 'Enter') {
        revealedVaultCards = null;
        render();
      }
      return;
    }

    if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
      const btn = props.container.querySelector<HTMLButtonElement>(`[data-move-idx="${e.key}"]`);
      const targetId = btn?.dataset.moveRoom;
      if (targetId) {
        e.preventDefault();
        walkToRoom(targetId);
      }
      return;
    }

    if (e.key === 'Enter' || e.key === ' ') {
      const activeTag = document.activeElement?.tagName;
      if (activeTag !== 'BUTTON' && getStandingRoom()) {
        const primaryBtn = props.container.querySelector<HTMLButtonElement>(
          '#dungeon-engage-btn, #dungeon-heal-btn, #dungeon-amulet-btn, #dungeon-vault-btn, #dungeon-gold-btn',
        );
        if (primaryBtn && !primaryBtn.disabled) {
          e.preventDefault();
          primaryBtn.click();
        }
      }
      return;
    }

    if (DIRECTIONAL_KEYS.has(e.key)) {
      e.preventDefault();
      keysDown.add(e.key);
      ensureSimLoop();
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (DIRECTIONAL_KEYS.has(e.key)) {
      keysDown.delete(e.key);
    }
  };

  // Idle art never advances navigation or the save clock. A new input starts
  // the normal frame loop immediately, independent of this low-rate repaint.
  let ambientTimer = 0;
  const refreshMotion = () => {
    window.clearInterval(ambientTimer);
    if (!motion.matches) {
      ambientTimer = window.setInterval(() => {
        if (!document.hidden && !revealedVaultCards && !activeInspectorClose) paintDetails?.();
      }, 100);
    }
    drawCanvas();
  };
  motion.addEventListener('change', refreshMotion);
  refreshMotion();
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('visibilitychange', onWindowBlur);
  window.addEventListener('resize', onResize);
  render();

  return {
    refresh: () => {
      // Re-sync player position if external state moved rooms (e.g. reload/duel return)
      const prog = getProgress(getState());
      const curTile = isoMap.tiles.get(tileKey(Math.round(playerX), Math.round(playerY)));
      if (!curTile || (curTile.roomId && curTile.roomId !== prog.currentRoomId)) {
        const p = isoMap.roomGridPos.get(prog.currentRoomId);
        if (p) {
          playerX = p.gx;
          playerY = p.gy;
        }
      }
      walkPath = [];
      walkPathIdx = 0;
      pathGoalKey = null;
      keysDown.clear();
      render();
    },
    destroy() {
      destroyed = true;
      keysDown.clear();
      if (rafId) window.cancelAnimationFrame(rafId);
      window.clearInterval(ambientTimer);
      motion.removeEventListener('change', refreshMotion);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onWindowBlur);
      window.removeEventListener('resize', onResize);
      activeInspectorClose?.();
      activeInspectorClose = null;
      disposeVaultCardFaces();
    },
  };
}
