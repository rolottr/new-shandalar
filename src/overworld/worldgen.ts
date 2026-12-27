/**
 * Procedural Shandalar Continent Generator (Seeded via isolated worldgen PRNG stream).
 * Generates a cohesive 1997 MicroProse Shandalar island continent with:
 * - Animated ocean boundary & coastal shelves
 * - 5 Elemental Biomes (Plains, Coast, Swamp, Mountain, Forest)
 * - 17 Villages & Major Cities linked by a cobblestone Road network
 * - All 5 Elemental Castles + dormant Arzakon's Sanctum
 * - All 12 Canonical Treasure Dungeons + Lairs & Shrines
 */

import type { ManaColor } from '../contracts/duel-port.ts';
import type { LandmarkKey } from '../contracts/assets.ts';
import type {
  OverworldEnemyEntity,
  TownState,
  WorldMapState,
  WorldSiteState,
} from '../contracts/campaign.ts';
import type { EnemyArchetype, WorldMagicId } from '../contracts/content.ts';
import { RESTRICTED_POWER_CARDS } from '../contracts/content.ts';
import { ALL_ENEMIES } from '../content/enemies.ts';

export type { ManaColor };

export type TerrainType =
  | 'ocean'
  | 'coast'
  | 'plains'
  | 'forest'
  | 'swamp'
  | 'mountain'
  | 'snow';

export type LandmarkKind =
  | 'village'
  | 'city'
  | 'castle'
  | 'dungeon'
  | 'lair'
  | 'shrine'
  | 'sanctum';

export interface WorldLandmark {
  id: string;
  name: string;
  subtitle?: string;
  kind: LandmarkKind;
  color: ManaColor | 'C';
  tileX: number;
  tileY: number;
  worldX: number;
  worldY: number;
  /** Dungeon/Castle canonical index or content ID */
  contentId?: string;
  /** For towns: whether it's a major city with World Magic guild */
  isMajorCity?: boolean;
  /** For Arzakon's Sanctum: appears once all 5 Elemental Castles fall */
  hiddenUntilCastlesCleared?: boolean;
  /** Visual asset key under public/assets/world/ */
  assetKey: LandmarkKey;
}

export interface WorldMapData {
  seed: number;
  width: number;
  height: number;
  tileSize: number;
  /** Flat row-major array of terrain types (length = width * height) */
  terrain: TerrainType[];
  /** Flat row-major heightmap [0..1] for elevation shading & shoreline waves */
  elevation: Float32Array;
  /** Flat row-major road bitmask: bit0=hasRoad, bit1=N, bit2=E, bit3=S, bit4=W */
  roads: Uint8Array;
  /** Flat row-major walkability mask (1 = walkable, 0 = impassable ocean) */
  walkable: Uint8Array;
  /** Flat row-major decorative variation seed (0..255) per tile */
  decorSeed: Uint8Array;
  landmarks: WorldLandmark[];
  /** Road edge list for crisp minimap & debug spline drawing */
  roadSegments: Array<{ fromId: string; toId: string; tiles: Array<{ x: number; y: number }> }>;
  /** Recommended starting world coordinates per wizard color */
  spawnByColor: Record<ManaColor, { x: number; y: number; townId: string }>;
  /** Region center anchor points (in tile coords) */
  biomeAnchors: Record<ManaColor, { x: number; y: number }>;
}

export const MAP_WIDTH = 64;
export const MAP_HEIGHT = 64;
export const TILE_SIZE = 64;

const MAJOR_CITIES: Array<{ id: string; name: string; color: ManaColor; assetKey: LandmarkKey }> = [
  { id: 'city-white', name: 'Solhaven', color: 'W', assetKey: 'lm-city-white' },
  { id: 'city-blue', name: 'Aetherport', color: 'U', assetKey: 'lm-city-blue' },
  { id: 'city-black', name: 'Mirewatch', color: 'B', assetKey: 'lm-city-black' },
  { id: 'city-red', name: 'Cinderkeep', color: 'R', assetKey: 'lm-city-red' },
  { id: 'city-green', name: 'Oakenspire', color: 'G', assetKey: 'lm-city-green' },
];

const VILLAGES: Array<{ id: string; name: string; color: ManaColor }> = [
  // White (5)
  { id: 'village-sunbrook', name: 'Sunbrook', color: 'W' },
  { id: 'village-hearthvale', name: 'Hearthvale', color: 'W' },
  { id: 'village-goldfield', name: 'Goldfield', color: 'W' },
  { id: 'village-dawnwatch', name: 'Dawnwatch', color: 'W' },
  { id: 'village-crossroads', name: 'Crossroads', color: 'W' },
  // Blue (5)
  { id: 'village-tidecrest', name: 'Tidecrest', color: 'U' },
  { id: 'village-mistford', name: 'Mistford', color: 'U' },
  { id: 'village-saltwind', name: 'Saltwind', color: 'U' },
  { id: 'village-wavebreak', name: 'Wavebreak', color: 'U' },
  { id: 'village-silvermere', name: 'Silvermere', color: 'U' },
  // Black (5)
  { id: 'village-dreadmoor', name: 'Dreadmoor', color: 'B' },
  { id: 'village-gloomfen', name: 'Gloomfen', color: 'B' },
  { id: 'village-blightwick', name: 'Blightwick', color: 'B' },
  { id: 'village-rotwood', name: 'Rotwood', color: 'B' },
  { id: 'village-ashfen', name: 'Ashfen', color: 'B' },
  // Red (5)
  { id: 'village-ashhollow', name: 'Ashhollow', color: 'R' },
  { id: 'village-emberridge', name: 'Emberridge', color: 'R' },
  { id: 'village-cinderford', name: 'Cinderford', color: 'R' },
  { id: 'village-ironcrag', name: 'Ironcrag', color: 'R' },
  { id: 'village-scorchvale', name: 'Scorchvale', color: 'R' },
  // Green (5)
  { id: 'village-bramblewood', name: 'Bramblewood', color: 'G' },
  { id: 'village-willowbend', name: 'Willowbend', color: 'G' },
  { id: 'village-mossglen', name: 'Mossglen', color: 'G' },
  { id: 'village-thornhaven', name: 'Thornhaven', color: 'G' },
  { id: 'village-fernhollow', name: 'Fernhollow', color: 'G' },
];

