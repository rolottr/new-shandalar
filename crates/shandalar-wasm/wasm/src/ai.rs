//! Native Rust Tactical AI inside WASM (`sa_ai_choose`) powered by `SA-engine`'s ~4.84 µs `Game::clone()`.
//!
//! Covers:
//! - Forced/trivial fast-path.
//! - Classic 1997 Combat Math Solver (Flying, First Strike, Trample, Protection, Landwalk,
//!   Regeneration, Firebreathing/mana-sink pumps, Pingers/Tappers like Prodigal Sorcerer /
//!   Royal Assassin / Icy Manipulator, Damage Prevention like Circles of Protection / Samite
//!   Healer / Fog, and Crackback risk).
//! - 1-ply / selective 2-ply lookahead + macro targeting for X-spells (Fireball, Drain Life,
//!   Braingeyser, Mind Twist), Channel, Demonic Tutor, Fork, Clone, Pestilence, Balance.
//! - 4 deterministic node-budgeted presets: `reckless`, `midrange`, `control`, `guildlord`
//!   (plus `random` and dead-on-board concede detection).

use std::collections::BTreeMap;

use mtg_engine::card::{CardType, Keyword};
use mtg_engine::decision::{Action, Decision};
use mtg_engine::mana::Color;
use mtg_engine::{Game, ObjectId, PlayerId, Step, Target};

use crate::bridge::*;
use crate::protocol::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TacticalTier {
    Random,
    Reckless,
    Midrange,
    Control,
    Guildlord,
}

impl TacticalTier {
    pub fn from_input(p: AiPresetInput) -> Self {
        match p {
            AiPresetInput::Random => Self::Random,
            AiPresetInput::Reckless | AiPresetInput::Apprentice => Self::Reckless,
            AiPresetInput::Midrange | AiPresetInput::Magician => Self::Midrange,
            AiPresetInput::Control | AiPresetInput::Sorcerer => Self::Control,
            AiPresetInput::Guildlord | AiPresetInput::Wizard | AiPresetInput::Arzakon => Self::Guildlord,
        }
    }

    fn effective_budget(self, requested: u32) -> u32 {
        let cap = match self {
            Self::Random => 1,
            Self::Reckless => 48,
            Self::Midrange => 128,
            Self::Control => 240,
            Self::Guildlord => 420,
        };
        requested.max(1).min(cap)
    }

    fn use_two_ply(self) -> bool {
        matches!(self, Self::Control | Self::Guildlord)
    }
}

/// Deterministic xorshift64* PRNG for tie-breaking and `random` preset.
struct DetRng(u64);

impl DetRng {
    fn new(seed: u64) -> Self {
        Self(seed.max(0x9e3779b97f4a7c15))
    }

    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545F4914F6CDD1D)
    }

    fn pick_index(&mut self, len: usize) -> usize {
        if len <= 1 {
            0
        } else {
            (self.next() as usize) % len
        }
    }
}

pub struct AiOutput {
    pub choice: PlayerChoiceDto,
    pub should_concede: bool,
    pub nodes_evaluated: u32,
}

/// Main entry point: compute a deterministic legal `PlayerChoiceDto` for the current decision.
pub fn choose(
    g: &Game,
    pending_interaction: Option<&PendingInteraction>,
    can_undo_mana: bool,
    req: &AiChooseRequestDto,
) -> Result<AiOutput, String> {
    let tier = TacticalTier::from_input(req.preset);
    let budget = tier.effective_budget(req.budget_nodes);
    let mut rng = DetRng::new(
        req.seed
            .unwrap_or_else(|| (g.turn as u64).wrapping_mul(0x517cc1b727220a95) ^ (g.objects.len() as u64) ^ 0xA5A5_5A5A),
    );

    let decision = build_decision(g, pending_interaction, can_undo_mana)
        .ok_or_else(|| "No pending decision (game over)".to_string())?;

    let mut nodes: u32 = 0;

    // Handle active multi-step pending interaction (modes / X / targets / mana color)
    if let Some(pi) = pending_interaction {
        let choice = choose_for_interaction(g, pi, tier, budget, &mut nodes, &mut rng);
        return Ok(AiOutput {
            choice,
            should_concede: false,
            nodes_evaluated: nodes.max(1),
        });
    }

    let me = g.pending().player().unwrap_or(PlayerId(1));
    // Recheck the actual cost and remaining life for each payment (e.g. both
    // Sylvan Library cards). The optional draw is a separate yes/no decision.
    if let (DuelDecisionDto::YesNo { sylvan_payment, .. }, Some(cost)) = (&decision, pending_life_payment(g)) {
        let reserve = if sylvan_payment.is_some() { sylvan_reserve(g, me) } else { 1 };
        if (g.player(me).life as i64) - (cost as i64) < reserve as i64 {
            return Ok(AiOutput {
                choice: PlayerChoiceDto::YesNo { answer: false },
                should_concede: false,
                nodes_evaluated: 1,
            });
        }
    }
    let concede = check_dead_on_board(g, me, tier);

    // Random preset fast-path
    if tier == TacticalTier::Random {
        let choice = legalize_attack(g, choose_random(&decision, &mut rng));
        return Ok(AiOutput {
            choice,
            should_concede: false,
            nodes_evaluated: 1,
        });
    }

    let choice = match &decision {
        DuelDecisionDto::Mulligan { seat, mulligan_count, hand } => {
            choose_mulligan(g, *seat, *mulligan_count, hand)
        }
        DuelDecisionDto::Priority { seat, legal_actions, .. } => {
            choose_priority(g, *seat, legal_actions, tier, budget, &mut nodes, &mut rng)
        }
        DuelDecisionDto::DeclareAttackers { seat, legal_attacker_ids, defending_seats } => {
            choose_attackers(g, *seat, legal_attacker_ids, defending_seats, tier, &mut nodes)
        }
        DuelDecisionDto::DeclareBlockers { seat, attacking_creature_ids, legal_blockers_by_attacker, .. } => {
            choose_blockers(g, *seat, attacking_creature_ids, legal_blockers_by_attacker, tier, &mut nodes)
        }
        DuelDecisionDto::DivideEffect { suggested, .. } => PlayerChoiceDto::DivideEffect {
            assignments: suggested.clone(),
        },
        DuelDecisionDto::AssignCombatDamage { attacker_id, total_damage, has_trample, blocker_ids, defender_seat, .. } => {
            choose_combat_damage(g, attacker_id, *total_damage, *has_trample, blocker_ids, *defender_seat)
        }
        DuelDecisionDto::ChooseTargets { seat, source_id, source_name, requirements, .. } => {
            choose_targets_heuristic(g, *seat, source_id, source_name, requirements)
        }
        DuelDecisionDto::ChooseMode { seat, source_name, min_modes, modes, .. } => {
            choose_mode_heuristic(g, *seat, source_name, *min_modes, modes)
        }
        DuelDecisionDto::ChooseXValue { seat, source_name, min_x, max_x, .. } => {
            choose_x_heuristic(g, *seat, source_name, *min_x, *max_x)
        }
        DuelDecisionDto::ChooseCards { band_groups: Some(groups), .. } => {
            // Prefer a large band with valuable partners. Keep ties in attack order.
            let score = |group: &BandGroupDto| {
                let value: u32 = group.partners.iter().filter_map(|s| parse_obj_id(s))
                    .map(|id| g.obj(id).def.mana_cost.mana_value() as u32).sum();
                (group.partners.len(), value)
            };
            let best = groups.iter().rev().max_by_key(|group| score(group))
                .ok_or("Missing band partners")?;
            PlayerChoiceDto::ChooseCards { card_ids: best.partners.clone() }
        }
        DuelDecisionDto::ChooseCards { seat, prompt, zone, min_cards, max_cards, legal_card_ids, .. } => {
            choose_cards_heuristic(g, *seat, prompt, *zone, *min_cards, *max_cards, legal_card_ids)
        }
        DuelDecisionDto::ChooseColor { seat, legal_colors, .. } => {
            choose_color_heuristic(g, *seat, legal_colors)
        }
        DuelDecisionDto::YesNo { seat, source_id, prompt, .. } => {
            choose_yes_no_heuristic(g, *seat, source_id.as_deref(), prompt)
        }
        DuelDecisionDto::ChooseManaPayment { available_pool, .. } => {
            PlayerChoiceDto::ChooseManaPayment { payment: *available_pool }
        }
    };

    Ok(AiOutput {
        choice: legalize_attack(g, choice),
        should_concede: concede,
        nodes_evaluated: nodes.max(1),
    })
}

// A tactical preference for holding back cannot override a compulsory attack.
fn legalize_attack(g: &Game, choice: PlayerChoiceDto) -> PlayerChoiceDto {
    let PlayerChoiceDto::DeclareAttackers { ref attackers } = choice else { return choice };
    let Decision::DeclareAttackers { candidates, defenders, .. } = g.pending() else { return choice };
    let wanted: Vec<_> = attackers.iter().filter_map(|a| {
        Some((parse_obj_id(&a.attacker_id)?, Target::Player(a.defending_seat.to_player_id())))
    }).collect();
    let attackers = g.legal_attack(&candidates, &defenders, &wanted).into_iter().filter_map(|(id, target)| {
        let Target::Player(p) = target else { return None };
        Some(AttackerDeclarationDto { attacker_id: obj_id_str(id), defending_seat: SeatId::from_player_id(p) })
    }).collect();
    PlayerChoiceDto::DeclareAttackers { attackers }
}

// ---------------------------------------------------------------------------
// 1. Classic 1997 Combat Profile & Board Evaluator
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
#[allow(dead_code)]
struct CreatureProfile {
    id: ObjectId,
    name: String,
    power: i32,
    toughness: i32,
    damage: i32,
    tapped: bool,
    sick: bool,
    flying: bool,
    reach: bool,
    first_strike: bool,
    double_strike: bool,
    trample: bool,
    deathtouch: bool,
    vigilance: bool,
    defender: bool,
    evasion_unblockable: bool,
    can_regen: bool,
    max_pump_power: i32,
    is_pinger: bool,
    is_tapper_or_assassin: bool,
    is_mana_dork: bool,
    threat_value: i32,
}

