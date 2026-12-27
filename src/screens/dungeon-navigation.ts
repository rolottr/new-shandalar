/**
 * New Shandalar — Isometric Dungeon & Castle Topology, Collision & Pathfinding (`dungeon-navigation.ts`).
 *
 * Single source of truth for:
 * - Walkable floor tile grid & explicit bidirectional open passage edges
 * - 4-sided wall masks (NW/NE tall back walls + SW/SE low front cutaway walls)
 * - Guardian / boss chamber barrier enforcement (cannot bypass undefeated guardians)
 * - Continuous circle-vs-wall collision physics with smooth wall sliding & zero corner clipping
 * - 4-way orthogonal BFS pathfinding (never crosses walls or clips diagonal corners)
 * - Exact isometric screen <-> grid coordinate projection & reachability validation
 */

import type { DungeonDef, DungeonRoomDef } from '../contracts/index.ts';

export interface DungeonTile {
  readonly gx: number;
  readonly gy: number;
  readonly key: string;
  readonly roomId: string | null;
  /** Every room-connection edge `[a, b]` that passes through this hallway tile. */
  readonly edgePairs: readonly (readonly [string, string])[];
}

export interface DungeonTileWalls {
  readonly nw: boolean; // Edge toward (gx - 1, gy) — top-left
  readonly ne: boolean; // Edge toward (gx, gy - 1) — top-right
  readonly se: boolean; // Edge toward (gx + 1, gy) — bottom-right
  readonly sw: boolean; // Edge toward (gx, gy + 1) — bottom-left
}

export interface DungeonGridPos {
  readonly gx: number;
  readonly gy: number;
}

export interface DungeonMapData {
  readonly tiles: ReadonlyMap<string, DungeonTile>;
  readonly sortedTiles: readonly DungeonTile[];
  readonly roomGridPos: ReadonlyMap<string, DungeonGridPos>;
  /** Bidirectional open passage keys (`"x1,y1|x2,y2"` sorted lexicographically). */
  readonly passages: ReadonlySet<string>;
  /** For each room tile, maps each adjacent open passage key to the room ID reached down that branch. */
  readonly roomExitBranches: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;
  readonly wallMasks: ReadonlyMap<string, DungeonTileWalls>;
  readonly minGx: number;
  readonly maxGx: number;
  readonly minGy: number;
  readonly maxGy: number;
  readonly entranceRoomId: string;
}

export interface DungeonMoveResult {
  readonly x: number;
  readonly y: number;
  readonly hitWall: boolean;
  readonly hitGuardianBarrier: boolean;
  readonly blockedByRoomId: string | null;
}

export interface DungeonPathResult {
  readonly waypoints: readonly DungeonGridPos[];
  readonly blockedByGuardian: boolean;
}

/**
 * Collision radius in dungeon tile units (each floor tile is 1.0 × 1.0).
 * Leaves 0.24 tiles clearance from every solid wall and prevents any sprite clipping
 * or diagonal corner cutting around L-bends.
 */
export const DUNGEON_PLAYER_RADIUS = 0.26;

export const CARDINAL_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export function tileKey(gx: number, gy: number): string {
  return `${gx},${gy}`;
}

