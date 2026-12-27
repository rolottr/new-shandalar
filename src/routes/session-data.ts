/**
 * Shared single-flight Pack-0 manifest & card index loader (`src/routes/session-data.ts`).
 *
 * Fetches `pack0.manifest.json` ONCE per browser session (using the hashed prod URL),
 * deduplicates concurrent calls across routes, and clears on failure so retries work.
 */

import {
  getPack0ManifestUrl,
  type Pack0CardEntry,
  type Pack0Manifest,
} from '../contracts/index.ts';

export interface SessionPack0Data {
  readonly manifest: Pack0Manifest;
  readonly cardIndex: ReadonlyMap<string, Pack0CardEntry>;
}

let cachedPack0: SessionPack0Data | null = null;
let inflightPack0: Promise<SessionPack0Data> | null = null;

export function getCachedSessionPack0(): SessionPack0Data | null {
  return cachedPack0;
}

export function loadSessionPack0(): Promise<SessionPack0Data> {
  if (cachedPack0) return Promise.resolve(cachedPack0);
  if (inflightPack0) return inflightPack0;

  inflightPack0 = (async (): Promise<SessionPack0Data> => {
    const res = await fetch(getPack0ManifestUrl());
    if (!res.ok) {
      throw new Error(`Failed to load Pack-0 manifest (${res.status})`);
    }
    const manifest = (await res.json()) as Pack0Manifest;
    const cardIndex = new Map<string, Pack0CardEntry>();
    for (const card of manifest.cards) {
      cardIndex.set(card.name, card);
    }
    const data: SessionPack0Data = { manifest, cardIndex };
    cachedPack0 = data;
    return data;
  })().catch((err) => {
    inflightPack0 = null;
    throw err;
  });

  return inflightPack0;
}