fn build_creature_profile(g: &Game, id: ObjectId, defender: PlayerId, controller_open_mana: i32) -> CreatureProfile {
    let o = g.obj(id);
    let c = g.chars(id);
    let power = c.power.unwrap_or(0);
    let toughness = c.toughness.unwrap_or(1);
    let flying = c.has(&Keyword::Flying);
    let reach = c.has(&Keyword::Reach);
    let first_strike = c.has(&Keyword::FirstStrike);
    let double_strike = c.has(&Keyword::DoubleStrike);
    let trample = c.has(&Keyword::Trample);
    let deathtouch = c.has(&Keyword::Deathtouch);
    let vigilance = c.has(&Keyword::Vigilance);
    let defender_kw = c.has(&Keyword::Defender);
    let indestructible = c.has(&Keyword::Indestructible);

    // Check landwalk against defender's battlefield lands
    let has_active_landwalk = c.keywords.iter().any(|kw| match kw {
        Keyword::Landwalk(land_type) => g.permanents_of(defender).iter().any(|&p| {
            let pc = g.chars(p);
            pc.types.has(CardType::Land) && pc.types.has_subtype(land_type)
        }),
        _ => false,
    });

    // Detect regeneration shields or regeneration activated ability
    let name_lower = c.name.to_ascii_lowercase();
    let has_regen_ability = o.def.source.as_deref().is_some_and(|s| s.contains("AB$ Regenerate"))
        || g.battlefield.iter().any(|&a| g.obj(a).attached_to == Some(id)
            && g.obj(a).controller == o.controller && g.chars(a).name == "Regeneration");
    let can_regen = o.regen_shields > 0 || indestructible || (has_regen_ability && controller_open_mana >= 1);

    // Detect firebreathing / mana-sink pumps (Shivan Dragon, Sengir/Frozen Shade, Dragon Whelp, etc.)
    let has_pump = o.def.source.as_deref().is_some_and(|s| {
        s.contains("AB$ Pump") && s.contains("Defined$ Self") && s.contains("NumAtt$ +")
    });
    let max_pump_power = if has_pump && controller_open_mana > 0 {
        controller_open_mana.min(4)
    } else {
        0
    };

    // Detect classic 1997 pingers, assassins, tappers, and mana dorks
    let is_pinger = matches!(
        name_lower.as_str(),
        "prodigal sorcerer" | "pirate ship" | "dwarven catapult" | "orcish artillery" | "brothers of fire"
    ) || o.def.source.as_deref().is_some_and(|s| s.contains("AB$ DealDamage"));

    let is_tapper_or_assassin = matches!(
        name_lower.as_str(),
        "royal assassin" | "sorceress queen" | "elder druid" | "ali baba"
    );

    let is_mana_dork = !g.mana_abilities_of(id).is_empty();

    let mut value = power * 18 + toughness * 10;
    if flying { value += 16; }
    if first_strike { value += 12; }
    if double_strike { value += 26; }
    if trample { value += 10; }
    if deathtouch { value += 14; }
    if has_active_landwalk { value += 18; }
    if can_regen { value += 18; }
    if is_pinger { value += 28; }
    if is_tapper_or_assassin { value += 35; }
    if is_mana_dork { value += 20; }
    if c.keywords.iter().any(|k| matches!(k, Keyword::Protection(_) | Keyword::ProtectionFrom(..))) {
        value += 16;
    }

    CreatureProfile {
        id,
        name: c.name.clone(),
        power,
        toughness,
        damage: o.damage,
        tapped: o.tapped,
        sick: g.summoning_sick_for_abilities(id),
        flying,
        reach,
        first_strike,
        double_strike,
        trample,
        deathtouch,
        vigilance,
        defender: defender_kw,
        evasion_unblockable: has_active_landwalk,
        can_regen,
        max_pump_power,
        is_pinger,
        is_tapper_or_assassin,
        is_mana_dork,
        threat_value: value.max(8),
    }
}

fn estimate_open_mana(g: &Game, player: PlayerId) -> i32 {
    let pool = g.player(player).pool.total() as i32;
    let untapped: i32 = g
        .permanents_of(player)
        .iter()
        .filter(|&&id| {
            let o = g.obj(id);
            !o.tapped && !g.summoning_sick_for_abilities(id) && !g.mana_abilities_of(id).is_empty()
        })
        .count() as i32;
    pool + untapped
}

/// Detect opponent's active tactical threats (Royal Assassin, Icy Manipulator, Pingers, Circles of Protection, Samite Healer).
struct OppTacticalContext {
    has_royal_assassin: bool,
    pinger_damage: i32,
    prevention_amount: i32,
    cop_colors: Vec<Color>,
    has_icy: bool,
}

fn scan_opp_tactical_context(g: &Game, opp: PlayerId) -> OppTacticalContext {
    let mut ctx = OppTacticalContext {
        has_royal_assassin: false,
        pinger_damage: 0,
        prevention_amount: 0,
        cop_colors: vec![],
        has_icy: false,
    };
    let opp_open = estimate_open_mana(g, opp);
    for id in g.permanents_of(opp) {
        let o = g.obj(id);
        let name = g.chars(id).name.as_str();
        let ready = !o.tapped && !g.summoning_sick_for_abilities(id);
        match name {
            "Royal Assassin" if ready => ctx.has_royal_assassin = true,
            "Icy Manipulator" if ready && opp_open >= 1 => ctx.has_icy = true,
            "Prodigal Sorcerer" | "Pirate Ship" if ready => ctx.pinger_damage += 1,
            "Rod of Ruin" if !o.tapped && opp_open >= 3 => ctx.pinger_damage += 1,
            "Samite Healer" if ready => ctx.prevention_amount += 1,
            "Amulet of Kroog" if !o.tapped && opp_open >= 2 => ctx.prevention_amount += 1,
            "Circle of Protection: White" if opp_open >= 1 => ctx.cop_colors.push(Color::W),
            "Circle of Protection: Blue" if opp_open >= 1 => ctx.cop_colors.push(Color::U),
            "Circle of Protection: Black" if opp_open >= 1 => ctx.cop_colors.push(Color::B),
            "Circle of Protection: Red" if opp_open >= 1 => ctx.cop_colors.push(Color::R),
            "Circle of Protection: Green" if opp_open >= 1 => ctx.cop_colors.push(Color::G),
            _ => {}
        }
    }
    ctx
}

/// Static evaluation of `Game` from `me`'s perspective.
pub fn eval_state(g: &Game, me: PlayerId, tier: TacticalTier) -> i32 {
    if let Some(winners) = &g.game_over {
        return if winners.contains(&me) {
            if winners.len() == 1 { 100_000 } else { 0 }
        } else {
            -100_000
        };
    }

    let opp = if me.0 == 0 { PlayerId(1) } else { PlayerId(0) };
    let my_p = g.player(me);
    let opp_p = g.player(opp);

    if my_p.lost {
        return -100_000;
    }
    if opp_p.lost {
        return 100_000;
    }

    let mut score: i32 = 0;

    // 1. Life total curve (nonlinear danger zone near 0; scales cleanly for Arzakon 100-400 life)
    let (aggro_w, life_w, card_w, hold_mana_w) = match tier {
        TacticalTier::Reckless => (22, 10, 20, 0),
        TacticalTier::Midrange => (15, 14, 32, 4),
        TacticalTier::Control => (12, 18, 44, 12),
        TacticalTier::Guildlord => (16, 16, 38, 10),
        TacticalTier::Random => (10, 10, 10, 0),
    };

    // Scale life difference cleanly (cap extreme Arzakon life contribution while still rewarding every point of damage)
    let my_life_score = if my_p.life <= 5 {
        my_p.life * life_w * 3 - 80
    } else {
        my_p.life.min(40) * life_w + (my_p.life - 40).max(0) * 4
    };
    let opp_life_score = if opp_p.life <= 5 {
        opp_p.life * aggro_w * 3 - 90
    } else {
        opp_p.life.min(40) * aggro_w + (opp_p.life - 40).max(0) * 5
    };
    score += my_life_score - opp_life_score;

    // 2. Battlefield permanents
    let my_open = estimate_open_mana(g, me);
    let opp_open = estimate_open_mana(g, opp);
    let mut my_lands = 0i32;
    let mut opp_lands = 0i32;

    for &id in &g.battlefield {
        let o = g.obj(id);
        let c = g.chars(id);
        let sign = if o.controller == me { 1 } else { -1 };
        let open = if o.controller == me { my_open } else { opp_open };
        let def_p = if o.controller == me { opp } else { me };

        if c.types.has(CardType::Creature) {
            let prof = build_creature_profile(g, id, def_p, open);
            let mut val = prof.threat_value;
            if prof.tapped { val -= 6; }
            if prof.sick { val -= 4; }
            val -= prof.damage * 6;
            score += sign * val;
        } else if c.types.has(CardType::Land) {
            if o.controller == me {
                my_lands += 1;
                score += if my_lands <= 6 { 22 } else { 6 };
            } else {
                opp_lands += 1;
                score -= if opp_lands <= 6 { 22 } else { 6 };
            }
        } else if c.types.has(CardType::Artifact) || c.types.has(CardType::Enchantment) {
            let cmc = o.def.mana_cost.mana_value() as i32;
            let base = match c.name.as_str() {
                "Black Lotus" | "Sol Ring" | "Mox Pearl" | "Mox Sapphire" | "Mox Jet"
                | "Mox Ruby" | "Mox Emerald" | "Mana Vault" => 55,
                "Control Magic" | "Crusade" | "Bad Moon" | "Meekstone" | "Winter Orb"
                | "Icy Manipulator" | "Nevinyrral's Disk" | "Jayemdae Tome" | "Sylvan Library" => 60,
                _ => 22 + cmc * 8,
            };
            score += sign * base;
        }
    }

    // 3. Card advantage & library safety
    score += (my_p.hand.len() as i32 - opp_p.hand.len() as i32) * card_w;
    if my_p.library.len() <= 3 {
        score -= (4 - my_p.library.len() as i32) * 35;
    }
    if opp_p.library.len() <= 2 {
        score += 45;
    }

    // 4. Holding instant interaction on opponent's turn (count untapped sources only, not floating pool)
    if g.active != me && hold_mana_w > 0 {
        let has_instant = my_p.hand.iter().any(|&id| g.obj(id).def.types.has(CardType::Instant));
        if has_instant {
            let untapped_only = (my_open - my_p.pool.total() as i32).max(0);
            score += untapped_only.min(3) * hold_mana_w;
        }
    }

    // 5. Penalize unspent floating mana when 1997 Mana Burn is active so AI never floats mana needlessly
    if g.mana_burn {
        let floating = my_p.pool.total() as i32;
        if floating > 0 {
            score -= floating * 20;
        }
    }

    score
}

/// Check if AI is hopelessly dead on board (used as an optional signal for UI/campaign).
fn check_dead_on_board(g: &Game, me: PlayerId, tier: TacticalTier) -> bool {
    if tier == TacticalTier::Random || g.turn < 4 {
        return false;
    }
    let opp = if me.0 == 0 { PlayerId(1) } else { PlayerId(0) };
    let my_p = g.player(me);
    let opp_p = g.player(opp);
    if my_p.life > 5 || !my_p.hand.is_empty() || opp_p.life < 12 {
        return false;
    }
    let my_creatures = g
        .permanents_of(me)
        .into_iter()
        .filter(|&id| g.chars(id).types.has(CardType::Creature))
        .count();
    let opp_power: i32 = g
        .permanents_of(opp)
        .into_iter()
        .filter(|&id| g.chars(id).types.has(CardType::Creature))
        .map(|id| g.chars(id).power.unwrap_or(0))
        .sum();
    my_creatures == 0 && opp_power >= my_p.life * 2
}

