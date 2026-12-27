/**
 * New Shandalar — Dedicated Web Worker hosting `shandalar_engine.wasm`.
 *
 * Zero `SharedArrayBuffer`, zero COOP/COEP headers required!
 * Communicates with the main thread via structured `postMessage` JSON RPC.
 *
 * Stage 1D optimizations:
 * - Overlaps streaming WASM compilation (`WebAssembly.instantiateStreaming`,
 *   gated on `res.ok` + `application/wasm` MIME with `arrayBuffer()` fallback)
 *   in parallel with fetching `pack0_cards.txt` ONCE.
 * - Single-flight deduplication per worker so repeated/concurrent `init` calls
 *   never trigger duplicate fetches or recompilation.
 * - Surfaces real fetch / compile / load errors clearly.
 */

import type {
  AiChooseOptions,
  AiPresetId,
  CheckpointId,
  DuelConfig,
  DuelDecision,
  ObservableDuelView,
  PlayerChoice,
  RollbackResult,
  SeatId,
  SerializedDuelSnapshot,
  StepResult,
} from '../contracts/duel-port.ts';
import type { TacticalAiPreset } from '../contracts/content.ts';
import type { ManaSourceInfo } from './auto-tapper.ts';

export const DEFAULT_WASM_URL = '/wasm/shandalar_engine.wasm';
export const DEFAULT_CARDS_TXT_URL = '/data/pack0_cards.txt';

export interface WasmExports {
  memory: WebAssembly.Memory;
  sa_alloc(len: number): number;
  sa_free(ptr: number, len: number): void;
  sa_result_ptr(): number;
  sa_load_pack(ptr: number, len: number): number;
  sa_verify_pack(ptr: number, len: number): number;
  sa_create_session(): number;
  sa_destroy_session(sessionId: number): number;
  sa_new_game(sessionId: number, ptr: number, len: number): number;
  sa_decision(sessionId: number): number;
  sa_act(sessionId: number, ptr: number, len: number): number;
  sa_view(sessionId: number, seat: number): number;
  sa_checkpoint(sessionId: number): number;
  sa_rollback(sessionId: number, ptr: number, len: number): number;
  sa_serialize(sessionId: number): number;
  sa_restore(sessionId: number, ptr: number, len: number): number;
  sa_ai_choose(sessionId: number, ptr: number, len: number): number;
  sa_mana_sources(sessionId: number, seat: number): number;
}

export interface WasmInitResult {
  readonly cardsLoaded: number;
  readonly tokensLoaded: number;
}

export type WorkerRequest =
  | {
      id: number;
      op: 'init';
      wasmUrl?: string;
      cardsTxtUrl?: string;
      /** @deprecated Use `cardsTxtUrl`; retained for backward compatibility. */
      cardPackUrl?: string;
      /** Optional pre-fetched `pack0_cards.txt` content to avoid a network fetch. */
      cardPackText?: string;
    }
  | { id: number; op: 'getCardTexts' }
  | { id: number; op: 'createSession' }
  | { id: number; op: 'destroySession'; sessionId: number }
  | { id: number; op: 'newGame'; sessionId: number; config: DuelConfig }
  | { id: number; op: 'decision'; sessionId: number }
  | { id: number; op: 'act'; sessionId: number; choice: PlayerChoice }
  | { id: number; op: 'view'; sessionId: number; seat: SeatId }
  | { id: number; op: 'checkpoint'; sessionId: number }
  | { id: number; op: 'rollback'; sessionId: number; checkpointId: CheckpointId }
  | { id: number; op: 'serialize'; sessionId: number }
  | { id: number; op: 'restore'; sessionId: number; snapshot: SerializedDuelSnapshot }
  | {
      id: number;
      op: 'aiChoose';
      sessionId: number;
      budgetNodes: number;
      preset: AiPresetId | TacticalAiPreset;
      seed?: number;
    }
  | { id: number; op: 'manaSources'; sessionId: number; seat: SeatId };