export function passageKey(ax: number, ay: number, bx: number, by: number): string {
  const ka = `${ax},${ay}`;
  const kb = `${bx},${by}`;
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

/**
 * Builds the interlocking isometric tile map, explicit open passages, wall masks,
 * and guardian exit branch metadata for any Treasure Dungeon or Elemental Castle.
 */
export function buildDungeonMap(dungeon: DungeonDef): DungeonMapData {
  const rooms = dungeon.rooms;
  let minRoomX = Infinity;
  let minRoomY = Infinity;
  for (const r of rooms) {
    if (r.x < minRoomX) minRoomX = r.x;
    if (r.y < minRoomY) minRoomY = r.y;
  }
  if (!Number.isFinite(minRoomX)) minRoomX = 0;
  if (!Number.isFinite(minRoomY)) minRoomY = 0;

  const mutableTiles = new Map<
    string,
    {
      gx: number;
      gy: number;
      key: string;
      roomId: string | null;
      edgePairs: [string, string][];
    }
  >();
  const roomGridPos = new Map<string, DungeonGridPos>();
  const passages = new Set<string>();
  const roomExitBranchesMutable = new Map<string, Map<string, Set<string>>>();

  const ensureTile = (gx: number, gy: number, roomId: string | null) => {
    const key = tileKey(gx, gy);
    let existing = mutableTiles.get(key);
    if (!existing) {
      existing = { gx, gy, key, roomId, edgePairs: [] };
      mutableTiles.set(key, existing);
    } else if (roomId && !existing.roomId) {
      existing.roomId = roomId;
    }
    return existing;
  };

  const recordBranchTarget = (fromRoomId: string, pKey: string, targetRoomId: string) => {
    let byPassage = roomExitBranchesMutable.get(fromRoomId);
    if (!byPassage) {
      byPassage = new Map<string, Set<string>>();
      roomExitBranchesMutable.set(fromRoomId, byPassage);
    }
    let targets = byPassage.get(pKey);
    if (!targets) {
      targets = new Set<string>();
      byPassage.set(pKey, targets);
    }
    targets.add(targetRoomId);
  };

  for (const r of rooms) {
    const gx = (r.x - minRoomX) * 2;
    const gy = (r.y - minRoomY) * 2;
    roomGridPos.set(r.id, { gx, gy });
    ensureTile(gx, gy, r.id);
  }

  const carvedEdges = new Set<string>();
  for (const r of rooms) {
    const p1 = roomGridPos.get(r.id);
    if (!p1) continue;
    for (const cid of r.connections) {
      const edgeId = r.id < cid ? `${r.id}--${cid}` : `${cid}--${r.id}`;
      if (carvedEdges.has(edgeId)) continue;
      carvedEdges.add(edgeId);
      const p2 = roomGridPos.get(cid);
      if (!p2) continue;

      const stepCoords: DungeonGridPos[] = [{ gx: p1.gx, gy: p1.gy }];
      let cx = p1.gx;
      let cy = p1.gy;

      while (cx !== p2.gx) {
        const nx = cx + (cx < p2.gx ? 1 : -1);
        passages.add(passageKey(cx, cy, nx, cy));
        cx = nx;
        const t = ensureTile(cx, cy, null);
        if (!t.roomId) t.edgePairs.push([r.id, cid]);
        stepCoords.push({ gx: cx, gy: cy });
      }
      while (cy !== p2.gy) {
        const ny = cy + (cy < p2.gy ? 1 : -1);
        passages.add(passageKey(cx, cy, cx, ny));
        cy = ny;
        const t = ensureTile(cx, cy, null);
        if (!t.roomId) t.edgePairs.push([r.id, cid]);
        stepCoords.push({ gx: cx, gy: cy });
      }

      if (stepCoords.length >= 2) {
        const firstPKey = passageKey(
          stepCoords[0]!.gx,
          stepCoords[0]!.gy,
          stepCoords[1]!.gx,
          stepCoords[1]!.gy,
        );
        const lastPKey = passageKey(
          stepCoords[stepCoords.length - 1]!.gx,
          stepCoords[stepCoords.length - 1]!.gy,
          stepCoords[stepCoords.length - 2]!.gx,
          stepCoords[stepCoords.length - 2]!.gy,
        );
        recordBranchTarget(r.id, firstPKey, cid);
        recordBranchTarget(cid, lastPKey, r.id);
      }
    }
  }

  const tiles = new Map<string, DungeonTile>();
  const wallMasks = new Map<string, DungeonTileWalls>();
  let minGx = Infinity;
  let maxGx = -Infinity;
  let minGy = Infinity;
  let maxGy = -Infinity;

  for (const [key, t] of mutableTiles) {
    tiles.set(key, t);
    if (t.gx < minGx) minGx = t.gx;
    if (t.gx > maxGx) maxGx = t.gx;
    if (t.gy < minGy) minGy = t.gy;
    if (t.gy > maxGy) maxGy = t.gy;

    wallMasks.set(key, {
      nw: !passages.has(passageKey(t.gx, t.gy, t.gx - 1, t.gy)),
      ne: !passages.has(passageKey(t.gx, t.gy, t.gx, t.gy - 1)),
      se: !passages.has(passageKey(t.gx, t.gy, t.gx + 1, t.gy)),
      sw: !passages.has(passageKey(t.gx, t.gy, t.gx, t.gy + 1)),
    });
  }

  const sortedTiles = Array.from(tiles.values()).sort(
    (a, b) => a.gx + a.gy - (b.gx + b.gy) || a.gx - b.gx,
  );

  const roomExitBranches = new Map<string, ReadonlyMap<string, readonly string[]>>();
  for (const [roomId, byPassage] of roomExitBranchesMutable) {
    const frozen = new Map<string, readonly string[]>();
    for (const [pKey, targetSet] of byPassage) {
      frozen.set(pKey, Array.from(targetSet));
    }
    roomExitBranches.set(roomId, frozen);
  }

  const entranceRoom = rooms.find((r) => r.kind === 'entrance') ?? rooms[0]!;
  return {
    tiles,
    sortedTiles,
    roomGridPos,
    passages,
    roomExitBranches,
    wallMasks,
    minGx: Number.isFinite(minGx) ? minGx : 0,
    maxGx: Number.isFinite(maxGx) ? maxGx : 0,
    minGy: Number.isFinite(minGy) ? minGy : 0,
    maxGy: Number.isFinite(maxGy) ? maxGy : 0,
    entranceRoomId: entranceRoom.id,
  };
}

/**
 * Verifies every room (entrance, guardians, boss, shrines, amulets, vaults) sits on a
 * walkable floor tile and is reachable from the entrance via valid open passages.
 */
export function validateDungeonReachability(
  map: DungeonMapData,
  rooms: readonly DungeonRoomDef[],
): { valid: boolean; unreachableRoomIds: string[] } {
  const start = map.roomGridPos.get(map.entranceRoomId);
  if (!start || !map.tiles.has(tileKey(start.gx, start.gy))) {
    return { valid: false, unreachableRoomIds: rooms.map((r) => r.id) };
  }

  const visited = new Set<string>([tileKey(start.gx, start.gy)]);
  const queue: DungeonGridPos[] = [start];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const [dx, dy] of CARDINAL_DIRS) {
      const nx = cur.gx + dx;
      const ny = cur.gy + dy;
      const nKey = tileKey(nx, ny);
      if (visited.has(nKey) || !map.tiles.has(nKey)) continue;
      if (!map.passages.has(passageKey(cur.gx, cur.gy, nx, ny))) continue;
      visited.add(nKey);
      queue.push({ gx: nx, gy: ny });
    }
  }

  const unreachableRoomIds: string[] = [];
  for (const r of rooms) {
    const pos = map.roomGridPos.get(r.id);
    if (!pos || !visited.has(tileKey(pos.gx, pos.gy))) {
      unreachableRoomIds.push(r.id);
    }
  }
  return { valid: unreachableRoomIds.length === 0, unreachableRoomIds };
}