// ---------------------------------------------------------------------------
// 2. Mulligan Decision
// ---------------------------------------------------------------------------

fn choose_mulligan(g: &Game, seat: SeatId, mulligan_count: u32, hand: &[ObservableCardDto]) -> PlayerChoiceDto {
    let land_count = hand
        .iter()
        .filter(|c| c.type_line.contains("Land"))
        .count();
    let cheap_spells = hand
        .iter()
        .filter(|c| {
            !c.type_line.contains("Land")
                && parse_obj_id(&c.object_id)
                    .map(|id| g.obj(id).def.mana_cost.mana_value() <= 3)
                    .unwrap_or(false)
        })
        .count();

    let keep = match mulligan_count {
        0 => (2..=5).contains(&land_count) && (cheap_spells >= 1 || land_count <= 4),
        1 => (1..=5).contains(&land_count),
        _ => true, // Never mulligan below 5 cards
    };

    if !keep {
        return PlayerChoiceDto::Mulligan {
            keep: false,
            bottom_card_ids: None,
        };
    }

    let bottom_needed = match g.pending() {
        Decision::Mulligan { bottom, .. } => bottom,
        _ => 0,
    };

    if bottom_needed == 0 {
        return PlayerChoiceDto::Mulligan {
            keep: true,
            bottom_card_ids: Some(vec![]),
        };
    }

    // Bottom excess lands (>3) or highest-CMC spells
    let mut ranked: Vec<(i32, ObjectIdStr)> = hand
        .iter()
        .map(|c| {
            let is_land = c.type_line.contains("Land");
            let cmc = parse_obj_id(&c.object_id)
                .map(|id| g.obj(id).def.mana_cost.mana_value() as i32)
                .unwrap_or(3);
            let discard_score = if is_land && land_count > 3 {
                100 + cmc
            } else if is_land {
                -50
            } else {
                cmc * 10
            };
            (discard_score, c.object_id.clone())
        })
        .collect();
    ranked.sort_by(|a, b| b.0.cmp(&a.0));
    let _ = seat;
    let bottom_card_ids = ranked
        .into_iter()
        .take(bottom_needed)
        .map(|(_, id)| id)
        .collect();

    PlayerChoiceDto::Mulligan {
        keep: true,
        bottom_card_ids: Some(bottom_card_ids),
    }
}

// ---------------------------------------------------------------------------
// 3. Priority Search (Fast-Path + 1-Ply / Selective 2-Ply Lookahead)
// ---------------------------------------------------------------------------

fn choose_priority(
    g: &Game,
    seat: SeatId,
    legal_actions: &[LegalActionOptionDto],
    tier: TacticalTier,
    budget: u32,
    nodes: &mut u32,
    rng: &mut DetRng,
) -> PlayerChoiceDto {
    // Forced/trivial fast-path
    if legal_actions.len() <= 1 {
        return PlayerChoiceDto::Priority {
            action_id: legal_actions
                .first()
                .map(|a| a.action_id.clone())
                .unwrap_or_else(|| "pass".into()),
        };
    }

    let me = seat.to_player_id();
    // Even our own triggers (e.g. Venom on a stolen creature) can destroy our blocker.
    let own_stack = g.stack.last().is_some_and(|item| item.controller == me);
    let _fold = g.fold_same_targets_scope();
    let raw_actions = g.legal_actions(me);
    let leaving = pending_removals(g, me);

    // Filter out redundant raw mana-ability activations during search (SA-engine auto-taps when casting/activating!)
    // Exception: Channel / Dark Ritual / Black Lotus mana spells are `Cast` or special activations, not plain land taps.
    let mut candidates: Vec<(Action, String, i32)> = Vec::new();

    for raw in &raw_actions {
        if own_stack && !matches!(raw, Action::Pass)
            && !matches!(raw, Action::Activate { source, index, .. } if is_regen_ability(g, *source, *index)) {
            continue;
        }
        match raw {
            Action::ActivateMana { .. } | Action::ActivateManaPool { .. } => {
                // Skip raw mana tapping so AI doesn't mana-burn itself by floating unused mana!
                continue;
            }
            Action::Pass => {
                candidates.push((raw.clone(), "pass".into(), 0));
            }
            Action::PlayLand { card, back } => {
                let suffix = if *back { ":back" } else { "" };
                let aid = format!("land:{}{}", card.0, suffix);
                // Playing a land in main phase is almost always strictly positive!
                candidates.push((raw.clone(), aid, 50));
            }
            Action::Cast { card, choices } => {
                // Gate pure mana rituals (Dark Ritual / Channel): NEVER cast speculatively or outside own Main phases!
                let card_name = g.chars(*card).name.as_str();
                if buffs_enemy_host(g, me, card_name, choices)
                    || (card_name == "Giant Growth" && !useful_growth(g, me, raw, choices)) {
                    continue;
                }
                if redundant_bolt(card_name, choices, &leaving) {
                    continue;
                }
                if card_name == "Lightning Bolt" && g.stack.is_empty()
                    && matches!(g.step, Step::Upkeep | Step::Draw)
                    && choices.targets.iter().flatten().any(|t| matches!(t, Target::Object(_))) {
                    continue;
                }
                if matches!(card_name, "Dark Ritual" | "Channel") {
                    if !ritual_has_real_followup(g, me, *card, raw, &raw_actions) {
                        continue;
                    }
                    let aid = format!("cast:{}", card.0);
                    let ritual_bonus = if g.mana_burn { 115 } else { 55 };
                    candidates.push((raw.clone(), aid, ritual_bonus));
                    continue;
                }
                let aid = format!("cast:{}", card.0);
                let bonus = spell_macro_bonus(g, me, *card, choices, tier);
                candidates.push((raw.clone(), aid, bonus));
            }
            Action::Activate { source, index, choices } => {
                // Gate regeneration abilities: NEVER activate speculatively with zero threat or duplicate shield!
                if is_regen_ability(g, *source, *index) {
                    let target_id = choices
                        .targets
                        .iter()
                        .flatten()
                        .find_map(|t| match t {
                            Target::Object(o) => Some(*o),
                            _ => None,
                        })
                        .or(g.obj(*source).attached_to)
                        .unwrap_or(*source);
                    if !useful_regeneration(g, me, raw, target_id) {
                        continue;
                    }
                    let aid = format!("act:{}:{}", source.0, index);
                    candidates.push((raw.clone(), aid, 140));
                    continue;
                }
                // Gate speculative damage-prevention activations on empty non-combat boards
                if is_prevent_damage_ability(g, *source, *index)
                    && g.stack.is_empty()
                    && !matches!(g.step, Step::DeclareBlockers | Step::FirstStrikeDamage)
                {
                    continue;
                }
                let aid = format!("act:{}:{}", source.0, index);
                let bonus = ability_macro_bonus(g, me, *source, *index, choices, tier);
                candidates.push((raw.clone(), aid, bonus));
            }
            _ => {}
        }
    }

    if candidates.len() <= 1 {
        return PlayerChoiceDto::Priority {
            action_id: "pass".into(),
        };
    }

    // Instant-speed timing discipline: on own precombat main, prefer holding instant removal/burn/combat tricks
    // unless lethal or countering stack!
    // Pre-sort candidates by macro heuristic so node budget evaluates the strongest actions first.
    candidates.sort_by(|a, b| b.2.cmp(&a.2));

    let eval_cap = (budget as usize).min(candidates.len());
    let mut scored: Vec<(i32, String, Game)> = Vec::with_capacity(eval_cap);

    for (raw, aid, macro_bonus) in candidates.into_iter().take(eval_cap) {
        if *nodes >= budget {
            break;
        }
        let mut sim = g.clone();
        *nodes += 1;
        if sim.submit(me, raw).is_err() {
            continue;
        }
        // Roll forward forced/stack resolution steps up to 6 plies to see immediate effect!
        roll_forward_stack(&mut sim, me, 6);
        let val = eval_state(&sim, me, tier) + macro_bonus;
        scored.push((val, aid, sim));
    }

    if scored.is_empty() {
        return PlayerChoiceDto::Priority {
            action_id: "pass".into(),
        };
    }

    // Selective 2-ply opponent-response lookahead for top candidates on Control / Guildlord
    if tier.use_two_ply() && *nodes + 8 < budget {
        scored.sort_by(|a, b| b.0.cmp(&a.0));
        let opp = if me.0 == 0 { PlayerId(1) } else { PlayerId(0) };
        let top_k = scored.len().min(3);
        for item in scored.iter_mut().take(top_k) {
            if *nodes >= budget {
                break;
            }
            if let Decision::Priority { player } = item.2.pending() {
                if player == opp {
                    let opp_acts = item.2.legal_actions(opp);
                    let mut worst_for_me = item.0;
                    for oa in opp_acts
                        .into_iter()
                        .filter(|a| !matches!(a, Action::ActivateMana { .. } | Action::ActivateManaPool { .. }))
                        .take(4)
                    {
                        if *nodes >= budget {
                            break;
                        }
                        let mut sim2 = item.2.clone();
                        *nodes += 1;
                        if sim2.submit(opp, oa).is_ok() {
                            roll_forward_stack(&mut sim2, me, 4);
                            let v2 = eval_state(&sim2, me, tier);
                            if v2 < worst_for_me {
                                worst_for_me = v2;
                            }
                        }
                    }
                    // Blend 1-ply and worst-case 2-ply response
                    item.0 = (item.0 + worst_for_me * 2) / 3;
                }
            }
        }
    }

    // Pick best legal actionId (prefer Pass over zero-gain speculative ability ties)
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    let best_score = scored[0].0;
    let ties: Vec<&str> = scored
        .iter()
        .take_while(|x| x.0 >= best_score - 2)
        .map(|x| x.1.as_str())
        .collect();
    let chosen_id = if ties.contains(&"pass") && ties.iter().all(|id| *id == "pass" || id.starts_with("act:")) {
        "pass".to_string()
    } else {
        ties[rng.pick_index(ties.len())].to_string()
    };

    // Ensure chosen_id exists in legal_actions
    if legal_actions.iter().any(|a| a.action_id == chosen_id) {
        PlayerChoiceDto::Priority { action_id: chosen_id }
    } else {
        PlayerChoiceDto::Priority { action_id: "pass".into() }
    }
}

// A response can counter or otherwise invalidate our earlier removal.
// Check the projected board, including the response, before holding a Bolt.
fn pending_removals(g: &Game, me: PlayerId) -> Vec<ObjectId> {
    let mut ids: Vec<_> = g.stack.iter()
        .filter(|item| item.controller == me)
        .flat_map(|item| item.targets.iter().flatten())
        .filter_map(|target| match *target {
            Target::Object(id) if g.is_on_battlefield(id) && g.obj(id).controller != me => Some(id),
            _ => None,
        })
        .collect();
    if !ids.is_empty() {
        let mut sim = g.clone();
        roll_forward_stack(&mut sim, me, 2 * g.stack.len());
        ids.retain(|&id| !sim.is_on_battlefield(id));
    }
    ids
}

