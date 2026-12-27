/**
 * New Shandalar — TypeScript `DuelPort` Adapters over `shandalar_engine.wasm`.
 *
 * Provides TWO complementary adapters sharing the exact same WASM engine:
 * 1. `WasmDuelAdapter` — Synchronous `implements DuelPort` adapter over an instantiated
 *    WASM module (zero-overhead direct calls, exact `DuelPort` contract compliance).
 * 2. `AsyncWorkerDuelAdapter` — Non-blocking Web Worker client (`duel-worker.ts`) for
 *    60 FPS UI gameplay and heavy tactical AI lookahead off the main thread.
 *
 * Stage 1D optimizations:
 * - Overlaps streaming WASM compilation (`instantiateStreaming` with `arrayBuffer()` fallback)
 *   with a single parallel fetch of `pack0_cards.txt`.
 * - Deduplicates concurrent `create()` / `loadWasmRuntime()` calls cleanly.
 * - Cleanly kills abandoned workers and frees WASM memory on `dispose()`, `terminate()`,
 *   route transitions, or aborted duel starts.
 */

import type {
  AiChooseOptions,
  AiPresetId,
  CheckpointId,
  DuelConfig,
  DuelDecision,
  DuelPort,
  ObservableDuelView,
  PlayerChoice,
  RollbackResult,
  SeatId,
  SerializedDuelSnapshot,
  StepResult,
} from '../contracts/duel-port.ts';
import { dataAssetUrl, wasmAssetUrl } from '../contracts/assets.ts';
import type { TacticalAiPreset } from '../contracts/content.ts';
import type { ManaSourceInfo } from './auto-tapper.ts';
import type {
  AiChooseDetailedResult,
  WasmExports,
  WasmInitResult,
  WorkerRequest,
  WorkerResponse,
} from './duel-worker.ts';

type WorkerRequestPayload = WorkerRequest extends infer U
  ? U extends WorkerRequest
    ? Omit<U, 'id'>
    : never
  : never;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface WasmRuntimeHandle {
  readonly exports: WasmExports;
  readonly cardsLoaded: number;
  readonly tokensLoaded: number;
}

export interface WasmLoadOptions {
  readonly wasmUrl?: string;
  readonly cardsTxtUrl?: string;
  /** @deprecated Use `cardsTxtUrl`; retained as alias for backward compatibility. */
  readonly cardPackUrl?: string;
  readonly wasmBytes?: ArrayBuffer | Uint8Array;
  readonly cardPackText?: string;
}

export interface AsyncWorkerDuelAdapterOptions {
  readonly wasmUrl?: string;
  readonly cardsTxtUrl?: string;
  /** @deprecated Use `cardsTxtUrl`; retained as alias for backward compatibility. */
  readonly cardPackUrl?: string;
  /** Optional pre-fetched `pack0_cards.txt` content to avoid a duplicate network fetch. */
  readonly cardPackText?: string;
  /** Optional cancellation signal so route transitions / aborted starts immediately terminate the worker. */
  readonly signal?: { readonly aborted: boolean } | AbortSignal;
}

const inFlightRuntimeByKey = new Map<string, Promise<WasmRuntimeHandle>>();