/**
 * Computes passage edges currently locked by undefeated chamber guardians / bosses.
 *
 * A player may enter an uncleared guardian/boss chamber and retreat back along any
 * passage leading to an already-visited room, but CANNOT step past the guardian
 * into unvisited corridors/chambers until the guardian is defeated.
 */
export function computeGuardianBlockedPassages(
  map: DungeonMapData,
  rooms: readonly DungeonRoomDef[],
  visitedSet: ReadonlySet<string>,
  clearedSet: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  const blocked = new Map<string, string>(); // passageKey -> blocking roomId

  for (const room of rooms) {
    const isGuardian = room.kind === 'guardian' || room.kind === 'boss';
    if (!isGuardian || clearedSet.has(room.id)) continue;

    const branches = map.roomExitBranches.get(room.id);
    if (!branches) continue;
    for (const [pKey, targetRoomIds] of branches) {
      // Allow retreat through any passage that leads to at least one visited room.
      const hasVisitedExit = targetRoomIds.some((tid) => visitedSet.has(tid));
      if (!hasVisitedExit) {
        blocked.set(pKey, room.id);
      }
    }
  }

  return blocked;
}

/**
 * Returns the set of tile keys currently occupied by undefeated guardians / bosses.
 * Pathfinding may arrive at these tiles (to confront the guardian) or retreat from
 * them if starting there, but must NEVER transit through them to reach another chamber.
 */
