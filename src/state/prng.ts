/**
 * New Shandalar — Deterministic PRNG with 5 Isolated Streams.
 *
 * Isolating streams ensures that UI/shop rolls or encounter rolls never perturb
 * world generation or duel shuffles, and vice-versa. Every stream state is a
 * single uint32 that serializes cleanly into IndexedDB & JSON saves.
 */

import type { PrngStateMap, PrngStreamId } from '../contracts/campaign.ts';

export const PRNG_STREAMS: readonly PrngStreamId[] = [
  'worldgen',
  'encounter',
  'shop',
  'duelShuffle',
  'duelEffect',
];

const STREAM_SALTS: Readonly<Record<PrngStreamId, number>> = {
  worldgen: 0x9e3779b9,
  encounter: 0x85ebca6b,
  shop: 0xc2b2ae35,
  duelShuffle: 0x27d4eb2f,
  duelEffect: 0x165667b1,
};

export function hashSeed(input: number | string): number {
  if (typeof input === 'number' && Number.isFinite(input)) {
    let h = input >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  }
  const str = String(input);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function splitMix32(seed: number): number {
  let z = (seed + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

export class PrngStream {
  private state: number;

  constructor(initialState: number) {
    this.state = initialState >>> 0;
    if (this.state === 0) this.state = 0x6d2b79f5;
  }

  getState(): number {
    return this.state >>> 0;
  }

  setState(nextState: number): void {
    this.state = nextState >>> 0;
  }

  /** Mulberry32 step returning a float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Integer in [min, max] inclusive. */
  int(min: number, max: number): number {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    if (hi <= lo) return lo;
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  /** Float in [min, max). */
  float(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** True with probability `p` in [0, 1]. */
  chance(p: number): boolean {
    if (p <= 0) return false;
    if (p >= 1) return true;
    return this.next() < p;
  }

  /** Pick a deterministic element from a non-empty array. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error('PrngStream.pick called with empty array');
    }
    return items[Math.floor(this.next() * items.length)]!;
  }

  /** Return a deterministically shuffled copy (Fisher-Yates). */
  shuffle<T>(items: readonly T[]): T[] {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = copy[i]!;
      copy[i] = copy[j]!;
      copy[j] = tmp;
    }
    return copy;
  }

  /** Derive a deterministic sub-seed without colliding with sibling streams. */
  deriveSeed(): number {
    return (Math.floor(this.next() * 0xffffffff) >>> 0) || 1;
  }
}

export class PrngManager {
  private readonly streams: Record<PrngStreamId, PrngStream>;

  constructor(masterSeedOrState: number | string | PrngStateMap) {
    if (typeof masterSeedOrState === 'object' && masterSeedOrState !== null) {
      this.streams = {
        worldgen: new PrngStream(masterSeedOrState.worldgen),
        encounter: new PrngStream(masterSeedOrState.encounter),
        shop: new PrngStream(masterSeedOrState.shop),
        duelShuffle: new PrngStream(masterSeedOrState.duelShuffle),
        duelEffect: new PrngStream(masterSeedOrState.duelEffect),
      };
    } else {
      const base = hashSeed(masterSeedOrState);
      this.streams = {
        worldgen: new PrngStream(splitMix32(base ^ STREAM_SALTS.worldgen)),
        encounter: new PrngStream(splitMix32(base ^ STREAM_SALTS.encounter)),
        shop: new PrngStream(splitMix32(base ^ STREAM_SALTS.shop)),
        duelShuffle: new PrngStream(splitMix32(base ^ STREAM_SALTS.duelShuffle)),
        duelEffect: new PrngStream(splitMix32(base ^ STREAM_SALTS.duelEffect)),
      };
    }
  }

  stream(id: PrngStreamId): PrngStream {
    return this.streams[id];
  }

  exportState(): PrngStateMap {
    return {
      worldgen: this.streams.worldgen.getState(),
      encounter: this.streams.encounter.getState(),
      shop: this.streams.shop.getState(),
      duelShuffle: this.streams.duelShuffle.getState(),
      duelEffect: this.streams.duelEffect.getState(),
    };
  }

  importState(map: PrngStateMap): void {
    for (const id of PRNG_STREAMS) {
      this.streams[id].setState(map[id]);
    }
  }
}

export function createSeededStream(seed: number | string): PrngStream {
  return new PrngStream(splitMix32(hashSeed(seed)));
}
