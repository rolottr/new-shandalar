//! Multi-session duel manager with CR 729.1 checkpoint/rollback and deterministic replay serialization.

use std::collections::{BTreeMap, VecDeque};
use std::sync::Arc;

use mtg_engine::db::CardLibrary;
use mtg_engine::decision::{Action, Decision};
use mtg_engine::{CardDb, Event, Game, ObjectId, PlayerId, Target, Zone};
use serde::{Deserialize, Serialize};

use crate::ai;
use crate::bridge::*;
use crate::protocol::*;

const CARD_MARK: &str = "@@@@ card";
const TOKEN_MARK: &str = "@@@@ token ";
const MAX_CHECKPOINTS: usize = 32;

/// Global card script repository loaded once from `public/data/pack0_cards.txt`.
#[derive(Default)]
pub struct CardPack {
    pub scripts: Vec<String>,
    pub tokens: Vec<(String, String)>,
}

impl CardPack {
    pub fn load(&mut self, pack: &str) -> (usize, usize) {
        self.scripts.clear();
        self.tokens.clear();
        let mut cur: Option<(Option<String>, String)> = None;
        let flush = |cur: &mut Option<(Option<String>, String)>, s: &mut Self| {
            if let Some((token, text)) = cur.take() {
                match token {
                    Some(name) => s.tokens.push((name, text)),
                    None => s.scripts.push(text),
                }
            }
        };
        for line in pack.lines() {
            if line.trim_end() == CARD_MARK {
                flush(&mut cur, self);
                cur = Some((None, String::new()));
            } else if let Some(name) = line.strip_prefix(TOKEN_MARK) {
                flush(&mut cur, self);
                cur = Some((Some(name.trim().to_string()), String::new()));
            } else if let Some((_, text)) = cur.as_mut() {
                text.push_str(line);
                text.push('\n');
            }
        }
        flush(&mut cur, self);
        (self.scripts.len(), self.tokens.len())
    }

    pub fn build_db(&self) -> CardDb {
        self.build_replay_db(false)
    }

    fn build_replay_db(&self, legacy: bool) -> CardDb {
        // Snapshots contain actions, not the board. Only pre-patch duels
        // use the old definitions, including on subsequent saves.
        let mut overrides = CardPack::default();
        if legacy {
            overrides.load(include_str!("replay-pre-card-fixes.txt"));
        }
        let mut db = CardDb::from_texts(self.scripts.iter().chain(&overrides.scripts).map(String::as_str));
        for (name, text) in self.tokens.iter().chain(&overrides.tokens) {
            db.add_token_script(name, text);
        }
        db
    }

    pub fn verify_cards(&self, names: &[String]) -> (usize, Vec<(String, String)>) {
        let mut db = self.build_db();
        let mut ok = 0usize;
        let mut failed = Vec::new();
        for n in names {
            match db.get(n) {
                Ok(_) => ok += 1,
                Err(e) => failed.push((n.clone(), e)),
            }
        }
        (ok, failed)
    }
}

#[derive(Clone)]
struct CheckpointState {
    game: Game,
    history_len: usize,
    pending_interaction: Option<PendingInteraction>,
    event_seq: u64,
    opponent_life_lost: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SerializedSnapshotPayload {
    version: u32,
    #[serde(default)]
    card_rules_version: u32,
    #[serde(default)]
    legacy_action_count: usize,
    config: DuelConfigDto,
    history: Vec<(u8, Action)>,
    pending_interaction: Option<PendingInteraction>,
}

pub struct DuelSession {
    legacy_card_rules: bool,
    legacy_action_count: usize,
    game: Option<Game>,
    config: Option<DuelConfigDto>,
    history: Vec<(PlayerId, Action)>,
    pending_interaction: Option<PendingInteraction>,
    checkpoints: BTreeMap<u32, CheckpointState>,
    mana_undo: VecDeque<CheckpointState>,
    next_checkpoint_id: u32,
    event_seq: u64,
    opponent_life_lost: i32,
}

impl Default for DuelSession {
    fn default() -> Self {
        Self {
            legacy_card_rules: false,
            legacy_action_count: 0,
            game: None,
            config: None,
            history: Vec::new(),
            pending_interaction: None,
            checkpoints: BTreeMap::new(),
            mana_undo: VecDeque::new(),
            next_checkpoint_id: 1,
            event_seq: 0,
            opponent_life_lost: 0,
        }
    }
}

impl DuelSession {
    fn arzakon_mode(&self) -> bool {
        self.config
            .as_ref()
            .and_then(|c| c.rules.arzakon_banishment_mode)
            .unwrap_or(false)
    }

    fn rules(&self) -> DuelRulesConfigDto {
        self.config
            .as_ref()
            .map(|c| c.rules.clone())
            .unwrap_or(DuelRulesConfigDto {
                mana_burn: false,
                first_player_skips_draw: true,
                ante_enabled: false,
                max_hand_size: 7,
                arzakon_banishment_mode: None,
            })
    }