const ELEMENTAL_CASTLES: Array<{
  id: string;
  contentId: string;
  name: string;
  subtitle: string;
  color: ManaColor;
  assetKey: LandmarkKey;
}> = [
  {
    id: 'citadel-of-the-sun',
    contentId: 'citadel-of-the-sun',
    name: 'Citadel of the Sun',
    subtitle: "Alsadim K'mer — White Castle",
    color: 'W',
    assetKey: 'lm-castle-white',
  },
  {
    id: 'mysthold',
    contentId: 'mysthold',
    name: 'Mysthold',
    subtitle: 'Starcryst — Blue Castle',
    color: 'U',
    assetKey: 'lm-castle-blue',
  },
  {
    id: 'castle-necris',
    contentId: 'castle-necris',
    name: 'Castle Necris',
    subtitle: 'Lichlord Skavius Slan — Black Castle',
    color: 'B',
    assetKey: 'lm-castle-black',
  },
  {
    id: 'dragon-mount',
    contentId: 'dragon-mount',
    name: 'Dragon Mount',
    subtitle: "Kzzy'n — Red Castle",
    color: 'R',
    assetKey: 'lm-castle-red',
  },
  {
    id: 'wildwood-steading',
    contentId: 'wildwood-steading',
    name: 'Wildwood Steading',
    subtitle: 'Morgane — Green Castle',
    color: 'G',
    assetKey: 'lm-castle-green',
  },
];

const TREASURE_DUNGEONS: Array<{ id: string; name: string; preferredColor: ManaColor }> = [
  { id: 'paths-of-chronus', name: 'The Paths of Chronus', preferredColor: 'U' },
  { id: 'ruins-of-su-chan', name: 'Ruins of Su-Chan', preferredColor: 'W' },
  { id: 'mound-of-the-warrior-kings', name: 'Mound of the Warrior Kings', preferredColor: 'R' },
  { id: 'azars-crypt', name: "Azar's Crypt", preferredColor: 'B' },
  { id: 'soulchant-monastery', name: 'Soulchant Monastery', preferredColor: 'W' },
  { id: 'cave-of-the-ice-worm', name: 'Cave of the Ice Worm', preferredColor: 'U' },
  { id: 'dungeons-of-graaz-keep', name: 'Dungeons of Graaz Keep', preferredColor: 'R' },
  { id: 'tower-of-whim', name: 'Tower of Whim', preferredColor: 'U' },
  { id: 'arjonots-tomb', name: "Arjonot's Tomb", preferredColor: 'B' },
  { id: 'altar-of-the-cyclops', name: 'Altar of the Cyclops', preferredColor: 'G' },
  { id: 'vault-of-the-maker', name: 'Vault of the Maker', preferredColor: 'R' },
  { id: 'lost-mines-of-suret', name: 'Lost Mines of Suret', preferredColor: 'G' },
];

const LAIRS_AND_SHRINES: Array<{
  id: string;
  name: string;
  kind: 'lair' | 'shrine';
  color: ManaColor;
}> = [
  // 18 Monster Lairs (across all 5 biomes)
  { id: 'lair-restless-graveyard', name: 'Restless Graveyard', kind: 'lair', color: 'B' },
  { id: 'lair-active-volcano', name: 'Active Volcano', kind: 'lair', color: 'R' },
  { id: 'lair-ruined-tower', name: 'Ruined Tower', kind: 'lair', color: 'U' },
  { id: 'lair-dragons-lair', name: "Dragon's Lair", kind: 'lair', color: 'R' },
  { id: 'lair-spectral-arena', name: 'Spectral Arena', kind: 'lair', color: 'B' },
  { id: 'lair-shipwreck-cove', name: 'Shipwreck Cove', kind: 'lair', color: 'U' },
  { id: 'lair-crimson-obelisk', name: 'Crimson Obelisk', kind: 'lair', color: 'R' },
  { id: 'lair-cursed-barrow', name: 'Cursed Barrow', kind: 'lair', color: 'B' },
  { id: 'lair-troll-bridge', name: 'Troll Cavern', kind: 'lair', color: 'G' },
  { id: 'lair-goblin-pit', name: 'Goblin Pit', kind: 'lair', color: 'R' },
  { id: 'lair-sunken-spire', name: 'Sunken Spire', kind: 'lair', color: 'U' },
  { id: 'lair-bone-cemetery', name: 'Bone Cemetery', kind: 'lair', color: 'B' },
  { id: 'lair-briar-den', name: 'Briar Den', kind: 'lair', color: 'G' },
  { id: 'lair-fallen-bastion', name: 'Fallen Bastion', kind: 'lair', color: 'W' },
  { id: 'lair-corsair-wreck', name: 'Corsair Wreck', kind: 'lair', color: 'U' },
  { id: 'lair-wyrm-cavern', name: 'Wyrm Cavern', kind: 'lair', color: 'R' },
  { id: 'lair-shadow-obelisk', name: 'Shadow Obelisk', kind: 'lair', color: 'B' },
  { id: 'lair-spider-hollow', name: 'Spider Hollow', kind: 'lair', color: 'G' },
  // 18 Ancient Shrines (across all 5 biomes)
  { id: 'shrine-hallowed-ground', name: 'Hallowed Ground', kind: 'shrine', color: 'W' },
  { id: 'shrine-faerie-glade', name: 'Faerie Glade', kind: 'shrine', color: 'G' },
  { id: 'shrine-hidden-lagoon', name: 'Hidden Lagoon', kind: 'shrine', color: 'U' },
  { id: 'shrine-abandoned-shrine', name: 'Abandoned Shrine', kind: 'shrine', color: 'W' },
  { id: 'shrine-oasis-muldoon', name: 'Oasis of Muldoon', kind: 'shrine', color: 'G' },
  { id: 'shrine-elder-oak', name: 'Elder Oak', kind: 'shrine', color: 'G' },
  { id: 'shrine-sun-fountain', name: 'Sun Fountain', kind: 'shrine', color: 'W' },
  { id: 'shrine-wishing-well', name: 'Wishing Well', kind: 'shrine', color: 'W' },
  { id: 'shrine-crystal-spring', name: 'Crystal Spring', kind: 'shrine', color: 'U' },
  { id: 'shrine-marble-arch', name: 'Marble Arch', kind: 'shrine', color: 'W' },
  { id: 'shrine-windswept-mill', name: 'Windswept Mill', kind: 'shrine', color: 'W' },
  { id: 'shrine-moon-grove', name: 'Moon Grove', kind: 'shrine', color: 'G' },
  { id: 'shrine-frost-altar', name: 'Frost Altar', kind: 'shrine', color: 'U' },
  { id: 'shrine-ember-shrine', name: 'Ember Shrine', kind: 'shrine', color: 'R' },
  { id: 'shrine-bog-totem', name: 'Bog Totem', kind: 'shrine', color: 'B' },
  { id: 'shrine-stone-circle', name: 'Stone Circle', kind: 'shrine', color: 'G' },
  { id: 'shrine-tide-fountain', name: 'Tide Fountain', kind: 'shrine', color: 'U' },
  { id: 'shrine-forge-altar', name: 'Forge Altar', kind: 'shrine', color: 'R' },
];

