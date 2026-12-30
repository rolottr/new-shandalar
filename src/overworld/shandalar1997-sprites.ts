/**
 * Authentic 1997 MicroProse Shandalar Sprite & Asset Registry for the Overworld.
 * Uses ONLY real extracted 1997 PNG sprite sheets under `public/assets/shandalar1997/`.
 * Zero AI-generated art!
 */

import { castUrl } from '../cast/atlas.ts';
import { namedOpponents } from '../cast/opponents.ts';
import type { ManaColor } from '../contracts/duel-port.ts';
import {
  getCompactShandalarManifest,
  shandalar1997FrameRect,
  shandalar1997ManifestUrl,
  shandalar1997OverworldUrl,
  shandalar1997SpriteUrl,
  type Shandalar1997Manifest,
  type Shandalar1997SheetEntry,
  type SpriteFrameRect,
} from '../contracts/assets.ts';
import type { EnemyArchetype, WorldMagicId } from '../contracts/content.ts';

let MANIFEST_CACHE: Shandalar1997Manifest | null = null;
let MANIFEST_PROMISE: Promise<Shandalar1997Manifest | null> | null = null;
const IMAGE_CACHE = new Map<string, HTMLImageElement>();
const IMAGE_PROMISES = new Map<string, Promise<HTMLImageElement | null>>();

export function loadShandalar1997Manifest(): Promise<Shandalar1997Manifest | null> {
  if (MANIFEST_CACHE) return Promise.resolve(MANIFEST_CACHE);
  const compact = getCompactShandalarManifest();
  if (
    compact &&
    Object.keys(compact.overworld).length > 0 &&
    Object.keys(compact.sprites).length > 0
  ) {
    MANIFEST_CACHE = compact;
    return Promise.resolve(compact);
  }
  if (!MANIFEST_PROMISE) {
    MANIFEST_PROMISE = fetch(shandalar1997ManifestUrl())
      .then((r) => (r.ok ? (r.json() as Promise<Shandalar1997Manifest>) : null))
      .then((data) => {
        MANIFEST_CACHE = data;
        return data;
      })
      .catch(() => null);
  }
  return MANIFEST_PROMISE;
}