    fn build_game_from_config(pack: &CardPack, cfg: &DuelConfigDto, observe: bool, legacy_card_rules: bool) -> Result<(Game, Vec<mtg_engine::Event>), String> {
        let mut db = pack.build_replay_db(legacy_card_rules);
        let seed_u64 = cfg.seed.to_u64();
        let mut g = Game::new(2, seed_u64);

        // Apply Shandalar / DuelRulesConfig hooks
        g.legacy_card_rules = legacy_card_rules;
        g.mana_burn = cfg.rules.mana_burn;
        g.ante_enabled = cfg.rules.ante_enabled;
        g.first_player_skips_draw = cfg.rules.first_player_skips_draw;
        g.custom_max_hand_size = Some(cfg.rules.max_hand_size);
        g.skip_mulligans = cfg.skip_mulligans.unwrap_or(false);

        // Configure both seats (player = 0, opponent = 1)
        let seat_cfgs = [
            (PlayerId(0), &cfg.seats.player),
            (PlayerId(1), &cfg.seats.opponent),
        ];

        for (pid, sc) in seat_cfgs {
            g.set_player_life(pid, sc.starting_life);
            if let Some(oh) = sc.opening_hand_size {
                g.per_seat_opening_hand[pid.index()] = Some(oh);
            }

            // Older snapshots have no ante_card. Preserve their original deck and object IDs.
            let mut ante = sc.ante_card.as_deref().filter(|_| cfg.rules.ante_enabled);
            let mut deck_zone = |name: &str| {
                if ante == Some(name) {
                    ante = None;
                    Zone::Ante
                } else {
                    Zone::Library
                }
            };
            // Stacked library (top = index 0; SA-engine library.last() is top, so push in reverse!)
            if let Some(stacked) = &sc.stacked_library {
                g.no_opening_shuffle[pid.index()] = true;
                for name in stacked.iter().rev() {
                    let def = db.get(name).map_err(|e| format!("Card '{name}': {e}"))?;
                    g.create_card(pid, def, deck_zone(name));
                }
            } else {
                for entry in &sc.deck {
                    let def = db
                        .get(&entry.card_name)
                        .map_err(|e| format!("Card '{}': {e}", entry.card_name))?;
                    for _ in 0..entry.count {
                        g.create_card(pid, def.clone(), deck_zone(&entry.card_name));
                    }
                }
            }

            if let Some(name) = ante {
                return Err(format!("Ante card '{name}' is missing from the deck"));
            }
            // Optional exact opening hand (bypasses initial 7-card draw for this seat)
            if let Some(hand_cards) = &sc.starting_hand {
                for name in hand_cards {
                    let def = db.get(name).map_err(|e| format!("Card '{name}': {e}"))?;
                    g.create_card(pid, def, Zone::Hand);
                }
            }
        }

        // Place starting permanents (DungeonAdvantage, CastleAdvantage, Arzakon's Celestial Prism, etc.)
        let mut starting_specs: Vec<StartingPermanentSpecDto> = cfg
            .starting_permanents
            .clone()
            .unwrap_or_default();

        // Also honor dungeonModifiers.globalPermanentCardName if not already in starting_permanents
        if let Some(dm) = &cfg.dungeon_modifiers {
            if let Some(global_name) = &dm.global_permanent_card_name {
                let already = starting_specs.iter().any(|s| s.card_name == *global_name);
                if !already {
                    starting_specs.push(StartingPermanentSpecDto {
                        card_name: global_name.clone(),
                        controller: dm.global_permanent_controller.unwrap_or(SeatId::Opponent),
                        owner: None,
                        tapped: Some(false),
                        counters: None,
                        attached_to_card_name: None,
                    });
                }
            }
        }

        let mut created_perms: Vec<(ObjectId, StartingPermanentSpecDto)> = Vec::new();
        for spec in starting_specs {
            let def = db
                .get(&spec.card_name)
                .map_err(|e| format!("Starting permanent '{}': {e}", spec.card_name))?;
            let owner = spec.owner.unwrap_or(spec.controller).to_player_id();
            let controller = spec.controller.to_player_id();
            let id = g.create_card(owner, def, Zone::Battlefield);
            if controller != owner {
                g.set_permanent_controller(id, controller);
            }
            if spec.tapped == Some(true) {
                g.set_permanent_tapped(id, true);
            }
            if let Some(ctrs) = &spec.counters {
                for (k, &v) in ctrs {
                    if v != 0 {
                        g.add_permanent_counter(id, parse_counter_kind(k), v);
                    }
                }
            }
            created_perms.push((id, spec));
        }

        // Attach any starting Aura permanents
        for (id, spec) in &created_perms {
            if let Some(host_name) = &spec.attached_to_card_name {
                if let Some((host_id, _)) = created_perms
                    .iter()
                    .find(|(hid, s)| hid != id && s.card_name == *host_name)
                {
                    g.set_permanent_attached(*id, *host_id);
                }
            }
        }

        // Attach shared card library for dynamic/Astral effects (clone/tutor/conjure)
        g.set_card_library(Arc::new(CardLibrary::new(db)));

        let first = cfg.starting_seat.to_player_id();
        g.automatic_steps = observe.then(Vec::new);
        let events = g.start(first, 7);
        Ok((g, events))
    }

    pub fn new_game(&mut self, pack: &CardPack, cfg: DuelConfigDto) -> StepResultDto {
        match Self::build_game_from_config(pack, &cfg, true, false) {
            Ok((mut g, raw_events)) => {
                self.history.clear();
                self.legacy_card_rules = false;
                self.legacy_action_count = 0;
                self.pending_interaction = None;
                self.checkpoints.clear();
                self.mana_undo.clear();
                self.next_checkpoint_id = 1;
                self.event_seq = 1;
                self.opponent_life_lost = 0;

                let arzakon = cfg.rules.arzakon_banishment_mode.unwrap_or(false);
                let mut events = vec![DuelEventDto::GameStarted {
                    seq: self.event_seq,
                    starting_seat: cfg.starting_seat,
                    seed: cfg.seed.clone(),
                }];
                events.extend(map_events(
                    &g,
                    &raw_events,
                    &mut self.event_seq,
                    &mut self.opponent_life_lost,
                    arzakon,
                ));

                let automatic_steps = step_views(g.automatic_steps.take(), &cfg.rules, self.event_seq);
                let next_decision = build_decision(&g, None, false);
                let outcome = build_outcome(&g, arzakon, self.opponent_life_lost);
                self.game = Some(g);
                self.config = Some(cfg);

                StepResultDto {
                    ok: true,
                    error: None,
                    events,
                    automatic_steps,
                    next_decision,
                    outcome,
                }
            }
            Err(msg) => StepResultDto {
                ok: false,
                error: Some(StepErrorDto {
                    code: "INVALID_CHOICE".into(),
                    message: sanitize_english_error(&msg),
                }),
                events: vec![],
                automatic_steps: vec![],
                next_decision: None,
                outcome: None,
            },
        }
    }

    pub fn decision(&self) -> Option<DuelDecisionDto> {
        let g = self.game.as_ref()?;
        build_decision(g, self.pending_interaction.as_ref(), !self.mana_undo.is_empty())
    }