export const COLOR_TO_TERRAIN: Record<ManaColor, TerrainType> = {
  W: 'plains',
  U: 'coast',
  B: 'swamp',
  R: 'mountain',
  G: 'forest',
};

export const TERRAIN_TO_COLOR: Record<TerrainType, ManaColor> = {
  plains: 'W',
  coast: 'U',
  ocean: 'U',
  swamp: 'B',
  mountain: 'R',
  forest: 'G',
  snow: 'U',
};

/** Fallback deterministic Mulberry32 PRNG if caller only provides a numeric seed. */
export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 2D value noise with FBM octaves using a precomputed permutation table from PRNG. */
class ValueNoise2D {
  private perm: Uint8Array;
  private vals: Float32Array;

  constructor(rng: () => number) {
    this.perm = new Uint8Array(512);
    this.vals = new Float32Array(256);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      p[i] = i;
      this.vals[i] = rng();
    }
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = p[i]!;
      p[i] = p[j]!;
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255]!;
    }
  }

  private sampleLattice(ix: number, iy: number): number {
    const h = this.perm[(this.perm[ix & 255]! + (iy & 255)) & 255]!;
    return this.vals[h]!;
  }

  noise(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = this.sampleLattice(xi, yi);
    const b = this.sampleLattice(xi + 1, yi);
    const c = this.sampleLattice(xi, yi + 1);
    const d = this.sampleLattice(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  fbm(x: number, y: number, octaves = 4): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += this.noise(x * freq, y * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.02;
    }
    return sum / norm;
  }
}

export function tileToWorldCenter(tileX: number, tileY: number, tileSize = TILE_SIZE): { x: number; y: number } {
  return {
    x: (tileX + 0.5) * tileSize,
    y: (tileY + 0.5) * tileSize,
  };
}

export function worldToTile(worldX: number, worldY: number, tileSize = TILE_SIZE): { x: number; y: number } {
  return {
    x: Math.floor(worldX / tileSize),
    y: Math.floor(worldY / tileSize),
  };
}

/**
 * Generate a complete Shandalar continent from a deterministic seed and PRNG stream.
 * Pass `prngStream` (e.g. `streams.worldgen.next`) to stay bound to the isolated worldgen PRNG stream.
 */