export interface WorkerResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface AiChooseDetailedResult {
  readonly ok: boolean;
  readonly choice: PlayerChoice | null;
  readonly shouldConcede: boolean;
  readonly nodesEvaluated: number;
  readonly error?: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let wasm: WasmExports | null = null;
let initPromise: Promise<WasmInitResult> | null = null;
let initResult: WasmInitResult | null = null;
let cachedPackText: string | null = null;
let cachedOracleMap: Record<string, string> | null = null;

function readResultJson<T>(len: number): T {
  if (!wasm) throw new Error('WASM engine not initialized');
  const ptr = wasm.sa_result_ptr();
  const slice = new Uint8Array(wasm.memory.buffer, ptr, len);
  const text = decoder.decode(slice);
  return JSON.parse(text) as T;
}

function callWithString<T>(
  text: string,
  fn: (ptr: number, len: number) => number,
): T {
  if (!wasm) throw new Error('WASM engine not initialized');
  const bytes = encoder.encode(text);
  const ptr = wasm.sa_alloc(bytes.length);
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
  try {
    const outLen = fn(ptr, bytes.length);
    return readResultJson<T>(outLen);
  } finally {
    wasm.sa_free(ptr, bytes.length);
  }
}

/**
 * Fetch and instantiate a WASM module using `WebAssembly.instantiateStreaming`
 * when `res.ok` and `Content-Type` contains `application/wasm`, falling back to
 * `arrayBuffer()` + `WebAssembly.instantiate` when streaming is unsupported or
 * the MIME type is not `application/wasm`. Real compile/link errors are surfaced.
 */
async function instantiateWasmFromUrl(wasmUrl: string): Promise<WasmExports> {
  const resp = await fetch(wasmUrl);
  if (!resp.ok) {
    throw new Error(
      `Failed to fetch WASM (${resp.status} ${resp.statusText || 'HTTP error'}): ${wasmUrl}`,
    );
  }

  const contentType = (resp.headers.get('content-type') ?? '').toLowerCase();
  const canStream =
    typeof WebAssembly.instantiateStreaming === 'function' &&
    contentType.includes('application/wasm');

  try {
    if (canStream) {
      const { instance } = await WebAssembly.instantiateStreaming(resp, {});
      return instance.exports as unknown as WasmExports;
    }

    const bytes = await resp.arrayBuffer();
    if (bytes.byteLength === 0) {
      throw new Error(`Received empty WASM binary from ${wasmUrl}`);
    }
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return instance.exports as unknown as WasmExports;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`WASM compile/instantiation failed (${wasmUrl}): ${detail}`);
  }
}

async function fetchCardsTxt(cardsTxtUrl: string): Promise<string> {
  const resp = await fetch(cardsTxtUrl);
  if (!resp.ok) {
    throw new Error(
      `Failed to fetch card scripts (${resp.status} ${resp.statusText || 'HTTP error'}): ${cardsTxtUrl}`,
    );
  }
  const text = await resp.text();
  if (!text || !text.includes('@@@@ card')) {
    throw new Error(`Invalid or empty card scripts payload from ${cardsTxtUrl}`);
  }
  return text;
}

function parseOracleTexts(packText: string): Record<string, string> {
  const out: Record<string, string> = {};
  const blocks = packText.split(/^@@@@ card\r?\n/m);
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i]!;
    const nameMatch = block.match(/^Name:(.+)$/m);
    if (!nameMatch) continue;
    const name = nameMatch[1]!.trim();
    const oracleMatch = block.match(/^Oracle:(.*)$/m);
    out[name] = oracleMatch ? oracleMatch[1]!.trim().replace(/\\n/g, '\n') : '';
  }
  return out;
}

async function initWasm(
  wasmUrl = DEFAULT_WASM_URL,
  cardsTxtUrl = DEFAULT_CARDS_TXT_URL,
  preloadedPackText?: string,
): Promise<WasmInitResult> {
  if (wasm && initResult) {
    return initResult;
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    try {
      // Overlap streaming WASM fetch+compile IN PARALLEL with fetching pack0_cards.txt ONCE.
      const [exportsObj, packText] = await Promise.all([
        instantiateWasmFromUrl(wasmUrl),
        preloadedPackText !== undefined
          ? Promise.resolve(preloadedPackText)
          : fetchCardsTxt(cardsTxtUrl),
      ]);

      wasm = exportsObj;
      cachedPackText = packText;
      cachedOracleMap = null;

      const loaded = callWithString<{
        ok: boolean;
        cardsLoaded: number;
        tokensLoaded: number;
        error?: string;
      }>(packText, (ptr, len) => wasm!.sa_load_pack(ptr, len));

      if (!loaded.ok) {
        wasm = null;
        cachedPackText = null;
        throw new Error(loaded.error ?? 'Failed to load card pack into WASM');
      }

      initResult = {
        cardsLoaded: loaded.cardsLoaded,
        tokensLoaded: loaded.tokensLoaded,
      };
      return initResult;
    } catch (err) {
      // Reset single-flight slot so a subsequent retry can recover cleanly.
      wasm = null;
      initResult = null;
      initPromise = null;
      throw err;
    }
  })();

  return initPromise;
}