async function instantiateStreamingOrBuffer(wasmUrl: string): Promise<WasmExports> {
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

/**
 * Load and instantiate `shandalar_engine.wasm` + `pack0_cards.txt` once.
 * Concurrent calls with the same URL pair share a single in-flight fetch & compile.
 * Multiple `WasmDuelAdapter` sessions can share a single `WasmRuntimeHandle`.
 */
export async function loadWasmRuntime(options: WasmLoadOptions = {}): Promise<WasmRuntimeHandle> {
  const wasmUrl = options.wasmUrl ?? wasmAssetUrl();
  const cardsTxtUrl =
    options.cardsTxtUrl ?? options.cardPackUrl ?? dataAssetUrl('pack0_cards.txt');

  const canDedupe = !options.wasmBytes && options.cardPackText === undefined;
  const cacheKey = `${wasmUrl}|${cardsTxtUrl}`;
  if (canDedupe) {
    const existing = inFlightRuntimeByKey.get(cacheKey);
    if (existing) {
      return existing;
    }
  }

  const promise = (async (): Promise<WasmRuntimeHandle> => {
    const wasmPromise: Promise<WasmExports> = options.wasmBytes
      ? (async () => {
          const buf: ArrayBuffer =
            options.wasmBytes instanceof Uint8Array
              ? (options.wasmBytes.buffer.slice(
                  options.wasmBytes.byteOffset,
                  options.wasmBytes.byteOffset + options.wasmBytes.byteLength,
                ) as ArrayBuffer)
              : options.wasmBytes!;
          const { instance } = await WebAssembly.instantiate(buf, {});
          return instance.exports as unknown as WasmExports;
        })()
      : instantiateStreamingOrBuffer(wasmUrl);

    const packPromise: Promise<string> =
      options.cardPackText !== undefined
        ? Promise.resolve(options.cardPackText)
        : fetch(cardsTxtUrl).then(async (r) => {
            if (!r.ok) {
              throw new Error(
                `Failed to fetch card pack (${r.status} ${r.statusText || 'HTTP error'}): ${cardsTxtUrl}`,
              );
            }
            return r.text();
          });

    const [exportsObj, packText] = await Promise.all([wasmPromise, packPromise]);

    const bytes = encoder.encode(packText);
    const ptr = exportsObj.sa_alloc(bytes.length);
    new Uint8Array(exportsObj.memory.buffer, ptr, bytes.length).set(bytes);
    let loaded: { ok: boolean; cardsLoaded: number; tokensLoaded: number; error?: string };
    try {
      const outLen = exportsObj.sa_load_pack(ptr, bytes.length);
      const outPtr = exportsObj.sa_result_ptr();
      loaded = JSON.parse(
        decoder.decode(new Uint8Array(exportsObj.memory.buffer, outPtr, outLen)),
      );
    } finally {
      exportsObj.sa_free(ptr, bytes.length);
    }

    if (!loaded.ok) {
      throw new Error(loaded.error ?? 'Failed to load card pack into WASM');
    }

    return {
      exports: exportsObj,
      cardsLoaded: loaded.cardsLoaded,
      tokensLoaded: loaded.tokensLoaded,
    };
  })();

  if (canDedupe) {
    inFlightRuntimeByKey.set(cacheKey, promise);
    promise.finally(() => {
      if (inFlightRuntimeByKey.get(cacheKey) === promise) {
        inFlightRuntimeByKey.delete(cacheKey);
      }
    });
  }

  return promise;
}

/**
 * Synchronous `DuelPort` implementation backed directly by `shandalar_engine.wasm`.
 */
export class WasmDuelAdapter implements DuelPort {
  private readonly exports: WasmExports;
  private readonly sessionId: number;
  private disposed = false;

  constructor(runtime: WasmRuntimeHandle) {
    this.exports = runtime.exports;
    this.sessionId = this.exports.sa_create_session();
  }

  static async create(options: WasmLoadOptions = {}): Promise<WasmDuelAdapter> {
    const runtime = await loadWasmRuntime(options);
    return new WasmDuelAdapter(runtime);
  }

  private ensureAlive(): void {
    if (this.disposed) {
      throw new Error('WasmDuelAdapter session has been disposed');
    }
  }

  private readJson<T>(len: number): T {
    const ptr = this.exports.sa_result_ptr();
    const slice = new Uint8Array(this.exports.memory.buffer, ptr, len);
    return JSON.parse(decoder.decode(slice)) as T;
  }

  private callStr<T>(text: string, fn: (ptr: number, len: number) => number): T {
    const bytes = encoder.encode(text);
    const ptr = this.exports.sa_alloc(bytes.length);
    new Uint8Array(this.exports.memory.buffer, ptr, bytes.length).set(bytes);
    try {
      const outLen = fn(ptr, bytes.length);
      return this.readJson<T>(outLen);
    } finally {
      this.exports.sa_free(ptr, bytes.length);
    }
  }

  newGame(config: DuelConfig): StepResult {
    this.ensureAlive();
    return this.callStr<StepResult>(JSON.stringify(config), (ptr, len) =>
      this.exports.sa_new_game(this.sessionId, ptr, len),
    );
  }

  decision(): DuelDecision | null {
    this.ensureAlive();
    return this.readJson<DuelDecision | null>(this.exports.sa_decision(this.sessionId));
  }

  act(choice: PlayerChoice): StepResult {
    this.ensureAlive();
    return this.callStr<StepResult>(JSON.stringify(choice), (ptr, len) =>
      this.exports.sa_act(this.sessionId, ptr, len),
    );
  }

  view(seat: SeatId): ObservableDuelView {
    this.ensureAlive();
    const seatNum = seat === 'player' ? 0 : 1;
    return this.readJson<ObservableDuelView>(this.exports.sa_view(this.sessionId, seatNum));
  }

  checkpoint(): CheckpointId {
    this.ensureAlive();
    const res = this.readJson<{ ok: boolean; checkpointId?: CheckpointId; error?: string }>(
      this.exports.sa_checkpoint(this.sessionId),
    );
    if (!res.ok || !res.checkpointId) {
      throw new Error(res.error ?? 'Failed to create checkpoint');
    }
    return res.checkpointId;
  }

  rollback(id: CheckpointId): RollbackResult {
    this.ensureAlive();
    return this.callStr<RollbackResult>(JSON.stringify(id), (ptr, len) =>
      this.exports.sa_rollback(this.sessionId, ptr, len),
    );
  }

  serialize(): SerializedDuelSnapshot {
    this.ensureAlive();
    const res = this.readJson<{ ok: boolean; snapshot?: string; error?: string }>(
      this.exports.sa_serialize(this.sessionId),
    );
    if (!res.ok || typeof res.snapshot !== 'string') {
      throw new Error(res.error ?? 'Failed to serialize duel');
    }
    return res.snapshot;
  }

  restore(snapshot: SerializedDuelSnapshot): void {
    this.ensureAlive();
    const snapStr = typeof snapshot === 'string' ? snapshot : decoder.decode(snapshot);
    const res = this.callStr<{ ok: boolean; error?: string }>(snapStr, (ptr, len) =>
      this.exports.sa_restore(this.sessionId, ptr, len),
    );
    if (!res.ok) {
      throw new Error(res.error ?? 'Failed to restore duel snapshot');
    }
  }

  aiChoose(
    budgetNodes: number,
    preset: AiPresetId,
    options?: AiChooseOptions,
  ): PlayerChoice {
    const detailed = this.aiChooseDetailed(budgetNodes, preset, options);
    if (!detailed.ok || !detailed.choice) {
      throw new Error(detailed.error ?? 'AI could not produce a choice');
    }
    return detailed.choice;
  }

  /** Extended AI call returning `shouldConcede` & `nodesEvaluated` alongside `choice`. */
  aiChooseDetailed(
    budgetNodes: number,
    preset: AiPresetId | TacticalAiPreset,
    options?: AiChooseOptions,
  ): AiChooseDetailedResult {
    this.ensureAlive();
    if (options?.signal?.aborted) {
      return {
        ok: false,
        choice: null,
        shouldConcede: false,
        nodesEvaluated: 0,
        error: 'AI search cancelled',
      };
    }
    return this.callStr<AiChooseDetailedResult>(
      JSON.stringify({
        budgetNodes,
        preset,
        seed: options?.seed,
      }),
      (ptr, len) => this.exports.sa_ai_choose(this.sessionId, ptr, len),
    );
  }

  /** Inspect untapped mana sources for `auto-tapper.ts`. */
  manaSources(seat: SeatId): ManaSourceInfo[] {
    this.ensureAlive();
    const seatNum = seat === 'player' ? 0 : 1;
    const res = this.readJson<{ ok: boolean; sources: ManaSourceInfo[]; error?: string }>(
      this.exports.sa_mana_sources(this.sessionId, seatNum),
    );
    if (!res.ok) {
      throw new Error(res.error ?? 'Failed to query mana sources');
    }
    return res.sources;
  }

  /** Release the underlying WASM session handle. */
  dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.exports.sa_destroy_session(this.sessionId);
    }
  }
}