export function generateWorldMap(seed: number, prngNext?: () => number): WorldMapData {
  const rng = prngNext ?? createSeededRng(seed);
  const width = MAP_WIDTH;
  const height = MAP_HEIGHT;
  const total = width * height;

  const elevNoise = new ValueNoise2D(rng);
  const moistureNoise = new ValueNoise2D(rng);
  const climateNoise = new ValueNoise2D(rng);
  const warpNoise = new ValueNoise2D(rng);

  const elevation = new Float32Array(total);
  const terrain: TerrainType[] = new Array<TerrainType>(total);
  const roads = new Uint8Array(total);
  const walkable = new Uint8Array(total);
  const decorSeed = new Uint8Array(total);

  // Classic 5-elemental regional anchors around the 64x64 island with subtle seed jitter
  const jitter = () => (rng() - 0.5) * 4;
  const biomeAnchors: Record<ManaColor, { x: number; y: number }> = {
    R: { x: width * 0.49 + jitter(), y: height * 0.23 + jitter() * 0.5 }, // North Mountain Highlands
    U: { x: width * 0.21 + jitter(), y: height * 0.36 + jitter() },       // Northwest Coast & Isles
    B: { x: width * 0.78 + jitter(), y: height * 0.37 + jitter() },       // Northeast Swamps & Fens
    W: { x: width * 0.29 + jitter(), y: height * 0.72 + jitter() },       // Southwest Sunlit Plains
    G: { x: width * 0.71 + jitter(), y: height * 0.73 + jitter() },       // Southeast Wildwood Forests
  };

  // 1. Tight 64x64 organic island continent (~2,200+ rich walkable land tiles, zero bloated ocean!)
  const cx = width * 0.5;
  const cy = height * 0.5;
  const rx = width * 0.455;
  const ry = height * 0.445;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      decorSeed[idx] = Math.floor(rng() * 256);

      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      const radial = Math.sqrt(nx * nx + ny * ny);

      // Domain-warped organic coastlines (peninsulas, coves, bays) matching 1997 world_generation.c
      const wx = x * 0.085 + (warpNoise.fbm(x * 0.06, y * 0.06, 3) - 0.5) * 2.1;
      const wy = y * 0.085 + (warpNoise.fbm(x * 0.06 + 19.3, y * 0.06 + 7.1, 3) - 0.5) * 2.1;
      const n = elevNoise.fbm(wx, wy, 4);

      const edgePad = Math.min(x, y, width - 1 - x, height - 1 - y);
      const borderClamp = edgePad < 3 ? edgePad / 3 : 1;
      const falloff = Math.pow(Math.max(0, 1 - radial * 0.9), 0.72);
      const e = (n * 0.56 + falloff * 0.62 - 0.1) * borderClamp;
      elevation[idx] = Math.max(0, Math.min(1, e));
    }
  }

  // 2. Flood-fill from center to find the main connected landmass
  const SEA_LEVEL = 0.31;
  const mainLand = new Uint8Array(total);
  const startX = Math.floor(cx);
  const startY = Math.floor(cy);
  elevation[startY * width + startX] = Math.max(elevation[startY * width + startX]!, 0.65);

  const queue: number[] = [startY * width + startX];
  mainLand[startY * width + startX] = 1;
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    const x = cur % width;
    const y = (cur - x) / width;
    const neighbors = [
      x > 0 ? cur - 1 : -1,
      x < width - 1 ? cur + 1 : -1,
      y > 0 ? cur - width : -1,
      y < height - 1 ? cur + width : -1,
    ];
    for (const ni of neighbors) {
      if (ni >= 0 && !mainLand[ni] && elevation[ni]! >= SEA_LEVEL) {
        mainLand[ni] = 1;
        queue.push(ni);
      }
    }
  }

  // 3. Organic Multi-Biome 1997 Terrain (layered elevation + moisture + polar snow + gentle regional bias)
  // Zero giant barren pie-wedges: every color's starting region blends forests, hills, plains, and ridges!
  const colorKeys: ManaColor[] = ['W', 'U', 'B', 'R', 'G'];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (!mainLand[idx]) {
        terrain[idx] = 'ocean';
        walkable[idx] = 0;
        continue;
      }

      walkable[idx] = 1;
      const elev = elevation[idx]!;

      // Check immediate ocean adjacency for sandy beaches & coves
      let touchesOcean = false;
      for (let dy = -1; dy <= 1 && !touchesOcean; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || !mainLand[ny * width + nx]) {
            touchesOcean = true;
            break;
          }
        }
      }

      // Soft regional mana weights (gentle Gaussian bias, NOT hard pie wedges!)
      const invR2 = 1 / (22 * 22);
      const affinity = (c: ManaColor): number => {
        const a = biomeAnchors[c];
        const d2 = (x - a.x) * (x - a.x) + (y - a.y) * (y - a.y);
        return Math.exp(-d2 * invR2);
      };

      const affR = affinity('R');
      const affU = affinity('U');
      const affB = affinity('B');
      const affW = affinity('W');
      const affG = affinity('G');

      const moist = moistureNoise.fbm(x * 0.11 + 11.4, y * 0.11 + 5.7, 4);
      const ridge = climateNoise.fbm(x * 0.13 + 47.2, y * 0.13 + 23.1, 3);
      const polarNoise = (climateNoise.fbm(x * 0.12 + 3.1, y * 0.12 + 71.5, 3) - 0.5) * 9;

      // Polar Northern / Southern Snow Tundra bands (real 1997 landtile[5]!)
      const northDist = y + polarNoise;
      const southDist = (height - 1 - y) - polarNoise;
      if ((northDist < 10.5 || southDist < 8.5) && elev > 0.38 && !touchesOcean) {
        terrain[idx] = 'snow';
        continue;
      }

      // Golden sandy beaches along coasts & Blue's sandy coastal archipelago
      if (touchesOcean && (elev < 0.54 || affU > 0.35)) {
        terrain[idx] = 'coast';
        continue;
      }

      // Organic multi-biome scoring across all 5 land types so every viewport shows rich variety!
      const mtnScore = elev * 0.62 + ridge * 0.44 + affR * 0.24 - affU * 0.15;
      const swampScore = moist * 0.64 + (1 - elev) * 0.34 + affB * 0.28 - affR * 0.14;
      const forestScore = moist * 0.56 + (1 - Math.abs(elev - 0.56)) * 0.34 + affG * 0.26 + (1 - ridge) * 0.12;
      const coastSandScore = (1 - moist) * 0.42 + (1 - elev) * 0.36 + affU * 0.34;
      const plainsScore = 0.52 + affW * 0.24 + (1 - Math.abs(moist - 0.45)) * 0.22;

      if (mtnScore >= 0.72 && mtnScore >= swampScore && mtnScore >= forestScore) {
        terrain[idx] = 'mountain';
      } else if (swampScore >= 0.63 && swampScore >= forestScore - 0.04 && swampScore >= plainsScore - 0.04) {
        terrain[idx] = 'swamp';
      } else if (coastSandScore >= 0.69 && affU > 0.38) {
        terrain[idx] = 'coast';
      } else if (forestScore >= 0.64 && forestScore >= plainsScore - 0.03) {
        terrain[idx] = 'forest';
      } else {
        terrain[idx] = 'plains';
      }
    }
  }

  // 4. Place 84 locations with tight 1:1 1997 spacing (4-6 tiles!) & biome affinity
  const landmarks: WorldLandmark[] = [];
  const occupied: Array<{ x: number; y: number; minSpacing: number }> = [];

  const isTooClose = (tx: number, ty: number, minDist: number): boolean => {
    for (const o of occupied) {
      const req = Math.min(minDist, o.minSpacing);
      if (Math.hypot(tx - o.x, ty - o.y) < req) return true;
    }
    return false;
  };

  const countLandNeighbors = (tx: number, ty: number): number => {
    let count = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = tx + dx;
        const ny = ty + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && walkable[ny * width + nx]) {
          count++;
        }
      }
    }
    return count;
  };

  const pickBestTile = (
    preferredTerrain: TerrainType | null,
    targetX: number,
    targetY: number,
    preferOuter: boolean,
    minDist: number,
  ): { x: number; y: number } => {
    let bestX = startX;
    let bestY = startY;
    let bestScore = -Infinity;

    for (let y = 3; y < height - 3; y++) {
      for (let x = 3; x < width - 3; x++) {
        const idx = y * width + x;
        if (!walkable[idx]) continue;
        if (countLandNeighbors(x, y) < 6) continue;
        if (isTooClose(x, y, minDist)) continue;

        const t = terrain[idx]!;
        let score = (rng() - 0.5) * 4.5;
        if (preferredTerrain && t === preferredTerrain) {
          score += 18;
        }
        const distAnchor = Math.hypot(x - targetX, y - targetY);
        if (preferOuter) {
          score -= Math.abs(distAnchor - 9) * 1.1;
          score += Math.hypot(x - cx, y - cy) * 0.45;
        } else {
          score -= distAnchor * 1.2;
        }
        if (score > bestScore) {
          bestScore = score;
          bestX = x;
          bestY = y;
        }
      }
    }

    if (bestScore === -Infinity && minDist > 2.4) {
      return pickBestTile(preferredTerrain, targetX, targetY, preferOuter, Math.max(2.4, minDist - 1.0));
    }

    return { x: bestX, y: bestY };
  };

  const addLandmark = (
    lm: Omit<WorldLandmark, 'tileX' | 'tileY' | 'worldX' | 'worldY'>,
    tx: number,
    ty: number,
    spacing: number,
  ) => {
    occupied.push({ x: tx, y: ty, minSpacing: spacing });
    const pos = tileToWorldCenter(tx, ty, TILE_SIZE);
    landmarks.push({
      ...lm,
      tileX: tx,
      tileY: ty,
      worldX: pos.x,
      worldY: pos.y,
    });
  };

  // 4a. Arzakon's Sanctum (central nexus clearing, dormant until all 5 Castles fall)
  const sanctumPos = pickBestTile(null, cx, cy - 2, false, 5.0);
  addLandmark(
    {
      id: 'sanctum-arzakon',
      contentId: 'sanctum-arzakon',
      name: "Arzakon's Sanctum",
      subtitle: 'Final Battle — Planeswalker Nexus',
      kind: 'sanctum',
      color: 'C',
      hiddenUntilCastlesCleared: true,
      assetKey: 'lm-sanctum',
    },
    sanctumPos.x,
    sanctumPos.y,
    5.0,
  );

  // 4b. Place 5 Elemental Castles
  for (const castle of ELEMENTAL_CASTLES) {
    const anchor = biomeAnchors[castle.color];
    const pos = pickBestTile(COLOR_TO_TERRAIN[castle.color], anchor.x, anchor.y, true, 6.2);
    addLandmark(
      {
        id: castle.id,
        contentId: castle.contentId,
        name: castle.name,
        subtitle: castle.subtitle,
        kind: 'castle',
        color: castle.color,
        assetKey: castle.assetKey,
      },
      pos.x,
      pos.y,
      6.0,
    );
  }

  // 4c. Place 5 Major Cities
  for (const city of MAJOR_CITIES) {
    const anchor = biomeAnchors[city.color];
    const targetX = anchor.x * 0.68 + cx * 0.32;
    const targetY = anchor.y * 0.68 + cy * 0.32;
    const pos = pickBestTile(COLOR_TO_TERRAIN[city.color], targetX, targetY, false, 5.8);
    addLandmark(
      {
        id: city.id,
        contentId: city.id,
        name: city.name,
        subtitle: 'Major City',
        kind: 'city',
        color: city.color,
        isMajorCity: true,
        assetKey: city.assetKey,
      },
      pos.x,
      pos.y,
      5.5,
    );
  }

  // 4d. Place 25 Villages (30 total settlements across 64x64!)
  for (const village of VILLAGES) {
    const isCrossroads = village.id === 'village-crossroads';
    const anchor = isCrossroads ? { x: cx, y: cy + 3 } : biomeAnchors[village.color];
    const targetX = anchor.x + (rng() - 0.5) * 20;
    const targetY = anchor.y + (rng() - 0.5) * 20;
    const pos = pickBestTile(
      isCrossroads ? 'plains' : COLOR_TO_TERRAIN[village.color],
      targetX,
      targetY,
      false,
      4.6,
    );
    addLandmark(
      {
        id: village.id,
        contentId: village.id,
        name: village.name,
        subtitle: 'Village',
        kind: 'village',
        color: village.color,
        isMajorCity: false,
        assetKey: 'lm-village',
      },
      pos.x,
      pos.y,
      4.4,
    );
  }

  // 4e. Place all 12 Canonical Treasure Dungeons
  for (const dungeon of TREASURE_DUNGEONS) {
    const anchor = biomeAnchors[dungeon.preferredColor];
    const targetX = anchor.x + (rng() - 0.5) * 24;
    const targetY = anchor.y + (rng() - 0.5) * 24;
    const pos = pickBestTile(COLOR_TO_TERRAIN[dungeon.preferredColor], targetX, targetY, false, 4.2);
    addLandmark(
      {
        id: dungeon.id,
        contentId: dungeon.id,
        name: dungeon.name,
        subtitle: 'Treasure Dungeon',
        kind: 'dungeon',
        color: dungeon.preferredColor,
        assetKey: 'lm-dungeon',
      },
      pos.x,
      pos.y,
      4.0,
    );
  }

  // 4f. Place 36 Lairs & Shrines (total ~84 locations across 64x64!)
  for (const site of LAIRS_AND_SHRINES) {
    const anchor = biomeAnchors[site.color];
    const targetX = anchor.x + (rng() - 0.5) * 28;
    const targetY = anchor.y + (rng() - 0.5) * 28;
    const pos = pickBestTile(COLOR_TO_TERRAIN[site.color], targetX, targetY, false, 3.6);
    addLandmark(
      {
        id: site.id,
        contentId: site.id,
        name: site.name,
        subtitle: site.kind === 'shrine' ? 'Ancient Shrine' : 'Monster Lair',
        kind: site.kind,
        color: site.color,
        assetKey: site.kind === 'shrine' ? 'lm-shrine' : 'lm-lair',
      },
      pos.x,
      pos.y,
      3.5,
    );
  }

  // 5. Carve Earthen Highway Network connecting all 30 Villages & Major Cities (Prim MST + 10 regional loops)
  const settlements = landmarks.filter((l) => l.kind === 'city' || l.kind === 'village');
  const roadSegments: Array<{ fromId: string; toId: string; tiles: Array<{ x: number; y: number }> }> = [];

  const inTree = new Set<number>([0]);
  const edges: Array<[number, number]> = [];
  const edgeKeys = new Set<string>();

  while (inTree.size < settlements.length) {
    let bestU = -1;
    let bestV = -1;
    let bestD = Infinity;
    for (const u of inTree) {
      const lu = settlements[u]!;
      for (let v = 0; v < settlements.length; v++) {
        if (inTree.has(v)) continue;
        const lv = settlements[v]!;
        const d = Math.hypot(lu.tileX - lv.tileX, lu.tileY - lv.tileY);
        if (d < bestD) {
          bestD = d;
          bestU = u;
          bestV = v;
        }
      }
    }
    if (bestU < 0 || bestV < 0) break;
    inTree.add(bestV);
    const key = bestU < bestV ? `${bestU}-${bestV}` : `${bestV}-${bestU}`;
    edgeKeys.add(key);
    edges.push([bestU, bestV]);
  }

  // Add 10 cross-country ring highway loops between nearby unconnected cities/villages
  const candidateLoops: Array<{ u: number; v: number; d: number }> = [];
  for (let u = 0; u < settlements.length; u++) {
    for (let v = u + 1; v < settlements.length; v++) {
      const key = `${u}-${v}`;
      if (edgeKeys.has(key)) continue;
      const lu = settlements[u]!;
      const lv = settlements[v]!;
      const d = Math.hypot(lu.tileX - lv.tileX, lu.tileY - lv.tileY);
      if (d < 18) {
        candidateLoops.push({ u, v, d });
      }
    }
  }
  candidateLoops.sort((a, b) => a.d - b.d);
  for (let i = 0; i < Math.min(10, candidateLoops.length); i++) {
    const c = candidateLoops[i]!;
    edges.push([c.u, c.v]);
  }

  // Carve each road edge with lightweight road-carving A* (prefers plains & existing roads, avoids mountains/swamps)
  for (const [u, v] of edges) {
    const from = settlements[u]!;
    const to = settlements[v]!;
    const path = carveRoadPath(width, height, terrain, walkable, roads, from.tileX, from.tileY, to.tileX, to.tileY);
    if (path.length > 0) {
      for (const pt of path) {
        roads[pt.y * width + pt.x] |= 1;
      }
      roadSegments.push({ fromId: from.id, toId: to.id, tiles: path });
    }
  }

  // Compute 4-neighbor road bitmasks (N=2, E=4, S=8, W=16) for smooth tile rendering
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (!(roads[idx]! & 1)) continue;
      let mask = 1;
      if (y > 0 && (roads[(y - 1) * width + x]! & 1)) mask |= 2;
      if (x < width - 1 && (roads[y * width + x + 1]! & 1)) mask |= 4;
      if (y < height - 1 && (roads[(y + 1) * width + x]! & 1)) mask |= 8;
      if (x > 0 && (roads[y * width + x - 1]! & 1)) mask |= 16;
      roads[idx] = mask;
    }
  }

  // 6. Compute player spawn positions adjacent to each color's Major City
  const spawnByColor = {} as Record<ManaColor, { x: number; y: number; townId: string }>;
  for (const color of colorKeys) {
    const city = landmarks.find((l) => l.kind === 'city' && l.color === color) ?? settlements[0]!;
    // Spawn 1.3 tiles south/east of the city gate so the player doesn't immediately re-trigger entry
    let sx = city.tileX;
    let sy = city.tileY + 2;
    if (sy >= height || !walkable[sy * width + sx]) {
      const offsets: Array<[number, number]> = [
        [2, 0], [-2, 0], [0, -2], [1, 1], [-1, 1], [1, -1], [-1, -1],
      ];
      for (const [dx, dy] of offsets) {
        const nx = city.tileX + dx;
        const ny = city.tileY + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && walkable[ny * width + nx]) {
          sx = nx;
          sy = ny;
          break;
        }
      }
    }
    const worldPt = tileToWorldCenter(sx, sy, TILE_SIZE);
    spawnByColor[color] = { x: worldPt.x, y: worldPt.y, townId: city.id };
  }

  return {
    seed,
    width,
    height,
    tileSize: TILE_SIZE,
    terrain,
    elevation,
    roads,
    walkable,
    decorSeed,
    landmarks,
    roadSegments,
    spawnByColor,
    biomeAnchors,
  };
}