fn redundant_bolt(name: &str, choices: &mtg_engine::Choices, leaving: &[ObjectId]) -> bool {
    name == "Lightning Bolt" && choices.targets.iter().flatten()
        .any(|t| matches!(t, Target::Object(id) if leaving.contains(id)))
}

/// Auto-advance stack resolution / trivial decisions in simulation so 1-ply sees spell effects!
fn roll_forward_stack(sim: &mut Game, me: PlayerId, max_steps: usize) {
    for _ in 0..max_steps {
        if sim.game_over.is_some() {
            break;
        }
        match sim.pending() {
            Decision::Priority { player } => {
                if !sim.stack.is_empty() {
                    if sim.submit(player, Action::Pass).is_err() {
                        break;
                    }
                } else {
                    break;
                }
            }
            Decision::GameOver { .. } => break,
            _ => {
                if let Some((who, a)) = mtg_engine::scenario::default_answer(sim) {
                    if sim.submit(who, a).is_err() {
                        break;
                    }
                } else {
                    break;
                }
            }
        }
    }
    let _ = me;
}

// Priority chooses a spell, then the bridge asks for targets separately.
// Both searches must agree on which creatures the AI intends to help.
fn buffs_enemy_host(g: &Game, me: PlayerId, name: &str, choices: &mtg_engine::Choices) -> bool {
    matches!(name, "Lure" | "Giant Growth" | "Regeneration" | "Firebreathing" | "Blessing" | "Holy Strength"
        | "Unholy Strength" | "Giant Strength" | "Flight" | "Aspect of Wolf" | "Wild Growth")
        && choices.targets.iter().flatten().any(|t| {
            matches!(t, Target::Object(id) if g.obj(*id).controller != me)
        })
}

/// Classic 1997 Macro Targeting & Timing Heuristics for Iconic Spells!
fn spell_macro_bonus(
    g: &Game,
    me: PlayerId,
    card: ObjectId,
    choices: &mtg_engine::Choices,
    tier: TacticalTier,
) -> i32 {
    let opp = if me.0 == 0 { PlayerId(1) } else { PlayerId(0) };
    let name = g.chars(card).name.as_str();
    let flat_targets: Vec<Target> = choices.targets.iter().flatten().copied().collect();
    let mut bonus = 0i32;

    match name {
        // X-Burn spells: prioritize lethal to opponent face, else efficient creature removal
        "Fireball" => {
            let damage = fireball_damage(choices.x, flat_targets.len()) as i32;
            if damage == 0 { return -200; }
            for target in flat_targets {
                match target {
                    Target::Player(p) if p == me => return -500,
                    Target::Player(p) if damage >= g.player(p).life => bonus += 5000,
                    Target::Player(_) if damage >= 4 => bonus += 25 + damage * 4,
                    Target::Player(_) => bonus -= 10,
                    Target::Object(id) if g.obj(id).controller == me => return -400,
                    Target::Object(id) => {
                        let lethal = g.chars(id).toughness.unwrap_or(1) - g.obj(id).damage;
                        bonus += if damage >= lethal { 45 - (damage - lethal) * 6 } else { -80 };
                    }
                }
            }
        }
        "Disintegrate" | "Drain Life" => {
            if choices.x == 0 {
                return -200;
            }
            if flat_targets.contains(&Target::Player(opp)) {
                let opp_life = g.player(opp).life;
                if choices.x as i32 >= opp_life {
                    bonus += 5000;
                } else if choices.x >= 4 {
                    bonus += 25 + (choices.x as i32) * 4;
                } else {
                    bonus -= 10;
                }
            } else if flat_targets.contains(&Target::Player(me)) {
                return -500;
            } else if let Some(Target::Object(tid)) = flat_targets.first() {
                if g.obj(*tid).controller == me {
                    return -400;
                }
                let t = g.chars(*tid).toughness.unwrap_or(1) - g.obj(*tid).damage;
                if choices.x as i32 >= t {
                    bonus += 45 - ((choices.x as i32 - t).max(0) * 6);
                } else {
                    bonus -= 80;
                }
            }
        }
        // Braingeyser: draw max cards for self, or lethal mill on opponent!
        "Braingeyser" => {
            if choices.x == 0 {
                return -200;
            }
            if flat_targets.contains(&Target::Player(opp)) {
                if (choices.x as usize) > g.player(opp).library.len() {
                    bonus += 5000;
                } else {
                    bonus -= 300;
                }
            } else if flat_targets.contains(&Target::Player(me)) {
                bonus += (choices.x as i32) * 28;
            }
        }
        // Mind Twist: discard opponent's hand efficiently
        "Mind Twist" => {
            let opp_hand = g.player(opp).hand.len() as u32;
            if flat_targets.contains(&Target::Player(opp)) && choices.x > 0 && opp_hand > 0 {
                bonus += (choices.x.min(opp_hand) as i32) * 40;
            } else {
                bonus -= 300;
            }
        }
        // Direct burn: Lightning Bolt, Incinerate, Chain Lightning, Psionic Blast
        "Lightning Bolt" | "Incinerate" | "Chain Lightning" | "Psionic Blast" => {
            let dmg = if name == "Psionic Blast" { 4 } else { 3 };
            if flat_targets.contains(&Target::Player(opp)) {
                if g.player(opp).life <= dmg {
                    bonus += 5000;
                } else if g.step == Step::End && g.active == opp {
                    bonus += 25;
                } else if tier == TacticalTier::Reckless {
                    bonus += 15;
                } else {
                    bonus -= 12; // Hold burn for creatures or opponent EOT
                }
            } else if flat_targets.contains(&Target::Player(me)) {
                return -500;
            } else if let Some(Target::Object(tid)) = flat_targets.first() {
                if g.obj(*tid).controller == me {
                    return -400;
                }
                let rem_t = g.chars(*tid).toughness.unwrap_or(1) - g.obj(*tid).damage;
                if rem_t <= dmg {
                    bonus += 40 + g.chars(*tid).power.unwrap_or(0) * 10;
                } else {
                    bonus -= 60;
                }
            }
        }
        // Removal spells: Swords to Plowshares, Terror, Dark Banishing, Control Magic, Unsummon
        "Swords to Plowshares" | "Terror" | "Dark Banishing" | "Control Magic" | "Unsummon" => {
            if let Some(Target::Object(tid)) = flat_targets.first() {
                if g.obj(*tid).controller == me {
                    return -450;
                }
                let prof = build_creature_profile(g, *tid, me, 0);
                bonus += prof.threat_value;
            }
        }
        // Pump / Combat tricks: Giant Growth, Berserk, Unholy Strength
        "Giant Growth" | "Berserk" => {
            if let Some(Target::Object(tid)) = flat_targets.first() {
                if g.obj(*tid).controller != me {
                    return -300;
                }
                // Strongly prefer casting during DeclareBlockers (combat trick!)
                if g.step == Step::DeclareBlockers || name == "Giant Growth" {
                    bonus += 45;
                } else {
                    bonus -= 35;
                }
            }
        }
        // Balance: cast only when behind in creatures/lands/hand!
        "Balance" => {
            let my_c = g.permanents_of(me).iter().filter(|&&id| g.chars(id).types.has(CardType::Creature)).count() as i32;
            let opp_c = g.permanents_of(opp).iter().filter(|&&id| g.chars(id).types.has(CardType::Creature)).count() as i32;
            let my_l = g.permanents_of(me).iter().filter(|&&id| g.chars(id).types.has(CardType::Land)).count() as i32;
            let opp_l = g.permanents_of(opp).iter().filter(|&&id| g.chars(id).types.has(CardType::Land)).count() as i32;
            let swing = (opp_c - my_c) * 40 + (opp_l - my_l) * 20 + (g.player(opp).hand.len() as i32 - g.player(me).hand.len() as i32) * 25;
            bonus += swing - 30;
        }
        // Channel: cast when holding an X-spell or costly artifact and healthy life
        "Channel" => {
            let has_sink = g.player(me).hand.iter().any(|&id| {
                let d = &g.obj(id).def;
                d.mana_cost.x > 0 || d.mana_cost.generic >= 4
            });
            if has_sink && g.player(me).life >= 8 {
                bonus += 60;
            } else {
                bonus -= 120;
            }
        }
        // Demonic Tutor / Ancestral Recall / Time Walk / Sol Ring / Moxen / Black Lotus
        "Demonic Tutor" | "Ancestral Recall" | "Time Walk" | "Sol Ring" | "Black Lotus" => {
            bonus += 80;
        }
        // Counterspells: only counter opponent's spells on stack!
        "Counterspell" | "Mana Drain" | "Spell Blast" | "Power Sink" | "Force Spike" => {
            if let Some(top) = g.stack.last() {
                if top.controller == me {
                    return -450;
                }
                let cmc = g.obj(top.source).def.mana_cost.mana_value() as i32;
                bonus += 20 + cmc * 14;
            } else {
                return -200;
            }
        }
        // Fork: copy high-impact spell on stack
        "Fork" => {
            if let Some(top) = g.stack.last() {
                let cmc = g.obj(top.source).def.mana_cost.mana_value() as i32;
                bonus += cmc * 18;
            } else {
                return -200;
            }
        }
        // Fog: cast only during DeclareBlockers when facing lethal or >= 5 unblocked damage!
        "Fog" => {
            if g.step == Step::DeclareBlockers && g.active == opp {
                let incoming = estimate_unblocked_damage(g, opp);
                if incoming >= g.player(me).life {
                    bonus += 500;
                } else if incoming >= 5 {
                    bonus += 45;
                } else {
                    bonus -= 80;
                }
            } else {
                return -200;
            }
        }
        // Wrath of God / Armageddon / Shatterstorm / Clone
        "Wrath of God" => {
            let my_c: i32 = g.permanents_of(me).iter().filter(|&&id| g.chars(id).types.has(CardType::Creature)).map(|&id| build_creature_profile(g, id, opp, 0).threat_value).sum();
            let opp_c: i32 = g.permanents_of(opp).iter().filter(|&&id| g.chars(id).types.has(CardType::Creature)).map(|&id| build_creature_profile(g, id, me, 0).threat_value).sum();
            bonus += (opp_c - my_c) - 25;
        }
        "Clone" | "Vesuvan Doppelganger" => {
            let best_board = g.battlefield.iter().filter(|&&id| g.chars(id).types.has(CardType::Creature)).map(|&id| build_creature_profile(g, id, opp, 0).threat_value).max().unwrap_or(0);
            bonus += best_board - 30;
        }
        _ => {
            // Generic sanity: don't target own creatures with damage/destroy spells
            if let Some(src) = g.obj(card).def.source.as_deref() {
                if src.contains("SP$ DealDamage") || src.contains("SP$ Destroy") {
                    if let Some(Target::Object(tid)) = flat_targets.first() {
                        if g.obj(*tid).controller == me {
                            bonus -= 350;
                        }
                    } else if flat_targets.contains(&Target::Player(me)) {
                        bonus -= 450;
                    }
                }
            }
        }
    }

    bonus
}