// ---------------------------------------------------------------------------
// Reference-counted Shared Worker Host (deduplicates concurrent create() calls
// and guarantees immediate worker.terminate() when last consumer disposes/aborts)
// ---------------------------------------------------------------------------

class WorkerHost {
  readonly key: string;
  readonly worker: Worker;
  readonly initPromise: Promise<WasmInitResult>;
  initInfo: WasmInitResult | null = null;
  refCount = 0;
  terminated = false;

  private nextRequestId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >();

  constructor(
    key: string,
    wasmUrl: string,
    cardsTxtUrl: string,
    cardPackText?: string,
  ) {
    this.key = key;
    this.worker = new Worker(new URL('./duel-worker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(msg.error ?? 'Worker RPC error'));
      }
    };
    this.worker.onerror = (err) => {
      const error = new Error(err.message || 'Duel worker crashed');
      this.rejectAllPending(error);
      this.terminateNow();
    };
    this.worker.onmessageerror = () => {
      const error = new Error('Duel worker message deserialization failed');
      this.rejectAllPending(error);
    };

    this.initPromise = (
      this.rpc({
        op: 'init',
        wasmUrl,
        cardsTxtUrl,
        cardPackText,
      }) as Promise<WasmInitResult>
    )
      .then((info) => {
        this.initInfo = info;
        return info;
      })
      .catch((err) => {
        // Never leave a failed worker alive or cached.
        this.terminateNow();
        throw err;
      });
  }