/**
 * 8-way organic road carver A* preferring existing roads, flat terrain, and gentle diagonal
 * meanders so real 1997 `roads.png` pixel trails wind naturally across Shandalar!
 */
function carveRoadPath(
  width: number,
  height: number,
  terrain: TerrainType[],
  walkable: Uint8Array,
  roads: Uint8Array,
  sx: number,
  sy: number,
  gx: number,
  gy: number,
): Array<{ x: number; y: number }> {
  const total = width * height;
  const gScore = new Float32Array(total);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const closed = new Uint8Array(total);

  const startIdx = sy * width + sx;
  const goalIdx = gy * width + gx;
  gScore[startIdx] = 0;

  const octile = (ax: number, ay: number, bx: number, by: number): number => {
    const dx = Math.abs(bx - ax);
    const dy = Math.abs(by - ay);
    return (dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy)) * 0.85;
  };

  // Binary min-heap of [fScore, idx]
  const heapF: number[] = [octile(sx, sy, gx, gy)];
  const heapI: number[] = [startIdx];

  const push = (f: number, idx: number) => {
    heapF.push(f);
    heapI.push(idx);
    let i = heapF.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p]! <= heapF[i]!) break;
      [heapF[p], heapF[i]] = [heapF[i]!, heapF[p]!];
      [heapI[p], heapI[i]] = [heapI[i]!, heapI[p]!];
      i = p;
    }
  };

  const pop = (): number => {
    const top = heapI[0]!;
    const lastF = heapF.pop()!;
    const lastI = heapI.pop()!;
    if (heapI.length > 0) {
      heapF[0] = lastF;
      heapI[0] = lastI;
      let i = 0;
      const n = heapI.length;
      while (true) {
        let s = i;
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        if (l < n && heapF[l]! < heapF[s]!) s = l;
        if (r < n && heapF[r]! < heapF[s]!) s = r;
        if (s === i) break;
        [heapF[s], heapF[i]] = [heapF[i]!, heapF[s]!];
        [heapI[s], heapI[i]] = [heapI[i]!, heapI[s]!];
        i = s;
      }
    }
    return top;
  };

  const dirs: Array<[number, number, number]> = [
    [1, 0, 1.0],
    [-1, 0, 1.0],
    [0, 1, 1.0],
    [0, -1, 1.0],
    [1, 1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];

  while (heapI.length > 0) {
    const cur = pop();
    if (cur === goalIdx) {
      const out: Array<{ x: number; y: number }> = [];
      let p = cur;
      while (p !== -1) {
        const px = p % width;
        const py = (p - px) / width;
        out.push({ x: px, y: py });
        p = cameFrom[p]!;
      }
      out.reverse();
      return out;
    }
    if (closed[cur]) continue;
    closed[cur] = 1;

    const cx = cur % width;
    const cy = (cur - cx) / width;

    for (const [dx, dy, dist] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const ni = ny * width + nx;
      if (!walkable[ni] || closed[ni]) continue;

      // Never cut diagonally across water corners
      if (dx !== 0 && dy !== 0) {
        if (!walkable[cy * width + nx] || !walkable[ny * width + cx]) continue;
      }

      let stepCost = 1.0;
      if (roads[ni]! & 1) {
        stepCost = 0.42; // Merge cleanly into existing highways
      } else {
        const t = terrain[ni]!;
        if (t === 'plains') stepCost = 1.0;
        else if (t === 'coast') stepCost = 1.15;
        else if (t === 'snow') stepCost = 1.4;
        else if (t === 'forest') stepCost = 1.45;
        else if (t === 'swamp') stepCost = 2.3;
        else if (t === 'mountain') stepCost = 2.8;
        // Subtle deterministic terrain wobble prevents ruler-straight artificial road bars
        const wobble = ((((nx * 73 + ny * 151) ^ (nx * 19)) & 15) / 15) * 0.24;
        stepCost += wobble;
      }

      const ng = gScore[cur]! + stepCost * dist;
      if (ng < gScore[ni]!) {
        gScore[ni] = ng;
        cameFrom[ni] = cur;
        push(ng + octile(nx, ny, gx, gy), ni);
      }
    }
  }

  return [];
}