function loadPixelImageOnce(url: string): Promise<HTMLImageElement | null> {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (img.naturalWidth <= 0) {
        resolve(null);
        return;
      }
      const done = () => resolve(img);
      if (typeof img.decode === 'function') {
        img.decode().then(done, done);
      } else {
        done();
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function loadPixelImage(url: string, maxRetries = 2): Promise<HTMLImageElement | null> {
  const cached = IMAGE_CACHE.get(url);
  if (cached && cached.naturalWidth > 0) return Promise.resolve(cached);
  const existing = IMAGE_PROMISES.get(url);
  if (existing) return existing;

  const attempt = async (): Promise<HTMLImageElement | null> => {
    const backoffs = [220, 500];
    for (let i = 0; i <= maxRetries; i++) {
      const img = await loadPixelImageOnce(url);
      if (img && img.naturalWidth > 0) {
        IMAGE_CACHE.set(url, img);
        return img;
      }
      if (i < maxRetries) {
        await new Promise((r) => window.setTimeout(r, backoffs[i] ?? 500));
      }
    }
    // Never poison the promise cache with permanent null so later mounts can recover!
    IMAGE_PROMISES.delete(url);
    return null;
  };

  const p = attempt();
  IMAGE_PROMISES.set(url, p);
  return p;
}

export function getCachedPixelImage(url: string): HTMLImageElement | null {
  return IMAGE_CACHE.get(url) ?? null;
}

export function getOverworldSheetMeta(
  manifest: Shandalar1997Manifest | null,
  name: string,
): Shandalar1997SheetEntry | null {
  return manifest?.overworld?.[name] ?? null;
}

export function getSpriteSheetMeta(
  manifest: Shandalar1997Manifest | null,
  name: string,
): Shandalar1997SheetEntry | null {
  const entry = manifest?.sprites?.[name];
  if (!entry || !('cellW' in entry)) return null;
  return entry;
}

export function getFrameRectSafe(
  sheet: Shandalar1997SheetEntry | null,
  frameIndex: number,
  fallbackCellW: number,
  fallbackCellH: number,
  fallbackCols: number,
): SpriteFrameRect {
  if (sheet) {
    return shandalar1997FrameRect(sheet, frameIndex);
  }
  const col = frameIndex % fallbackCols;
  const row = Math.floor(frameIndex / fallbackCols);
  return {
    x: col * fallbackCellW,
    y: row * fallbackCellH,
    w: fallbackCellW,
    h: fallbackCellH,
    cellW: fallbackCellW,
    cellH: fallbackCellH,
  };
}

/**
 * Exact 1997 MicroProse `worlds.png` frame indices (52x54 cells, 12 cols x 5 rows):
 * 0..11 = owned normal, 12..23 = highlighted/ready, 24..35 = disabled/locked.
 */
export const WORLD_MAGIC_FRAME_INDEX: Record<WorldMagicId, number> = {
  sleight_of_hand: 0,
  hagglers_coin: 1,
  conjurers_will: 2,
  amulet_of_swampwalk: 3,
  leap_of_fate: 4,
  tome_of_enlightenment: 5,
  quickening: 6,
  fruit_of_sustenance: 7,
  staff_of_thunder: 8,
  dwarven_pick: 9,
  sword_of_resistance: 10,
  ring_of_the_guardian: 11,
};

/** Exact `amsprite.png` frame indices (12x17 cells, 5 cols x 1 row) */
export const AMULET_FRAME_INDEX: Record<ManaColor, number> = {
  W: 0,
  U: 1,
  B: 2,
  R: 3,
  G: 4,
};

/** Exact `16faces.png` portrait indices (137x169 cells, 7 cols x 2 rows) for player colors */
export const PLAYER_FACE_INDEX: Record<ManaColor, number> = {
  W: 6, // Radiant white sorceress/paladin (female)
  U: 3, // Blue astral sorceress (female)
  B: 1, // Dark knight/warlock (male)
  R: 0, // Red fire sorceress (female)
  G: 10, // Green woodland druid (male)
};

/** Female portrait indices in `16faces.png` that pair with real 1997 `ego_f.png` + `sego_f.png` */
export const FEMALE_FACE_INDICES: ReadonlySet<number> = new Set([0, 2, 3, 6, 9]);

export function getPlayerOverworldSheets(color: ManaColor): {
  body: 'ego_f' | 'ego_m';
  shadow: 'sego_f' | 'sego_m';
} {
  const faceIdx = PLAYER_FACE_INDEX[color] ?? 0;
  return FEMALE_FACE_INDICES.has(faceIdx)
    ? { body: 'ego_f', shadow: 'sego_f' }
    : { body: 'ego_m', shadow: 'sego_m' };
}

/** Map any roaming enemy or boss archetype to an authentic 1997 `16faces.png` index (0..13) or boss `.png` */
export function getEnemy1997Portrait(arch: EnemyArchetype): {
  kind: 'face-sheet' | 'standalone';
  url: string;
  frameIndex: number;
} {
  if (arch.isArzakon) {
    return { kind: 'standalone', url: castUrl('uth-arz'), frameIndex: 0 };
  }
  if (arch.isGuildlord) {
    return { kind: 'standalone', url: castUrl('5thwiz'), frameIndex: 0 };
  }
  const portrait = namedOpponents.get(arch.name)?.portrait;
  if (typeof portrait === 'string') {
    return { kind: 'standalone', url: castUrl(portrait), frameIndex: 0 };
  }
  const color = arch.colors[0] ?? 'R';
  const hash = hashString(arch.id);
  const byColor: Record<ManaColor, number[]> = {
    W: [5, 6, 7, 11],
    U: [2, 3, 8, 12],
    B: [1, 5, 9, 13],
    R: [0, 4, 9, 13],
    G: [4, 10, 11, 8],
  };
  const pool = byColor[color];
  return {
    kind: 'face-sheet',
    url: castUrl('16faces'),
    frameIndex: portrait ?? pool[hash % pool.length]!,
  };
}

/** Map any roaming enemy archetype to a REAL 1997 animated overworld creature `.png` sheet (8 dirs x 5 walk frames!) */
export function getOverworldCreatureSheetName(arch: EnemyArchetype, isSiegeArmy = false): string {
  const id = arch.id.toLowerCase();
  const name = arch.name.toLowerCase();
  const color = arch.colors[0] ?? 'R';

  if (arch.isArzakon) return 'dg_uwb';
  if (name.includes('dragon') || id.includes('dragon')) {
    return color === 'U' ? 'dg_uwb' : 'dg_rbg';
  }
  if (name.includes('troll') || id.includes('sedge')) return 'troll';
  if (name.includes('wurm') || name.includes('serpent') || name.includes('leviathan')) {
    return color === 'U' ? 'bu_wrm' : 'g_wrm';
  }
  if (name.includes('djinn') || name.includes('efreet') || name.includes('spirit')) {
    return color === 'U' ? 'bu_djn' : 'g_djn';
  }
  if (name.includes('knight') || name.includes('paladin') || name.includes('crusader')) {
    return color === 'B' ? 'bk_kht' : 'w_kht';
  }
  if (name.includes('lord') || name.includes('vampire') || isSiegeArmy) {
    if (color === 'W') return 'w_lrd';
    if (color === 'U') return 'bu_lrd';
    if (color === 'B') return 'bk_lrd';
    if (color === 'R') return 'r_lrd';
    return 'g_lrd';
  }
  if (name.includes('witch') || name.includes('sorceress') || name.includes('enchantress') || name.includes('healer')) {
    if (color === 'W') return 'w_fwz';
    if (color === 'U') return 'bu_mwz';
    if (color === 'B') return 'bk_fwz';
    if (color === 'R') return 'r_fwz';
    return 'g_mwz';
  }

  // Deterministic authentic 1997 creature pool per color (strictly matching staged sheets)
  const pools: Record<ManaColor, string[]> = {
    W: ['w_kht', 'w_fwz', 'w_lrd'],
    U: ['bu_mwz', 'bu_lrd', 'bu_wrm', 'bu_djn', 'bu_amg'],
    B: ['bk_kht', 'bk_fwz', 'bk_lrd'],
    R: ['r_mwz', 'r_fwz', 'r_lrd', 'r_amg'],
    G: ['g_mwz', 'g_wrm', 'g_lrd', 'g_djn'],
  };
  const pool = pools[color];
  return pool[hashString(arch.id) % pool.length]!;
}

/**
 * Convert velocity vector (dx, dy) into 1997 Shandalar 8-direction index (0..7):
 * Order verified from `ego_m` & `idx-overworld.png`:
 * 0=S, 1=SW, 2=W, 3=NW, 4=N, 5=NE, 6=E, 7=SE.
 */
export function vectorToDir8(dx: number, dy: number): number {
  if (Math.hypot(dx, dy) < 0.01) return 0;
  // Angle from +Y (South) clockwise: S=0, SW=45, W=90, NW=135, N=180, NE=225, E=270, SE=315
  const rad = Math.atan2(-dx, dy); // +Y -> 0, -X -> +PI/2 (W), -Y -> PI (N), +X -> -PI/2 (E)
  const norm = ((rad / (Math.PI * 2)) + 1) % 1;
  return Math.round(norm * 8) % 8;
}

/**
 * Landmark -> authentic 1997 MicroProse sprite sheet + frame index.
 * Uses the full variety of real 1997 `castles1-2` and `locatn01-07` sheets!
 */
export function getLandmark1997Sprite(
  kind: string,
  color: ManaColor | 'C',
  id: string,
  cleared: boolean,
): { sheet: string; frame: number; scale: number } {
  const lowerId = id.toLowerCase();

  if (kind === 'sanctum') {
    return { sheet: 'locatn06', frame: 0, scale: 0.76 }; // Crackling arcane planeswalker nexus!
  }
  if (kind === 'castle') {
    switch (color) {
      case 'W':
        return { sheet: 'castles1', frame: cleared ? 1 : 0, scale: 0.88 };
      case 'U':
        return { sheet: 'castles1', frame: cleared ? 3 : 2, scale: 0.88 };
      case 'B':
        return { sheet: 'castles1', frame: cleared ? 10 : 8, scale: 0.88 };
      case 'G':
        return { sheet: 'castles2', frame: cleared ? 1 : 0, scale: 0.88 };
      case 'R':
      default:
        return { sheet: 'castles2', frame: cleared ? 3 : 2, scale: 0.88 };
    }
  }
  if (kind === 'city') {
    switch (color) {
      case 'W':
        return { sheet: 'locatn01', frame: 5, scale: 0.96 };
      case 'U':
        return { sheet: 'locatn01', frame: 13, scale: 0.96 };
      case 'B':
        return { sheet: 'locatn01', frame: 12, scale: 0.96 };
      case 'R':
        return { sheet: 'locatn04', frame: 1, scale: 0.72 };
      case 'G':
      default:
        return { sheet: 'locatn01', frame: 15, scale: 0.96 };
    }
  }
  if (kind === 'village') {
    const villageSprites: Array<{ sheet: string; frame: number; scale: number }> = [
      { sheet: 'locatn01', frame: 3, scale: 0.86 },
      { sheet: 'locatn01', frame: 4, scale: 0.86 },
      { sheet: 'locatn01', frame: 0, scale: 0.86 },
      { sheet: 'locatn01', frame: 14, scale: 0.86 },
      { sheet: 'locatn05', frame: 12, scale: 0.88 }, // Thatched village cottage
      { sheet: 'locatn05', frame: 13, scale: 0.88 }, // Inn cottage
      { sheet: 'locatn05', frame: 14, scale: 0.88 }, // Twin village cottages
      { sheet: 'locatn05', frame: 15, scale: 0.88 }, // Red-roof manor cottage
      { sheet: 'locatn07', frame: 5, scale: 0.88 },  // Red-roof stone villa
      { sheet: 'locatn02', frame: 10, scale: 0.66 }, // Timber palisade hamlet
    ];
    return villageSprites[hashString(id) % villageSprites.length]!;
  }
  if (kind === 'dungeon') {
    if (lowerId.includes('ice')) return { sheet: 'locatn03', frame: 13, scale: 0.86 };
    if (lowerId.includes('crypt') || lowerId.includes('tomb')) {
      return { sheet: 'locatn05', frame: 2, scale: 0.88 };
    }
    if (lowerId.includes('mound')) return { sheet: 'locatn05', frame: 3, scale: 0.88 };
    if (lowerId.includes('tower')) return { sheet: 'locatn05', frame: 1, scale: 0.88 };
    if (lowerId.includes('altar') || lowerId.includes('mines')) {
      return { sheet: 'locatn05', frame: 0, scale: 0.88 };
    }
    const dungeonSprites: Array<{ sheet: string; frame: number; scale: number }> = [
      { sheet: 'locatn03', frame: 5, scale: 0.86 },  // Stone cavern dungeon
      { sheet: 'locatn01', frame: 16, scale: 0.86 }, // Pyramid dungeon
      { sheet: 'locatn03', frame: 2, scale: 0.86 },  // Ziggurat
      { sheet: 'locatn05', frame: 0, scale: 0.88 },  // Mossy stone face cavern
      { sheet: 'locatn05', frame: 1, scale: 0.88 },  // Arcane purple dome
      { sheet: 'locatn05', frame: 2, scale: 0.88 },  // Dark iron crypt
      { sheet: 'locatn01', frame: 17, scale: 0.86 }, // Cave mouth
      { sheet: 'locatn03', frame: 1, scale: 0.86 },  // Ruined colosseum
    ];
    return dungeonSprites[hashString(id) % dungeonSprites.length]!;
  }
  if (kind === 'shrine') {
    if (lowerId.includes('oasis') || lowerId.includes('lagoon') || lowerId.includes('spring')) {
      return { sheet: 'locatn02', frame: 5, scale: 0.68 }; // Lush oasis lagoon
    }
    if (lowerId.includes('faerie') || lowerId.includes('glade') || lowerId.includes('grove')) {
      return { sheet: 'locatn02', frame: 7, scale: 0.68 }; // Enchanted faerie pond
    }
    if (lowerId.includes('well') || lowerId.includes('fountain')) {
      return { sheet: 'locatn05', frame: 17, scale: 0.88 }; // Mystical fountain
    }
    if (lowerId.includes('oak') || lowerId.includes('tree') || lowerId.includes('elder')) {
      return { sheet: 'locatn07', frame: 3, scale: 0.88 }; // Giant ancient tree
    }
    if (lowerId.includes('windmill') || lowerId.includes('mill')) {
      return { sheet: 'locatn02', frame: 8, scale: 0.68 }; // Wooden windmill
    }
    const shrineSprites: Array<{ sheet: string; frame: number; scale: number }> = [
      { sheet: 'locatn03', frame: 3, scale: 0.84 },  // White marble temple
      { sheet: 'locatn03', frame: 0, scale: 0.84 },  // Sacred tree shrine
      { sheet: 'locatn03', frame: 12, scale: 0.84 }, // Hilltop chapel
      { sheet: 'locatn03', frame: 14, scale: 0.84 }, // Standing stones
      { sheet: 'locatn07', frame: 1, scale: 0.86 },  // White marble archway ruins
      { sheet: 'locatn07', frame: 3, scale: 0.86 },  // Giant ancient oak
      { sheet: 'locatn05', frame: 5, scale: 0.88 },  // Village stone wishing well
      { sheet: 'locatn05', frame: 17, scale: 0.88 }, // Mystical fountain
      { sheet: 'locatn02', frame: 5, scale: 0.66 },  // Oasis lagoon
      { sheet: 'locatn02', frame: 7, scale: 0.66 },  // Faerie pond
    ];
    return shrineSprites[hashString(id) % shrineSprites.length]!;
  }
  // Lair
  if (lowerId.includes('graveyard') || lowerId.includes('cemetery') || lowerId.includes('barrow')) {
    return { sheet: 'locatn07', frame: 4, scale: 0.88 }; // Wrought-iron graveyard!
  }
  if (lowerId.includes('shipwreck') || lowerId.includes('wreck') || lowerId.includes('cove') || lowerId.includes('corsair')) {
    return { sheet: 'locatn07', frame: 0, scale: 0.88 }; // Shipwreck cove!
  }
  if (lowerId.includes('dragon') || lowerId.includes('wyrm') || lowerId.includes('cavern') || lowerId.includes('den')) {
    return { sheet: 'locatn07', frame: 2, scale: 0.88 }; // Craggy dragon cave!
  }
  if (lowerId.includes('arena') || lowerId.includes('pit') || lowerId.includes('volcano')) {
    return { sheet: 'locatn02', frame: 0, scale: 0.68 }; // Fiery colosseum pit!
  }
  if (lowerId.includes('obelisk') || lowerId.includes('spire')) {
    return { sheet: 'locatn05', frame: 4, scale: 0.88 }; // Crimson-veined dark obelisk!
  }
  const lairSprites: Array<{ sheet: string; frame: number; scale: number }> = [
    { sheet: 'locatn03', frame: 16, scale: 0.86 }, // Skull crypt lair
    { sheet: 'locatn01', frame: 1, scale: 0.86 },  // Wizard tower
    { sheet: 'locatn01', frame: 2, scale: 0.86 },  // Red spire
    { sheet: 'locatn03', frame: 4, scale: 0.86 },  // Arcane hourglass
    { sheet: 'locatn05', frame: 4, scale: 0.88 },  // Crimson-veined obelisk
    { sheet: 'locatn07', frame: 0, scale: 0.86 },  // Shipwreck cove
    { sheet: 'locatn07', frame: 2, scale: 0.86 },  // Craggy dragon den
    { sheet: 'locatn07', frame: 4, scale: 0.86 },  // Wrought-iron graveyard
    { sheet: 'locatn02', frame: 0, scale: 0.66 },  // Fiery arena pit
    { sheet: 'locatn02', frame: 2, scale: 0.68 },  // Crimson arch spire
  ];
  return lairSprites[hashString(id) % lairSprites.length]!;
}

/** Exact row index in `domes1-5.png` (5 cols x 5 rows) for mana-tapped towns */
export const DOME_ROW_BY_COLOR: Record<ManaColor, number> = {
  R: 0,
  B: 1,
  U: 2,
  G: 3,
  W: 4,
};

/** Helper to slice a single crisp pixel frame from a sprite sheet onto an HTML5 `<canvas>` */
export function paintSpriteFrameToCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  rect: SpriteFrameRect,
  cropEmpty = false,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  let sx = rect.x;
  let sy = rect.y;
  let sw = rect.w;
  let sh = rect.h;

  if (cropEmpty && sw > 0 && sh > 0) {
    // Aspect-preserving contain draw centered cleanly
    const scale = Math.min(canvas.width / sw, canvas.height / sh);
    const dw = Math.round(sw * scale);
    const dh = Math.round(sh * scale);
    const dx = Math.round((canvas.width - dw) * 0.5);
    const dy = Math.round((canvas.height - dh) * 0.5);
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    return;
  }

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
}

export function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export { shandalar1997OverworldUrl, shandalar1997SpriteUrl };