export function computeActiveGuardianTileKeys(
  map: DungeonMapData,
  rooms: readonly DungeonRoomDef[],
  clearedSet: ReadonlySet<string>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const room of rooms) {
    if ((room.kind === 'guardian' || room.kind === 'boss') && !clearedSet.has(room.id)) {
      const pos = map.roomGridPos.get(room.id);
      if (pos) keys.add(tileKey(pos.gx, pos.gy));
    }
  }
  return keys;
}

/**
 * Returns whether stepping from tile `(ax, ay)` to orthogonally adjacent `(bx, by)`
 * is physically open (not a wall and not locked by an undefeated guardian).
 */
export function isPassageOpen(
  map: DungeonMapData,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  guardianBlockedPassages: ReadonlyMap<string, string>,
): boolean {
  if (Math.abs(ax - bx) + Math.abs(ay - by) !== 1) return false;
  if (!map.tiles.has(tileKey(ax, ay)) || !map.tiles.has(tileKey(bx, by))) return false;
  const pKey = passageKey(ax, ay, bx, by);
  if (!map.passages.has(pKey)) return false;
  if (guardianBlockedPassages.has(pKey)) return false;
  return true;
}

/**
 * Continuous circle-vs-dungeon-wall collision with smooth wall sliding,
 * strict corner-cutting prevention, guardian-barrier clamping, and sub-step anti-tunneling.
 */