    pub fn view(&self, seat: SeatId) -> Result<ObservableDuelViewDto, String> {
        let g = self.game.as_ref().ok_or_else(|| "No active game".to_string())?;
        let outcome = build_outcome(g, self.arzakon_mode(), self.opponent_life_lost);
        Ok(build_view(g, seat, &self.rules(), outcome, self.event_seq))
    }

    pub fn mana_sources(&self, seat: SeatId) -> Result<Vec<ManaSourceInfoDto>, String> {
        let g = self.game.as_ref().ok_or_else(|| "No active game".to_string())?;
        Ok(list_mana_sources(g, seat))
    }

    pub fn checkpoint(&mut self) -> Result<CheckpointIdStr, String> {
        let g = self.game.as_ref().ok_or_else(|| "No active game".to_string())?;
        let id = self.next_checkpoint_id;
        self.next_checkpoint_id += 1;
        self.checkpoints.insert(
            id,
            CheckpointState {
                game: g.clone(),
                history_len: self.history.len(),
                pending_interaction: self.pending_interaction.clone(),
                event_seq: self.event_seq,
                opponent_life_lost: self.opponent_life_lost,
            },
        );
        // Evict oldest checkpoints beyond MAX_CHECKPOINTS
        while self.checkpoints.len() > MAX_CHECKPOINTS {
            if let Some(&first_key) = self.checkpoints.keys().next() {
                self.checkpoints.remove(&first_key);
            }
        }
        Ok(format!("cp_{id}"))
    }

    pub fn rollback(&mut self, checkpoint_id: &str) -> RollbackResultDto {
        let parsed = checkpoint_id
            .strip_prefix("cp_")
            .unwrap_or(checkpoint_id)
            .parse::<u32>()
            .ok();
        let Some(cp_num) = parsed else {
            return RollbackResultDto {
                ok: false,
                checkpoint_id: checkpoint_id.to_string(),
                events_reverted: 0,
                next_decision: self.decision(),
            };
        };
        let Some(cp) = self.checkpoints.get(&cp_num).cloned() else {
            return RollbackResultDto {
                ok: false,
                checkpoint_id: checkpoint_id.to_string(),
                events_reverted: 0,
                next_decision: self.decision(),
            };
        };

        let events_reverted = self.event_seq.saturating_sub(cp.event_seq);
        self.mana_undo.clear();
        self.restore_checkpoint(cp);
        // Remove checkpoints created strictly after this one
        self.checkpoints.retain(|&k, _| k <= cp_num);

        RollbackResultDto {
            ok: true,
            checkpoint_id: checkpoint_id.to_string(),
            events_reverted,
            next_decision: self.decision(),
        }
    }

    fn restore_checkpoint(&mut self, cp: CheckpointState) {
        self.game = Some(cp.game);
        self.history.truncate(cp.history_len);
        self.pending_interaction = cp.pending_interaction;
        self.event_seq = cp.event_seq;
        self.opponent_life_lost = cp.opponent_life_lost;
    }

    pub fn serialize(&self) -> Result<String, String> {
        let cfg = self.config.as_ref().ok_or_else(|| "No active game".to_string())?;
        let payload = SerializedSnapshotPayload {
            version: 2,
            card_rules_version: u32::from(!self.legacy_card_rules),
            legacy_action_count: self.legacy_action_count,
            config: cfg.clone(),
            history: self.history.iter().map(|(p, a)| (p.0, a.clone())).collect(),
            pending_interaction: self.pending_interaction.clone(),
        };
        serde_json::to_string(&payload).map_err(|e| format!("Serialize error: {e}"))
    }

    pub fn restore(&mut self, pack: &CardPack, snapshot: &str) -> Result<(), String> {
        let payload: SerializedSnapshotPayload =
            serde_json::from_str(snapshot).map_err(|e| format!("Invalid snapshot: {e}"))?;
        // Only the original prefix uses v1 pricing. Actions after resume always
        // use current rules, including when a mixed history is saved again.
        let legacy_action_count = match payload.version {
            1 => payload.history.len(),
            2 if payload.legacy_action_count <= payload.history.len() => payload.legacy_action_count,
            _ => return Err("Invalid or unsupported duel snapshot version".into()),
        };
        let legacy_card_rules = match payload.card_rules_version {
            0 => true,
            1 => false,
            _ => return Err("Unsupported card rules version".into()),
        };
        let (mut g, raw_start) = Self::build_game_from_config(pack, &payload.config, false, legacy_card_rules)?;
        let arzakon = payload.config.rules.arzakon_banishment_mode.unwrap_or(false);
        let mut seq = 1u64;
        let mut opp_lost = 0i32;
        let _ = map_events(&g, &raw_start, &mut seq, &mut opp_lost, arzakon);

        let mut history = Vec::with_capacity(payload.history.len());
        for (pid_raw, action) in payload.history {
            let pid = PlayerId(pid_raw);
            if pid_raw > 1 {
                return Err("Invalid seat in duel history".into());
            }
            let evs = if history.len() < legacy_action_count {
                g.replay_v1_action(pid, action.clone())
            } else {
                g.submit(pid, action.clone())
            }
            .map_err(|e| format!("Replay failed: {}", translate_engine_error(&e).1))?;
            let _ = map_events(&g, &evs, &mut seq, &mut opp_lost, arzakon);
            // Live passes append a synthetic PriorityPassed. The original v1
            // restore omitted it, so preserve that cursor for the old prefix.
            if history.len() >= legacy_action_count && matches!(action, Action::Pass) {
                seq += 1;
            }
            history.push((pid, action));
        }

        // Old snapshots may include target sets priced before the surcharge fix.
        let mut pending = payload.pending_interaction;
        if let Some(PendingInteraction::Cast { seat, card, candidates, stage }) = &mut pending {
            let id = ObjectId(*card);
            if g.objects.get(id.index()).is_some_and(|o| o.def.name == "Fireball") {
                let mut legal = cast_candidates(&g, seat.to_player_id(), id);
                if *stage == InteractionStage::ChooseTargets {
                    let x = candidates.first().and_then(|a| match a {
                        Action::Cast { choices, .. } => Some(choices.x),
                        _ => None,
                    });
                    legal.retain(|a| matches!(a, Action::Cast { choices, .. } if Some(choices.x) == x));
                }
                if legal.is_empty() {
                    pending = None;
                } else {
                    *candidates = legal;
                }
            }
        }
        self.game = Some(g);
        self.config = Some(payload.config);
        self.history = history;
        self.legacy_card_rules = legacy_card_rules;
        self.legacy_action_count = legacy_action_count;
        self.pending_interaction = pending;
        self.checkpoints.clear();
        self.mana_undo.clear();
        self.event_seq = seq;
        self.opponent_life_lost = opp_lost;
        Ok(())
    }

