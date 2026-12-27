/**
 * Biome-weighted A* Pathfinding, Line-of-Sight Funnel String-Pulling,
 * Circle-vs-Tile Collision Sliding, and Travel Cost / Aggro Preview.
 */

import type { TerrainType, WorldMapData } from './worldgen.ts';

export interface TravelModifiers {
  hasSwampwalk: boolean;
  hasDwarvenPick: boolean;
  hasFruitOfSustenance: boolean;
  quickeningMultiplier: number; // 1.0 normally, e.g. 1.75 when Quickening active
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface EnemyThreatHint {
  id: string;
  x: number;
  y: number;
  aggroRadius: number;
}

export interface ComputedPath {
  /** Smoothed world-space waypoints starting near player and ending at target */
  waypoints: Vec2[];
  /** Total Euclidean length in pixels */
  totalDistancePx: number;
  /** Estimated in-game days to walk this path */
  estimatedDays: number;
  /** Estimated net food change (negative = consumed, positive = foraged via Fruit of Sustenance) */
  estimatedFoodDelta: number;
  /** True if any segment enters a visible enemy's aggro radius */
  passesEnemyAggro: boolean;
  /** Per-segment danger flags (parallel to waypoints[i] -> waypoints[i+1]) */
  dangerSegments: boolean[];
  /** True if target was unreachable (e.g., deep ocean) and clamped to nearest shoreline */
  clampedToShore: boolean;
}

/** Base player speed in world pixels per real second at 1x speed on Plains. */
export const BASE_WALK_SPEED_PX = 168;
/** Real seconds per in-game calendar day at 1x speed (feels brisk & lively). */
export const SECONDS_PER_DAY_1X = 5.5;
/** Base food consumed per calendar day (outside Forests with Fruit of Sustenance). */
export const BASE_FOOD_PER_DAY = 1.0;
/** Food gained per calendar day in Forests when owning Fruit of Sustenance. */
export const SUSTENANCE_FOREST_GAIN_PER_DAY = 0.65;

/**
 * Returns movement speed multiplier (>1 faster, <1 slower) on a given tile.
 * Roads override rough terrain with brisk highway travel.
 */
export function getTileSpeedMultiplier(
  map: WorldMapData,
  tileX: number,
  tileY: number,
  mods: TravelModifiers,
): number {
  if (tileX < 0 || tileX >= map.width || tileY < 0 || tileY >= map.height) return 0;
  const idx = tileY * map.width + tileX;
  if (!map.walkable[idx]) return 0;

  let mult = 1.0;
  if (map.roads[idx]! & 1) {
    mult = 1.38;
  } else {
    const t: TerrainType = map.terrain[idx]!;
    switch (t) {
      case 'plains':
        mult = 1.0;
        break;
      case 'coast':
        mult = 0.94;
        break;
      case 'forest':
        mult = 0.82;
        break;
      case 'swamp':
        mult = mods.hasSwampwalk ? 1.04 : 0.56;
        break;
      case 'mountain':
        mult = mods.hasDwarvenPick ? 0.95 : 0.48;
        break;
      case 'snow':
        mult = 0.78;
        break;
      case 'ocean':
      default:
        return 0;
    }
  }

  return mult * Math.max(0.25, mods.quickeningMultiplier);
}

/** Movement cost (inverse speed) used by A* heuristic & edge weighting. */
export function getTileTraversalCost(
  map: WorldMapData,
  tileX: number,
  tileY: number,
  mods: TravelModifiers,
): number {
  const speed = getTileSpeedMultiplier(map, tileX, tileY, {
    ...mods,
    quickeningMultiplier: 1.0, // Keep A* normalized independent of temporary speed buff
  });
  return speed > 0 ? 1 / speed : Infinity;
}

/** Find nearest walkable tile to (tx, ty) using expanding ring search. */
export function findNearestWalkableTile(
  map: WorldMapData,
  tx: number,
  ty: number,
  maxRadius = 18,
): { x: number; y: number } | null {
  const cx = Math.max(0, Math.min(map.width - 1, tx));
  const cy = Math.max(0, Math.min(map.height - 1, ty));
  if (map.walkable[cy * map.width + cx]) {
    return { x: cx, y: cy };
  }

  let best: { x: number; y: number } | null = null;
  let bestDistSq = Infinity;

  for (let r = 1; r <= maxRadius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= map.width || ny < 0 || ny >= map.height) continue;
        if (map.walkable[ny * map.width + nx]) {
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            best = { x: nx, y: ny };
          }
        }
      }
    }
    if (best) return best;
  }

  return null;
}

