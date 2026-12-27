/**
 * New Shandalar — Authentic 1997 MicroProse Isometric Dungeon & Castle Crawl (`dungeon-screen.ts`).
 *
 * Renders the REAL 1997 isometric 64x64 dungeon tiles (`dungeon1..3.png` / `dungeonw/u/b/r/g.png`)
 * over `cavebkgd.png` in strict back-to-front isometric painter's order, with:
 * - Real 1997 hooded walking wizard (`overworld/ego_m.png` + `sego_m.png` shadow)
 * - Real 1997 monster guardian sprites (`overworld/{w_kht,bu_mwz,bk_kht,r_mwz,g_lrd}.png`)
 * - Real 1997 Guildlord sprites (frames `48..52` of color castle sheets)
 * - Real 1997 gold treasure chests (`frame 8`), event coffers (`frame 10`), pixel amulets (`amsprite.png`)
 * - Numbered `[1]-[4]` fork hotkeys + unambiguous visual-vector WASD/Arrow controls.
 */

import {
  getCompactShandalarManifest,
  shandalar1997FrameRect,
} from '../contracts/assets.ts';
import {
  COLOR_NAME_MAP,
  DIFFICULTY_CONFIGS,
  RESTRICTED_POWER_CARDS,
  shandalar1997OverworldUrl,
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
import { campaignStore } from '../state/index.ts';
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

interface IsoTile {
  readonly gx: number;
  readonly gy: number;
  readonly key: string;
  readonly roomId: string | null;
  readonly edgeRooms: readonly [string, string] | null;
}

interface ProjectedRoom {
  readonly room: DungeonRoomDef;
  readonly gx: number;
  readonly gy: number;
  readonly sx: number;
  readonly sy: number;
  readonly hitR: number;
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

export function mountDungeonScreen(props: DungeonScreenProps): ScreenHandle {
  let destroyed = false;
  let revealedVaultCards: readonly string[] | null = null;
  let projectedRooms: ProjectedRoom[] = [];
  let hoveredRoomId: string | null = null;
  let rafId = 0;
  let disposeVaultFaces: (() => void) | null = null;
  let activeInspectorClose: (() => void) | null = null;

  registerScreenCardIndex(props.cardIndex);

  // Synchronous compiled 1997 sprite geometry (zero runtime manifest.json HTTP fetch!)
  const compactManifest = getCompactShandalarManifest();

  const disposeVaultCardFaces = () => {
    disposeVaultFaces?.();
    disposeVaultFaces = null;
  };

  let walkFromId: string | null = null;
  let walkToId: string | null = null;
  let walkStartMs = 0;
  let wizardDir = 7; // Facing SE down the dungeon corridor initially
  const WALK_DURATION_MS = 260;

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

  const getState = (): CampaignState => campaignStore.getState() ?? props.state;
  const getProgress = (st: CampaignState): DungeonProgressState =>
    st.currentDungeon && st.currentDungeon.dungeonId === props.dungeon.id
      ? st.currentDungeon
      : props.progress;

  const roomById = new Map<string, DungeonRoomDef>();
  for (const room of props.dungeon.rooms) {
    roomById.set(room.id, room);
  }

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
  const egoUrl = shandalar1997OverworldUrl(egoSheetName);
  const segoUrl = shandalar1997OverworldUrl(segoSheetName);
  const amspriteUrl = shandalar1997SpriteUrl('amsprite');
  const worldsUrl = shandalar1997SpriteUrl('worlds');

  // Preload core 1997 sheets immediately
  getSprite(dungeonSheetUrl);
  getSprite(caveBgUrl);
  getSprite(egoUrl);
  getSprite(segoUrl);
  getSprite(amspriteUrl);
  getSprite(worldsUrl);
  getSprite(shandalar1997OverworldUrl(GUARDIAN_SHEET_BY_COLOR[dungeonColor]));

  // Build deterministic interlocking isometric floor tile grid (rooms at 2*x, 2*y + orthogonal hallway tiles)
  const buildIsoFloorMap = () => {
    const rooms = props.dungeon.rooms;
    let minX = Infinity;
    let minY = Infinity;
    for (const r of rooms) {
      if (r.x < minX) minX = r.x;
      if (r.y < minY) minY = r.y;
    }

    const tiles = new Map<string, IsoTile>();
    const roomGridPos = new Map<string, { gx: number; gy: number }>();

    for (const r of rooms) {
      const gx = (r.x - minX) * 2;
      const gy = (r.y - minY) * 2;
      const key = `${gx},${gy}`;
      roomGridPos.set(r.id, { gx, gy });
      tiles.set(key, { gx, gy, key, roomId: r.id, edgeRooms: null });
    }

    const drawnEdges = new Set<string>();
    for (const r of rooms) {
      const p1 = roomGridPos.get(r.id);
      if (!p1) continue;
      for (const cid of r.connections) {
        const edgeKey = [r.id, cid].sort().join('--');
        if (drawnEdges.has(edgeKey)) continue;
        drawnEdges.add(edgeKey);
        const p2 = roomGridPos.get(cid);
        if (!p2) continue;

        let cx = p1.gx;
        let cy = p1.gy;
        while (cx !== p2.gx) {
          cx += cx < p2.gx ? 1 : -1;
          const k = `${cx},${cy}`;
          if (!tiles.has(k)) {
            tiles.set(k, { gx: cx, gy: cy, key: k, roomId: null, edgeRooms: [r.id, cid] });
          }
        }
        while (cy !== p2.gy) {
          cy += cy < p2.gy ? 1 : -1;
          const k = `${cx},${cy}`;
          if (!tiles.has(k)) {
            tiles.set(k, { gx: cx, gy: cy, key: k, roomId: null, edgeRooms: [r.id, cid] });
          }
        }
      }
    }

    const sortedTiles = Array.from(tiles.values()).sort(
      (a, b) => a.gx + a.gy - (b.gx + b.gy) || a.gx - b.gx,
    );
    return { tiles, sortedTiles, roomGridPos };
  };

  const isoMap = buildIsoFloorMap();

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

  const drawCanvas = () => {
    if (destroyed) return;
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

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = false;

    // 1. Single smooth cover blit of authentic 1997 `cavebkgd.png` (zero rectangular tile seams!)
    const caveBg = getSprite(caveBgUrl);
    if (caveBg) {
      const bgScale = Math.max(width / caveBg.width, height / caveBg.height);
      const bw = Math.ceil(caveBg.width * bgScale);
      const bh = Math.ceil(caveBg.height * bgScale);
      const bx = Math.floor((width - bw) / 2);
      const by = Math.floor((height - bh) / 2);
      ctx.drawImage(caveBg, bx, by, bw, bh);
    } else {
      ctx.fillStyle = '#14110e';
      ctx.fillRect(0, 0, width, height);
    }

    // Gentle cavern depth vignette
    const vig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      Math.min(width, height) * 0.2,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72,
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0.06)');
    vig.addColorStop(1, 'rgba(5, 4, 3, 0.58)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    const st = getState();
    const prog = getProgress(st);
    const currentRoom = roomById.get(prog.currentRoomId) ?? props.dungeon.rooms[0]!;
    const visitedSet = new Set(prog.visitedRoomIds);
    visitedSet.add(currentRoom.id);
    if (props.dungeon.rooms[0]) visitedSet.add(props.dungeon.rooms[0].id);
    const clearedSet = new Set(prog.clearedRoomIds);
    const blockedByGuardian =
      (currentRoom.kind === 'guardian' || currentRoom.kind === 'boss') &&
      !clearedSet.has(currentRoom.id);
    const adjacentSet = new Set(currentRoom.connections);
    const scoutedSet = new Set<string>();
    for (const vid of visitedSet) {
      const r = roomById.get(vid);
      if (r) {
        for (const c of r.connections) {
          if (!visitedSet.has(c)) scoutedSet.add(c);
        }
      }
    }

    // 2. Compute responsive isometric scale & camera centering
    // On narrow portrait viewports, rotate grid 90 deg `(gx, gy) -> (-gy, gx)` if it fits taller!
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

    // On Desktop/Fold center the entire dungeon; on narrow Phone gently bias camera toward the Wizard
    const curGrid = isoMap.roomGridPos.get(currentRoom.id) ?? { gx: 0, gy: 0 };
    const midIsoX = (minIsoX + maxIsoX) / 2;
    const midIsoY = (minIsoY + maxIsoY) / 2;
    const curIsoX = (curGrid.gx - curGrid.gy) * 32;
    const curIsoY = (curGrid.gx + curGrid.gy) * 16;
    const focusIsoX = isNarrowPhone ? midIsoX * 0.35 + curIsoX * 0.65 : midIsoX;
    const focusIsoY = isNarrowPhone ? midIsoY * 0.35 + curIsoY * 0.65 : midIsoY;

    const originX = width / 2 - focusIsoX * scale;
    const originY = height / 2 - focusIsoY * scale + 10 * scale;

    const project = (gx: number, gy: number) => ({
      sx: originX + (gx - gy) * 32 * scale,
      sy: originY + (gx + gy) * 16 * scale,
    });

    const dungeonSheet = getSprite(dungeonSheetUrl);
    const egoImg = getSprite(egoUrl);
    const segoImg = getSprite(segoUrl);
    const amspriteImg = getSprite(amspriteUrl);
    const worldsImg = getSprite(worldsUrl);

    projectedRooms = [];
    const projByRoomId = new Map<string, ProjectedRoom>();
    const pendingCaptions: { caption: string; sx: number; sy: number; isCurrent: boolean }[] = [];

    // 3. Draw all isometric dungeon tiles in strict back-to-front painter's order
    for (const tile of isoMap.sortedTiles) {
      const { sx, sy } = project(tile.gx, tile.gy);

      // Determine visibility (visited / scouted / shrouded)
      let lit: 'visited' | 'scouted' | 'shrouded' = 'shrouded';
      if (tile.roomId) {
        if (visitedSet.has(tile.roomId)) lit = 'visited';
        else if (scoutedSet.has(tile.roomId)) lit = 'scouted';
      } else if (tile.edgeRooms) {
        const [a, b] = tile.edgeRooms;
        if (visitedSet.has(a) && visitedSet.has(b)) lit = 'visited';
        else if (visitedSet.has(a) || visitedSet.has(b)) lit = 'scouted';
      }

      const hasNWWall = !isoMap.tiles.has(`${tile.gx - 1},${tile.gy}`);
      const hasNEWall = !isoMap.tiles.has(`${tile.gx},${tile.gy - 1}`);
      let baseFrame = 0;
      if (hasNWWall && hasNEWall) baseFrame = 3;
      else if (hasNWWall) baseFrame = 1;
      else if (hasNEWall) baseFrame = 2;

      // Add 1997 torchlit / spiderweb / chain decorated chamber walls on visited chambers
      if (lit === 'visited' && tile.roomId) {
        const variant = Math.abs(tile.gx + tile.gy) % 2;
        if (baseFrame === 1) baseFrame = variant === 0 ? 25 : 29;
        else if (baseFrame === 2) baseFrame = 26;
        else if (baseFrame === 3) baseFrame = variant === 0 ? 27 : 30;
      }

      if (dungeonSheet) {
        if (lit === 'shrouded') {
          drawDungeonTileFrame(ctx, dungeonSheet, 20, sx, sy, scale);
        } else if (lit === 'scouted') {
          ctx.save();
          ctx.globalAlpha = 0.62;
          drawDungeonTileFrame(ctx, dungeonSheet, baseFrame, sx, sy, scale);
          ctx.restore();
        } else {
          drawDungeonTileFrame(ctx, dungeonSheet, baseFrame, sx, sy, scale);
        }
      } else {
        // Minimal fallback diamond while sheet loads
        ctx.fillStyle = lit === 'visited' ? '#5c4e3e' : '#241e18';
        ctx.beginPath();
        ctx.moveTo(sx, sy - 16 * scale);
        ctx.lineTo(sx + 32 * scale, sy);
        ctx.lineTo(sx, sy + 16 * scale);
        ctx.lineTo(sx - 32 * scale, sy);
        ctx.closePath();
        ctx.fill();
      }

      if (!tile.roomId) continue;
      const room = roomById.get(tile.roomId)!;
      const proj: ProjectedRoom = {
        room,
        gx: tile.gx,
        gy: tile.gy,
        sx,
        sy,
        hitR: Math.max(24, 30 * scale),
      };
      projectedRooms.push(proj);
      projByRoomId.set(room.id, proj);

      const isCurrent = room.id === currentRoom.id;
      const isCleared = clearedSet.has(room.id);
      const canStep = adjacentSet.has(room.id) && (!blockedByGuardian || visitedSet.has(room.id));
      const isHovered = hoveredRoomId === room.id;

      // Highlight clickable adjacent chamber or current chamber diamond rim
      if (isCurrent || (canStep && (isHovered || lit === 'scouted'))) {
        ctx.save();
        ctx.strokeStyle = isCurrent
          ? '#f4d278'
          : isHovered
            ? '#ffe294'
            : 'rgba(232, 199, 118, 0.72)';
        ctx.lineWidth = isCurrent || isHovered ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy - 15 * scale);
        ctx.lineTo(sx + 30 * scale, sy);
        ctx.lineTo(sx, sy + 15 * scale);
        ctx.lineTo(sx - 30 * scale, sy);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }

      if (lit === 'scouted' && canStep) {
        if (dungeonSheet) {
          // Real 1997 golden `?` clue scroll sprite (frame 9 of dungeon*.png)!
          drawDungeonTileFrame(ctx, dungeonSheet, 9, sx, sy, scale * 0.94);
        }
      }

      if (lit !== 'visited') continue;

      // 4. Draw authentic 1997 in-world room props directly on the isometric stone tile!
      if (room.kind === 'vault' && dungeonSheet) {
        if (!prog.vaultOpened && !isCleared) {
          drawDungeonTileFrame(ctx, dungeonSheet, 8, sx, sy, scale);
        }
      } else if (room.kind === 'corridor' && room.rewardGold && !isCleared && dungeonSheet) {
        drawDungeonTileFrame(ctx, dungeonSheet, 10, sx, sy, scale);
      } else if ((room.kind === 'shrine' || room.kind === 'fountain') && !isCleared && worldsImg) {
        // Real 1997 Sacred Ankh sprite (worlds.png frame 58: col 10, row 4, 52x54)!
        const aw = Math.round(25 * scale);
        const ah = Math.round(26 * scale);
        ctx.drawImage(
          worldsImg,
          10 * 52,
          4 * 54,
          52,
          54,
          Math.round(sx - aw / 2),
          Math.round(sy - ah + 11 * scale),
          aw,
          ah,
        );
      } else if (room.kind === 'amulet_alcove' && !isCleared && amspriteImg) {
        const aColor: ManaColor = room.amuletColor ?? dungeonColor;
        const fIdx = AMULET_FRAME_BY_COLOR[aColor];
        const aw = Math.round(12 * scale * 1.45);
        const ah = Math.round(17 * scale * 1.45);
        ctx.drawImage(
          amspriteImg,
          fIdx * 12,
          0,
          12,
          17,
          Math.round(sx - aw / 2),
          Math.round(sy - ah + 4 * scale),
          aw,
          ah,
        );
      } else if ((room.kind === 'guardian' || room.kind === 'boss') && !isCleared) {
        const offsetX = isCurrent ? 11 * scale : 0;
        if (room.kind === 'boss' && isCastle && dungeonSheet) {
          // Real 1997 animated Color Castle Guildlord sprite (frame 48)!
          drawDungeonTileFrame(ctx, dungeonSheet, 48, sx + offsetX, sy, scale * 1.05);
        } else {
          const enemy = room.enemyId ? props.resolveEnemy?.(room.enemyId) : undefined;
          const enemyColor: ManaColor = enemy?.colors[0] ?? dungeonColor;
          const monsterSheet = getSprite(
            shandalar1997OverworldUrl(GUARDIAN_SHEET_BY_COLOR[enemyColor]),
          );
          if (monsterSheet) {
            const mw = Math.round(54 * scale * 0.78);
            const mh = Math.round(72 * scale * 0.78);
            ctx.drawImage(
              monsterSheet,
              60,
              22,
              54,
              72,
              Math.round(sx + offsetX - mw / 2),
              Math.round(sy - mh + 10 * scale),
              mw,
              mh,
            );
          }
        }
      }

      // Queue room caption for final top pass so back walls never cover room names!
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
                : 'Guildlord'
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
        pendingCaptions.push({ caption, sx, sy, isCurrent });
      }
    }

    // 5. Draw REAL 1997 Hooded Walking Wizard (`ego_m.png` + `sego_m.png` shadow)
    const curProj = projByRoomId.get(currentRoom.id);
    if (curProj) {
      let wx = curProj.sx;
      let wy = curProj.sy;
      const hasCombatFoe =
        (currentRoom.kind === 'guardian' || currentRoom.kind === 'boss') &&
        !clearedSet.has(currentRoom.id);
      if (hasCombatFoe) {
        wx -= 11 * scale;
      }

      let walkFrame = 0;
      const now = performance.now();
      if (walkFromId && walkToId === currentRoom.id) {
        const fromProj = projByRoomId.get(walkFromId);
        const t = Math.min(1, (now - walkStartMs) / WALK_DURATION_MS);
        if (fromProj && t < 1) {
          const ease = 1 - (1 - t) * (1 - t);
          wx = fromProj.sx + (wx - fromProj.sx) * ease;
          wy = fromProj.sy + (wy - fromProj.sy) * ease;
          walkFrame = Math.floor(t * 5) % 5;
        } else {
          walkFromId = null;
          walkToId = null;
        }
      }

      const frameIdx = wizardDir * 5 + walkFrame;
      const fCol = frameIdx % 8;
      const fRow = Math.floor(frameIdx / 8);
      const dw = Math.round(40 * scale * 0.92);
      const dh = Math.round(56 * scale * 0.92);
      const dx = Math.round(wx - dw / 2);
      const dy = Math.round(wy - dh + 8 * scale);

      if (segoImg) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.drawImage(segoImg, fCol * 194 + 65, fRow * 134 + 24, 40, 56, dx + 2, dy + 2, dw, dh);
        ctx.restore();
      }
      if (egoImg) {
        ctx.drawImage(egoImg, fCol * 194 + 65, fRow * 134 + 24, 40, 56, dx, dy, dw, dh);
      }
    }

    // 6. Final top pass: draw all room captions ABOVE every wall & sprite, clamped inside [8, width - 8]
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
      const pillX = Math.max(
        captionPad,
        Math.min(width - captionPad - pillW, Math.round(item.sx - pillW / 2)),
      );
      const pillY = Math.max(
        captionPad,
        Math.min(height - captionPad - pillH, Math.round(item.sy + 16 * scale) - 1),
      );
      ctx.fillStyle = 'rgba(10, 8, 6, 0.78)';
      ctx.fillRect(pillX, pillY, pillW, pillH);
      ctx.fillStyle = item.isCurrent ? '#f4d686' : '#e6d8be';
      ctx.fillText(item.caption, pillX + pillW / 2, pillY + 2, pillW - pillPadX * 2);
      ctx.restore();
    }

    ctx.restore();
  };

  const startAnimLoop = () => {
    const tick = () => {
      if (destroyed) return;
      drawCanvas();
      if (walkFromId !== null) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };
    if (!rafId) {
      rafId = window.requestAnimationFrame(tick);
    }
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
    currentRoom: DungeonRoomDef,
    visitedSet: ReadonlySet<string>,
    clearedSet: ReadonlySet<string>,
  ): string => {
    const isCleared = clearedSet.has(currentRoom.id);
    const isBossRoom = currentRoom.kind === 'boss';
    const enemy =
      (currentRoom.enemyId ? props.resolveEnemy?.(currentRoom.enemyId) : undefined) ??
      (isBossRoom && props.dungeon.bossId ? props.resolveEnemy?.(props.dungeon.bossId) : undefined);
    const isGuardian = currentRoom.kind === 'guardian' || isBossRoom;
    const allCastlesCleared =
      st.stats.castlesCleared >= 5 || Boolean(st.world?.arzakonSanctumUnlocked);

    const isTouchOrNarrow =
      (props.container.clientWidth || window.innerWidth) <= 680 ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
    let desc = isTouchOrNarrow
      ? 'Tap an adjacent chamber or direction button below to explore.'
      : 'Click an adjacent stone chamber or press 1-4 / WASD to explore.';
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
      const name = enemy?.name ?? currentRoom.label;
      const enemyLifeBonus = DIFFICULTY_CONFIGS[st.difficulty]?.enemyLifeBonus ?? 0;
      const life = (enemy?.life ?? (isBossRoom ? 20 : 12)) + enemyLifeBonus;
      desc = `${name} (${life} Life) blocks the passage onward.`;
      primaryBtn = `<button type="button" class="s97-btn s97-btn--danger" id="dungeon-engage-btn" ${prog.carryOverLife <= 0 ? 'disabled' : ''}>${
        isBossRoom ? `Challenge ${escapeHtml(name)}` : `Fight ${escapeHtml(name)}`
      }</button>`;
    } else if ((currentRoom.kind === 'shrine' || currentRoom.kind === 'fountain') && !isCleared) {
      const amt = currentRoom.healAmount ?? 8;
      desc = `A luminous stone basin restores up to +${amt} carry-over life.`;
      primaryBtn = `<button type="button" class="s97-btn s97-btn--primary" id="dungeon-heal-btn">Drink from Shrine (+${amt} Life)</button>`;
    } else if (currentRoom.kind === 'amulet_alcove' && !isCleared) {
      const color: ManaColor = currentRoom.amuletColor ?? dungeonColor;
      desc = `A ${COLOR_LABELS[color]} Mana Amulet rests upon the stone floor.`;
      primaryBtn = `<button type="button" class="s97-btn s97-btn--primary" id="dungeon-amulet-btn">Take ${COLOR_LABELS[color]} Amulet</button>`;
    } else if (currentRoom.kind === 'vault' && !prog.vaultOpened && !isCleared) {
      desc = 'An ancient gilded vault chest holds forbidden Power Nine magic.';
      primaryBtn =
        '<button type="button" class="s97-btn s97-btn--primary" id="dungeon-vault-btn">Open Vault Chest</button>';
    } else if (
      currentRoom.kind === 'corridor' &&
      currentRoom.rewardGold &&
      currentRoom.rewardGold > 0 &&
      !isCleared
    ) {
      desc = `A hidden cache holds ${currentRoom.rewardGold} Gold.`;
      primaryBtn = `<button type="button" class="s97-btn s97-btn--primary" id="dungeon-gold-btn">Take ${currentRoom.rewardGold} Gold</button>`;
    } else if (isCleared) {
      desc = isTouchOrNarrow
        ? 'Chamber secured. Tap a connected chamber to proceed.'
        : 'Chamber secured. Choose a connected corridor or press 1-4 / WASD.';
    }

    const blockedByGuardian = isGuardian && !isCleared;
    const adjacentMoves = currentRoom.connections
      .map((cid) => roomById.get(cid))
      .filter((r): r is DungeonRoomDef => Boolean(r))
      .filter((r) => !blockedByGuardian || visitedSet.has(r.id));

    const curGrid = isoMap.roomGridPos.get(currentRoom.id) ?? { gx: 0, gy: 0 };

    return `
      <footer class="s97-dungeon-actionbar">
        <div class="s97-dungeon-chamber-info">
          <div class="s97-dungeon-chamber-name">${escapeHtml(currentRoom.label)}</div>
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

  const render = () => {
    if (destroyed) return;
    disposeVaultCardFaces();
    const st = getState();
    const prog = getProgress(st);
    const maxLife = Math.max(1, st.baseLife + st.manaLinkedTownIds.length);
    const currentRoom = roomById.get(prog.currentRoomId) ?? props.dungeon.rooms[0]!;
    const visitedSet = new Set(prog.visitedRoomIds);
    visitedSet.add(currentRoom.id);
    if (props.dungeon.rooms[0]) visitedSet.add(props.dungeon.rooms[0].id);
    const clearedSet = new Set(prog.clearedRoomIds);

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
              Life <strong>${Math.round(prog.carryOverLife)}/${maxLife}</strong>
            </span>
            <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="dungeon-retreat-btn">
              Leave Dungeon
            </button>
          </div>
        </header>

        <section class="s97-dungeon-stage" data-testid="dungeon-map-canvas">
          <canvas id="s97-dungeon-canvas" class="s97-dungeon-canvas" aria-label="1997 Isometric Dungeon Map"></canvas>
        </section>

        ${renderActionArea(st, prog, currentRoom, visitedSet, clearedSet)}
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

    wireEvents(st, prog, currentRoom, visitedSet, clearedSet);
    drawCanvas();
  };

  const stepToRoom = async (targetRoomId: string) => {
    const st = getState();
    const prog = getProgress(st);
    const fromGrid = isoMap.roomGridPos.get(prog.currentRoomId);
    const toGrid = isoMap.roomGridPos.get(targetRoomId);
    if (fromGrid && toGrid) {
      const isoDx = (toGrid.gx - toGrid.gy) - (fromGrid.gx - fromGrid.gy);
      const isoDy = (toGrid.gx + toGrid.gy) - (fromGrid.gx + fromGrid.gy);
      wizardDir = vectorToEgoDir(isoDx, isoDy);
    }
    walkFromId = prog.currentRoomId;
    walkToId = targetRoomId;
    walkStartMs = performance.now();
    props.audio.playSfx('footstep');
    await props.onMoveToRoom(targetRoomId);
    render();
    startAnimLoop();
  };

  const hitTestRoom = (
    canvas: HTMLCanvasElement,
    clientX: number,
    clientY: number,
  ): ProjectedRoom | null => {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let best: ProjectedRoom | null = null;
    let bestDist = Infinity;
    for (const pr of projectedRooms) {
      const dist = Math.hypot(mx - pr.sx, my - pr.sy);
      if (dist <= pr.hitR && dist < bestDist) {
        best = pr;
        bestDist = dist;
      }
    }
    return best;
  };

  const wireEvents = (
    st: CampaignState,
    prog: DungeonProgressState,
    currentRoom: DungeonRoomDef,
    visitedSet: ReadonlySet<string>,
    clearedSet: ReadonlySet<string>,
  ) => {
    const canvas = props.container.querySelector<HTMLCanvasElement>('#s97-dungeon-canvas');
    const blockedByGuardian =
      (currentRoom.kind === 'guardian' || currentRoom.kind === 'boss') &&
      !clearedSet.has(currentRoom.id);

    canvas?.addEventListener('mousemove', (e) => {
      const hit = hitTestRoom(canvas, e.clientX, e.clientY);
      const nextHover = hit?.room.id ?? null;
      if (nextHover !== hoveredRoomId) {
        hoveredRoomId = nextHover;
        drawCanvas();
      }
    });

    canvas?.addEventListener('mouseleave', () => {
      if (hoveredRoomId !== null) {
        hoveredRoomId = null;
        drawCanvas();
      }
    });

    canvas?.addEventListener('click', (e) => {
      const hit = hitTestRoom(canvas, e.clientX, e.clientY);
      if (!hit) return;
      const targetId = hit.room.id;

      if (targetId === currentRoom.id) {
        const primaryBtn = props.container.querySelector<HTMLButtonElement>(
          '#dungeon-engage-btn, #dungeon-heal-btn, #dungeon-amulet-btn, #dungeon-vault-btn, #dungeon-gold-btn',
        );
        primaryBtn?.click();
        return;
      }

      if (currentRoom.connections.includes(targetId)) {
        if (!blockedByGuardian || visitedSet.has(targetId)) {
          void stepToRoom(targetId);
        } else {
          showScreenToast(props.container, 'Defeat the chamber guardian before advancing.', 'warn');
        }
      }
    });

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-move-room]')) {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.moveRoom;
        if (targetId && targetId !== currentRoom.id) {
          void stepToRoom(targetId);
        }
      });
    }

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

    props.container.querySelector('#dungeon-victory-exit-btn')?.addEventListener('click', () => {
      void props.onRetreat();
    });

    props.container.querySelector('#dungeon-arzakon-btn')?.addEventListener('click', () => {
      void props.onChallengeArzakon?.();
    });

    props.container.querySelector('#dungeon-engage-btn')?.addEventListener('click', () => {
      void props.onStartRoomDuel(currentRoom);
    });

    props.container.querySelector('#dungeon-heal-btn')?.addEventListener('click', async () => {
      const amt = currentRoom.healAmount ?? 8;
      await props.onClaimShrineHeal(currentRoom, amt);
      props.audio.playSfx('heal');
      showScreenToast(props.container, `Restored +${amt} life.`, 'success');
      render();
    });

    props.container.querySelector('#dungeon-amulet-btn')?.addEventListener('click', async () => {
      const color: ManaColor = currentRoom.amuletColor ?? dungeonColor;
      await props.onClaimAmulet(currentRoom, color);
      props.audio.playSfx('goldCoin');
      showScreenToast(props.container, `Taken ${COLOR_LABELS[color]} Amulet.`, 'success');
      render();
    });

    props.container.querySelector('#dungeon-gold-btn')?.addEventListener('click', async () => {
      const gold = currentRoom.rewardGold ?? 0;
      if (gold <= 0) return;
      await props.onClaimCorridorGold?.(currentRoom, gold);
      props.audio.playSfx('goldCoin');
      showScreenToast(props.container, `Collected ${gold} Gold.`, 'success');
      render();
    });

    props.container.querySelector('#dungeon-vault-btn')?.addEventListener('click', async () => {
      const cards = pickVaultCards(st);
      props.audio.playSfx('chestOpen');
      await props.onOpenVault(currentRoom, cards);
      revealedVaultCards = cards;
      render();
    });

    props.container.querySelector('#vault-reveal-close-btn')?.addEventListener('click', () => {
      revealedVaultCards = null;
      render();
    });

    void prog;
  };

  const onResize = () => drawCanvas();

  const onKeyDown = (e: KeyboardEvent) => {
    if (destroyed) return;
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
        void stepToRoom(targetId);
      }
      return;
    }

    const dirMap: Record<string, { dx: number; dy: number }> = {
      ArrowUp: { dx: 0, dy: -1 },
      w: { dx: 0, dy: -1 },
      W: { dx: 0, dy: -1 },
      ArrowDown: { dx: 0, dy: 1 },
      s: { dx: 0, dy: 1 },
      S: { dx: 0, dy: 1 },
      ArrowLeft: { dx: -1, dy: 0 },
      a: { dx: -1, dy: 0 },
      A: { dx: -1, dy: 0 },
      ArrowRight: { dx: 1, dy: 0 },
      d: { dx: 1, dy: 0 },
      D: { dx: 1, dy: 0 },
    };

    const vec = dirMap[e.key];
    if (!vec) return;

    const st = getState();
    const prog = getProgress(st);
    const currentRoom = roomById.get(prog.currentRoomId);
    if (!currentRoom) return;

    const curGrid = isoMap.roomGridPos.get(currentRoom.id);
    if (!curGrid) return;

    const visitedSet = new Set(prog.visitedRoomIds);
    const clearedSet = new Set(prog.clearedRoomIds);
    const blocked =
      (currentRoom.kind === 'guardian' || currentRoom.kind === 'boss') &&
      !clearedSet.has(currentRoom.id);

    const scored: { id: string; score: number }[] = [];
    for (const cid of currentRoom.connections) {
      if (blocked && !visitedSet.has(cid)) continue;
      const targetGrid = isoMap.roomGridPos.get(cid);
      if (!targetGrid) continue;
      const rx = (targetGrid.gx - targetGrid.gy) - (curGrid.gx - curGrid.gy);
      const ry = (targetGrid.gx + targetGrid.gy) - (curGrid.gx + curGrid.gy);
      const len = Math.hypot(rx, ry) || 1;
      const score = (rx / len) * vec.dx + (ry / len) * vec.dy;
      if (score > 0.25) {
        scored.push({ id: cid, score });
      }
    }

    if (scored.length === 0) return;
    scored.sort((a, b) => b.score - a.score);

    if (scored.length >= 2 && Math.abs(scored[0]!.score - scored[1]!.score) < 0.08) {
      e.preventDefault();
      showScreenToast(props.container, 'Fork ahead: press keys 1-4 or click a chamber.', 'info');
      return;
    }

    e.preventDefault();
    void stepToRoom(scored[0]!.id);
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onResize);
  render();

  return {
    refresh: render,
    destroy() {
      destroyed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      activeInspectorClose?.();
      activeInspectorClose = null;
      disposeVaultCardFaces();
    },
  };
}