    pub fn ai_choose(&self, req: &AiChooseRequestDto) -> AiChooseResponseDto {
        let Some(g) = self.game.as_ref() else {
            return AiChooseResponseDto {
                ok: false,
                choice: None,
                should_concede: false,
                nodes_evaluated: 0,
                error: Some("No active game".into()),
            };
        };
        match ai::choose(
            g,
            self.pending_interaction.as_ref(),
            !self.mana_undo.is_empty(),
            req,
        ) {
            Ok(out) => AiChooseResponseDto {
                ok: true,
                choice: Some(out.choice),
                should_concede: out.should_concede,
                nodes_evaluated: out.nodes_evaluated,
                error: None,
            },
            Err(e) => AiChooseResponseDto {
                ok: false,
                choice: None,
                should_concede: false,
                nodes_evaluated: 0,
                error: Some(e),
            },
        }
    }

    /// Submit a `PlayerChoiceDto` and return ordered incremental `DuelEventDto[]`.
    pub fn act(&mut self, choice: PlayerChoiceDto) -> StepResultDto {
        let Some(g) = self.game.as_ref() else {
            return self.err_result("GAME_OVER", "No active duel session");
        };
        if g.game_over.is_some() {
            return self.err_result("GAME_OVER", "Duel has already ended");
        }

        if matches!(choice, PlayerChoiceDto::Concede) {
            return self.submit_engine(PlayerId(0), Action::Concede);
        }

        // Only the bridge's unsubmitted choices are cancellable. Resolution
        // prompts may look identical, but the game has already advanced.
        if matches!(choice, PlayerChoiceDto::CancelInteraction) {
            if self.pending_interaction.is_none() || g.pending().player() != Some(PlayerId(0)) {
                return self.err_result("WRONG_DECISION_KIND", "No pending play to cancel");
            }
            self.pending_interaction = None;
            return self.ok_no_events();
        }
        if matches!(choice, PlayerChoiceDto::UndoMana) {
            if self.pending_interaction.is_none() && matches!(g.pending(), Decision::Priority { player: PlayerId(0) }) {
                if let Some(cp) = self.mana_undo.pop_back() {
                    self.restore_checkpoint(cp);
                    return self.ok_no_events();
                }
            }
            return self.err_result("WRONG_DECISION_KIND", "No reversible mana tap");
        }

        if let PlayerChoiceDto::ChooseTargets { targets_by_requirement, confirmed_no_targets } = &choice {
            if targets_by_requirement.is_empty() || (!confirmed_no_targets && targets_by_requirement.iter().any(Vec::is_empty)) {
                return self.err_result("ILLEGAL_TARGET", "Choose a target or confirm skipping optional targets");
            }
        }

        // 1. Handle active multi-step pending interaction (modes / X / targets / mana color)
        if let Some(pi) = self.pending_interaction.clone() {
            return self.act_on_interaction(pi, choice);
        }

        // 2. Translate PlayerChoiceDto against current `mtg_engine::Decision`
        let pending = g.pending();
        let Some(who) = pending.player() else {
            return self.err_result("GAME_OVER", "Duel has already ended");
        };

        match (pending, choice) {
            (Decision::Priority { player }, PlayerChoiceDto::Priority { action_id }) => {
                self.act_priority(player, &action_id)
            }
            (Decision::Mulligan { .. }, PlayerChoiceDto::Mulligan { keep, bottom_card_ids }) => {
                let bottom = bottom_card_ids
                    .unwrap_or_default()
                    .iter()
                    .filter_map(|s| parse_obj_id(s))
                    .collect();
                self.submit_engine(who, Action::Mulligan { keep, bottom })
            }
            (Decision::DeclareAttackers { .. }, PlayerChoiceDto::DeclareAttackers { attackers }) => {
                let mut pairs = Vec::with_capacity(attackers.len());
                for a in attackers {
                    let Some(oid) = parse_obj_id(&a.attacker_id) else {
                        return self.err_result("INVALID_CHOICE", "Invalid attackerId");
                    };
                    pairs.push((oid, Target::Player(a.defending_seat.to_player_id())));
                }
                self.submit_engine(who, Action::DeclareAttackers { attackers: pairs })
            }
            (Decision::DeclareBlockers { .. }, PlayerChoiceDto::DeclareBlockers { blockers }) => {
                let mut pairs = Vec::with_capacity(blockers.len());
                for b in blockers {
                    let (Some(bid), Some(aid)) = (parse_obj_id(&b.blocker_id), parse_obj_id(&b.attacker_id)) else {
                        return self.err_result("INVALID_CHOICE", "Invalid blocker/attacker ID");
                    };
                    pairs.push((bid, aid));
                }
                self.submit_engine(who, Action::DeclareBlockers { blocks: pairs })
            }
            (Decision::Allocate { spec, .. }, PlayerChoiceDto::DivideEffect { assignments }) if spec.colors.is_empty() => {
                let mut amounts = vec![None; spec.targets.len()];
                for assignment in assignments {
                    let Some(idx) = spec.targets.iter().position(|&t| target_to_str(t) == assignment.target_id) else {
                        return self.err_result("ILLEGAL_TARGET", "Choose only the announced targets");
                    };
                    if amounts[idx].replace(assignment.amount).is_some()
                        || !(spec.min_each..=spec.total).contains(&assignment.amount) {
                        return self.err_result("INVALID_CHOICE", "Give each target a legal amount once");
                    }
                }
                let amounts: Vec<_> = amounts.into_iter().flatten().collect();
                if amounts.len() != spec.targets.len() || amounts.iter().map(|&v| i64::from(v)).sum::<i64>() != i64::from(spec.total) {
                    return self.err_result("INVALID_CHOICE", "Divide the full amount among all targets");
                }
                self.submit_engine(who, Action::Allocate { amounts })
            }
            (Decision::Allocate { spec, purpose: mtg_engine::decision::Purpose::CombatDamage, .. }, PlayerChoiceDto::AssignCombatDamage { assignments }) => {
                let mut amounts = vec![0i32; spec.len()];
                for a in assignments {
                    if let Some(tgt) = parse_target(&a.target_id) {
                        if let Some(idx) = spec.targets.iter().position(|t| *t == tgt) {
                            amounts[idx] = a.amount;
                        }
                    }
                }
                self.submit_engine(who, Action::Allocate { amounts })
            }
            (Decision::Allocate { spec, .. }, PlayerChoiceDto::ChooseColor { color }) if !spec.colors.is_empty() => {
                let target_c = color.to_engine();
                let mut amounts = vec![0i32; spec.colors.len()];
                if let Some(idx) = spec.colors.iter().position(|c| *c == target_c) {
                    amounts[idx] = spec.total;
                } else if !amounts.is_empty() {
                    amounts[0] = spec.total;
                }
                self.submit_engine(who, Action::Allocate { amounts })
            }
            (Decision::PickTargets { .. }, PlayerChoiceDto::ChooseTargets { targets_by_requirement, .. }) => {
                let [slot] = targets_by_requirement.as_slice() else {
                    return self.err_result("ILLEGAL_TARGET", "Choose one set of targets");
                };
                let Some(targets) = slot.iter().map(|s| parse_target(s)).collect::<Option<Vec<_>>>() else {
                    return self.err_result("ILLEGAL_TARGET", "Invalid target");
                };
                self.submit_engine(who, Action::PickTargets { targets })
            }
            (Decision::PickCards { .. }, PlayerChoiceDto::ChooseCards { card_ids }) => {
                let Some(cards) = card_ids.iter().map(|s| parse_obj_id(s)).collect::<Option<Vec<_>>>() else {
                    return self.err_result("INVALID_CHOICE", "Invalid card identifier");
                };
                self.submit_engine(who, Action::PickCards { cards })
            }
            (Decision::Arrange { cards, piles, .. }, PlayerChoiceDto::ChooseCards { card_ids }) => {
                let top: Vec<ObjectId> = card_ids.iter().filter_map(|s| parse_obj_id(s)).collect();
                let rest: Vec<ObjectId> = cards.into_iter().filter(|c| !top.contains(c)).collect();
                let mut arranged = vec![Vec::new(); piles.len()];
                if !arranged.is_empty() {
                    arranged[0] = top;
                }
                if arranged.len() >= 2 {
                    arranged[1] = rest;
                } else if !arranged.is_empty() {
                    arranged[0].extend(rest);
                }
                self.submit_engine(who, Action::Arrange { piles: arranged })
            }
            (Decision::PickOptions { .. }, PlayerChoiceDto::YesNo { answer }) => {
                self.submit_engine(who, Action::yes(answer))
            }
            (Decision::PickOptions { options, .. }, PlayerChoiceDto::ChooseColor { color }) => {
                let target_c = color.to_engine();
                let idx = options
                    .iter()
                    .position(|o| matches!(o, mtg_engine::decision::Opt::Color(c) if *c == target_c))
                    .unwrap_or(0);
                self.submit_engine(who, Action::PickOptions { picks: vec![idx] })
            }
            (Decision::PickOptions { .. }, PlayerChoiceDto::ChooseMode { mode_indices }) => {
                self.submit_engine(who, Action::PickOptions { picks: mode_indices })
            }
            (Decision::PickNumber { .. }, PlayerChoiceDto::ChooseXValue { x }) => {
                self.submit_engine(who, Action::PickNumber { n: x as i32 })
            }
            (Decision::NameCard { .. }, PlayerChoiceDto::ChooseMode { mode_indices }) => {
                let names = ["Lightning Bolt", "Swords to Plowshares", "Counterspell", "Dark Ritual"];
                let name = names
                    .get(mode_indices.first().copied().unwrap_or(0))
                    .copied()
                    .unwrap_or("Lightning Bolt")
                    .to_string();
                self.submit_engine(who, Action::NameCard { name })
            }
            (_, _) => self.err_result("WRONG_DECISION_KIND", "Choice kind does not match current decision"),
        }
    }