/// Returns true ONLY if casting `Dark Ritual` or `Channel` right now (during own Main Phase)
/// actually unlocks a real follow-up spell in hand (or increases an X-spell's X) that spends the mana.
fn ritual_has_real_followup(
    g: &Game,
    me: PlayerId,
    ritual_card: ObjectId,
    ritual_action: &Action,
    current_legal: &[Action],
) -> bool {
    if g.active != me || !matches!(g.step, Step::Main1 | Step::Main2) {
        return false;
    }
    let name = g.chars(ritual_card).name.as_str();
    if name == "Channel" {
        if g.player(me).life < 8 {
            return false;
        }
        let open = estimate_open_mana(g, me).saturating_sub(2).max(0) as u32;
        return g.player(me).hand.iter().any(|&id| {
            if id == ritual_card {
                return false;
            }
            let d = &g.obj(id).def;
            !d.types.has(CardType::Land)
                && (d.mana_cost.x > 0 || (d.mana_cost.generic >= 4 && d.mana_cost.mana_value() > open))
        });
    }

    // For Dark Ritual: simulate casting & resolving it, then check if a real follow-up spell becomes newly castable!
    let mut sim = g.clone();
    if sim.submit(me, ritual_action.clone()).is_err() {
        return false;
    }
    roll_forward_stack(&mut sim, me, 4);
    if sim.pending() != (Decision::Priority { player: me }) {
        return false;
    }

    let before_castable: Vec<ObjectId> = current_legal
        .iter()
        .filter_map(|a| match a {
            Action::Cast { card, .. } => Some(*card),
            _ => None,
        })
        .collect();

    let before_max_x = |cid: ObjectId| -> u32 {
        current_legal
            .iter()
            .filter_map(|a| match a {
                Action::Cast { card, choices } if *card == cid => Some(choices.x),
                _ => None,
            })
            .max()
            .unwrap_or(0)
    };

    let after_legal = sim.legal_actions(me);
    for a in &after_legal {
        let Action::Cast { card: other, choices } = a else { continue };
        if *other == ritual_card || g.chars(*other).name == "Dark Ritual" {
            continue;
        }
        let d = &sim.obj(*other).def;
        let cmc = d.mana_cost.mana_value();
        let is_x = d.mana_cost.x > 0;
        // If mana burn is on, require follow-up to spend at least 2 mana (avoid burning 2-3 life for a 1-drop)
        if g.mana_burn && !is_x && cmc < 2 {
            continue;
        }
        if !before_castable.contains(other) {
            return true;
        }
        if is_x && choices.x > before_max_x(*other) {
            return true;
        }
    }
    false
}

/// Detect whether `(source, index)` is a Regeneration activated ability.
fn is_regen_ability(g: &Game, source: ObjectId, index: usize) -> bool {
    let def = &g.obj(source).def;
    if let Some(act) = def.activated.get(index) {
        if act
            .ability
            .nodes
            .iter()
            .any(|n| matches!(n.effect, mtg_engine::card::Effect::Regenerate { .. }))
        {
            return true;
        }
    }
    // Also check granted abilities or single-ability source script fallback
    if def.activated.len() <= 1
        && def
            .source
            .as_deref()
            .is_some_and(|s| s.contains("AB$ Regenerate"))
    {
        return true;
    }
    false
}

/// Detect whether `(source, index)` is a PreventDamage activated ability (Samite Healer, Amulet of Kroog, CoP).
fn is_prevent_damage_ability(g: &Game, source: ObjectId, _index: usize) -> bool {
    let def = &g.obj(source).def;
    def.source
        .as_deref()
        .is_some_and(|s| s.contains("AB$ PreventDamage"))
}

// Resolve only public, already committed effects and imminent combat damage.
// Stop at any new choice. This also handles delayed destruction and prevention.
fn preview_response(g: &Game, me: PlayerId, response: Option<&Action>, id: ObjectId) -> Option<(Game, bool)> {
    let mut sim = g.clone();
    if let Some(action) = response {
        sim.submit(me, action.clone()).ok()?;
    }
    let mut regenerated = false;
    for _ in 0..16 {
        if sim.stack.is_empty() && !matches!(sim.step, Step::DeclareBlockers | Step::FirstStrikeDamage) {
            break;
        }
        let Decision::Priority { player } = sim.pending() else { break };
        let events = sim.submit(player, Action::Pass).ok()?;
        regenerated |= events.iter().any(|e| matches!(e, mtg_engine::events::Event::Regenerated { card } if *card == id));
    }
    Some((sim, regenerated))
}

fn useful_regeneration(g: &Game, me: PlayerId, action: &Action, id: ObjectId) -> bool {
    if g.obj(id).controller != me || g.obj(id).regen_shields > 0
        || (g.stack.is_empty() && !matches!(g.step, Step::DeclareBlockers | Step::FirstStrikeDamage)) {
        return false;
    }
    if g.stack.iter().any(|item| item.controller == me && item.ability.as_ref().is_some_and(|ab|
        ab.nodes.iter().any(|n| matches!(n.effect, mtg_engine::card::Effect::Regenerate { .. })))
        && (item.source == id || g.obj(item.source).attached_to == Some(id)
            || item.targets.iter().flatten().any(|t| *t == Target::Object(id)))) {
        return false;
    }
    preview_response(g, me, Some(action), id).is_some_and(|(_, used)| used)
}

fn useful_growth(g: &Game, me: PlayerId, action: &Action, choices: &mtg_engine::Choices) -> bool {
    let Some(&Target::Object(id)) = choices.targets.iter().flatten().next() else { return false };
    if g.obj(id).controller != me
        || (g.stack.is_empty() && !matches!(g.step, Step::DeclareBlockers | Step::FirstStrikeDamage)) {
        return false;
    }
    let Some((pass, _)) = preview_response(g, me, None, id) else { return false };
    let Some((grow, _)) = preview_response(g, me, Some(action), id) else { return false };
    let foe = SeatId::from_player_id(me).other().to_player_id();
    (!pass.is_on_battlefield(id) && grow.is_on_battlefield(id))
        || grow.player(foe).life < pass.player(foe).life
        || grow.player(me).life > pass.player(me).life
        || g.permanents_of(foe).iter().any(|&p| pass.is_on_battlefield(p) && !grow.is_on_battlefield(p))
}

fn ability_macro_bonus(
    g: &Game,
    me: PlayerId,
    source: ObjectId,
    _index: usize,
    choices: &mtg_engine::Choices,
    _tier: TacticalTier,
) -> i32 {
    let opp = if me.0 == 0 { PlayerId(1) } else { PlayerId(0) };
    let name = g.chars(source).name.as_str();
    let flat_targets: Vec<Target> = choices.targets.iter().flatten().copied().collect();

    match name {
        "Pestilence" => {
            if g.player(me).life <= 1 {
                return -1000;
            }
            if g.player(opp).life == 1 {
                return 4000;
            }
            let opp_kills = g.permanents_of(opp).iter().filter(|&&id| {
                let c = g.chars(id);
                c.types.has(CardType::Creature) && (c.toughness.unwrap_or(1) - g.obj(id).damage) == 1
            }).count() as i32;
            let my_kills = g.permanents_of(me).iter().filter(|&&id| {
                let c = g.chars(id);
                c.types.has(CardType::Creature) && (c.toughness.unwrap_or(1) - g.obj(id).damage) == 1
            }).count() as i32;
            (opp_kills - my_kills) * 45 - 10
        }
        "Royal Assassin" => {
            if let Some(Target::Object(tid)) = flat_targets.first() {
                if g.obj(*tid).controller == opp {
                    return 90 + build_creature_profile(g, *tid, me, 0).threat_value;
                }
                return -400;
            }
            0
        }
        "Icy Manipulator" => {
            if let Some(Target::Object(tid)) = flat_targets.first() {
                if g.obj(*tid).controller != opp || g.obj(*tid).tapped {
                    return -250;
                }
                if g.active == opp && g.step == Step::BeginCombat && g.chars(*tid).types.has(CardType::Creature) {
                    return 70 + g.chars(*tid).power.unwrap_or(0) * 12;
                }
                if g.active == me && g.step == Step::Main1 && g.chars(*tid).types.has(CardType::Creature) {
                    return 35;
                }
                return -20;
            }
            0
        }
        "Prodigal Sorcerer" | "Rod of Ruin" => {
            if flat_targets.contains(&Target::Player(me)) {
                return -400;
            }
            if let Some(Target::Object(tid)) = flat_targets.first() {
                if g.obj(*tid).controller == me {
                    return -350;
                }
                let rem = g.chars(*tid).toughness.unwrap_or(1) - g.obj(*tid).damage;
                if rem <= 1 {
                    return 75 + g.chars(*tid).power.unwrap_or(0) * 12;
                }
                return -15;
            }
            if flat_targets.contains(&Target::Player(opp)) {
                if g.player(opp).life <= 1 {
                    return 4000;
                }
                // Prefer pinging opponent at end of their turn!
                if g.step == Step::End && g.active == opp {
                    return 30;
                }
                return -10;
            }
            0
        }
        _ => {
            // Firebreathing / mana-sink pump: only activate during DeclareBlockers or when attacking unblocked!
            if g.obj(source).def.source.as_deref().is_some_and(|s| s.contains("AB$ Pump") && s.contains("Defined$ Self")) {
                if g.step == Step::DeclareBlockers {
                    return 35;
                }
                return -60;
            }
            0
        }
    }
}

fn estimate_unblocked_damage(g: &Game, attacker_seat: PlayerId) -> i32 {
    let Some(combat) = &g.combat else { return 0 };
    let mut dmg = 0;
    for &(atk, _) in &combat.attackers {
        if g.obj(atk).controller != attacker_seat {
            continue;
        }
        let blocked = combat.blocks.iter().any(|&(_, a)| a == atk);
        let c = g.chars(atk);
        let p = c.power.unwrap_or(0).max(0);
        if !blocked {
            dmg += if c.has(&Keyword::DoubleStrike) { p * 2 } else { p };
        } else if c.has(&Keyword::Trample) {
            let blk_t: i32 = combat
                .blocks
                .iter()
                .filter(|&&(_, a)| a == atk)
                .map(|&(b, _)| (g.chars(b).toughness.unwrap_or(1) - g.obj(b).damage).max(0))
                .sum();
            dmg += (p - blk_t).max(0);
        }
    }
    dmg
}

// ---------------------------------------------------------------------------
// 4. Classic 1997 Combat Math Solver: Attackers & Blockers
// ---------------------------------------------------------------------------