const DEFAULT_ADVANTAGE_BY_COLOR: Record<ManaColor, string> = {
  W: 'Crusade',
  U: 'Power Struggle',
  B: 'Bad Moon',
  R: 'Orcish Oriflamme',
  G: 'Marsh Viper',
};

const WORLD_MAGICS_BY_CITY_COLOR: Record<ManaColor, WorldMagicId[]> = {
  W: ['sword_of_resistance', 'ring_of_the_guardian', 'sleight_of_hand'],
  U: ['leap_of_fate', 'tome_of_enlightenment', 'hagglers_coin'],
  B: ['conjurers_will', 'amulet_of_swampwalk'],
  R: ['staff_of_thunder', 'dwarven_pick'],
  G: ['quickening', 'fruit_of_sustenance'],
};

/**
 * Populate a fresh serializable `WorldMapState` matching `src/contracts/campaign.ts`
 * from a freshly generated `WorldMapData`.
 */
export function buildInitialWorldMapState(
  map: WorldMapData,
  wizardColor: ManaColor,
  enemies: readonly EnemyArchetype[] = ALL_ENEMIES,
  prngNext?: () => number,
): WorldMapState {
  const rng = prngNext ?? createSeededRng(map.seed ^ 0x51f15e);

  const towns: TownState[] = map.landmarks
    .filter((l) => l.kind === 'village' || l.kind === 'city')
    .map((l) => {
      const color = (l.color === 'C' ? 'W' : l.color) as ManaColor;
      return {
        id: l.id,
        name: l.name,
        kind: l.kind === 'city' ? 'city' : 'village',
        color,
        x: l.worldX,
        y: l.worldY,
        manaLinked: false,
        tappedByColor: null,
        underSiegeByColor: null,
        siegeDaysRemaining: null,
        siegeEnemyEntityId: null,
        shopSeed: Math.floor(rng() * 0x7fffffff),
        soldCardIndices: [],
        availableWorldMagics:
          l.kind === 'city' ? [...WORLD_MAGICS_BY_CITY_COLOR[color]] : [],
        questSeed: Math.floor(rng() * 0x7fffffff),
        rumorBought: false,
      };
    });

  // Shuffle restricted treasure pool deterministically for the 12 treasure dungeons
  const treasureDeck = [...RESTRICTED_POWER_CARDS];
  for (let i = treasureDeck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [treasureDeck[i], treasureDeck[j]] = [treasureDeck[j]!, treasureDeck[i]!];
  }
  let treasureCursor = 0;

  const sites: WorldSiteState[] = map.landmarks
    .filter(
      (l) =>
        l.kind === 'castle' ||
        l.kind === 'dungeon' ||
        l.kind === 'lair' ||
        l.kind === 'shrine',
    )
    .map((l) => {
      const color = (l.color === 'C' ? 'W' : l.color) as ManaColor;
      const treasures: string[] = [];
      if (l.kind === 'dungeon') {
        for (let k = 0; k < 2; k++) {
          treasures.push(treasureDeck[treasureCursor % treasureDeck.length]!);
          treasureCursor++;
        }
      }
      return {
        id: l.id,
        dungeonId: l.contentId ?? l.id,
        name: l.name,
        kind: l.kind as 'castle' | 'dungeon' | 'lair' | 'shrine',
        color,
        x: l.worldX,
        y: l.worldY,
        discovered: l.kind === 'castle',
        cleared: false,
        advantageRevealed: false,
        assignedAdvantagePermanent: DEFAULT_ADVANTAGE_BY_COLOR[color],
        treasureCardNames: treasures,
      };
    });

  const sanctum = map.landmarks.find((l) => l.kind === 'sanctum');
  const spawn = map.spawnByColor[wizardColor] ?? {
    x: map.width * map.tileSize * 0.5,
    y: map.height * map.tileSize * 0.5,
    townId: towns[0]?.id ?? 'city-white',
  };

  // Spawn initial roaming monsters across all 5 biomes (avoiding immediate spawn overlap)
  const roamers = spawnInitialRoamers(map, spawn.x, spawn.y, enemies, rng);

  return {
    seed: map.seed,
    width: map.width,
    height: map.height,
    playerX: spawn.x,
    playerY: spawn.y,
    towns,
    sites,
    roamers,
    quickeningDaysRemaining: 0,
    arzakonSanctumUnlocked: false,
    arzakonSanctumPos: sanctum
      ? { x: sanctum.worldX, y: sanctum.worldY }
      : { x: map.width * map.tileSize * 0.5, y: map.height * map.tileSize * 0.45 },
  };
}