    fn act_priority(&mut self, player: PlayerId, action_id: &str) -> StepResultDto {
        if action_id == "pass" {
            let mut res = self.submit_engine(player, Action::Pass);
            if res.ok {
                self.event_seq += 1;
                res.events.insert(
                    0,
                    DuelEventDto::PriorityPassed {
                        seq: self.event_seq,
                        seat: SeatId::from_player_id(player),
                    },
                );
            }
            return res;
        }

        let parts: Vec<&str> = action_id.split(':').collect();
        match parts.as_slice() {
            ["land", id_s] => {
                let Some(card) = id_s.parse::<u32>().ok().map(ObjectId) else {
                    return self.err_result("INVALID_CHOICE", "Invalid land card id");
                };
                self.submit_engine(player, Action::PlayLand { card, back: false })
            }
            ["land", id_s, "back"] => {
                let Some(card) = id_s.parse::<u32>().ok().map(ObjectId) else {
                    return self.err_result("INVALID_CHOICE", "Invalid land card id");
                };
                self.submit_engine(player, Action::PlayLand { card, back: true })
            }
            ["mana", src_s, idx_s, col_s] => {
                let (Some(source), Some(index), Some(col)) = (
                    src_s.parse::<u32>().ok().map(ObjectId),
                    idx_s.parse::<usize>().ok(),
                    ManaColorDto::from_str(col_s),
                ) else {
                    return self.err_result("INVALID_CHOICE", "Invalid mana action id");
                };
                let engine_color = {
                    let g = self.game.as_ref().unwrap();
                    let fixed = g.mana_abilities_of(source).get(index).is_some_and(|ma| {
                        matches!(
                            ma.produce,
                            mtg_engine::card::ManaProduce::Color(_)
                                | mtg_engine::card::ManaProduce::Colorless
                        )
                    });
                    if fixed { None } else { Some(col.to_engine()) }
                };
                self.submit_engine(
                    player,
                    Action::ActivateMana {
                        source,
                        index,
                        color: engine_color,
                    },
                )
            }
            ["mana", src_s, idx_s] => {
                let (Some(source), Some(index)) = (
                    src_s.parse::<u32>().ok().map(ObjectId),
                    idx_s.parse::<usize>().ok(),
                ) else {
                    return self.err_result("INVALID_CHOICE", "Invalid mana action id");
                };
                let g = self.game.as_ref().unwrap();
                let raw = g.legal_actions(player);
                let matching: Vec<&Action> = raw
                    .iter()
                    .filter(|a| matches!(a, Action::ActivateMana { source: s, index: i, .. } if *s == source && *i == index))
                    .collect();
                if matching.is_empty() {
                    return self.err_result("INVALID_CHOICE", "Mana ability is not currently legal");
                }
                if matching.len() == 1 {
                    return self.submit_engine(player, matching[0].clone());
                }
                let colors: Vec<ManaColorDto> = matching
                    .iter()
                    .filter_map(|a| match a {
                        Action::ActivateMana { color: Some(c), .. } => Some(ManaColorDto::from_engine(*c)),
                        _ => None,
                    })
                    .collect();
                if colors.len() <= 1 {
                    return self.submit_engine(player, matching[0].clone());
                }
                self.pending_interaction = Some(PendingInteraction::ManaColor {
                    seat: SeatId::from_player_id(player),
                    source: source.0,
                    ability_index: index,
                    colors,
                });
                self.ok_no_events()
            }
            ["cast", card_s] => {
                let Some(card) = card_s.parse::<u32>().ok().map(ObjectId) else {
                    return self.err_result("INVALID_CHOICE", "Invalid cast card id");
                };
                let g = self.game.as_ref().unwrap();
                let mut candidates = cast_candidates(g, player, card);
                if candidates.is_empty() {
                    return self.err_result("INSUFFICIENT_MANA", "Card cannot currently be cast");
                }
                if let Some(stage) = next_interaction_stage(g, player, &mut candidates) {
                    self.pending_interaction = Some(PendingInteraction::Cast {
                        seat: SeatId::from_player_id(player),
                        card: card.0,
                        candidates,
                        stage,
                    });
                    self.ok_no_events()
                } else {
                    self.submit_engine(player, candidates[0].clone())
                }
            }
            ["act", src_s, idx_s] => {
                let (Some(source), Some(index)) = (
                    src_s.parse::<u32>().ok().map(ObjectId),
                    idx_s.parse::<usize>().ok(),
                ) else {
                    return self.err_result("INVALID_CHOICE", "Invalid activate action id");
                };
                let g = self.game.as_ref().unwrap();
                let mut candidates: Vec<Action> = g
                    .legal_actions_of_card(player, source)
                    .into_iter()
                    .filter(|a| matches!(a, Action::Activate { source: s, index: i, .. } if *s == source && *i == index))
                    .collect();
                if candidates.is_empty() {
                    return self.err_result("INVALID_CHOICE", "Ability cannot currently be activated");
                }
                if let Some(stage) = next_interaction_stage(g, player, &mut candidates) {
                    self.pending_interaction = Some(PendingInteraction::Activate {
                        seat: SeatId::from_player_id(player),
                        source: source.0,
                        ability_index: index,
                        candidates,
                        stage,
                    });
                    self.ok_no_events()
                } else {
                    self.submit_engine(player, candidates[0].clone())
                }
            }
            _ => self.err_result("INVALID_CHOICE", &format!("Unknown actionId: {action_id}")),
        }
    }