export function resolveDungeonMove(
  map: DungeonMapData,
  px: number,
  py: number,
  dx: number,
  dy: number,
  guardianBlockedPassages: ReadonlyMap<string, string>,
  radius = DUNGEON_PLAYER_RADIUS,
): DungeonMoveResult {
  const totalDist = Math.hypot(dx, dy);
  if (totalDist < 1e-6) {
    return { x: px, y: py, hitWall: false, hitGuardianBarrier: false, blockedByRoomId: null };
  }

  const maxStep = 0.1;
  const steps = Math.max(1, Math.ceil(totalDist / maxStep));
  const stepDx = dx / steps;
  const stepDy = dy / steps;

  let curX = px;
  let curY = py;
  let hitWall = false;
  let hitGuardianBarrier = false;
  let blockedByRoomId: string | null = null;

  const rSq = radius * radius;

  for (let s = 0; s < steps; s++) {
    const startTileX = Math.round(curX);
    const startTileY = Math.round(curY);
    let nx = curX + stepDx;
    let ny = curY + stepDy;

    // 3 relaxation passes eliminate any diagonal corner clipping or wall penetration
    for (let pass = 0; pass < 3; pass++) {
      const cx = Math.round(nx);
      const cy = Math.round(ny);

      // 1. Resolve circle against all 8 surrounding solid wall / void tile AABBs
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          const tx = cx + ox;
          const ty = cy + oy;
          if (map.tiles.has(tileKey(tx, ty))) continue;

          const minX = tx - 0.5;
          const maxX = tx + 0.5;
          const minY = ty - 0.5;
          const maxY = ty + 0.5;

          const closestX = Math.max(minX, Math.min(nx, maxX));
          const closestY = Math.max(minY, Math.min(ny, maxY));
          const diffX = nx - closestX;
          const diffY = ny - closestY;
          const distSq = diffX * diffX + diffY * diffY;

          if (distSq < rSq) {
            hitWall = true;
            if (distSq > 1e-8) {
              const dist = Math.sqrt(distSq);
              const push = radius - dist;
              nx += (diffX / dist) * push;
              ny += (diffY / dist) * push;
            } else {
              const leftPen = nx - minX;
              const rightPen = maxX - nx;
              const topPen = ny - minY;
              const botPen = maxY - ny;
              const m = Math.min(leftPen, rightPen, topPen, botPen);
              if (m === leftPen) nx = minX - radius;
              else if (m === rightPen) nx = maxX + radius;
              else if (m === topPen) ny = minY - radius;
              else ny = maxY + radius;
            }
          }
        }
      }

      // 2. Clamp against closed passage edges & guardian barriers on the current tile
      const activeTx = map.tiles.has(tileKey(cx, cy)) ? cx : startTileX;
      const activeTy = map.tiles.has(tileKey(cx, cy)) ? cy : startTileY;

      const checkEdge = (adjX: number, adjY: number, axis: 'x' | 'y', sign: -1 | 1) => {
        const pKey = passageKey(activeTx, activeTy, adjX, adjY);
        const isOpen = isPassageOpen(
          map,
          activeTx,
          activeTy,
          adjX,
          adjY,
          guardianBlockedPassages,
        );
        if (isOpen) return;

        const guardianBlocker = guardianBlockedPassages.get(pKey) ?? null;
        if (axis === 'x') {
          const limit = sign < 0 ? activeTx - 0.5 + radius : activeTx + 0.5 - radius;
          if ((sign < 0 && nx < limit) || (sign > 0 && nx > limit)) {
            nx = limit;
            hitWall = true;
            if (guardianBlocker) {
              hitGuardianBarrier = true;
              blockedByRoomId = guardianBlocker;
            }
          }
        } else {
          const limit = sign < 0 ? activeTy - 0.5 + radius : activeTy + 0.5 - radius;
          if ((sign < 0 && ny < limit) || (sign > 0 && ny > limit)) {
            ny = limit;
            hitWall = true;
            if (guardianBlocker) {
              hitGuardianBarrier = true;
              blockedByRoomId = guardianBlocker;
            }
          }
        }
      };

      checkEdge(activeTx - 1, activeTy, 'x', -1);
      checkEdge(activeTx + 1, activeTy, 'x', 1);
      checkEdge(activeTx, activeTy - 1, 'y', -1);
      checkEdge(activeTx, activeTy + 1, 'y', 1);
    }

    // 3. Final safety invariant: never allow stepping into a non-walkable tile or across a closed passage
    const endTileX = Math.round(nx);
    const endTileY = Math.round(ny);
    const sameTile = endTileX === startTileX && endTileY === startTileY;
    const validStep =
      map.tiles.has(tileKey(endTileX, endTileY)) &&
      (sameTile ||
        isPassageOpen(map, startTileX, startTileY, endTileX, endTileY, guardianBlockedPassages));

    if (!validStep) {
      // Revert to safe position inside startTile
      hitWall = true;
      break;
    }

    curX = nx;
    curY = ny;
  }

  return {
    x: curX,
    y: curY,
    hitWall,
    hitGuardianBarrier,
    blockedByRoomId,
  };
}

/**
 * 4-way orthogonal BFS pathfinder over open dungeon passages.
 * Never crosses solid walls, never cuts diagonal corners, and respects guardian barriers.
 */
