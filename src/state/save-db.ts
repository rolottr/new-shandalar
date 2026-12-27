/**
 * New Shandalar — IndexedDB Persistence Layer (`save-db.ts`).
 *
 * Guarantees commit-before-animate durability for campaign saves and mid-duel
 * snapshots, plus portable JSON export/import for backups and sharing.
 */

import type {
  ActiveDuelContext,
  CampaignState,
  SaveSlotSummary,
} from '../contracts/campaign.ts';

const DB_NAME = 'new-shandalar-db';
const DB_VERSION = 1;
const STORE_CAMPAIGNS = 'campaigns';
const LS_FALLBACK_KEY = 'new-shandalar:fallback-latest-save';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    dbPromise = Promise.resolve(null);
    return dbPromise;
  }

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_CAMPAIGNS)) {
          const store = db.createObjectStore(STORE_CAMPAIGNS, { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function encodeSnapshotForJson(snapshot: string | Uint8Array | null): unknown {
  if (snapshot === null) return null;
  if (typeof snapshot === 'string') return snapshot;
  let binary = '';
  for (let i = 0; i < snapshot.length; i += 1) {
    binary += String.fromCharCode(snapshot[i]!);
  }
  return { __uint8Base64: btoa(binary) };
}

function decodeSnapshotFromJson(value: unknown): string | Uint8Array | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (
    typeof value === 'object' &&
    '__uint8Base64' in value &&
    typeof (value as { __uint8Base64: unknown }).__uint8Base64 === 'string'
  ) {
    const binary = atob((value as { __uint8Base64: string }).__uint8Base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return null;
}

function cloneForStorage(state: CampaignState): CampaignState {
  if (typeof structuredClone === 'function') {
    return structuredClone(state);
  }
  return JSON.parse(exportSaveJson(state)) as CampaignState;
}

function toSummary(state: CampaignState): SaveSlotSummary {
  return {
    id: state.id,
    wizardName: state.wizardName,
    wizardColor: state.wizardColor,
    wizardPortraitKey: state.wizardPortraitKey,
    difficulty: state.difficulty,
    day: Math.max(1, Math.floor(state.day)),
    life: state.life,
    gold: state.gold,
    castlesCleared: state.stats.castlesCleared,
    hasActiveDuel: Boolean(state.activeDuel?.snapshot),
    updatedAt: state.updatedAt,
  };
}

/**
 * Commit the campaign state to IndexedDB before running victory/transition
 * animations so a mid-animation tab refresh never loses progress.
 */
export async function commitBeforeAnimate(state: CampaignState): Promise<void> {
  const stamped: CampaignState = {
    ...cloneForStorage(state),
    updatedAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(LS_FALLBACK_KEY, exportSaveJson(stamped));
  } catch {
    // Ignore localStorage quota failures; IndexedDB is primary.
  }

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CAMPAIGNS, 'readwrite');
    tx.objectStore(STORE_CAMPAIGNS).put(stamped);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB save failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB save aborted'));
  });
}

export async function saveMidDuelSnapshot(
  state: CampaignState,
  activeDuel: ActiveDuelContext | null,
): Promise<void> {
  const next: CampaignState = {
    ...state,
    activeDuel,
    updatedAt: new Date().toISOString(),
  };
  await commitBeforeAnimate(next);
}

export async function loadCampaignById(id: string): Promise<CampaignState | null> {
  const db = await openDb();
  if (db) {
    const record = await new Promise<CampaignState | null>((resolve) => {
      const tx = db.transaction(STORE_CAMPAIGNS, 'readonly');
      const req = tx.objectStore(STORE_CAMPAIGNS).get(id);
      req.onsuccess = () => resolve((req.result as CampaignState | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    if (record) return record;
  }

  const latest = loadFallbackFromLocalStorage();
  return latest && latest.id === id ? latest : null;
}

export async function loadLatestCampaign(): Promise<CampaignState | null> {
  const db = await openDb();
  if (db) {
    const all = await new Promise<CampaignState[]>((resolve) => {
      const tx = db.transaction(STORE_CAMPAIGNS, 'readonly');
      const req = tx.objectStore(STORE_CAMPAIGNS).getAll();
      req.onsuccess = () => resolve((req.result as CampaignState[]) ?? []);
      req.onerror = () => resolve([]);
    });
    if (all.length > 0) {
      all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return all[0]!;
    }
  }
  return loadFallbackFromLocalStorage();
}

export async function listSaveSummaries(): Promise<SaveSlotSummary[]> {
  const db = await openDb();
  if (db) {
    const all = await new Promise<CampaignState[]>((resolve) => {
      const tx = db.transaction(STORE_CAMPAIGNS, 'readonly');
      const req = tx.objectStore(STORE_CAMPAIGNS).getAll();
      req.onsuccess = () => resolve((req.result as CampaignState[]) ?? []);
      req.onerror = () => resolve([]);
    });
    if (all.length > 0) {
      all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return all.map(toSummary);
    }
  }
  const fallback = loadFallbackFromLocalStorage();
  return fallback ? [toSummary(fallback)] : [];
}

export async function deleteCampaign(id: string): Promise<void> {
  const fallback = loadFallbackFromLocalStorage();
  if (fallback && fallback.id === id) {
    try {
      localStorage.removeItem(LS_FALLBACK_KEY);
    } catch {
      // Ignore storage error
    }
  }

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_CAMPAIGNS, 'readwrite');
    tx.objectStore(STORE_CAMPAIGNS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export function exportSaveJson(state: CampaignState): string {
  const serializable = {
    ...state,
    activeDuel: state.activeDuel
      ? {
          ...state.activeDuel,
          snapshot: encodeSnapshotForJson(state.activeDuel.snapshot),
        }
      : null,
  };
  return JSON.stringify(serializable, null, 2);
}

export function importSaveJson(rawJson: string): CampaignState {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid save file: root must be a JSON object.');
  }
  if (parsed.schemaVersion !== 1 || typeof parsed.id !== 'string' || typeof parsed.wizardName !== 'string') {
    throw new Error('Invalid save file: unsupported schema version or missing campaign fields.');
  }
  const state = parsed as unknown as CampaignState;
  if (state.activeDuel) {
    state.activeDuel = {
      ...state.activeDuel,
      snapshot: decodeSnapshotFromJson(state.activeDuel.snapshot),
    };
  }
  return state;
}

function loadFallbackFromLocalStorage(): CampaignState | null {
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return null;
    return importSaveJson(raw);
  } catch {
    return null;
  }
}