    fn act_on_interaction(&mut self, pi: PendingInteraction, choice: PlayerChoiceDto) -> StepResultDto {
        match (pi, choice) {
            (
                PendingInteraction::ManaColor { seat, source, ability_index, .. },
                PlayerChoiceDto::ChooseColor { color },
            ) => {
                self.submit_engine(
                    seat.to_player_id(),
                    Action::ActivateMana {
                        source: ObjectId(source),
                        index: ability_index,
                        color: Some(color.to_engine()),
                    },
                )
            }
            (
                PendingInteraction::Cast { seat, card, candidates, stage },
                choice,
            ) => self.advance_candidates(seat, candidates, stage, choice, |cands, next_stage| {
                PendingInteraction::Cast {
                    seat,
                    card,
                    candidates: cands,
                    stage: next_stage,
                }
            }),
            (
                PendingInteraction::Activate { seat, source, ability_index, candidates, stage },
                choice,
            ) => self.advance_candidates(seat, candidates, stage, choice, |cands, next_stage| {
                PendingInteraction::Activate {
                    seat,
                    source,
                    ability_index,
                    candidates: cands,
                    stage: next_stage,
                }
            }),
            _ => self.err_result("WRONG_DECISION_KIND", "Choice kind does not match pending cast/mana prompt"),
        }
    }