  rpc(payload: WorkerRequestPayload): Promise<unknown> {
    if (this.terminated) {
      return Promise.reject(new Error('Duel worker has been terminated'));
    }
    const id = this.nextRequestId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.worker.postMessage({ ...payload, id } as WorkerRequest);
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  release(): void {
    this.refCount = Math.max(0, this.refCount - 1);
    if (this.refCount === 0) {
      this.terminateNow();
    }
  }

  terminateNow(): void {
    if (this.terminated) return;
    this.terminated = true;
    if (inFlightHostByKey.get(this.key) === this) {
      inFlightHostByKey.delete(this.key);
    }
    this.rejectAllPending(new Error('Duel worker terminated'));
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.onmessageerror = null;
    this.worker.terminate();
  }

  private rejectAllPending(error: Error): void {
    for (const entry of this.pending.values()) {
      entry.reject(error);
    }
    this.pending.clear();
  }
}

const inFlightHostByKey = new Map<string, WorkerHost>();

function createAbortError(message = 'Duel worker creation aborted'): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function isAbortSignal(
  sig: { readonly aborted: boolean } | AbortSignal | undefined,
): sig is AbortSignal {
  return Boolean(sig && typeof (sig as AbortSignal).addEventListener === 'function');
}

/**
 * Non-blocking Web Worker client for `duel-worker.ts` (keeps main thread at 60 FPS).
 */
export class AsyncWorkerDuelAdapter {
  private readonly host: WorkerHost;
  private sessionId: number | null;
  private disposed = false;

  readonly initInfo: WasmInitResult;

  private constructor(host: WorkerHost, sessionId: number, initInfo: WasmInitResult) {
    this.host = host;
    this.sessionId = sessionId;
    this.initInfo = initInfo;
  }

  /**
   * Create an async worker-backed duel adapter.
   *
   * - Overlaps streaming WASM compile with a single `pack0_cards.txt` fetch.
   * - Deduplicates concurrent in-flight `create()` calls for the same URL pair so
   *   double-clicks or overlapping transitions never spawn duplicate workers or
   *   re-download WASM / card scripts.
   * - Respects `options.signal`: if aborted before or during init, immediately
   *   releases/terminates the worker so no abandoned worker leaks.
   */
  static async create(
    options: AsyncWorkerDuelAdapterOptions = {},
  ): Promise<AsyncWorkerDuelAdapter> {
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    const wasmUrl = options.wasmUrl ?? wasmAssetUrl();
    const cardsTxtUrl =
      options.cardsTxtUrl ?? options.cardPackUrl ?? dataAssetUrl('pack0_cards.txt');
    const canDedupe = options.cardPackText === undefined;
    const key = `${wasmUrl}|${cardsTxtUrl}`;

    let host = canDedupe ? inFlightHostByKey.get(key) : undefined;
    if (!host || host.terminated) {
      host = new WorkerHost(key, wasmUrl, cardsTxtUrl, options.cardPackText);
      if (canDedupe) {
        inFlightHostByKey.set(key, host);
        host.initPromise.finally(() => {
          // Clear in-flight slot once init settles; future sequential duels spawn a clean fresh worker.
          if (inFlightHostByKey.get(key) === host) {
            inFlightHostByKey.delete(key);
          }
        });
      }
    }

    host.refCount += 1;
    let released = false;
    const releaseOnce = () => {
      if (!released) {
        released = true;
        host!.release();
      }
    };

    let onAbort: (() => void) | null = null;
    const abortSignal = isAbortSignal(options.signal) ? options.signal : null;
    const abortPromise = abortSignal
      ? new Promise<never>((_, reject) => {
          onAbort = () => {
            releaseOnce();
            reject(createAbortError());
          };
          abortSignal.addEventListener('abort', onAbort, { once: true });
        })
      : null;

    const cleanupAbortListener = () => {
      if (onAbort && abortSignal) {
        abortSignal.removeEventListener('abort', onAbort);
        onAbort = null;
      }
    };

    try {
      const initInfo = abortPromise
        ? await Promise.race([host.initPromise, abortPromise])
        : await host.initPromise;

      if (options.signal?.aborted || host.terminated) {
        releaseOnce();
        throw createAbortError();
      }

      const sessionPromise = host.rpc({ op: 'createSession' }) as Promise<number>;
      const sessionId = abortPromise
        ? await Promise.race([sessionPromise, abortPromise])
        : await sessionPromise;

      if (options.signal?.aborted || host.terminated) {
        void host.rpc({ op: 'destroySession', sessionId }).catch(() => {});
        releaseOnce();
        throw createAbortError();
      }

      cleanupAbortListener();
      return new AsyncWorkerDuelAdapter(host, sessionId, initInfo);
    } catch (err) {
      cleanupAbortListener();
      releaseOnce();
      throw err;
    }
  }

