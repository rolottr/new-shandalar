import type { DungeonDef } from '../contracts/index.ts';
import { createSeededStream } from '../state/prng.ts';

type Position = { x: number; y: number };

export function layoutDungeon(dungeon: DungeonDef, seed: number): DungeonDef {
  const rng = createSeededStream(seed);
  const castle = dungeon.category === 'castle';
  const gate = castle ? 'outer-ward' : 'hall-entry';
  const [watch, sentry] = rng.shuffle(castle ? ['north-wing', 'south-wing'] : ['guard-north', 'guard-south']);
  const [well, cache] = rng.shuffle(castle ? ['shrine-chapel', 'amulet-reliquary'] : ['fountain-west', 'alcove-east']);
  const end = castle ? ['inner-keep', 'throne-approach', 'throne-room', 'vault'] : ['antechamber', 'vault'];

  // Each branch starts at a room on the main path. Only the boss leads into the vault.
  const routes = [
    [[watch, well], [gate, sentry, cache]],
    [[watch, well], [watch, sentry, cache]],
    [[watch, well, sentry], [well, cache]],
    [[watch, sentry], [watch, well], [sentry, cache]],
    [[watch, well, sentry, cache]],
    [[watch], [gate, well], [watch, sentry, cache]],
  ];
  const [spine, ...branches] = routes[seed % routes.length];
  const paths = [['entrance', gate, ...spine, ...end], ...branches];
  const edges = paths.flatMap(path => path.slice(1).map((id, i) => [path[i], id]));
  const connections = new Map(dungeon.rooms.map(r => [r.id, [] as string[]]));
  for (const [from, to] of edges) {
    connections.get(from)!.push(to);
    connections.get(to)!.push(from);
  }

  // One grid step per edge leaves exactly one hallway tile. Backtrack out of
  // tight bends so passages can never cross, coincide or skip a guardian.
  const positions = new Map<string, Position>([['entrance', { x: 0, y: 0 }]]);
  function place(index: number): boolean {
    if (index === edges.length) return true;
    const [from, to] = edges[index];
    const { x, y } = positions.get(from)!;
    for (const [dx, dy] of rng.shuffle([[1, 0], [-1, 0], [0, -1], [0, 1]])) {
      const next = { x: x + dx, y: y + dy };
      if (Array.from(positions.values()).some(p => p.x === next.x && p.y === next.y)) continue;
      positions.set(to, next);
      if (place(index + 1)) return true;
      positions.delete(to);
    }
    return false;
  }
  if (!place(0)) return dungeon;
  // When the two guarded wings meet, allow either approach to the keep.
  if (branches[0]?.[0] === gate && branches[0][1] === sentry) {
    const a = positions.get(cache)!;
    const b = positions.get(end[0])!;
    if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1) {
      connections.get(cache)!.push(end[0]);
      connections.get(end[0])!.push(cache);
    }
  }
  return {
    ...dungeon,
    rooms: dungeon.rooms.map(room => ({
      ...room,
      ...positions.get(room.id)!,
      connections: connections.get(room.id)!,
    })),
  };
}