    fn advance_candidates<F>(
        &mut self,
        seat: SeatId,
        candidates: Vec<Action>,
        stage: InteractionStage,
        choice: PlayerChoiceDto,
        rebuild: F,
    ) -> StepResultDto
    where
        F: FnOnce(Vec<Action>, InteractionStage) -> PendingInteraction,
    {
        let mut filtered: Vec<Action> = match (stage, choice) {
            (InteractionStage::ChooseSacrifice, PlayerChoiceDto::ChooseCards { card_ids }) => {
                let [id] = card_ids.as_slice() else {
                    return self.err_result("INVALID_CHOICE", "Choose one permanent to sacrifice");
                };
                let Some(selected) = parse_obj_id(id) else {
                    return self.err_result("INVALID_CHOICE", "Invalid permanent");
                };
                let Some(action) = candidates.into_iter().find(|a| matches!(a,
                    Action::Cast { choices, .. } | Action::Activate { choices, .. }
                        if choices.sacrifice == [selected])) else {
                    return self.err_result("INVALID_CHOICE", "That permanent cannot be sacrificed");
                };
                return self.submit_engine(seat.to_player_id(), action);
            }
            (InteractionStage::ChooseMode, PlayerChoiceDto::ChooseMode { mode_indices }) => {
                candidates
                    .into_iter()
                    .filter(|a| match a {
                        Action::Cast { choices, .. } | Action::Activate { choices, .. } => {
                            choices.modes == mode_indices
                        }
                        _ => false,
                    })
                    .collect()
            }
            (InteractionStage::ChooseX, PlayerChoiceDto::ChooseXValue { x }) => candidates
                .into_iter()
                .filter(|a| match a {
                    Action::Cast { choices, .. } | Action::Activate { choices, .. } => choices.x == x,
                    _ => false,
                })
                .collect(),
            (InteractionStage::ChooseTargets, PlayerChoiceDto::ChooseTargets { targets_by_requirement, .. }) => {
                let Some(parsed) = targets_by_requirement
                    .iter()
                    .map(|slot| slot.iter().map(|s| parse_target(s)).collect::<Option<Vec<Target>>>())
                    .collect::<Option<Vec<_>>>()
                else {
                    return self.err_result("ILLEGAL_TARGET", "Invalid target");
                };
                let g = self.game.as_ref().unwrap();
                if let Some(Action::Cast { card, choices }) = candidates.first() {
                    if g.obj(*card).def.name == "Fireball" {
                        let [set] = parsed.as_slice() else {
                            return self.err_result("ILLEGAL_TARGET", "Choose one set of targets");
                        };
                        if set.iter().enumerate().any(|(i, t)| set[..i].contains(t)
                            || !candidates.iter().any(|a| matches!(a, Action::Cast { choices, .. }
                                if choices.targets.first().is_some_and(|slot| slot.as_slice() == [*t])))) {
                            return self.err_result("ILLEGAL_TARGET", "Choose distinct legal targets");
                        }
                        let cast = Action::Cast {
                            card: *card,
                            choices: mtg_engine::Choices { targets: parsed, ..choices.clone() },
                        };
                        if g.check_action(seat.to_player_id(), &cast).is_err() {
                            return self.err_result("INSUFFICIENT_MANA", "Choose fewer targets or a lower X");
                        }
                        return self.submit_engine(seat.to_player_id(), cast);
                    }
                }
                // Keep exact, ordered matches first. A multi-target slot
                // may enumerate a combination only once.
                let mut combination = None;
                let mut exact = None;
                for action in candidates {
                    let targets = match &action {
                        Action::Cast { choices, .. } | Action::Activate { choices, .. } => &choices.targets,
                        _ => continue,
                    };
                    if *targets == parsed {
                        exact = Some(action);
                        break;
                    }
                    if combination.is_none() && targets.len() == parsed.len()
                        && targets.iter().zip(&parsed).all(|(a, b)| {
                            if a.len() != b.len() { return false; }
                            let (mut left, mut right) = (a.clone(), b.clone());
                            left.sort();
                            right.sort();
                            left == right
                        })
                    {
                        combination = Some(action);
                    }
                }
                exact.or(combination).into_iter().collect()
            }
            _ => {
                return self.err_result(
                    "WRONG_DECISION_KIND",
                    "Choice kind does not match cast/activate stage",
                );
            }
        };

        if filtered.is_empty() {
            return self.err_result("ILLEGAL_TARGET", "Selected mode/X/targets is not legal");
        }

        let g = self.game.as_ref().unwrap();
        let next = if stage == InteractionStage::ChooseTargets {
            sacrifice_stage(g, seat.to_player_id(), &mut filtered)
        } else {
            next_interaction_stage(g, seat.to_player_id(), &mut filtered)
        };
        if let Some(next_stage) = next {
            self.pending_interaction = Some(rebuild(filtered, next_stage));
            self.ok_no_events()
        } else {
            self.submit_engine(seat.to_player_id(), filtered[0].clone())
        }
    }

    fn submit_engine(&mut self, player: PlayerId, action: Action) -> StepResultDto {
        let arzakon = self.arzakon_mode();
        let rules = self.rules();
        let Some(g) = self.game.as_mut() else {
            return self.err_result("GAME_OVER", "No active duel session");
        };
        let mana_tap = if player == PlayerId(0) && matches!(action, Action::ActivateMana { .. }) {
            Some(CheckpointState {
                game: g.clone(),
                history_len: self.history.len(),
                pending_interaction: None,
                event_seq: self.event_seq,
                opponent_life_lost: self.opponent_life_lost,
            })
        } else {
            None
        };
        g.automatic_steps = Some(Vec::new());
        let result = g.submit(player, action.clone());
        let frames = g.automatic_steps.take();
        match result {
            Ok(raw_events) => {
                // Check raw events before masking. Even an unreported reveal,
                // shuffle, trigger or additional cost closes the undo window.
                if let Some(cp) = mana_tap.filter(|_| {
                    matches!(g.pending(), Decision::Priority { player: PlayerId(0) })
                        && raw_events.iter().any(|e| matches!(e, Event::Tapped { .. }))
                        && raw_events.iter().all(|e| matches!(e,
                            Event::Tapped { .. } | Event::TapBatch { untap: false, .. }
                            | Event::TappedForMana { .. } | Event::ManaAdded { .. }
                            | Event::ManaAbilityResolved { .. } | Event::AbilityActivated { .. }
                        ))
                }) {
                    if self.mana_undo.len() >= MAX_CHECKPOINTS {
                        self.mana_undo.pop_front();
                    }
                    self.mana_undo.push_back(cp);
                } else {
                    self.mana_undo.clear();
                }
                self.pending_interaction = None;
                self.history.push((player, action));
                let events = map_events(
                    g,
                    &raw_events,
                    &mut self.event_seq,
                    &mut self.opponent_life_lost,
                    arzakon,
                );
                let automatic_steps = step_views(frames, &rules, self.event_seq);
                let next_decision = build_decision(g, None, !self.mana_undo.is_empty());
                let outcome = build_outcome(g, arzakon, self.opponent_life_lost);
                StepResultDto {
                    ok: true,
                    error: None,
                    events,
                    automatic_steps,
                    next_decision,
                    outcome,
                }
            }
            Err(e) => {
                let (code, message) = translate_engine_error(&e);
                StepResultDto {
                    ok: false,
                    error: Some(StepErrorDto { code, message }),
                    events: vec![],
                    automatic_steps: vec![],
                    next_decision: self.decision(),
                    outcome: self
                        .game
                        .as_ref()
                        .and_then(|g| build_outcome(g, arzakon, self.opponent_life_lost)),
                }
            }
        }
    }