export function findDungeonTilePath(
  map: DungeonMapData,
  start: DungeonGridPos,
  goal: DungeonGridPos,
  guardianBlockedPassages: ReadonlyMap<string, string>,
  activeGuardianTileKeys: ReadonlySet<string> = new Set(),
): DungeonPathResult {
  const startKey = tileKey(start.gx, start.gy);
  const goalKey = tileKey(goal.gx, goal.gy);

  if (!map.tiles.has(startKey) || !map.tiles.has(goalKey)) {
    return { waypoints: [], blockedByGuardian: false };
  }
  if (startKey === goalKey) {
    return { waypoints: [{ gx: start.gx, gy: start.gy }], blockedByGuardian: false };
  }

  const runBfs = (respectGuardians: boolean): DungeonGridPos[] | null => {
    const emptyBlock = new Map<string, string>();
    const blockers = respectGuardians ? guardianBlockedPassages : emptyBlock;
    const cameFrom = new Map<string, DungeonGridPos | null>([[startKey, null]]);
    const queue: DungeonGridPos[] = [{ gx: start.gx, gy: start.gy }];

    while (queue.length > 0) {
      const cur = queue.shift()!;
      const curKey = tileKey(cur.gx, cur.gy);
      if (cur.gx === goal.gx && cur.gy === goal.gy) {
        const path: DungeonGridPos[] = [];
        let node: DungeonGridPos | null = cur;
        while (node) {
          path.push(node);
          node = cameFrom.get(tileKey(node.gx, node.gy)) ?? null;
        }
        path.reverse();
        return path;
      }

      // Never transit through an undefeated guardian/boss chamber to reach another room
      if (respectGuardians && curKey !== startKey && activeGuardianTileKeys.has(curKey)) {
        continue;
      }

      for (const [dx, dy] of CARDINAL_DIRS) {
        const nx = cur.gx + dx;
        const ny = cur.gy + dy;
        const nKey = tileKey(nx, ny);
        if (cameFrom.has(nKey)) continue;
        if (!isPassageOpen(map, cur.gx, cur.gy, nx, ny, blockers)) continue;
        cameFrom.set(nKey, cur);
        queue.push({ gx: nx, gy: ny });
      }
    }

    return null;
  };

  const openPath = runBfs(true);
  if (openPath) {
    return { waypoints: openPath, blockedByGuardian: false };
  }

  // Check if the goal IS structurally connected, meaning an undefeated guardian is blocking the way
  const structuralPath = runBfs(false);
  return {
    waypoints: [],
    blockedByGuardian: structuralPath !== null,
  };
}

/**
 * Exact inverse of the isometric screen projection:
 *   sx = originX + (gx - gy) * 32 * scale
 *   sy = originY + (gx + gy) * 16 * scale
 */
export function screenToDungeonGrid(
  sx: number,
  sy: number,
  originX: number,
  originY: number,
  scale: number,
): { gx: number; gy: number; tileX: number; tileY: number } {
  const safeScale = Math.max(0.01, scale);
  const isoX = (sx - originX) / (32 * safeScale);
  const isoY = (sy - originY) / (16 * safeScale);
  const gx = (isoX + isoY) * 0.5;
  const gy = (isoY - isoX) * 0.5;
  return {
    gx,
    gy,
    tileX: Math.round(gx),
    tileY: Math.round(gy),
  };
}

/**
 * Converts a screen-space directional input vector (e.g. WASD/Arrows where
 * +X = East/Right, +Y = South/Down) to a unit-length dungeon grid velocity vector.
 */
export function screenInputToDungeonGridDir(ix: number, iy: number): { gx: number; gy: number } {
  if (Math.abs(ix) < 1e-4 && Math.abs(iy) < 1e-4) {
    return { gx: 0, gy: 0 };
  }
  const rawGx = ix + iy;
  const rawGy = iy - ix;
  const len = Math.hypot(rawGx, rawGy) || 1;
  return { gx: rawGx / len, gy: rawGy / len };
}