fn choose_attackers(
    g: &Game,
    seat: SeatId,
    legal_attacker_ids: &[ObjectIdStr],
    defending_seats: &[SeatId],
    tier: TacticalTier,
    nodes: &mut u32,
) -> PlayerChoiceDto {
    let def_seat = defending_seats.first().copied().unwrap_or_else(|| seat.other());
    if legal_attacker_ids.is_empty() {
        return PlayerChoiceDto::DeclareAttackers { attackers: vec![] };
    }

    let me = seat.to_player_id();
    let opp = def_seat.to_player_id();
    let my_open = estimate_open_mana(g, me);
    let opp_open = estimate_open_mana(g, opp);
    let opp_ctx = scan_opp_tactical_context(g, opp);

    let attackers: Vec<CreatureProfile> = legal_attacker_ids
        .iter()
        .filter_map(|s| parse_obj_id(s))
        .map(|id| build_creature_profile(g, id, opp, my_open))
        .collect();

    let opp_blockers: Vec<CreatureProfile> = g
        .permanents_of(opp)
        .into_iter()
        .filter(|&id| {
            let o = g.obj(id);
            let c = g.chars(id);
            c.types.has(CardType::Creature) && !o.tapped
        })
        .map(|id| build_creature_profile(g, id, me, opp_open))
        .collect();

    // Compute opponent's max crackback damage next turn
    let opp_crackback_creatures: Vec<CreatureProfile> = g
        .permanents_of(opp)
        .into_iter()
        .filter(|&id| {
            let c = g.chars(id);
            c.types.has(CardType::Creature) && !c.has(&Keyword::Defender) && c.power.unwrap_or(0) > 0
        })
        .map(|id| build_creature_profile(g, id, me, opp_open))
        .collect();

    let my_other_untapped_blockers: Vec<CreatureProfile> = g
        .permanents_of(me)
        .into_iter()
        .filter(|&id| {
            let o = g.obj(id);
            let c = g.chars(id);
            c.types.has(CardType::Creature)
                && !o.tapped
                && !attackers.iter().any(|a| a.id == id)
        })
        .map(|id| build_creature_profile(g, id, opp, my_open))
        .collect();

    let my_life = g.player(me).life;
    let opp_life = g.player(opp).life;

    // Evaluate attacker subsets: exact for <= 6 attackers, heuristic greedy for > 6
    let n = attackers.len();
    let mut best_mask: u64 = 0;
    let mut best_score: i32 = 0; // Attacking with nobody scores 0 baseline

    let eval_subset = |mask: u64, nodes: &mut u32| -> i32 {
        *nodes += 1;
        let chosen: Vec<&CreatureProfile> = attackers
            .iter()
            .enumerate()
            .filter(|(i, _)| (mask & (1u64 << i)) != 0)
            .map(|(_, a)| a)
            .collect();

        if chosen.is_empty() {
            return 0;
        }

        // Simulate conservative opponent optimal blocking against `chosen`
        let mut used_blk = vec![false; opp_blockers.len()];
        let mut dmg_to_opp = 0i32;
        let mut my_loss_val = 0i32;
        let mut opp_loss_val = 0i32;

        // Sort chosen attackers by threat descending so opponent blocks biggest threats first
        let mut sorted_atk = chosen.clone();
        sorted_atk.sort_by(|a, b| (b.power + b.max_pump_power).cmp(&(a.power + a.max_pump_power)));

        for atk in &sorted_atk {
            let eff_pow = atk.power + (atk.max_pump_power / 2);
            if eff_pow <= 0 {
                continue;
            }
            // Check Circle of Protection
            let atk_colors = &g.chars(atk.id).colors;
            let cop_blocked = atk_colors.iter().any(|c| opp_ctx.cop_colors.contains(c));

            // Find legal blockers for this attacker
            let mut legal_blks: Vec<(usize, &CreatureProfile)> = opp_blockers
                .iter()
                .enumerate()
                .filter(|(bi, _)| !used_blk[*bi] && g.can_block(opp_blockers[*bi].id, atk.id))
                .collect();

            // Check Royal Assassin hazard (tapping non-vigilant attacker into untapped Royal Assassin!)
            if opp_ctx.has_royal_assassin && !atk.vigilance && !atk.can_regen {
                my_loss_val += atk.threat_value;
            }

            if legal_blks.is_empty() || atk.evasion_unblockable {
                if !cop_blocked {
                    let mult = if atk.double_strike { 2 } else { 1 };
                    dmg_to_opp += eff_pow * mult;
                }
            } else {
                // Pick best single blocker for opponent (prefers killing atk while surviving, else trading)
                legal_blks.sort_by_key(|(_, b)| {
                    let b_kills_atk = !atk.can_regen && (b.power >= atk.toughness - atk.damage || b.deathtouch);
                    let atk_kills_b = !b.can_regen && (eff_pow >= b.toughness - b.damage || atk.deathtouch);
                    let b_fs_kills = b.first_strike && !atk.first_strike && !atk.double_strike && b_kills_atk;
                    let atk_fs_kills = (atk.first_strike || atk.double_strike) && !b.first_strike && !b.double_strike && atk_kills_b;
                    if b_fs_kills {
                        -200
                    } else if b_kills_atk && !atk_kills_b {
                        -150
                    } else if b_kills_atk && atk_kills_b && !atk_fs_kills {
                        b.threat_value - atk.threat_value
                    } else if atk_fs_kills {
                        100 + b.threat_value
                    } else {
                        50 + b.threat_value
                    }
                });

                let (bi, blk) = legal_blks[0];
                let atk_kills_b = !blk.can_regen && (eff_pow >= blk.toughness - blk.damage || atk.deathtouch);
                let b_kills_atk = !atk.can_regen && (blk.power >= atk.toughness - atk.damage || blk.deathtouch);
                let atk_fs_kills = (atk.first_strike || atk.double_strike) && !blk.first_strike && !blk.double_strike && atk_kills_b;
                let b_fs_kills = (blk.first_strike || blk.double_strike) && !atk.first_strike && !atk.double_strike && b_kills_atk;

                // Will opponent actually make this block?
                let opp_wants_block = b_kills_atk || (!atk_kills_b && !cop_blocked) || (eff_pow >= opp_life);
                if opp_wants_block {
                    used_blk[bi] = true;
                    if b_fs_kills {
                        my_loss_val += atk.threat_value;
                    } else if atk_fs_kills {
                        opp_loss_val += blk.threat_value;
                    } else {
                        if b_kills_atk { my_loss_val += atk.threat_value; }
                        if atk_kills_b { opp_loss_val += blk.threat_value; }
                    }
                    if atk.trample && !cop_blocked {
                        let excess = (eff_pow - (blk.toughness - blk.damage).max(0)).max(0);
                        dmg_to_opp += excess;
                    }
                } else if !cop_blocked {
                    let mult = if atk.double_strike { 2 } else { 1 };
                    dmg_to_opp += eff_pow * mult;
                }
            }
        }

        // Subtract opponent damage prevention (Samite Healer, Amulet of Kroog)
        dmg_to_opp = (dmg_to_opp - opp_ctx.prevention_amount).max(0);

        // Immediate lethal check!
        if dmg_to_opp >= opp_life {
            return 50_000 + dmg_to_opp * 10 - my_loss_val;
        }

        // Crackback risk: how much damage can opponent deal on the swing-back?
        let remaining_blockers: usize = my_other_untapped_blockers.len()
            + attackers
                .iter()
                .enumerate()
                .filter(|(i, a)| (mask & (1u64 << i)) == 0 || a.vigilance)
                .count();
        let mut opp_powers: Vec<i32> = opp_crackback_creatures.iter().map(|c| c.power).collect();
        opp_powers.sort_by(|a, b| b.cmp(a));
        let crackback_dmg: i32 = opp_powers.into_iter().skip(remaining_blockers).sum();
        let crackback_penalty = if crackback_dmg >= my_life {
            match tier {
                TacticalTier::Reckless => 80,
                TacticalTier::Midrange => 280,
                TacticalTier::Control | TacticalTier::Guildlord => 450,
                TacticalTier::Random => 0,
            }
        } else if crackback_dmg >= my_life / 2 {
            match tier {
                TacticalTier::Reckless => 10,
                _ => crackback_dmg * 8,
            }
        } else {
            0
        };

        let dmg_weight = match tier {
            TacticalTier::Reckless => 26,
            TacticalTier::Midrange => 18,
            TacticalTier::Control => 14,
            TacticalTier::Guildlord => 18,
            TacticalTier::Random => 15,
        };

        dmg_to_opp * dmg_weight + opp_loss_val - my_loss_val - crackback_penalty
    };

    if n <= 6 {
        let total_masks = 1u64 << n;
        for mask in 1..total_masks {
            let s = eval_subset(mask, nodes);
            if s > best_score {
                best_score = s;
                best_mask = mask;
            }
        }
    } else {
        // Greedy build for > 6 attackers
        let mut cur_mask = 0u64;
        for i in 0..n.min(60) {
            let cand = cur_mask | (1u64 << i);
            let s = eval_subset(cand, nodes);
            if s > best_score {
                best_score = s;
                cur_mask = cand;
            }
        }
        best_mask = cur_mask;
    }

    let chosen_attackers: Vec<AttackerDeclarationDto> = attackers
        .iter()
        .enumerate()
        .filter(|(i, _)| (best_mask & (1u64 << i)) != 0)
        .map(|(_, a)| AttackerDeclarationDto {
            attacker_id: obj_id_str(a.id),
            defending_seat: def_seat,
        })
        .collect();

    PlayerChoiceDto::DeclareAttackers {
        attackers: chosen_attackers,
    }
}