    fn ok_no_events(&self) -> StepResultDto {
        let arzakon = self.arzakon_mode();
        StepResultDto {
            ok: true,
            error: None,
            events: vec![],
            automatic_steps: vec![],
            next_decision: self.decision(),
            outcome: self
                .game
                .as_ref()
                .and_then(|g| build_outcome(g, arzakon, self.opponent_life_lost)),
        }
    }

    fn err_result(&self, code: &str, msg: &str) -> StepResultDto {
        StepResultDto {
            ok: false,
            error: Some(StepErrorDto {
                code: code.to_string(),
                message: sanitize_english_error(msg),
            }),
            events: vec![],
            automatic_steps: vec![],
            next_decision: self.decision(),
            outcome: None,
        }
    }
}

fn step_views(frames: Option<Vec<Game>>, rules: &DuelRulesConfigDto, seq: u64) -> Vec<ObservableDuelViewDto> {
    frames.unwrap_or_default().iter()
        .map(|frame| build_view(frame, SeatId::Player, rules, None, seq))
        .collect()
}

fn contains_cjk(s: &str) -> bool {
    s.chars().any(|c| {
        matches!(
            c as u32,
            0x3000..=0x303F | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF
        )
    })
}

fn first_number_in(s: &str) -> Option<u32> {
    s.split(|c: char| !c.is_ascii_digit())
        .find(|tok| !tok.is_empty())
        .and_then(|tok| tok.parse::<u32>().ok())
}

fn sanitize_english_error(raw: &str) -> String {
    if !contains_cjk(raw) {
        return raw.to_string();
    }
    if raw.contains("暂不支持") || raw.contains("找不到") {
        let card = raw.split('：').next().unwrap_or("Card").trim();
        if !card.is_empty() && !contains_cjk(card) {
            return format!("{card}: card script could not be loaded.");
        }
        return "Card script could not be loaded.".to_string();
    }
    "That action is not legal in the current game state.".to_string()
}

/// Translate `mtg_engine::EngineError` into a canonical `DuelPort` error code + crisp English message.
fn translate_engine_error(err: &mtg_engine::EngineError) -> (String, String) {
    match err {
        mtg_engine::EngineError::NotYourDecision => (
            "INVALID_CHOICE".to_string(),
            "It is not your priority or decision window.".to_string(),
        ),
        mtg_engine::EngineError::GameOver => (
            "GAME_OVER".to_string(),
            "The duel has already ended.".to_string(),
        ),
        mtg_engine::EngineError::Illegal(why) => {
            if why.contains("留手时要从起手里放") || why.contains("牌库底") {
                if let Some(n) = first_number_in(why) {
                    return (
                        "INVALID_CHOICE".to_string(),
                        format!(
                            "Invalid mulligan: choose {n} distinct card{} from your hand to put on the bottom of your library when keeping.",
                            if n == 1 { "" } else { "s" }
                        ),
                    );
                }
                return (
                    "INVALID_CHOICE".to_string(),
                    "Invalid mulligan: choose the required cards from your hand to put on the bottom of your library.".to_string(),
                );
            }
            if why.contains("法术力") {
                return (
                    "INSUFFICIENT_MANA".to_string(),
                    "Not enough mana available to pay this cost.".to_string(),
                );
            }
            if why.contains("费用") {
                return (
                    "INSUFFICIENT_MANA".to_string(),
                    "Cannot pay the required casting or activation cost.".to_string(),
                );
            }
            if why.contains("目标") {
                return (
                    "ILLEGAL_TARGET".to_string(),
                    "Selected target is not legal for this spell or ability.".to_string(),
                );
            }
            if why.contains("下这块地") {
                return (
                    "INVALID_CHOICE".to_string(),
                    "You cannot play a land right now.".to_string(),
                );
            }
            if why.contains("践踏") {
                return (
                    "INVALID_CHOICE".to_string(),
                    "Trample requires assigning lethal damage to every blocker before excess damage to the defending player.".to_string(),
                );
            }
            if why.contains("全部分完") || why.contains("至少分") {
                return (
                    "INVALID_CHOICE".to_string(),
                    "You must assign all combat damage among legal targets.".to_string(),
                );
            }
            if why.contains("张不同的牌") {
                return (
                    "INVALID_CHOICE".to_string(),
                    "Select the required number of distinct cards.".to_string(),
                );
            }
            if why.contains("不同的选项") {
                return (
                    "INVALID_CHOICE".to_string(),
                    "Select the required number of valid options.".to_string(),
                );
            }
            if why.contains("之间的数") {
                return (
                    "INVALID_CHOICE".to_string(),
                    "Choose a number within the allowed range.".to_string(),
                );
            }
            if why.contains("进攻") {
                return (
                    "INVALID_CHOICE".to_string(),
                    "One or more chosen creatures cannot legally attack.".to_string(),
                );
            }
            if why.contains("阻挡") {
                return (
                    "INVALID_CHOICE".to_string(),
                    "One or more chosen blockers cannot legally block that attacker.".to_string(),
                );
            }
            if why.contains("现在要回答") {
                return (
                    "WRONG_DECISION_KIND".to_string(),
                    "That choice does not match the current pending decision.".to_string(),
                );
            }
            if why.contains("循环") {
                return (
                    "INVALID_CHOICE".to_string(),
                    "Action loop limit reached for this step.".to_string(),
                );
            }
            if !contains_cjk(why) {
                return ("INVALID_CHOICE".to_string(), why.clone());
            }
            (
                "INVALID_CHOICE".to_string(),
                "That action is not legal right now.".to_string(),
            )
        }
    }
}