const FALLBACK_ARCHETYPE_BY_BIOME: Record<TerrainType, string[]> = {
  plains: ['white-knight', 'samite-healer', 'serra-paladin'],
  coast: ['illusionist', 'mind-stealer', 'sea-mage', 'conjurer'],
  swamp: ['swamp-witch', 'swamp-undead-knight', 'swamp-warlock', 'swamp-necromancer', 'swamp-vampire-lord'],
  mountain: ['goblin-raider', 'dragon-whelp', 'orc-cannoneer', 'red-nomad', 'neutral-sedge-beast'],
  forest: ['elvish-archer', 'druid', 'automaton'],
  snow: ['illusionist', 'sea-mage', 'white-knight', 'goblin-raider'],
  ocean: ['sea-mage'],
};

function spawnInitialRoamers(
  map: WorldMapData,
  playerSpawnX: number,
  playerSpawnY: number,
  enemies: readonly EnemyArchetype[],
  rng: () => number,
): OverworldEnemyEntity[] {
  const nonBoss = enemies.filter((e) => !e.isBoss && !e.isGuildlord && !e.isArzakon);
  const roamers: OverworldEnemyEntity[] = [];
  const TARGET_ROAMERS = 56;
  const ts = map.tileSize;

  let attempts = 0;
  while (roamers.length < TARGET_ROAMERS && attempts < 1400) {
    attempts++;
    const tx = 3 + Math.floor(rng() * (map.width - 6));
    const ty = 3 + Math.floor(rng() * (map.height - 6));
    const idx = ty * map.width + tx;
    if (!map.walkable[idx]) continue;

    const wx = (tx + 0.5) * ts;
    const wy = (ty + 0.5) * ts;

    // Keep immediate 3.5-tile starting bubble clear so player sees 2-3 roaming monsters nearby without turn-0 ambush!
    if (Math.hypot(wx - playerSpawnX, wy - playerSpawnY) < ts * 3.5) continue;

    // Keep modest door clearance from towns
    let nearLandmark = false;
    for (const lm of map.landmarks) {
      if ((lm.kind === 'city' || lm.kind === 'village') && Math.hypot(wx - lm.worldX, wy - lm.worldY) < ts * 1.6) {
        nearLandmark = true;
        break;
      }
    }
    if (nearLandmark) continue;

    // Dense 1997-authentic patrol spacing across the 64x64 continent
    const minSep = attempts < 900 ? ts * 2.5 : ts * 1.9;
    let tooClose = false;
    for (const r of roamers) {
      if (Math.hypot(wx - r.x, wy - r.y) < minSep) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const terrain = map.terrain[idx]!;
    let archetypeId: string;
    if (nonBoss.length > 0) {
      const biomeMatches = nonBoss.filter((e) => e.biome === terrain);
      const pool = biomeMatches.length > 0 ? biomeMatches : nonBoss;
      archetypeId = pool[Math.floor(rng() * pool.length)]!.id;
    } else {
      const pool = FALLBACK_ARCHETYPE_BY_BIOME[terrain] ?? FALLBACK_ARCHETYPE_BY_BIOME.plains;
      archetypeId = pool[Math.floor(rng() * pool.length)]!;
    }

    roamers.push({
      entityId: `roamer-${roamers.length + 1}`,
      archetypeId,
      x: wx,
      y: wy,
      homeX: wx,
      homeY: wy,
      patrolAngle: rng() * Math.PI * 2,
      chasing: false,
      isSiegeArmy: false,
      nemesisCardIds: [],
      defeated: false,
    });
  }

  return roamers;
}