  private rpc(payload: WorkerRequestPayload): Promise<unknown> {
    if (this.disposed || this.host.terminated) {
      return Promise.reject(new Error('AsyncWorkerDuelAdapter has been disposed'));
    }
    return this.host.rpc(payload);
  }

  private sid(): number {
    if (this.sessionId === null) {
      throw new Error('Worker session not initialized');
    }
    return this.sessionId;
  }

  /** Retrieve Oracle text map parsed from the worker's single `pack0_cards.txt` fetch. */
  async getCardTexts(): Promise<Record<string, string>> {
    return (await this.rpc({ op: 'getCardTexts' })) as Record<string, string>;
  }

  async newGame(config: DuelConfig): Promise<StepResult> {
    return (await this.rpc({ op: 'newGame', sessionId: this.sid(), config })) as StepResult;
  }

  async decision(): Promise<DuelDecision | null> {
    return (await this.rpc({ op: 'decision', sessionId: this.sid() })) as DuelDecision | null;
  }

  async act(choice: PlayerChoice): Promise<StepResult> {
    return (await this.rpc({ op: 'act', sessionId: this.sid(), choice })) as StepResult;
  }

  async view(seat: SeatId): Promise<ObservableDuelView> {
    return (await this.rpc({ op: 'view', sessionId: this.sid(), seat })) as ObservableDuelView;
  }

  async checkpoint(): Promise<CheckpointId> {
    return (await this.rpc({ op: 'checkpoint', sessionId: this.sid() })) as CheckpointId;
  }

  async rollback(id: CheckpointId): Promise<RollbackResult> {
    return (await this.rpc({
      op: 'rollback',
      sessionId: this.sid(),
      checkpointId: id,
    })) as RollbackResult;
  }

  async serialize(): Promise<SerializedDuelSnapshot> {
    return (await this.rpc({ op: 'serialize', sessionId: this.sid() })) as SerializedDuelSnapshot;
  }

  async restore(snapshot: SerializedDuelSnapshot): Promise<void> {
    await this.rpc({ op: 'restore', sessionId: this.sid(), snapshot });
  }

  async aiChoose(
    budgetNodes: number,
    preset: AiPresetId | TacticalAiPreset,
    options?: AiChooseOptions,
  ): Promise<PlayerChoice> {
    const res = await this.aiChooseDetailed(budgetNodes, preset, options);
    if (!res.ok || !res.choice) {
      throw new Error(res.error ?? 'AI could not produce a choice');
    }
    return res.choice;
  }

  async aiChooseDetailed(
    budgetNodes: number,
    preset: AiPresetId | TacticalAiPreset,
    options?: AiChooseOptions,
  ): Promise<AiChooseDetailedResult> {
    if (options?.signal?.aborted) {
      return {
        ok: false,
        choice: null,
        shouldConcede: false,
        nodesEvaluated: 0,
        error: 'AI search cancelled',
      };
    }
    return (await this.rpc({
      op: 'aiChoose',
      sessionId: this.sid(),
      budgetNodes,
      preset,
      seed: options?.seed,
    })) as AiChooseDetailedResult;
  }

  async manaSources(seat: SeatId): Promise<ManaSourceInfo[]> {
    return (await this.rpc({ op: 'manaSources', sessionId: this.sid(), seat })) as ManaSourceInfo[];
  }

  /**
   * Synchronously release this adapter and immediately terminate the underlying
   * worker if no other active session shares it (zero leaked workers or WASM memory).
   */
  terminate(): void {
    if (this.disposed) return;
    this.disposed = true;
    const sid = this.sessionId;
    this.sessionId = null;
    if (sid !== null && this.host.refCount > 1 && !this.host.terminated) {
      void this.host.rpc({ op: 'destroySession', sessionId: sid }).catch(() => {});
    }
    this.host.release();
  }

  /**
   * Gracefully destroy the WASM session and release/terminate the worker.
   * Bounded by a short teardown guard so route transitions never hang.
   */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const sid = this.sessionId;
    this.sessionId = null;

    if (sid !== null && !this.host.terminated) {
      try {
        await Promise.race([
          this.host.rpc({ op: 'destroySession', sessionId: sid }),
          new Promise<void>((resolve) => setTimeout(resolve, 150)),
        ]);
      } catch {
        // Ignore teardown RPC errors
      }
    }
    this.host.release();
  }
}