/**
 * Compute a smooth, biome-weighted A* path with cost-aware line-of-sight string-pulling
 * and travel time / food / enemy-aggro cost preview.
 */
export function findSmoothPath(
  map: WorldMapData,
  startWorld: Vec2,
  goalWorld: Vec2,
  mods: TravelModifiers,
  threats: EnemyThreatHint[] = [],
): ComputedPath | null {
  const ts = map.tileSize;
  const rawStartTx = Math.floor(startWorld.x / ts);
  const rawStartTy = Math.floor(startWorld.y / ts);
  const rawGoalTx = Math.floor(goalWorld.x / ts);
  const rawGoalTy = Math.floor(goalWorld.y / ts);

  const startTile = findNearestWalkableTile(map, rawStartTx, rawStartTy, 6);
  if (!startTile) return null;

  let clampedToShore = false;
  let goalTile = { x: rawGoalTx, y: rawGoalTy };
  if (
    rawGoalTx < 0 ||
    rawGoalTx >= map.width ||
    rawGoalTy < 0 ||
    rawGoalTy >= map.height ||
    !map.walkable[rawGoalTy * map.width + rawGoalTx]
  ) {
    const nearest = findNearestWalkableTile(map, rawGoalTx, rawGoalTy, 18);
    if (!nearest) return null;
    goalTile = nearest;
    clampedToShore = true;
  }

  const finalGoalWorld: Vec2 = clampedToShore
    ? { x: (goalTile.x + 0.5) * ts, y: (goalTile.y + 0.5) * ts }
    : {
        x: Math.max(ts * 0.5, Math.min((map.width - 0.5) * ts, goalWorld.x)),
        y: Math.max(ts * 0.5, Math.min((map.height - 0.5) * ts, goalWorld.y)),
      };

  // Trivial same-tile move
  if (startTile.x === goalTile.x && startTile.y === goalTile.y) {
    return analyzePath(map, [startWorld, finalGoalWorld], mods, threats, clampedToShore);
  }

  // 8-way biome-weighted A* (with strict corner-cutting guard against water)
  const w = map.width;
  const h = map.height;
  const total = w * h;
  const gScore = new Float32Array(total);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const closed = new Uint8Array(total);

  const startIdx = startTile.y * w + startTile.x;
  const goalIdx = goalTile.y * w + goalTile.x;
  gScore[startIdx] = 0;

  // Min heuristic factor matches fastest possible tile (road = 1 / 1.38 = 0.724)
  const MIN_COST_FACTOR = 0.72;
  const octile = (ax: number, ay: number, bx: number, by: number): number => {
    const dx = Math.abs(bx - ax);
    const dy = Math.abs(by - ay);
    return (dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy)) * MIN_COST_FACTOR;
  };

  const heapF: number[] = [octile(startTile.x, startTile.y, goalTile.x, goalTile.y)];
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
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];

  let found = false;
  while (heapI.length > 0) {
    const cur = pop();
    if (cur === goalIdx) {
      found = true;
      break;
    }
    if (closed[cur]) continue;
    closed[cur] = 1;

    const cx = cur % w;
    const cy = (cur - cx) / w;

    for (const [dx, dy, dist] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const ni = ny * w + nx;
      if (!map.walkable[ni] || closed[ni]) continue;

      // Prevent diagonal corner cutting across ocean tiles
      if (dx !== 0 && dy !== 0) {
        if (!map.walkable[cy * w + nx] || !map.walkable[ny * w + cx]) continue;
      }

      const tileCost = getTileTraversalCost(map, nx, ny, mods);
      const ng = gScore[cur]! + dist * tileCost;
      if (ng < gScore[ni]!) {
        gScore[ni] = ng;
        cameFrom[ni] = cur;
        push(ng + octile(nx, ny, goalTile.x, goalTile.y), ni);
      }
    }
  }

  if (!found) return null;

  // Reconstruct world center points
  const rawPoints: Vec2[] = [];
  let p = goalIdx;
  while (p !== -1) {
    const px = p % w;
    const py = (p - px) / w;
    rawPoints.push({ x: (px + 0.5) * ts, y: (py + 0.5) * ts });
    p = cameFrom[p]!;
  }
  rawPoints.reverse();
  rawPoints[0] = { x: startWorld.x, y: startWorld.y };
  rawPoints[rawPoints.length - 1] = finalGoalWorld;

  // Cost-aware Line-of-Sight Funnel String-Pulling:
  // Eliminates 8-way stair-stepping while refusing shortcuts that cut across ocean or
  // degrade terrain cost by >12% (preserving road-following curves!).
  const smoothed = stringPullPath(map, rawPoints, mods);
  return analyzePath(map, smoothed, mods, threats, clampedToShore);
}