function handleRequest(req: WorkerRequest): Promise<unknown> | unknown {
  if (req.op === 'init') {
    const wasmUrl = req.wasmUrl || DEFAULT_WASM_URL;
    const cardsTxtUrl = req.cardsTxtUrl || req.cardPackUrl || DEFAULT_CARDS_TXT_URL;
    return initWasm(wasmUrl, cardsTxtUrl, req.cardPackText);
  }
  if (!wasm) {
    throw new Error('WASM engine not initialized — call init() first');
  }
  switch (req.op) {
    case 'getCardTexts': {
      if (!cachedOracleMap) {
        cachedOracleMap = cachedPackText ? parseOracleTexts(cachedPackText) : {};
      }
      return cachedOracleMap;
    }
    case 'createSession':
      return wasm.sa_create_session();
    case 'destroySession':
      return wasm.sa_destroy_session(req.sessionId) === 1;
    case 'newGame':
      return callWithString<StepResult>(
        JSON.stringify(req.config),
        (ptr, len) => wasm!.sa_new_game(req.sessionId, ptr, len),
      );
    case 'decision':
      return readResultJson<DuelDecision | null>(wasm.sa_decision(req.sessionId));
    case 'act':
      return callWithString<StepResult>(
        JSON.stringify(req.choice),
        (ptr, len) => wasm!.sa_act(req.sessionId, ptr, len),
      );
    case 'view': {
      const seatNum = req.seat === 'player' ? 0 : 1;
      return readResultJson<ObservableDuelView>(wasm.sa_view(req.sessionId, seatNum));
    }
    case 'checkpoint': {
      const r = readResultJson<{ ok: boolean; checkpointId?: CheckpointId; error?: string }>(
        wasm.sa_checkpoint(req.sessionId),
      );
      if (!r.ok || !r.checkpointId) throw new Error(r.error ?? 'Checkpoint failed');
      return r.checkpointId;
    }
    case 'rollback':
      return callWithString<RollbackResult>(
        JSON.stringify(req.checkpointId),
        (ptr, len) => wasm!.sa_rollback(req.sessionId, ptr, len),
      );
    case 'serialize': {
      const r = readResultJson<{ ok: boolean; snapshot?: string; error?: string }>(
        wasm.sa_serialize(req.sessionId),
      );
      if (!r.ok || typeof r.snapshot !== 'string') throw new Error(r.error ?? 'Serialize failed');
      return r.snapshot;
    }
    case 'restore': {
      const snapStr =
        typeof req.snapshot === 'string' ? req.snapshot : decoder.decode(req.snapshot);
      const r = callWithString<{ ok: boolean; error?: string }>(
        snapStr,
        (ptr, len) => wasm!.sa_restore(req.sessionId, ptr, len),
      );
      if (!r.ok) throw new Error(r.error ?? 'Restore failed');
      return true;
    }
    case 'aiChoose':
      return callWithString<AiChooseDetailedResult>(
        JSON.stringify({
          budgetNodes: req.budgetNodes,
          preset: req.preset,
          seed: req.seed,
        }),
        (ptr, len) => wasm!.sa_ai_choose(req.sessionId, ptr, len),
      );
    case 'manaSources': {
      const seatNum = req.seat === 'player' ? 0 : 1;
      const r = readResultJson<{ ok: boolean; sources: ManaSourceInfo[]; error?: string }>(
        wasm.sa_mana_sources(req.sessionId, seatNum),
      );
      if (!r.ok) throw new Error(r.error ?? 'Failed to read mana sources');
      return r.sources;
    }
  }
}

// Register worker message listener when running inside a DedicatedWorkerGlobalScope
const workerScope =
  typeof self !== 'undefined'
    ? (self as unknown as {
        onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
        postMessage: (msg: WorkerResponse) => void;
      })
    : null;

if (workerScope && typeof window === 'undefined') {
  workerScope.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
    const req = ev.data;
    try {
      const result = await handleRequest(req);
      workerScope.postMessage({ id: req.id, ok: true, result });
    } catch (err) {
      workerScope.postMessage({
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

export type { AiChooseOptions };