fn choose_blockers(
    g: &Game,
    seat: SeatId,
    attacking_creature_ids: &[ObjectIdStr],
    legal_blockers_by_attacker: &BTreeMap<ObjectIdStr, Vec<ObjectIdStr>>,
    tier: TacticalTier,
    nodes: &mut u32,
) -> PlayerChoiceDto {
    let me = seat.to_player_id();
    let opp = seat.other().to_player_id();
    let my_life = g.player(me).life;
    let my_open = estimate_open_mana(g, me);
    let opp_open = estimate_open_mana(g, opp);

    let mut attackers: Vec<CreatureProfile> = attacking_creature_ids
        .iter()
        .filter_map(|s| parse_obj_id(s))
        .map(|id| build_creature_profile(g, id, me, opp_open))
        .collect();
    // Prioritize blocking the highest-power threats first!
    attackers.sort_by(|a, b| b.power.cmp(&a.power));

    let required = match g.pending() {
        Decision::DeclareBlockers { candidates, attackers, .. } => g.required_blocks(&candidates, &attackers),
        _ => vec![],
    };
    let mut used_blockers: Vec<_> = required.iter().map(|&(b, _)| b).collect();
    let mut blocks: Vec<_> = required.iter().map(|&(b, a)| BlockerDeclarationDto {
        blocker_id: obj_id_str(b),
        attacker_id: obj_id_str(a),
    }).collect();

    // Calculate total incoming damage if unblocked
    let mut remaining_incoming: i32 = attackers
        .iter()
        .map(|a| if a.double_strike { a.power * 2 } else { a.power }.max(0))
        .sum();

    for atk in &attackers {
        *nodes += 1;
        if required.iter().any(|&(_, a)| a == atk.id) && !atk.trample {
            remaining_incoming -= if atk.double_strike { atk.power * 2 } else { atk.power }.max(0);
            continue;
        }
        let atk_str = obj_id_str(atk.id);
        let Some(legal_strs) = legal_blockers_by_attacker.get(&atk_str) else { continue };
        let avail: Vec<CreatureProfile> = legal_strs
            .iter()
            .filter_map(|s| parse_obj_id(s))
            .filter(|id| !used_blockers.contains(id))
            .map(|id| build_creature_profile(g, id, opp, my_open))
            .collect();

        if avail.is_empty() {
            continue;
        }

        let atk_dmg = if atk.double_strike { atk.power * 2 } else { atk.power }.max(0);
        let facing_lethal = remaining_incoming >= my_life;

        let delayed_destroy = matches!(atk.name.as_str(), "Thicket Basilisk" | "Cockatrice")
            || g.battlefield.iter().any(|&a| g.obj(a).attached_to == Some(atk.id) && g.chars(a).name == "Venom");
        let loses_to_trigger = |blk: &CreatureProfile| delayed_destroy && !blk.can_regen
            && !g.chars(blk.id).types.has_subtype("Wall");

        // 1. Check for favorable single block (eat attacker without losing blocker, or positive-value trade)
        let mut best_single: Option<(i32, &CreatureProfile)> = None;
        for blk in &avail {
            let blk_kills = !atk.can_regen && (blk.power >= atk.toughness - atk.damage || blk.deathtouch);
            let atk_kills = !blk.can_regen && (atk.power >= blk.toughness - blk.damage || atk.deathtouch);
            let blk_fs = (blk.first_strike || blk.double_strike) && !atk.first_strike && !atk.double_strike;
            let atk_fs = (atk.first_strike || atk.double_strike) && !blk.first_strike && !blk.double_strike;

            let mut my_loss = if loses_to_trigger(blk) || (atk_kills && !(blk_fs && blk_kills)) { blk.threat_value } else { 0 };
            let opp_loss = if blk_kills && !(atk_fs && atk_kills) { atk.threat_value } else { 0 };

            // Extra reluctance to throw away mana dorks / pingers / Royal Assassin unless lethal!
            if !facing_lethal && my_loss > 0 && (blk.is_mana_dork || blk.is_pinger || blk.is_tapper_or_assassin) {
                my_loss += 30;
            }

            let dmg_prevented = if atk.trample {
                atk_dmg.min((blk.toughness - blk.damage).max(0))
            } else {
                atk_dmg
            };

            let life_saved_val = if facing_lethal {
                dmg_prevented * 60
            } else if my_life <= 8 {
                dmg_prevented * 24
            } else {
                match tier {
                    TacticalTier::Reckless => dmg_prevented * 8,
                    _ => dmg_prevented * 14,
                }
            };

            let score = opp_loss + life_saved_val - my_loss;
            if score > 0 && best_single.as_ref().is_none_or(|(bs, _)| score > *bs) {
                best_single = Some((score, blk));
            }
        }

        if let Some((_, blk)) = best_single {
            used_blockers.push(blk.id);
            blocks.push(BlockerDeclarationDto {
                blocker_id: obj_id_str(blk.id),
                attacker_id: atk_str.clone(),
            });
            let prevented = if atk.trample {
                atk_dmg.min((blk.toughness - blk.damage).max(0))
            } else {
                atk_dmg
            };
            remaining_incoming = (remaining_incoming - prevented).max(0);
            continue;
        }

        // 2. Check for profitable double-block to kill a huge attacker (e.g. Shivan Dragon / Serra Angel / Craw Wurm)
        if avail.len() >= 2 && !atk.can_regen {
            let mut best_pair: Option<(i32, &CreatureProfile, &CreatureProfile)> = None;
            for i in 0..avail.len() {
                for j in (i + 1)..avail.len() {
                    let (b1, b2) = (&avail[i], &avail[j]);
                    let combined_pow = b1.power + b2.power;
                    if combined_pow >= atk.toughness - atk.damage {
                        // Assume attacker kills the more valuable blocker it can kill
                        let lost_val = if (loses_to_trigger(b1) && loses_to_trigger(b2)) || atk.power >= b1.toughness + b2.toughness {
                            b1.threat_value + b2.threat_value
                        } else if atk.power >= b1.toughness && atk.power >= b2.toughness {
                            b1.threat_value.max(b2.threat_value)
                        } else if atk.power >= b1.toughness {
                            b1.threat_value
                        } else if atk.power >= b2.toughness {
                            b2.threat_value
                        } else {
                            0
                        };
                        let score = atk.threat_value + atk_dmg * 12 - lost_val;
                        if score > 10 && best_pair.as_ref().is_none_or(|(bs, _, _)| score > *bs) {
                            best_pair = Some((score, b1, b2));
                        }
                    }
                }
            }
            if let Some((_, b1, b2)) = best_pair {
                used_blockers.push(b1.id);
                used_blockers.push(b2.id);
                blocks.push(BlockerDeclarationDto {
                    blocker_id: obj_id_str(b1.id),
                    attacker_id: atk_str.clone(),
                });
                blocks.push(BlockerDeclarationDto {
                    blocker_id: obj_id_str(b2.id),
                    attacker_id: atk_str.clone(),
                });
                remaining_incoming = (remaining_incoming - atk_dmg).max(0);
            }
        }
    }

    PlayerChoiceDto::DeclareBlockers { blockers: blocks }
}

fn choose_combat_damage(
    g: &Game,
    _attacker_id: &str,
    total_damage: i32,
    has_trample: bool,
    blocker_ids: &[ObjectIdStr],
    defender_seat: SeatId,
) -> PlayerChoiceDto {
    let mut rem = total_damage;
    let mut assignments = Vec::new();
    for bid in blocker_ids {
        let lethal = parse_obj_id(bid)
            .map(|id| (g.chars(id).toughness.unwrap_or(1) - g.obj(id).damage).max(1))
            .unwrap_or(1);
        let amt = rem.min(lethal);
        assignments.push(DamageAssignmentDto {
            target_id: bid.clone(),
            amount: amt,
        });
        rem -= amt;
    }
    if rem > 0 {
        if has_trample {
            assignments.push(DamageAssignmentDto {
                target_id: defender_seat.as_str().to_string(),
                amount: rem,
            });
        } else if let Some(last) = assignments.last_mut() {
            last.amount += rem;
        }
    }
    PlayerChoiceDto::AssignCombatDamage { assignments }
}

// ---------------------------------------------------------------------------
// 5. Mid-Cast Interaction & Structured Decision Heuristics
// ---------------------------------------------------------------------------

fn choose_for_interaction(
    g: &Game,
    pi: &PendingInteraction,
    tier: TacticalTier,
    budget: u32,
    nodes: &mut u32,
    rng: &mut DetRng,
) -> PlayerChoiceDto {
    match pi {
        PendingInteraction::ManaColor { seat, colors, .. } => {
            choose_color_heuristic(g, *seat, colors)
        }
        PendingInteraction::Cast { seat, card, candidates, stage }
        | PendingInteraction::Activate { seat, source: card, candidates, stage, .. } => {
            let me = seat.to_player_id();
            let src_name = g.chars(ObjectId(*card)).name.clone();
            // Score all remaining candidate Actions directly!
            let mut best_action = &candidates[0];
            let mut best_val = i32::MIN;
            let mut ranked: Vec<_> = candidates.iter().collect();
            ranked.retain(|a| !matches!(a, Action::Cast { choices, .. }
                if buffs_enemy_host(g, me, &src_name, choices)
                    || (src_name == "Giant Growth" && !useful_growth(g, me, a, choices))));
            if src_name == "Lightning Bolt" {
                let leaving = pending_removals(g, me);
                ranked.retain(|a| !matches!(a, Action::Cast { choices, .. }
                    if redundant_bolt(&src_name, choices, &leaving)));
                if let Some(first) = ranked.first() {
                    best_action = first;
                }
            }
            if src_name == "Fireball" {
                ranked.sort_by_cached_key(|a| std::cmp::Reverse(match a {
                    Action::Cast { card, choices } => spell_macro_bonus(g, me, *card, choices, tier),
                    _ => 0,
                }));
            }
            for cand in ranked.into_iter().take(budget.min(32) as usize) {
                let mut sim = g.clone();
                *nodes += 1;
                if sim.submit(me, cand.clone()).is_ok() {
                    roll_forward_stack(&mut sim, me, 4);
                    let macro_b = match cand {
                        Action::Cast { card, choices } => spell_macro_bonus(g, me, *card, choices, tier),
                        Action::Activate { source, index, choices } => ability_macro_bonus(g, me, *source, *index, choices, tier),
                        _ => 0,
                    };
                    let v = eval_state(&sim, me, tier) + macro_b;
                    if v > best_val {
                        best_val = v;
                        best_action = cand;
                    }
                }
            }
            let _ = rng;
            let ch = match best_action {
                Action::Cast { choices, .. } | Action::Activate { choices, .. } => choices,
                _ => return PlayerChoiceDto::ChooseMode { mode_indices: vec![0] },
            };
            match stage {
                InteractionStage::ChooseSacrifice => PlayerChoiceDto::ChooseCards {
                    card_ids: ch.sacrifice.iter().copied().map(obj_id_str).collect(),
                },
                InteractionStage::ChooseMode => PlayerChoiceDto::ChooseMode {
                    mode_indices: if ch.modes.is_empty() { vec![0] } else { ch.modes.clone() },
                },
                InteractionStage::ChooseX => PlayerChoiceDto::ChooseXValue { x: ch.x },
                InteractionStage::ChooseTargets => PlayerChoiceDto::ChooseTargets {
                    confirmed_no_targets: ch.targets.iter().any(Vec::is_empty),
                    targets_by_requirement: ch
                        .targets
                        .iter()
                        .map(|slot| slot.iter().copied().map(target_to_str).collect())
                        .collect(),
                },
            }
        }
    }
}

