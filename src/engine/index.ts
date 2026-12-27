/**
 * New Shandalar — Rules Engine, Native Tactical AI, Auto-Tapper & Smart Priority Public Exports.
 */

export {
  AsyncWorkerDuelAdapter,
  WasmDuelAdapter,
  loadWasmRuntime,
  type AsyncWorkerDuelAdapterOptions,
  type WasmLoadOptions,
  type WasmRuntimeHandle,
} from './wasm-duel-adapter.ts';

export {
  DEFAULT_CARDS_TXT_URL,
  DEFAULT_WASM_URL,
  type AiChooseDetailedResult,
  type WasmExports,
  type WasmInitResult,
  type WorkerRequest,
  type WorkerResponse,
} from './duel-worker.ts';

export {
  parseManaCostString,
  planAutoTap,
  type AutoTapInput,
  type AutoTapPlan,
  type AutoTapStep,
  type ManaSourceInfo,
  type ParsedManaCost,
} from './auto-tapper.ts';

export {
  createSmartPriorityConfig,
  evaluateSmartPriority,
  type PriorityWindowTag,
  type SmartPriorityConfig,
  type SmartPriorityVerdict,
} from './smart-priority.ts';
