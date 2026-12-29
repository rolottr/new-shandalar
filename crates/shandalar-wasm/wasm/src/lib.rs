//! New Shandalar WASM C-ABI / JSON Bridge (zero `wasm-bindgen`, zero `SharedArrayBuffer`).
//!
//! Calling convention:
//! 1. Host calls `sa_alloc(len)` and writes UTF-8 JSON bytes into WASM linear memory.
//! 2. Host invokes an `sa_*` export; it returns the byte length of the UTF-8 JSON response.
//! 3. Host reads `len` bytes from `sa_result_ptr()` and frees input buffer via `sa_free(ptr, len)`.

pub mod ai;
pub mod bridge;
pub mod protocol;
pub mod session;

use std::cell::RefCell;
use std::collections::BTreeMap;

use serde_json::{json, Value};

use crate::protocol::*;
use crate::session::{CardPack, DuelSession};

struct Runtime {
    pack: CardPack,
    sessions: BTreeMap<u32, DuelSession>,
    next_session_id: u32,
}

impl Default for Runtime {
    fn default() -> Self {
        Self {
            pack: CardPack::default(),
            sessions: BTreeMap::new(),
            next_session_id: 1,
        }
    }
}

thread_local! {
    static RT: RefCell<Runtime> = RefCell::new(Runtime::default());
    static RESULT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn write_json(v: &Value) -> usize {
    let bytes = serde_json::to_vec(v).unwrap_or_default();
    let n = bytes.len();
    RESULT.with(|r| *r.borrow_mut() = bytes);
    n
}

fn write_serialize<T: serde::Serialize>(v: &T) -> usize {
    let bytes = serde_json::to_vec(v).unwrap_or_default();
    let n = bytes.len();
    RESULT.with(|r| *r.borrow_mut() = bytes);
    n
}

unsafe fn read_str<'a>(ptr: *const u8, len: usize) -> Result<&'a str, String> {
    if len == 0 {
        return Ok("");
    }
    std::str::from_utf8(std::slice::from_raw_parts(ptr, len))
        .map_err(|_| "Input is not valid UTF-8".to_string())
}

#[no_mangle]
pub extern "C" fn sa_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` and `len` must originate from `sa_alloc(len)`.
#[no_mangle]
pub unsafe extern "C" fn sa_free(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
}

#[no_mangle]
pub extern "C" fn sa_result_ptr() -> *const u8 {
    RESULT.with(|r| r.borrow().as_ptr())
}

/// Load card scripts (`pack0_cards.txt`) once into the global card pack.
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn sa_load_pack(ptr: *const u8, len: usize) -> usize {
    match read_str(ptr, len) {
        Ok(text) => {
            let (cards, tokens) = RT.with(|rt| rt.borrow_mut().pack.load(text));
            write_json(&json!({ "ok": true, "cardsLoaded": cards, "tokensLoaded": tokens }))
        }
        Err(e) => write_json(&json!({ "ok": false, "error": e })),
    }
}

/// Verify a JSON array of card names all parse cleanly via `CardDb::get()`.
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn sa_verify_pack(ptr: *const u8, len: usize) -> usize {
    let parsed: Result<Vec<String>, String> =
        read_str(ptr, len).and_then(|s| serde_json::from_str(s).map_err(|e| e.to_string()));
    match parsed {
        Ok(names) => {
            let (ok_count, failed) = RT.with(|rt| rt.borrow().pack.verify_cards(&names));
            write_json(&json!({
                "ok": failed.is_empty(),
                "total": names.len(),
                "loaded": ok_count,
                "failed": failed,
            }))
        }
        Err(e) => write_json(&json!({ "ok": false, "error": e })),
    }
}

/// Allocate a new isolated duel session and return its handle ID.
#[no_mangle]
pub extern "C" fn sa_create_session() -> u32 {
    RT.with(|rt| {
        let mut r = rt.borrow_mut();
        let id = r.next_session_id;
        r.next_session_id += 1;
        r.sessions.insert(id, DuelSession::default());
        id
    })
}

/// Destroy a duel session handle and release its memory. Returns 1 if existed, 0 otherwise.
#[no_mangle]
pub extern "C" fn sa_destroy_session(session_id: u32) -> u32 {
    RT.with(|rt| u32::from(rt.borrow_mut().sessions.remove(&session_id).is_some()))
}

/// Initialize a new duel inside `session_id` from a `DuelConfig` JSON payload.
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn sa_new_game(session_id: u32, ptr: *const u8, len: usize) -> usize {
    let cfg: Result<DuelConfigDto, String> =
        read_str(ptr, len).and_then(|s| serde_json::from_str(s).map_err(|e| format!("Invalid DuelConfig: {e}")));
    match cfg {
        Ok(cfg) => RT.with(|rt| {
            let mut r = rt.borrow_mut();
            let Runtime { pack, sessions, .. } = &mut *r;
            let Some(sess) = sessions.get_mut(&session_id) else {
                return write_json(&json!({ "ok": false, "error": { "code": "INVALID_CHOICE", "message": "Unknown session handle" }, "events": [], "nextDecision": null, "outcome": null }));
            };
            let res = sess.new_game(pack, cfg);
            write_serialize(&res)
        }),
        Err(e) => write_json(&json!({
            "ok": false,
            "error": { "code": "INVALID_CHOICE", "message": e },
            "events": [],
            "nextDecision": null,
            "outcome": null
        })),
    }
}

/// Return current pending `DuelDecision | null` JSON for `session_id`.
#[no_mangle]
pub extern "C" fn sa_decision(session_id: u32) -> usize {
    RT.with(|rt| {
        let r = rt.borrow();
        let dec = r.sessions.get(&session_id).and_then(|s| s.decision());
        write_serialize(&dec)
    })
}

/// Submit a `PlayerChoice` JSON payload for `session_id` and return `StepResult` JSON.
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn sa_act(session_id: u32, ptr: *const u8, len: usize) -> usize {
    let choice: Result<PlayerChoiceDto, String> =
        read_str(ptr, len).and_then(|s| serde_json::from_str(s).map_err(|e| format!("Invalid PlayerChoice: {e}")));
    match choice {
        Ok(choice) => RT.with(|rt| {
            let mut r = rt.borrow_mut();
            let Some(sess) = r.sessions.get_mut(&session_id) else {
                return write_json(&json!({ "ok": false, "error": { "code": "INVALID_CHOICE", "message": "Unknown session handle" }, "events": [], "nextDecision": null, "outcome": null }));
            };
            let res = sess.act(choice);
            write_serialize(&res)
        }),
        Err(e) => write_json(&json!({
            "ok": false,
            "error": { "code": "INVALID_CHOICE", "message": e },
            "events": [],
            "nextDecision": null,
            "outcome": null
        })),
    }
}

/// Return strictly hidden-information-masked `ObservableDuelView` JSON for `seat` (`0` = player, `1` = opponent).
#[no_mangle]
pub extern "C" fn sa_view(session_id: u32, seat: u32) -> usize {
    let seat_id = if seat == 0 { SeatId::Player } else { SeatId::Opponent };
    RT.with(|rt| {
        let r = rt.borrow();
        match r.sessions.get(&session_id) {
            Some(sess) => match sess.view(seat_id) {
                Ok(v) => write_json(&serde_json::to_value(v).unwrap_or(Value::Null)),
                Err(e) => write_json(&json!({ "ok": false, "error": e })),
            },
            None => write_json(&json!({ "ok": false, "error": "Unknown session handle" })),
        }
    })
}

/// Capture a lightweight CR 729.1 checkpoint for `session_id`.
#[no_mangle]
pub extern "C" fn sa_checkpoint(session_id: u32) -> usize {
    RT.with(|rt| {
        let mut r = rt.borrow_mut();
        match r.sessions.get_mut(&session_id) {
            Some(sess) => match sess.checkpoint() {
                Ok(id) => write_json(&json!({ "ok": true, "checkpointId": id })),
                Err(e) => write_json(&json!({ "ok": false, "error": e })),
            },
            None => write_json(&json!({ "ok": false, "error": "Unknown session handle" })),
        }
    })
}

/// Roll back `session_id` to a prior checkpoint ID (passed as UTF-8 string or JSON string).
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn sa_rollback(session_id: u32, ptr: *const u8, len: usize) -> usize {
    let cp_id = match read_str(ptr, len) {
        Ok(s) => serde_json::from_str::<String>(s).unwrap_or_else(|_| s.trim().to_string()),
        Err(e) => {
            return write_json(&json!({
                "ok": false,
                "checkpointId": "",
                "eventsReverted": 0,
                "nextDecision": null,
                "error": e
            }));
        }
    };
    RT.with(|rt| {
        let mut r = rt.borrow_mut();
        match r.sessions.get_mut(&session_id) {
            Some(sess) => write_serialize(&sess.rollback(&cp_id)),
            None => write_json(&json!({
                "ok": false,
                "checkpointId": cp_id,
                "eventsReverted": 0,
                "nextDecision": null
            })),
        }
    })
}

/// Serialize complete deterministic duel state of `session_id` for IndexedDB save/resume.
#[no_mangle]
pub extern "C" fn sa_serialize(session_id: u32) -> usize {
    RT.with(|rt| {
        let r = rt.borrow();
        match r.sessions.get(&session_id) {
            Some(sess) => match sess.serialize() {
                Ok(snap) => write_json(&json!({ "ok": true, "snapshot": snap })),
                Err(e) => write_json(&json!({ "ok": false, "error": e })),
            },
            None => write_json(&json!({ "ok": false, "error": "Unknown session handle" })),
        }
    })
}

/// Restore `session_id` from a serialized snapshot string.
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn sa_restore(session_id: u32, ptr: *const u8, len: usize) -> usize {
    let snap = match read_str(ptr, len) {
        Ok(s) => s,
        Err(e) => return write_json(&json!({ "ok": false, "error": e })),
    };
    RT.with(|rt| {
        let mut r = rt.borrow_mut();
        let Runtime { pack, sessions, .. } = &mut *r;
        match sessions.get_mut(&session_id) {
            Some(sess) => match sess.restore(pack, snap) {
                Ok(()) => write_json(&json!({ "ok": true })),
                Err(e) => write_json(&json!({ "ok": false, "error": e })),
            },
            None => write_json(&json!({ "ok": false, "error": "Unknown session handle" })),
        }
    })
}

/// Compute a deterministic legal `PlayerChoice` via native Rust Tactical AI inside WASM.
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn sa_ai_choose(session_id: u32, ptr: *const u8, len: usize) -> usize {
    let req: Result<AiChooseRequestDto, String> =
        read_str(ptr, len).and_then(|s| serde_json::from_str(s).map_err(|e| format!("Invalid AI request: {e}")));
    match req {
        Ok(req) => RT.with(|rt| {
            let r = rt.borrow();
            match r.sessions.get(&session_id) {
                Some(sess) => write_serialize(&sess.ai_choose(&req)),
                None => write_json(&json!({ "ok": false, "choice": null, "shouldConcede": false, "nodesEvaluated": 0, "error": "Unknown session handle" })),
            }
        }),
        Err(e) => write_json(&json!({ "ok": false, "choice": null, "shouldConcede": false, "nodesEvaluated": 0, "error": e })),
    }
}

/// Return detailed untapped mana source metadata for `auto-tapper.ts`.
#[no_mangle]
pub extern "C" fn sa_mana_sources(session_id: u32, seat: u32) -> usize {
    let seat_id = if seat == 0 { SeatId::Player } else { SeatId::Opponent };
    RT.with(|rt| {
        let r = rt.borrow();
        match r.sessions.get(&session_id) {
            Some(sess) => match sess.mana_sources(seat_id) {
                Ok(list) => write_json(&json!({ "ok": true, "sources": list })),
                Err(e) => write_json(&json!({ "ok": false, "error": e, "sources": [] })),
            },
            None => write_json(&json!({ "ok": false, "error": "Unknown session handle", "sources": [] })),
        }
    })
}