/**
 * String-pulls a dense grid path into crisp smooth waypoints using cost-aware raycasts.
 */
function stringPullPath(map: WorldMapData, raw: Vec2[], mods: TravelModifiers): Vec2[] {
  if (raw.length <= 2) return raw;

  const out: Vec2[] = [raw[0]!];
  let anchorIdx = 0;

  while (anchorIdx < raw.length - 1) {
    let furthest = anchorIdx + 1;

    // Look ahead up to 16 grid nodes for clean line-of-sight string-pull
    const maxLook = Math.min(raw.length - 1, anchorIdx + 16);
    for (let probe = maxLook; probe > anchorIdx + 1; probe--) {
      if (canStringPullSegment(map, raw, anchorIdx, probe, mods)) {
        furthest = probe;
        break;
      }
    }

    out.push(raw[furthest]!);
    anchorIdx = furthest;
  }

  return out;
}

/**
 * Checks whether a direct straight line from raw[a] to raw[b] stays strictly on walkable
 * tiles (with collision padding) AND has travel cost <= 1.08x of the A* sub-path cost.
 */
function canStringPullSegment(
  map: WorldMapData,
  raw: Vec2[],
  aIdx: number,
  bIdx: number,
  mods: TravelModifiers,
): boolean {
  const a = raw[aIdx]!;
  const b = raw[bIdx]!;
  const ts = map.tileSize;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return true;

  // Compute A* sub-path baseline cost
  let baselineCost = 0;
  for (let i = aIdx; i < bIdx; i++) {
    const p0 = raw[i]!;
    const p1 = raw[i + 1]!;
    const segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const midTx = Math.floor(((p0.x + p1.x) * 0.5) / ts);
    const midTy = Math.floor(((p0.y + p1.y) * 0.5) / ts);
    baselineCost += segLen * getTileTraversalCost(map, midTx, midTy, mods);
  }

  // Sample direct line every ~14px with safety margin for player radius
  const steps = Math.max(4, Math.ceil(dist / 14));
  const stepLen = dist / steps;
  let directCost = 0;
  const margin = 12;

  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const sx = a.x + dx * t;
    const sy = a.y + dy * t;
    const tx = Math.floor(sx / ts);
    const ty = Math.floor(sy / ts);
    if (tx < 0 || tx >= map.width || ty < 0 || ty >= map.height) return false;
    if (!map.walkable[ty * map.width + tx]) return false;

    // Ensure circle margin won't snag shoreline corners
    const checks: Array<[number, number]> = [
      [sx + margin, sy],
      [sx - margin, sy],
      [sx, sy + margin],
      [sx, sy - margin],
    ];
    for (const [cx, cy] of checks) {
      const ctx = Math.floor(cx / ts);
      const cty = Math.floor(cy / ts);
      if (ctx < 0 || ctx >= map.width || cty < 0 || cty >= map.height) return false;
      if (!map.walkable[cty * map.width + ctx]) return false;
    }

    directCost += stepLen * getTileTraversalCost(map, tx, ty, mods);
  }

  return directCost <= baselineCost * 1.07;
}

/**
 * Integrates distance, travel days, food cost (or forest foraging gain), and enemy aggro danger.
 */