fn choose_targets_heuristic(
    g: &Game,
    seat: SeatId,
    _source_id: &str,
    source_name: &str,
    requirements: &[TargetRequirementDto],
) -> PlayerChoiceDto {
    let me = seat.to_player_id();
    let opp = seat.other().to_player_id();
    let beneficial = matches!(
        source_name,
        "Giant Growth" | "Berserk" | "Ancestral Recall" | "Braingeyser" | "Healing Salve"
        | "Samite Healer" | "Alabaster Potion" | "Blessing" | "Unholy Strength" | "Holy Strength"
        | "Regeneration" | "Flight" | "Aspect of Wolf" | "Giant Strength" | "Firebreathing"
    );

    let mut targets_by_req = Vec::with_capacity(requirements.len());
    for req in requirements {
        let mut ranked: Vec<(i32, String)> = req
            .legal_target_ids
            .iter()
            .map(|t| {
                let score = match parse_target(t) {
                    Some(Target::Player(p)) => {
                        if beneficial {
                            if p == me { 100 } else { -100 }
                        } else if p == opp {
                            80
                        } else {
                            -200
                        }
                    }
                    Some(Target::Object(id)) => {
                        let own = g.obj(id).controller == me;
                        let val = if g.chars(id).types.has(CardType::Creature) {
                            build_creature_profile(g, id, opp, 0).threat_value
                        } else {
                            30
                        };
                        if beneficial {
                            if own { val } else { -val }
                        } else if !own {
                            val + 20
                        } else {
                            -val - 50
                        }
                    }
                    None => 0,
                };
                (score, t.clone())
            })
            .collect();
        ranked.sort_by(|a, b| b.0.cmp(&a.0));
        let count = req.min_targets.max(1).min(ranked.len());
        targets_by_req.push(ranked.into_iter().take(count).map(|(_, id)| id).collect());
    }
    PlayerChoiceDto::ChooseTargets {
        confirmed_no_targets: targets_by_req.iter().any(Vec::is_empty),
        targets_by_requirement: targets_by_req,
    }
}

fn choose_mode_heuristic(
    _g: &Game,
    _seat: SeatId,
    _source_name: &str,
    min_modes: usize,
    modes: &[ModalOptionDto],
) -> PlayerChoiceDto {
    let count = min_modes.max(1).min(modes.len());
    PlayerChoiceDto::ChooseMode {
        mode_indices: modes.iter().take(count).map(|m| m.mode_index).collect(),
    }
}

fn choose_x_heuristic(
    g: &Game,
    seat: SeatId,
    source_name: &str,
    min_x: u32,
    max_x: u32,
) -> PlayerChoiceDto {
    let me = seat.to_player_id();
    let opp = seat.other().to_player_id();
    let x = match source_name {
        "Mind Twist" => (g.player(opp).hand.len() as u32).clamp(min_x, max_x),
        "Channel" => {
            let safe = (g.player(me).life - 4).max(0) as u32;
            safe.clamp(min_x, max_x)
        }
        _ => max_x.max(min_x),
    };
    PlayerChoiceDto::ChooseXValue { x }
}

fn choose_cards_heuristic(
    g: &Game,
    seat: SeatId,
    prompt: &str,
    zone: ZoneId,
    min_cards: usize,
    max_cards: usize,
    legal_card_ids: &[ObjectIdStr],
) -> PlayerChoiceDto {
    let me = seat.to_player_id();
    let is_bad_choice = prompt.to_ascii_lowercase().contains("discard")
        || prompt.to_ascii_lowercase().contains("sacrifice");

    // Demonic Tutor / Search from library: pick highest-impact card!
    let mut ranked: Vec<(i32, ObjectIdStr)> = legal_card_ids
        .iter()
        .map(|cid| {
            let score = if let Some(id) = parse_obj_id(cid) {
                let d = &g.obj(id).def;
                let cmc = d.mana_cost.mana_value() as i32;
                let my_lands = g.permanents_of(me).iter().filter(|&&x| g.chars(x).types.has(CardType::Land)).count();
                if zone == ZoneId::Library {
                    // Tutoring: value bombs, removal, and needed lands
                    match d.name.as_str() {
                        "Ancestral Recall" | "Time Walk" | "Black Lotus" | "Sol Ring" => 150,
                        "Fireball" | "Lightning Bolt" | "Swords to Plowshares" | "Wrath of God" => 120,
                        "Shivan Dragon" | "Serra Angel" | "Sengir Vampire" | "Mahamoti Djinn" => 110,
                        _ if d.types.has(CardType::Land) => if my_lands < 3 { 130 } else { 15 },
                        _ => 40 + cmc * 8,
                    }
                } else if is_bad_choice {
                    // Discard/Sacrifice: higher score = prefer to keep (so we pick lowest score!)
                    if d.types.has(CardType::Land) {
                        if my_lands >= 5 { 5 } else { 65 }
                    } else if d.types.has(CardType::Creature) {
                        40 + d.pt.map(|(p, t)| p * 12 + t * 6).unwrap_or(10)
                    } else {
                        50 + cmc * 5
                    }
                } else {
                    50 + cmc * 10
                }
            } else {
                0
            };
            (score, cid.clone())
        })
        .collect();

    if is_bad_choice {
        ranked.sort_by(|a, b| a.0.cmp(&b.0)); // Pick worst cards to discard/sacrifice
    } else {
        ranked.sort_by(|a, b| b.0.cmp(&a.0)); // Pick best cards to tutor/keep
    }

    let count = if is_bad_choice {
        min_cards.min(ranked.len())
    } else {
        max_cards.min(ranked.len()).max(min_cards.min(ranked.len()))
    };

    PlayerChoiceDto::ChooseCards {
        card_ids: ranked.into_iter().take(count).map(|(_, id)| id).collect(),
    }
}

fn choose_color_heuristic(
    g: &Game,
    seat: SeatId,
    legal_colors: &[ManaColorDto],
) -> PlayerChoiceDto {
    let me = seat.to_player_id();
    // Pick the color most needed by cards in hand
    let mut demand = [0u32; 5];
    for &id in &g.player(me).hand {
        let mc = &g.obj(id).def.mana_cost;
        for i in 0..5 {
            demand[i] += mc.colored[i];
        }
    }
    let best = legal_colors
        .iter()
        .copied()
        .max_by_key(|c| demand[c.to_engine().index()])
        .unwrap_or(ManaColorDto::R);
    PlayerChoiceDto::ChooseColor { color: best }
}

// A speculative extra card is not worth entering burn range. Budget for
// the next attack even if the creatures are tapped now. Use only public
// permanents, never the opposing hand, library or campaign deck list.
fn sylvan_reserve(g: &Game, me: PlayerId) -> i32 {
    let opp = SeatId::from_player_id(me).other().to_player_id();
    let mut attack = 0;
    let mut burn = 0;
    for id in g.permanents_of(opp) {
        let c = g.chars(id);
        if c.types.has(CardType::Creature) && !c.has(&Keyword::Defender) {
            attack += c.power.unwrap_or(0).max(0);
        }
        if c.types.has_subtype("Mountain") || c.name == "Mox Ruby" {
            burn = 3;
        }
    }
    6 + attack + burn + scan_opp_tactical_context(g, opp).pinger_damage
}

fn choose_yes_no_heuristic(
    g: &Game,
    seat: SeatId,
    source_id: Option<&str>,
    _prompt: &str,
) -> PlayerChoiceDto {
    let me = seat.to_player_id();
    // Accept optional effects from own sources, decline harmful ones
    let answer = source_id
        .and_then(parse_obj_id)
        .map(|id| g.obj(id).controller == me)
        .unwrap_or(true);
    PlayerChoiceDto::YesNo { answer }
}

fn choose_random(decision: &DuelDecisionDto, rng: &mut DetRng) -> PlayerChoiceDto {
    match decision {
        DuelDecisionDto::Mulligan { .. } => PlayerChoiceDto::Mulligan {
            keep: true,
            bottom_card_ids: Some(vec![]),
        },
        DuelDecisionDto::Priority { legal_actions, .. } => {
            let non_mana: Vec<&LegalActionOptionDto> = legal_actions
                .iter()
                .filter(|a| a.is_mana_ability != Some(true))
                .collect();
            let pick = if non_mana.is_empty() {
                legal_actions.first().map(|a| a.action_id.clone()).unwrap_or_else(|| "pass".into())
            } else {
                non_mana[rng.pick_index(non_mana.len())].action_id.clone()
            };
            PlayerChoiceDto::Priority { action_id: pick }
        }
        DuelDecisionDto::DeclareAttackers { legal_attacker_ids, defending_seats, .. } => {
            let def = defending_seats.first().copied().unwrap_or(SeatId::Player);
            let attackers = legal_attacker_ids
                .iter()
                .filter(|_| (rng.next() & 1) == 1)
                .map(|id| AttackerDeclarationDto {
                    attacker_id: id.clone(),
                    defending_seat: def,
                })
                .collect();
            PlayerChoiceDto::DeclareAttackers { attackers }
        }
        DuelDecisionDto::DeclareBlockers { .. } => {
            PlayerChoiceDto::DeclareBlockers { blockers: vec![] }
        }
        DuelDecisionDto::DivideEffect { suggested, .. } => PlayerChoiceDto::DivideEffect {
            assignments: suggested.clone(),
        },
        DuelDecisionDto::AssignCombatDamage { total_damage, blocker_ids, defender_seat, .. } => {
            let target_id = blocker_ids
                .first()
                .cloned()
                .unwrap_or_else(|| defender_seat.as_str().to_string());
            PlayerChoiceDto::AssignCombatDamage {
                assignments: vec![DamageAssignmentDto {
                    target_id,
                    amount: *total_damage,
                }],
            }
        }
        DuelDecisionDto::ChooseTargets { requirements, .. } => PlayerChoiceDto::ChooseTargets {
            confirmed_no_targets: requirements.iter().any(|r| r.min_targets == 0),
            targets_by_requirement: requirements
                .iter()
                .map(|r| {
                    let count = r.min_targets.min(r.legal_target_ids.len());
                    r.legal_target_ids.iter().take(count).cloned().collect()
                })
                .collect(),
        },
        DuelDecisionDto::ChooseMode { min_modes, modes, .. } => PlayerChoiceDto::ChooseMode {
            mode_indices: modes.iter().take((*min_modes).max(1)).map(|m| m.mode_index).collect(),
        },
        DuelDecisionDto::ChooseXValue { min_x, max_x, .. } => {
            let span = max_x.saturating_sub(*min_x) + 1;
            PlayerChoiceDto::ChooseXValue {
                x: *min_x + (rng.next() as u32 % span.max(1)),
            }
        }
        DuelDecisionDto::ChooseCards { min_cards, legal_card_ids, .. } => {
            PlayerChoiceDto::ChooseCards {
                card_ids: legal_card_ids.iter().take(*min_cards).cloned().collect(),
            }
        }
        DuelDecisionDto::ChooseColor { legal_colors, .. } => PlayerChoiceDto::ChooseColor {
            color: legal_colors
                .get(rng.pick_index(legal_colors.len()))
                .copied()
                .unwrap_or(ManaColorDto::R),
        },
        DuelDecisionDto::YesNo { .. } => PlayerChoiceDto::YesNo {
            answer: (rng.next() & 1) == 1,
        },
        DuelDecisionDto::ChooseManaPayment { available_pool, .. } => {
            PlayerChoiceDto::ChooseManaPayment {
                payment: *available_pool,
            }
        }
    }
}