export function analyzePath(
  map: WorldMapData,
  waypoints: Vec2[],
  mods: TravelModifiers,
  threats: EnemyThreatHint[],
  clampedToShore: boolean,
): ComputedPath {
  const ts = map.tileSize;
  let totalDistancePx = 0;
  let totalSeconds1x = 0;
  let totalFoodDelta = 0;
  let passesEnemyAggro = false;
  const dangerSegments: boolean[] = [];

  for (let i = 0; i < waypoints.length - 1; i++) {
    const p0 = waypoints[i]!;
    const p1 = waypoints[i + 1]!;
    const segDist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    totalDistancePx += segDist;

    let segDanger = false;
    const samples = Math.max(1, Math.ceil(segDist / 24));
    const subDist = segDist / samples;

    for (let s = 0; s < samples; s++) {
      const t = (s + 0.5) / samples;
      const x = p0.x + (p1.x - p0.x) * t;
      const y = p0.y + (p1.y - p0.y) * t;
      const tx = Math.max(0, Math.min(map.width - 1, Math.floor(x / ts)));
      const ty = Math.max(0, Math.min(map.height - 1, Math.floor(y / ts)));

      const speedMult = Math.max(0.25, getTileSpeedMultiplier(map, tx, ty, mods));
      const dtSec = subDist / (BASE_WALK_SPEED_PX * speedMult);
      totalSeconds1x += dtSec;

      const dtDays = dtSec / SECONDS_PER_DAY_1X;
      const terrain = map.terrain[ty * map.width + tx]!;
      if (terrain === 'forest' && mods.hasFruitOfSustenance) {
        totalFoodDelta += dtDays * SUSTENANCE_FOREST_GAIN_PER_DAY;
      } else {
        totalFoodDelta -= dtDays * BASE_FOOD_PER_DAY;
      }

      if (!segDanger && threats.length > 0) {
        for (const e of threats) {
          const d = Math.hypot(x - e.x, y - e.y);
          if (d <= e.aggroRadius) {
            segDanger = true;
            passesEnemyAggro = true;
            break;
          }
        }
      }
    }

    dangerSegments.push(segDanger);
  }

  return {
    waypoints,
    totalDistancePx,
    estimatedDays: totalSeconds1x / SECONDS_PER_DAY_1X,
    estimatedFoodDelta: totalFoodDelta,
    passesEnemyAggro,
    dangerSegments,
    clampedToShore,
  };
}

/**
 * Smooth Circle-vs-Tile collision sliding:
 * Moves a circle of `radius` from (x, y) by (dx, dy) and pushes it cleanly out of any
 * impassable (ocean) tile AABBs so diagonal sliding along coastlines has ZERO corner snagging!
 */
export function moveWithCircleSlide(
  map: WorldMapData,
  x: number,
  y: number,
  dx: number,
  dy: number,
  radius = 15,
): Vec2 {
  const ts = map.tileSize;
  const maxWorldX = map.width * ts - radius - 1;
  const maxWorldY = map.height * ts - radius - 1;

  let nx = Math.max(radius + 1, Math.min(maxWorldX, x + dx));
  let ny = Math.max(radius + 1, Math.min(maxWorldY, y + dy));

  // Two relaxation passes guarantee clean corner sliding even at concave coastline corners
  for (let pass = 0; pass < 2; pass++) {
    const minTx = Math.max(0, Math.floor((nx - radius) / ts) - 1);
    const maxTx = Math.min(map.width - 1, Math.floor((nx + radius) / ts) + 1);
    const minTy = Math.max(0, Math.floor((ny - radius) / ts) - 1);
    const maxTy = Math.min(map.height - 1, Math.floor((ny + radius) / ts) + 1);

    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        if (map.walkable[ty * map.width + tx]) continue;

        const rectMinX = tx * ts;
        const rectMaxX = rectMinX + ts;
        const rectMinY = ty * ts;
        const rectMaxY = rectMinY + ts;

        const closestX = Math.max(rectMinX, Math.min(nx, rectMaxX));
        const closestY = Math.max(rectMinY, Math.min(ny, rectMaxY));
        const diffX = nx - closestX;
        const diffY = ny - closestY;
        const distSq = diffX * diffX + diffY * diffY;

        if (distSq < radius * radius) {
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            nx += (diffX / dist) * push;
            ny += (diffY / dist) * push;
          } else {
            // Circle center is inside blocked tile; push toward nearest edge
            const leftPen = nx - rectMinX;
            const rightPen = rectMaxX - nx;
            const topPen = ny - rectMinY;
            const botPen = rectMaxY - ny;
            const m = Math.min(leftPen, rightPen, topPen, botPen);
            if (m === leftPen) nx = rectMinX - radius;
            else if (m === rightPen) nx = rectMaxX + radius;
            else if (m === topPen) ny = rectMinY - radius;
            else ny = rectMaxY + radius;
          }
        }
      }
    }
  }

  return {
    x: Math.max(radius + 1, Math.min(maxWorldX, nx)),
    y: Math.max(radius + 1, Math.min(maxWorldY, ny)),
  };
}
