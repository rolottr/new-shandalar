//! Bridge between `mtg_engine` (`Game`, `Decision`, `Action`, `Event`) and `DuelPort` DTOs.

use std::collections::BTreeMap;

use mtg_engine::card::{CardType, CostPart, CounterKind, Keyword, ManaProduce, Supertype, TypeLine};
use mtg_engine::decision::{Action, Decision, Opt, Purpose};
use mtg_engine::events::Event;
use mtg_engine::mana::{Color, ManaCost, Shard};
use mtg_engine::{Game, ObjectId, PlayerId, Step, Target, Zone};
use serde::{Deserialize, Serialize};

use crate::protocol::*;

/// Multi-step interactive cast/activation/mana-color state stored in a session.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PendingInteraction {
    Cast {
        seat: SeatId,
        card: u32,
        /// Filtered list of all legal `Action::Cast` candidates matching this card & stage
        candidates: Vec<Action>,
        stage: InteractionStage,
    },
    Activate {
        seat: SeatId,
        source: u32,
        ability_index: usize,
        candidates: Vec<Action>,
        stage: InteractionStage,
    },
    ManaColor {
        seat: SeatId,
        source: u32,
        ability_index: usize,
        colors: Vec<ManaColorDto>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InteractionStage {
    ChooseMode,
    ChooseX,
    ChooseTargets,
    ChooseSacrifice,
}

pub fn obj_id_str(id: ObjectId) -> ObjectIdStr {
    format!("obj_{}", id.0)
}

pub fn parse_obj_id(s: &str) -> Option<ObjectId> {
    let raw = s.strip_prefix("obj_").unwrap_or(s);
    raw.parse::<u32>().ok().map(ObjectId)
}

pub fn target_to_str(t: Target) -> String {
    match t {
        Target::Player(p) => SeatId::from_player_id(p).as_str().to_string(),
        Target::Object(o) => obj_id_str(o),
    }
}

pub fn parse_target(s: &str) -> Option<Target> {
    match s {
        "player" => Some(Target::Player(PlayerId(0))),
        "opponent" => Some(Target::Player(PlayerId(1))),
        other => parse_obj_id(other).map(Target::Object),
    }
}

pub fn map_zone(z: Zone) -> ZoneId {
    match z {
        Zone::Library => ZoneId::Library,
        Zone::Hand => ZoneId::Hand,
        Zone::Battlefield | Zone::PhasedOut => ZoneId::Battlefield,
        Zone::Graveyard => ZoneId::Graveyard,
        Zone::Ante => ZoneId::Ante,
        Zone::Stack => ZoneId::Stack,
        Zone::Exile | Zone::Sideboard | Zone::Gone => ZoneId::Exile,
        Zone::Command => ZoneId::Command,
    }
}

pub fn map_step(step: Step) -> (PhaseId, StepId) {
    match step {
        Step::Untap => (PhaseId::Beginning, StepId::Untap),
        Step::Upkeep => (PhaseId::Beginning, StepId::Upkeep),
        Step::Draw => (PhaseId::Beginning, StepId::Draw),
        Step::Main1 => (PhaseId::PrecombatMain, StepId::Main),
        Step::BeginCombat => (PhaseId::Combat, StepId::BeginningOfCombat),
        Step::DeclareAttackers => (PhaseId::Combat, StepId::DeclareAttackers),
        Step::DeclareBlockers => (PhaseId::Combat, StepId::DeclareBlockers),
        Step::FirstStrikeDamage => (PhaseId::Combat, StepId::FirstStrikeDamage),
        Step::CombatDamage => (PhaseId::Combat, StepId::CombatDamage),
        Step::EndCombat => (PhaseId::Combat, StepId::EndOfCombat),
        Step::Main2 => (PhaseId::PostcombatMain, StepId::Main),
        Step::End => (PhaseId::Ending, StepId::End),
        Step::Cleanup => (PhaseId::Ending, StepId::Cleanup),
    }
}

pub fn format_mana_cost(cost: &ManaCost) -> String {
    let mut out = String::new();
    for _ in 0..cost.x {
        out.push_str("{X}");
    }
    if cost.generic > 0 {
        out.push_str(&format!("{{{}}}", cost.generic));
    }
    for _ in 0..cost.colorless {
        out.push_str("{C}");
    }
    let syms = ['W', 'U', 'B', 'R', 'G'];
    for (i, sym) in syms.iter().enumerate() {
        for _ in 0..cost.colored[i] {
            out.push('{');
            out.push(*sym);
            out.push('}');
        }
    }
    for shard in &cost.shards {
        match shard {
            Shard::Hybrid(a, b) => out.push_str(&format!("{{{:?}/{:?}}}", a, b)),
            Shard::TwoOr(c) => out.push_str(&format!("{{2/{:?}}}", c)),
            Shard::Phyrexian(c) => out.push_str(&format!("{{{:?}/P}}", c)),
            Shard::PhyrexianHybrid(a, b) => out.push_str(&format!("{{{:?}/{:?}/P}}", a, b)),
            Shard::ColorlessOr(c) => out.push_str(&format!("{{C/{:?}}}", c)),
        }
    }
    out
}

pub fn format_type_line(tl: &TypeLine) -> String {
    let mut left: Vec<String> = Vec::new();
    for st in &tl.supertypes {
        left.push(format!("{st:?}"));
    }
    for t in &tl.types {
        left.push(format!("{t:?}"));
    }
    let mut s = left.join(" ");
    if !tl.subtypes.is_empty() {
        if !s.is_empty() {
            s.push_str(" — ");
        }
        s.push_str(&tl.subtypes.join(" "));
    }
    s
}

pub fn format_keyword(kw: &Keyword) -> String {
    match kw {
        Keyword::Flying => "Flying".into(),
        Keyword::Reach => "Reach".into(),
        Keyword::Trample => "Trample".into(),
        Keyword::Vigilance => "Vigilance".into(),
        Keyword::Haste => "Haste".into(),
        Keyword::FirstStrike => "First Strike".into(),
        Keyword::DoubleStrike => "Double Strike".into(),
        Keyword::Deathtouch => "Deathtouch".into(),
        Keyword::Lifelink => "Lifelink".into(),
        Keyword::Menace => "Menace".into(),
        Keyword::Defender => "Defender".into(),
        Keyword::Flash => "Flash".into(),
        Keyword::Hexproof => "Hexproof".into(),
        Keyword::Shroud => "Shroud".into(),
        Keyword::Indestructible => "Indestructible".into(),
        Keyword::Intimidate => "Intimidate".into(),
        Keyword::Fear => "Fear".into(),
        Keyword::Landwalk(land) => format!("{land}walk"),
        Keyword::Protection(c) => format!("Protection from {}", c.word().to_lowercase()),
        Keyword::Enchant(_) => "Enchant".into(),
        Keyword::AllMustBlock(_) => "Must be blocked by all able creatures".into(),
        other => format!("{other:?}").split(['(', '{']).next().unwrap_or("").trim().into(),
    }
}

pub fn format_counter_kind(k: &CounterKind) -> String {
    match k {
        CounterKind::P1P1 => "+1/+1".into(),
        CounterKind::M1M1 => "-1/-1".into(),
        CounterKind::Named(s) => s.clone(),
    }
}

pub fn parse_counter_kind(s: &str) -> CounterKind {
    match s.trim() {
        "+1/+1" | "P1P1" => CounterKind::P1P1,
        "-1/-1" | "M1M1" => CounterKind::M1M1,
        other => CounterKind::parse(other),
    }
}

pub fn observable_card(g: &Game, id: ObjectId) -> ObservableCardDto {
    let o = g.obj(id);
    let c = g.chars(id);
    ObservableCardDto {
        object_id: obj_id_str(id),
        card_name: c.name.clone(),
        owner: SeatId::from_player_id(o.owner),
        controller: SeatId::from_player_id(o.controller),
        mana_cost: format_mana_cost(&o.def.mana_cost),
        colors: c.colors.iter().copied().map(ManaColorDto::from_engine).collect(),
        type_line: format_type_line(&c.types),
        is_token: o.token.then_some(true),
    }
}

pub fn observable_permanent(g: &Game, id: ObjectId, viewer: PlayerId) -> ObservablePermanentDto {
    let o = g.obj(id);
    let c = g.chars(id);
    let card_name = if o.form.face_down && !g.knows(viewer, id) {
        "Face-down Permanent".to_string()
    } else {
        c.name.clone()
    };
    let mut counters = BTreeMap::new();
    for (k, &n) in &o.counters {
        if n != 0 {
            counters.insert(format_counter_kind(k), n);
        }
    }
    let attachments: Vec<ObjectIdStr> = g
        .battlefield
        .iter()
        .copied()
        .filter(|&other| g.obj(other).attached_to == Some(id))
        .map(obj_id_str)
        .collect();

    let (attacking_seat, blocking_ids, blocked_by_ids) = if let Some(combat) = &g.combat {
        let atk = combat.attackers.iter().find(|(a, _)| *a == id).and_then(|(_, tgt)| {
            match tgt {
                Target::Player(p) => Some(SeatId::from_player_id(*p)),
                Target::Object(o) => Some(SeatId::from_player_id(g.obj(*o).controller)),
            }
        });
        let blks: Vec<ObjectIdStr> = combat
            .blocks
            .iter()
            .filter(|(b, _)| *b == id)
            .map(|(_, a)| obj_id_str(*a))
            .collect();
        let blk_by: Vec<ObjectIdStr> = combat
            .blocks
            .iter()
            .filter(|(_, a)| *a == id)
            .map(|(b, _)| obj_id_str(*b))
            .collect();
        (
            atk,
            (!blks.is_empty()).then_some(blks),
            (!blk_by.is_empty()).then_some(blk_by),
        )
    } else {
        (None, None, None)
    };

    ObservablePermanentDto {
        object_id: obj_id_str(id),
        card_name,
        owner: SeatId::from_player_id(o.owner),
        controller: SeatId::from_player_id(o.controller),
        mana_cost: format_mana_cost(&o.def.mana_cost),
        colors: c.colors.iter().copied().map(ManaColorDto::from_engine).collect(),
        type_line: format_type_line(&c.types),
        is_token: o.token.then_some(true),
        tapped: o.tapped,
        summoning_sick: g.summoning_sick_for_abilities(id),
        power: c.power,
        toughness: c.toughness,
        damage_marked: o.damage,
        keywords: c.keywords.iter().map(format_keyword).collect(),
        counters,
        attached_to_id: o.attached_to.map(obj_id_str),
        attachments,
        regeneration_shields: o.regen_shields,
        chosen_value: g.memory(id).and_then(|memory| match c.name.as_str() {
            "Aswan Jaguar" => memory.chosen_types.first().cloned(),
            "Gem Bazaar" | "Rainbow Knights" => memory.chosen_colors.first().map(|color| match color {
                Color::W => "White", Color::U => "Blue", Color::B => "Black",
                Color::R => "Red", Color::G => "Green",
            }.to_string()),
            _ => None,
        }),
        attacking_seat,
        blocking_ids,
        blocked_by_ids,
    }
}

pub fn build_view(
    g: &Game,
    viewer_seat: SeatId,
    rules: &DuelRulesConfigDto,
    outcome: Option<DuelOutcomeDto>,
    last_event_seq: u64,
) -> ObservableDuelViewDto {
    let viewer = viewer_seat.to_player_id();
    let opp_seat = viewer_seat.other();
    let opp = opp_seat.to_player_id();
    let (phase, step) = map_step(g.step);

    let self_p = g.player(viewer);
    let opp_p = g.player(opp);

    let self_limit = g.land_plays_limit(viewer);
    let self_lands_rem = if self_limit == u32::MAX {
        99
    } else {
        self_limit.saturating_sub(self_p.lands_played)
    };
    let opp_limit = g.land_plays_limit(opp);
    let opp_lands_rem = if opp_limit == u32::MAX {
        99
    } else {
        opp_limit.saturating_sub(opp_p.lands_played)
    };

    // Strict hidden-information masking:
    // Opponent hand NEVER leaks; only explicitly revealed/known hand cards appear in `revealed_hand_cards`.
    // Library contents/order NEVER leak for either player; only `library_count` is returned.
    let gv = g.view_for(viewer);
    let opp_sv = gv.seats.iter().find(|s| s.id == opp);
    let revealed_hand_cards: Vec<ObservableCardDto> = if let Some(sv) = opp_sv {
        if let Some(full_hand) = &sv.hand {
            // Only populated if viewer explicitly has Telepathy / Glasses of Urza / Mindslaver effect
            full_hand.iter().map(|cv| observable_card(g, cv.id)).collect()
        } else {
            sv.known_hand.iter().map(|cv| observable_card(g, cv.id)).collect()
        }
    } else {
        vec![]
    };

    // Retain a stable target identity for a face-down card, never its printed
    // characteristics, unless the viewer has permission to look at it.
    let exile_card = |&id: &ObjectId| {
        if g.knows(viewer, id) {
            return observable_card(g, id);
        }
        let owner = SeatId::from_player_id(g.obj(id).owner);
        ObservableCardDto {
            object_id: obj_id_str(id),
            card_name: String::new(),
            owner,
            controller: owner,
            mana_cost: String::new(),
            colors: vec![],
            type_line: String::new(),
            is_token: None,
        }
    };
    let self_state = ObservableSelfStateDto {
        seat: viewer_seat,
        life: self_p.life,
        mana_pool: ManaPoolDto::from_counts(self_p.pool.counts()),
        land_plays_remaining: self_lands_rem,
        hand: self_p.hand.iter().map(|&id| observable_card(g, id)).collect(),
        library_count: self_p.library.len(),
        graveyard: self_p.graveyard.iter().map(|&id| observable_card(g, id)).collect(),
        exile: self_p.exile.iter().map(exile_card).collect(),
        ante: self_p.ante.iter().map(|&id| observable_card(g, id)).collect(),
    };

    let opponent = ObservableOpponentStateDto {
        seat: opp_seat,
        life: opp_p.life,
        mana_pool: ManaPoolDto::from_counts(opp_p.pool.counts()),
        land_plays_remaining: opp_lands_rem,
        hand_count: opp_p.hand.len(),
        revealed_hand_cards,
        library_count: opp_p.library.len(),
        graveyard: opp_p.graveyard.iter().map(|&id| observable_card(g, id)).collect(),
        exile: opp_p.exile.iter().map(exile_card).collect(),
        ante: opp_p.ante.iter().map(|&id| observable_card(g, id)).collect(),
    };

    let battlefield: Vec<ObservablePermanentDto> = g
        .battlefield
        .iter()
        .map(|&id| observable_permanent(g, id, viewer))
        .collect();

    let stack: Vec<ObservableStackItemDto> = g
        .stack
        .iter()
        .enumerate()
        .map(|(idx, item)| {
            let src_name = g.chars(item.source).name.clone();
            let kind = if item.is_spell() {
                "spell"
            } else if item.ctx.more.as_ref().is_some_and(|m| m.triggered) {
                "triggered_ability"
            } else {
                "activated_ability"
            };
            let targets: Vec<String> = item
                .targets
                .iter()
                .flatten()
                .copied()
                .map(target_to_str)
                .collect();
            let desc = if item.is_spell() {
                if item.x > 0 {
                    format!("{src_name} (X={})", item.x)
                } else {
                    src_name.clone()
                }
            } else if let Some(label) = item.ability.as_deref().and_then(|a| upkeep_label(&src_name, a)) {
                format!("{src_name} — {label}")
            } else {
                format!("{src_name} ability")
            };
            ObservableStackItemDto {
                object_id: item
                    .card
                    .map(obj_id_str)
                    .unwrap_or_else(|| format!("stack_{idx}_{}", item.source.0)),
                kind: kind.to_string(),
                card_name: src_name,
                source_id: obj_id_str(item.source),
                controller: SeatId::from_player_id(item.controller),
                targets,
                divisions: item.ctx.more.iter().flat_map(|m| &m.divisions)
                    .flat_map(|(slot, amounts)| item.targets.get(*slot).into_iter().flatten().zip(amounts))
                    .map(|(&target, &amount)| DamageAssignmentDto { target_id: target_to_str(target), amount })
                    .collect(),
                x_value: (item.x > 0).then_some(item.x),
                is_copy: (item.is_spell() && g.obj(item.source).token).then_some(true),
                description: desc,
            }
        })
        .collect();

    // Only the deciding viewer sees cards presented by a search or arrangement.
    // A search grants access to the matching cards, never their library order.
    let mut choice_cards = Vec::new();
    if gv.pending.player() == Some(viewer) {
        match &gv.pending {
            Decision::PickCards { options, purpose, .. } => {
                for &id in options {
                    let card = g.obj(id);
                    if g.knows(viewer, id) || (matches!(purpose, Purpose::Search)
                        && card.zone == Zone::Library && card.owner == viewer) {
                        choice_cards.push(observable_card(g, id));
                    }
                }
                if matches!(purpose, Purpose::Search) {
                    choice_cards.sort_by(|a, b| (&a.card_name, &a.object_id).cmp(&(&b.card_name, &b.object_id)));
                }
            }
            Decision::PickOptions { source: Some(source), .. } if g.chars(*source).name == "Visions" => {
                choice_cards.extend(g.peek_subjects().iter().copied()
                    .filter(|&id| g.knows(viewer, id)).map(|id| observable_card(g, id)));
            }
            Decision::Arrange { cards, .. } => {
                choice_cards.extend(cards.iter().map(|&id| observable_card(g, id)));
            }
            _ => {}
        }
    }

    ObservableDuelViewDto {
        choice_cards,
        viewer_seat,
        turn_number: g.turn,
        active_seat: SeatId::from_player_id(g.active),
        priority_seat: g.priority.map(SeatId::from_player_id),
        phase,
        step,
        rules: rules.clone(),
        self_state,
        opponent,
        battlefield,
        stack,
        outcome,
        last_event_seq,
    }
}

pub fn build_outcome(
    g: &Game,
    arzakon_mode: bool,
    opponent_life_lost: i32,
) -> Option<DuelOutcomeDto> {
    let winners = g.game_over.as_ref()?;
    let winner = if winners.len() == 1 {
        SeatId::from_player_id(winners[0]).as_str().to_string()
    } else {
        "draw".to_string()
    };
    let p0 = g.player(PlayerId(0));
    let p1 = g.player(PlayerId(1));
    let reason = if g.conceded == Some(p0.id) {
        "Player conceded the duel.".to_string()
    } else if g.conceded == Some(p1.id) {
        "Opponent conceded the duel.".to_string()
    } else if p0.lost && p1.lost {
        "Simultaneous game loss".to_string()
    } else if p1.drew_from_empty {
        "Opponent decked out".to_string()
    } else if p0.drew_from_empty {
        "Player decked out".to_string()
    } else if p1.life <= 0 {
        "Opponent reduced to 0 life".to_string()
    } else if p0.life <= 0 {
        "Player reduced to 0 life".to_string()
    } else if g.poison(p1.id) >= 10 {
        "Opponent received ten poison counters".to_string()
    } else if g.poison(p0.id) >= 10 {
        "Player received ten poison counters".to_string()
    } else {
        "Game ended".to_string()
    };
    // Count each physical card once, including exchanges that are permanent even on a draw.
    let mut cards_gained = Vec::new();
    let mut cards_lost = Vec::new();
    if g.ante_enabled {
        for obj in &g.objects {
            if obj.token || obj.zone == Zone::Gone || obj.moved_to.is_some() {
                continue;
            }
            let owner = if obj.zone == Zone::Ante && winners.len() == 1 { winners[0] } else { obj.owner };
            if owner != obj.original_owner {
                let into = if owner == p0.id { &mut cards_gained } else { &mut cards_lost };
                into.push(obj.card.name.clone());
            }
        }
    }
    Some(DuelOutcomeDto {
        cards_gained,
        cards_lost,
        winner,
        reason,
        final_life: FinalLifeDto {
            player: p0.life,
            opponent: p1.life,
        },
        turns_played: g.turn,
        opponent_life_lost: arzakon_mode.then_some(opponent_life_lost.max(0)),
    })
}

/// Convert `mtg_engine::Event` slice into ordered incremental `DuelEventDto` deltas.
pub fn map_events(
    g: &Game,
    raw_events: &[Event],
    seq: &mut u64,
    opponent_life_lost: &mut i32,
    arzakon_mode: bool,
) -> Vec<DuelEventDto> {
    let mut out = Vec::with_capacity(raw_events.len());
    let next_seq = |s: &mut u64| -> u64 {
        *s += 1;
        *s
    };

    for ev in raw_events {
        match ev {
            Event::StepBegan { turn, step, active } => {
                if *step == Step::Untap {
                    out.push(DuelEventDto::TurnStarted {
                        seq: next_seq(seq),
                        turn_number: *turn,
                        active_seat: SeatId::from_player_id(*active),
                        is_extra_turn: false,
                    });
                }
                let (phase, step_id) = map_step(*step);
                out.push(DuelEventDto::PhaseChanged {
                    seq: next_seq(seq),
                    phase,
                    step: step_id,
                });
            }
            Event::ZoneChanged { from, to, card, from_zone, to_zone } => {
                let obj = if to.index() < g.objects.len() {
                    g.obj(*to)
                } else {
                    g.obj(*from)
                };
                // Hide card name when moving between hidden zones (library <-> hand) for opponent
                let hidden_exile = (*to_zone == Zone::Exile && !g.is_public(*to))
                    || (*from_zone == Zone::Exile && matches!(to_zone, Zone::Library | Zone::Hand));
                let name = if hidden_exile || matches!((*from_zone, *to_zone), (Zone::Library, Zone::Hand) | (Zone::Hand, Zone::Library)) {
                    None
                } else {
                    Some(card.clone())
                };
                out.push(DuelEventDto::ZoneChanged {
                    seq: next_seq(seq),
                    object_id: obj_id_str(*to),
                    is_token: (obj.token || (*from_zone == Zone::Battlefield && g.obj(*from).token)).then_some(true),
                    destroyed: (*from_zone == Zone::Battlefield && raw_events.iter().any(|e|
                        matches!(e, Event::Destroyed { card, .. } if card == from))).then_some(true),
                    card_name: name,
                    from: map_zone(*from_zone),
                    to: map_zone(*to_zone),
                    owner: SeatId::from_player_id(obj.owner),
                    controller: SeatId::from_player_id(obj.controller),
                });
            }
            Event::SpellCast { player, card, targets } => {
                let name = g.chars(*card).name.clone();
                let x = g.obj(*card).x;
                out.push(DuelEventDto::SpellCast {
                    seq: next_seq(seq),
                    object_id: obj_id_str(*card),
                    card_name: name,
                    caster: SeatId::from_player_id(*player),
                    targets: targets.iter().flatten().copied().map(target_to_str).collect(),
                    x_value: (x > 0).then_some(x),
                    is_copy: None,
                });
            }
            Event::SpellCopied { player, card } => {
                let name = g.chars(*card).name.clone();
                out.push(DuelEventDto::SpellCast {
                    seq: next_seq(seq),
                    object_id: obj_id_str(*card),
                    card_name: name,
                    caster: SeatId::from_player_id(*player),
                    targets: vec![],
                    x_value: None,
                    is_copy: Some(true),
                });
            }
            Event::AbilityActivated { player, source } => {
                let name = g.chars(*source).name.clone();
                out.push(DuelEventDto::AbilityActivated {
                    seq: next_seq(seq),
                    stack_object_id: obj_id_str(*source),
                    source_id: obj_id_str(*source),
                    controller: SeatId::from_player_id(*player),
                    description: format!("{name} ability"),
                    targets: vec![],
                });
            }
            Event::TriggerPut { player, source } => {
                let name = g.chars(*source).name.clone();
                out.push(DuelEventDto::AbilityTriggered {
                    seq: next_seq(seq),
                    stack_object_id: obj_id_str(*source),
                    source_id: obj_id_str(*source),
                    controller: SeatId::from_player_id(*player),
                    description: format!("{name} triggered"),
                });
            }
            Event::Resolved { source } => {
                let name = (source.index() < g.objects.len()).then(|| g.chars(*source).name.clone());
                out.push(DuelEventDto::StackResolved {
                    seq: next_seq(seq),
                    stack_object_id: obj_id_str(*source),
                    card_name: name,
                    countered: None,
                    fizzled: None,
                });
            }
            Event::Countered { card } | Event::Fizzled { source: card } => {
                let name = (card.index() < g.objects.len()).then(|| g.chars(*card).name.clone());
                out.push(DuelEventDto::StackResolved {
                    seq: next_seq(seq),
                    stack_object_id: obj_id_str(*card),
                    card_name: name,
                    countered: matches!(ev, Event::Countered { .. }).then_some(true),
                    fizzled: matches!(ev, Event::Fizzled { .. }).then_some(true),
                });
            }
            Event::Regenerated { card } => {
                out.push(DuelEventDto::Regenerated {
                    seq: next_seq(seq),
                    object_id: obj_id_str(*card),
                    card_name: g.chars(*card).name.clone(),
                });
            }
            Event::Tapped { card } => {
                out.push(DuelEventDto::PermanentTapped {
                    seq: next_seq(seq),
                    object_id: obj_id_str(*card),
                    tapped: true,
                });
            }
            Event::Untapped { card } => {
                out.push(DuelEventDto::PermanentTapped {
                    seq: next_seq(seq),
                    object_id: obj_id_str(*card),
                    tapped: false,
                });
            }
            Event::Damage { source, target, amount, combat } => {
                out.push(DuelEventDto::DamageDealt {
                    seq: next_seq(seq),
                    source_id: obj_id_str(*source),
                    target_id: target_to_str(*target),
                    amount: *amount,
                    is_combat: *combat,
                });
            }
            Event::DamagePrevented { source, target, amount } => {
                out.push(DuelEventDto::DamagePrevented {
                    seq: next_seq(seq),
                    source_id: obj_id_str(*source),
                    target_id: target_to_str(*target),
                    prevented_amount: *amount,
                    prevention_source_id: obj_id_str(*source),
                });
            }
            Event::LifeChanged { player, delta, life } => {
                if *player == PlayerId(1) && *delta < 0 {
                    *opponent_life_lost += -*delta;
                }
                out.push(DuelEventDto::LifeChanged {
                    seq: next_seq(seq),
                    seat: SeatId::from_player_id(*player),
                    delta: *delta,
                    new_life: *life,
                    reason: if *delta < 0 { "life_loss" } else { "life_gain" }.to_string(),
                });
            }
            Event::ManaBurned { player, amount, life } => {
                out.push(DuelEventDto::ManaBurned {
                    seq: next_seq(seq),
                    seat: SeatId::from_player_id(*player),
                    amount: *amount,
                    new_life: *life,
                });
            }
            Event::ManaAdded { player, colors } => {
                let syms = [
                    ManaSymbolDto::W,
                    ManaSymbolDto::U,
                    ManaSymbolDto::B,
                    ManaSymbolDto::R,
                    ManaSymbolDto::G,
                    ManaSymbolDto::C,
                ];
                for (i, sym) in syms.iter().enumerate() {
                    if (colors & (1 << i)) != 0 {
                        out.push(DuelEventDto::ManaAdded {
                            seq: next_seq(seq),
                            seat: SeatId::from_player_id(*player),
                            source_id: String::new(),
                            color: *sym,
                            amount: 1,
                        });
                    }
                }
            }
            Event::CountersAdded { card, kind, amount } => {
                let new_count = g.obj(*card).counters.get(kind).copied().unwrap_or(0);
                out.push(DuelEventDto::CounterChanged {
                    seq: next_seq(seq),
                    object_id: obj_id_str(*card),
                    counter_type: format_counter_kind(kind),
                    delta: *amount,
                    new_count,
                });
            }
            Event::CountersRemoved { card, kind, amount } => {
                let new_count = g.obj(*card).counters.get(kind).copied().unwrap_or(0);
                out.push(DuelEventDto::CounterChanged {
                    seq: next_seq(seq),
                    object_id: obj_id_str(*card),
                    counter_type: format_counter_kind(kind),
                    delta: -*amount,
                    new_count,
                });
            }
            Event::Attached { card, to } => {
                out.push(DuelEventDto::AttachmentChanged {
                    seq: next_seq(seq),
                    aura_or_equipment_id: obj_id_str(*card),
                    attached_to_id: Some(obj_id_str(*to)),
                });
            }
            Event::Unattached { card, .. } => {
                out.push(DuelEventDto::AttachmentChanged {
                    seq: next_seq(seq),
                    aura_or_equipment_id: obj_id_str(*card),
                    attached_to_id: None,
                });
            }
            Event::ControlChanged { card, controller } => {
                let new_c = SeatId::from_player_id(*controller);
                out.push(DuelEventDto::ControllerChanged {
                    seq: next_seq(seq),
                    object_id: obj_id_str(*card),
                    previous_controller: new_c.other(),
                    new_controller: new_c,
                });
            }
            Event::AttackersDeclared { attackers } => {
                let list = attackers
                    .iter()
                    .map(|(a, t)| AttackerDeclarationDto {
                        attacker_id: obj_id_str(*a),
                        defending_seat: match t {
                            Target::Player(p) => SeatId::from_player_id(*p),
                            Target::Object(o) => SeatId::from_player_id(g.obj(*o).controller),
                        },
                    })
                    .collect();
                out.push(DuelEventDto::CombatAttackersDeclared {
                    seq: next_seq(seq),
                    attackers: list,
                });
            }
            Event::BlockersDeclared { blocks, .. } => {
                let list = blocks
                    .iter()
                    .map(|(b, a)| BlockerDeclarationDto {
                        blocker_id: obj_id_str(*b),
                        attacker_id: obj_id_str(*a),
                    })
                    .collect();
                out.push(DuelEventDto::CombatBlockersDeclared {
                    seq: next_seq(seq),
                    blockers: list,
                });
            }
            Event::Discarded { player, card } => {
                out.push(DuelEventDto::CardDiscarded {
                    seq: next_seq(seq),
                    seat: SeatId::from_player_id(*player),
                    object_id: obj_id_str(*card),
                    card_name: g.chars(*card).name.clone(),
                    random: false,
                });
            }
            Event::PlayerLost { player } => {
                out.push(DuelEventDto::PlayerLost {
                    seq: next_seq(seq),
                    seat: SeatId::from_player_id(*player),
                    reason: "Lost the duel".into(),
                });
            }
            Event::GameOver { .. } => {
                if let Some(outcome) = build_outcome(g, arzakon_mode, *opponent_life_lost) {
                    out.push(DuelEventDto::GameEnded {
                        seq: next_seq(seq),
                        outcome,
                    });
                }
            }
            _ => {}
        }
    }
    out
}

/// Group legal priority actions into clean, UI-friendly `LegalActionOptionDto` items.
pub fn build_priority_options(g: &Game, player: PlayerId) -> Vec<LegalActionOptionDto> {
    let raw = g.legal_actions(player);
    let mut out = Vec::new();
    let mut seen_cast: Vec<u32> = Vec::new();
    let mut seen_act: Vec<(u32, usize)> = Vec::new();
    let mut seen_mana: Vec<(u32, usize)> = Vec::new();

    for a in &raw {
        match a {
            Action::Pass => {
                out.push(LegalActionOptionDto {
                    action_id: "pass".into(),
                    kind: LegalActionKind::Pass,
                    source_id: None,
                    card_name: None,
                    ability_index: None,
                    description: "Pass priority".into(),
                    is_mana_ability: None,
                });
            }
            Action::PlayLand { card, back } => {
                let name = g.chars(*card).name.clone();
                let suffix = if *back { ":back" } else { "" };
                out.push(LegalActionOptionDto {
                    action_id: format!("land:{}{}", card.0, suffix),
                    kind: LegalActionKind::PlayLand,
                    source_id: Some(obj_id_str(*card)),
                    card_name: Some(name.clone()),
                    ability_index: None,
                    description: format!("Play {name}"),
                    is_mana_ability: None,
                });
            }
            Action::Cast { card, .. } => {
                if !seen_cast.contains(&card.0) {
                    seen_cast.push(card.0);
                    let name = g.chars(*card).name.clone();
                    let cost = format_mana_cost(&g.obj(*card).def.mana_cost);
                    let desc = if cost.is_empty() {
                        format!("Cast {name}")
                    } else {
                        format!("Cast {name} ({cost})")
                    };
                    out.push(LegalActionOptionDto {
                        action_id: format!("cast:{}", card.0),
                        kind: LegalActionKind::CastSpell,
                        source_id: Some(obj_id_str(*card)),
                        card_name: Some(name),
                        ability_index: None,
                        description: desc,
                        is_mana_ability: None,
                    });
                }
            }
            Action::Activate { source, index, .. } => {
                if !seen_act.contains(&(source.0, *index)) {
                    seen_act.push((source.0, *index));
                    let name = g.chars(*source).name.clone();
                    out.push(LegalActionOptionDto {
                        action_id: format!("act:{}:{}", source.0, index),
                        kind: LegalActionKind::ActivateAbility,
                        source_id: Some(obj_id_str(*source)),
                        card_name: Some(name.clone()),
                        ability_index: Some(*index),
                        description: match (name.as_str(), *index) {
                            ("Guardian Angel", _) => "Guardian Angel — Pay {1} to prevent 1 damage".into(),
                            ("Mishra's Factory", 0) => "Become a 2/2 Assembly-Worker".into(),
                            ("Mishra's Factory", 1) => "Give an Assembly-Worker +1/+1".into(),
                            ("Strip Mine", _) => "Sacrifice Strip Mine to destroy a land".into(),
                            (_, 0) if name.ends_with(" Mana Battery") => "Pay {2} and tap to add a charge counter".into(),
                            _ => format!("Activate {name} (ability #{})", index + 1),
                        },
                        is_mana_ability: Some(false),
                    });
                }
            }
            Action::ActivateMana { source, index, color } => {
                if !seen_mana.contains(&(source.0, *index)) {
                    seen_mana.push((source.0, *index));
                    let name = g.chars(*source).name.clone();
                    // Check if multiple colors exist for this (source, index)
                    let mut colors: Vec<Color> = raw
                        .iter()
                        .filter_map(|x| match x {
                            Action::ActivateMana { source: s, index: i, color: Some(c) }
                                if *s == *source && *i == *index =>
                            {
                                Some(*c)
                            }
                            _ => None,
                        })
                        .collect();
                    colors.sort();
                    colors.dedup();
                    let desc = if name == "Channel" && g.obj(*source).zone == Zone::Command {
                        "Channel — Pay 1 life for {C}".to_string()
                    } else if colors.len() > 1 {
                        let list: Vec<String> = colors.iter().map(|c| format!("{{{c:?}}}")).collect();
                        format!("Tap {name} for {}", list.join(" / "))
                    } else if let Some(c) = color {
                        format!("Tap {name} for {{{c:?}}}")
                    } else {
                        match g.mana_abilities_of(*source).get(*index).map(|a| &a.produce) {
                            Some(ManaProduce::Color(c)) => format!("Tap {name} for {{{c:?}}}"),
                            Some(ManaProduce::Colorless) => format!("Tap {name} for {{C}}"),
                            _ => format!("{name} mana ability #{}", index + 1),
                        }
                    };
                    let action_id = if colors.len() <= 1 {
                        if let Some(c) = color {
                            format!("mana:{}:{}:{:?}", source.0, index, c)
                        } else {
                            format!("mana:{}:{}", source.0, index)
                        }
                    } else {
                        format!("mana:{}:{}", source.0, index)
                    };
                    out.push(LegalActionOptionDto {
                        action_id,
                        kind: LegalActionKind::ActivateAbility,
                        source_id: Some(obj_id_str(*source)),
                        card_name: Some(name),
                        ability_index: Some(*index),
                        description: desc,
                        is_mana_ability: Some(true),
                    });
                }
            }
            _ => {}
        }
    }
    out
}

pub fn build_decision(
    g: &Game,
    pending_interaction: Option<&PendingInteraction>,
    can_undo_mana: bool,
) -> Option<DuelDecisionDto> {
    if let Some(pi) = pending_interaction {
        return Some(build_interaction_decision(g, pi));
    }

    let d = g.pending();
    match d {
        Decision::GameOver { .. } => None,
        Decision::Mulligan { player, hand, taken, .. } => Some(DuelDecisionDto::Mulligan {
            seat: SeatId::from_player_id(player),
            mulligan_count: taken,
            hand: hand.iter().map(|&id| observable_card(g, id)).collect(),
        }),
        Decision::Priority { player } => {
            let (phase, step) = map_step(g.step);
            Some(DuelDecisionDto::Priority {
                seat: SeatId::from_player_id(player),
                phase,
                step,
                can_undo_mana,
                legal_actions: build_priority_options(g, player),
            })
        }
        Decision::DeclareAttackers { player, candidates, defenders } => {
            let defending_seats: Vec<SeatId> = defenders
                .iter()
                .filter_map(|t| match t {
                    Target::Player(p) => Some(SeatId::from_player_id(*p)),
                    _ => None,
                })
                .collect();
            Some(DuelDecisionDto::DeclareAttackers {
                seat: SeatId::from_player_id(player),
                legal_attacker_ids: candidates.iter().copied().map(obj_id_str).collect(),
                defending_seats: if defending_seats.is_empty() {
                    vec![SeatId::from_player_id(player).other()]
                } else {
                    defending_seats
                },
            })
        }
        Decision::DeclareBlockers { player, candidates, attackers } => {
            let mut map: BTreeMap<ObjectIdStr, Vec<ObjectIdStr>> = BTreeMap::new();
            for &atk in &attackers {
                let legal: Vec<ObjectIdStr> = candidates
                    .iter()
                    .copied()
                    .filter(|&blk| g.can_block(blk, atk))
                    .map(obj_id_str)
                    .collect();
                map.insert(obj_id_str(atk), legal);
            }
            Some(DuelDecisionDto::DeclareBlockers {
                seat: SeatId::from_player_id(player),
                attacking_creature_ids: attackers.iter().copied().map(obj_id_str).collect(),
                legal_blockers_by_attacker: map,
                block_limits: candidates.iter().filter_map(|&id| {
                    let limit = g.tail_block_capacity(id).unwrap_or(attackers.len() as u32);
                    (limit > 1).then(|| (obj_id_str(id), limit))
                }).collect(),
            })
        }
        Decision::Allocate { player, source, purpose: Purpose::CombatDamage, spec, .. } => {
            let atk_id = source.map(obj_id_str).unwrap_or_default();
            let blocker_ids: Vec<ObjectIdStr> = spec
                .targets
                .iter()
                .filter_map(|t| match t {
                    Target::Object(o) => Some(obj_id_str(*o)),
                    _ => None,
                })
                .collect();
            let defender_seat = spec
                .targets
                .iter()
                .find_map(|t| match t {
                    Target::Player(p) => Some(SeatId::from_player_id(*p)),
                    _ => None,
                })
                .unwrap_or_else(|| SeatId::from_player_id(player).other());
            Some(DuelDecisionDto::AssignCombatDamage {
                seat: SeatId::from_player_id(player),
                attacker_id: atk_id,
                total_damage: spec.total,
                has_trample: spec.excess_to.is_some(),
                blocker_ids,
                defender_seat,
            })
        }
        Decision::PickTargets { player, source, purpose, options, min, max } => {
            let src_id = source.map(obj_id_str).unwrap_or_default();
            let src_name = source
                .map(|s| g.chars(s).name.clone())
                .unwrap_or_else(|| format!("{purpose:?}"));
            Some(DuelDecisionDto::ChooseTargets {
                can_cancel: false,
                seat: SeatId::from_player_id(player),
                source_id: src_id,
                source_name: src_name.clone(),
                requirements: vec![TargetRequirementDto {
                    index: 0,
                    prompt: format!("Choose target for {src_name}"),
                    min_targets: min,
                    max_targets: max,
                    legal_target_ids: options.iter().copied().map(target_to_str).collect(),
                    payment_by_count: BTreeMap::new(),
                }],
            })
        }
        Decision::PickCards { player, source, purpose, mut options, min, max } => {
            let zone = options
                .first()
                .map(|&id| map_zone(g.obj(id).zone))
                .unwrap_or(ZoneId::Hand);
            if matches!(purpose, Purpose::Search) && zone == ZoneId::Library {
                options.sort_unstable();
            }
            let prompt = match purpose {
                Purpose::Band => format!("Band with {}?", source.map(|id| g.chars(id).name.clone()).unwrap_or_default()),
                Purpose::CleanupDiscard => format!("Discard {min} card(s) to maximum hand size"),
                Purpose::Discard => format!("Choose {min} card(s) to discard"),
                Purpose::Sacrifice => format!("Choose {min} permanent(s) to sacrifice"),
                Purpose::Search => {
                    let s = source.map(|x| g.chars(x).name.clone()).unwrap_or_else(|| "Search".into());
                    format!("{s}: Choose a card from library")
                }
                _ => {
                    let s = source.map(|x| g.chars(x).name.clone()).unwrap_or_else(|| format!("{purpose:?}"));
                    let count = if min == max { min.to_string() } else { format!("{min}–{max}") };
                    let noun = if max == 1 { "card" } else { "cards" };
                    if s == "Sylvan Library" {
                        format!("{s} · Choose {count} {noun} drawn this turn. For each, pay 4 life or return it to the top of your library.")
                    } else {
                        format!("{s}: Choose {count} {noun}")
                    }
                }
            };
            Some(DuelDecisionDto::ChooseCards {
                can_cancel: false,
                seat: SeatId::from_player_id(player),
                prompt,
                zone,
                min_cards: min,
                max_cards: max,
                band_groups: match (purpose, source) {
                    (Purpose::Band, Some(leader)) => Some(g.band_groups(leader, &options).into_iter()
                        .map(|(partners, required)| BandGroupDto {
                            partners: partners.into_iter().map(obj_id_str).collect(),
                            required: required.map(obj_id_str),
                        }).collect()),
                    _ => None,
                },
                legal_card_ids: options.iter().copied().map(obj_id_str).collect(),
            })
        }
        Decision::PickOptions { player, source, purpose, options, min, max } => {
            let src_id = source.map(obj_id_str).unwrap_or_default();
            let src_name = source
                .map(|s| g.chars(s).name.clone())
                .unwrap_or_else(|| format!("{purpose:?}"));
            if options.len() == 2 && matches!((&options[0], &options[1]), (Opt::Yes, Opt::No)) {
                // RepeatEach stores only the card for this iteration in Remembered.
                // Send an ID, never a hand name. Only the payer can look it up.
                let sylvan = src_name == "Sylvan Library";
                let sylvan_payment = if sylvan {
                    pending_life_payment(g).map(|life_cost| {
                        let card_id = source.and_then(|id| g.memory(id)).and_then(|m| {
                            m.remembered.iter().find_map(|t| match *t {
                                Target::Object(id) if g.obj(id).zone == Zone::Hand && g.knows(player, id) => Some(obj_id_str(id)),
                                _ => None,
                            })
                        });
                        SylvanPaymentDto { card_id, life_cost }
                    })
                } else {
                    None
                };
                let upkeep = g.resolving.as_ref()
                    .filter(|r| Some(r.item.source) == source)
                    .and_then(|r| r.item.ability.as_deref())
                    .and_then(|a| upkeep_label(&src_name, a));
                let prompt = if let Some(label) = upkeep {
                    format!("{src_name} — {label}?")
                } else if let Some(payment) = &sylvan_payment {
                    format!("{src_name} · Pay {} life or return the card to the top of your library.", payment.life_cost)
                } else if sylvan {
                    format!("{src_name} · Draw two extra cards? Then choose two drawn this turn. For each, pay 4 life or put it back on top of your library.")
                } else {
                    match src_name.as_str() {
                        "Visions" => "Visions · Shuffle the library?".into(),
                        "Rebirth" => "Ante your top card to set your life total to 20?".into(),
                        "Bronze Tablet" | "Tempest Efreet" => format!("{src_name}: Pay 10 life to prevent the exchange?"),
                        _ => format!("{src_name}: Accept optional effect?"),
                    }
                };
                return Some(DuelDecisionDto::YesNo {
                    seat: SeatId::from_player_id(player),
                    source_id: source.map(obj_id_str),
                    prompt,
                    sylvan_payment,
                });
            }
            if !options.is_empty() && options.iter().all(|o| matches!(o, Opt::Color(_))) {
                let legal_colors: Vec<ManaColorDto> = options
                    .iter()
                    .filter_map(|o| match o {
                        Opt::Color(c) => Some(ManaColorDto::from_engine(*c)),
                        _ => None,
                    })
                    .collect();
                return Some(DuelDecisionDto::ChooseColor {
                    can_cancel: false,
                    seat: SeatId::from_player_id(player),
                    source_id: src_id,
                    prompt: format!("{src_name}: Choose a color"),
                    legal_colors,
                });
            }
            let order = (purpose == Purpose::TriggerOrder).then(|| g.trigger_order_candidates(player));
            let modes: Vec<ModalOptionDto> = options
                .iter()
                .enumerate()
                .map(|(i, o)| ModalOptionDto {
                    mode_index: i,
                    label: match purpose {
                        Purpose::TriggerMode if src_name == "Relic Bind" => match o {
                            Opt::Mode(0) => "Deal 1 damage".into(),
                            Opt::Mode(1) => "Gain 1 life".into(),
                            _ => format_opt(g, o),
                        },
                        Purpose::TriggerOrder => {
                            let name = format_opt(g, o);
                            let effect = order.as_ref().and_then(|triggers| triggers.get(i))
                                .and_then(|trigger| upkeep_label(&name, &trigger.ability));
                            effect.map_or_else(|| name.clone(), |label| format!("{name} — {label}"))
                        }
                        Purpose::TapOrUntap => if i == 0 { "Tap" } else { "Untap" }.into(),
                        Purpose::CoinCall => if i == 0 { "Heads" } else { "Tails" }.into(),
                        Purpose::CoinKeep => if i == 0 { "Keep win" } else { "Keep loss" }.into(),
                        Purpose::ChoosePile => {
                            let side = if i == 0 { "Left" } else { "Right" };
                            let cards = g.pile_question().and_then(|p| p.get(i))
                                .map(|pile| pile.iter().map(|&id| g.chars(id).name.clone()).collect::<Vec<_>>().join(", "))
                                .unwrap_or_default();
                            format!("{side} — {}", if cards.is_empty() { "empty" } else { &cards })
                        }
                        Purpose::ChooseEffect => {
                            let labels: &[&str] = match src_name.as_str() {
                                "Erosion" => &["Pay {1}", "Pay 1 life"],
                                "Primal Clay" => &["3/3", "2/2 flying", "1/6 Wall with defender"],
                                "Urza's Avenger" => &["Banding", "Flying", "First strike", "Trample"],
                                _ => &[],
                            };
                            labels.get(i).map(|s| s.to_string()).unwrap_or_else(|| format_opt(g, o))
                        }
                        _ => format_opt(g, o),
                    },
                })
                .collect();
            Some(DuelDecisionDto::ChooseMode {
                can_cancel: false,
                seat: SeatId::from_player_id(player),
                source_id: src_id,
                source_name: src_name,
                min_modes: min,
                max_modes: max,
                modes,
            })
        }
        Decision::PickNumber { player, source, purpose, min, max } => {
            let src_id = source.map(obj_id_str).unwrap_or_default();
            let src_name = source
                .map(|s| g.chars(s).name.clone())
                .unwrap_or_else(|| format!("{purpose:?}"));
            Some(DuelDecisionDto::ChooseXValue {
                can_cancel: false,
                seat: SeatId::from_player_id(player),
                source_id: src_id,
                source_name: src_name,
                min_x: min.max(0) as u32,
                max_x: max.max(0) as u32,
                cost_by_x: BTreeMap::new(),
            })
        }
        Decision::Arrange { player, source, purpose, cards, .. } => {
            let src_name = source
                .map(|s| g.chars(s).name.clone())
                .unwrap_or_else(|| format!("{purpose:?}"));
            Some(DuelDecisionDto::ChooseCards {
                can_cancel: false,
                seat: SeatId::from_player_id(player),
                prompt: format!("{src_name}: Choose cards to keep on top"),
                zone: ZoneId::Library,
                min_cards: 0,
                max_cards: cards.len(),
                band_groups: None,
                legal_card_ids: cards.iter().copied().map(obj_id_str).collect(),
            })
        }
        Decision::Allocate { player, source, purpose, spec, suggested } => {
            let src_id = source.map(obj_id_str).unwrap_or_default();
            let src_name = source
                .map(|s| g.chars(s).name.clone())
                .unwrap_or_else(|| format!("{purpose:?}"));
            if !spec.colors.is_empty() {
                return Some(DuelDecisionDto::ChooseColor {
                    can_cancel: false,
                    seat: SeatId::from_player_id(player),
                    source_id: src_id,
                    prompt: format!("{src_name}: Choose mana color"),
                    legal_colors: spec.colors.iter().copied().map(ManaColorDto::from_engine).collect(),
                });
            }
            Some(DuelDecisionDto::DivideEffect {
                seat: SeatId::from_player_id(player),
                source_name: src_name,
                effect: match purpose {
                    Purpose::DivideDamage => "damage",
                    Purpose::DividePrevention => "damage prevention",
                    Purpose::DivideCounters => "counters",
                    _ => "points",
                }.into(),
                total: spec.total,
                min_each: spec.min_each,
                suggested: spec.targets.iter().zip(suggested)
                    .map(|(&target, amount)| DamageAssignmentDto { target_id: target_to_str(target), amount })
                    .collect(),
            })
        }
        Decision::NameCard { player, source, .. } => {
            let src_id = source.map(obj_id_str).unwrap_or_default();
            let src_name = source
                .map(|s| g.chars(s).name.clone())
                .unwrap_or_else(|| "Name a card".into());
            Some(DuelDecisionDto::ChooseMode {
                can_cancel: false,
                seat: SeatId::from_player_id(player),
                source_id: src_id,
                source_name: src_name,
                min_modes: 1,
                max_modes: 1,
                modes: vec![
                    ModalOptionDto { mode_index: 0, label: "Lightning Bolt".into() },
                    ModalOptionDto { mode_index: 1, label: "Swords to Plowshares".into() },
                    ModalOptionDto { mode_index: 2, label: "Counterspell".into() },
                    ModalOptionDto { mode_index: 3, label: "Dark Ritual".into() },
                ],
            })
        }
    }
}

fn upkeep_label(name: &str, ability: &mtg_engine::card::ability::Ability) -> Option<&'static str> {
    use mtg_engine::card::ability::Effect;
    if name != "Tetravus" {
        return None;
    }
    ability.nodes.iter().find_map(|node| match &node.effect {
        Effect::Token { .. } => Some("Remove counters to create Tetravites"),
        Effect::PutCounter { .. } => Some("Exile Tetravites to add counters"),
        _ => None,
    })
}

fn format_opt(g: &Game, o: &Opt) -> String {
    match o {
        Opt::Yes => "Yes".into(),
        Opt::No => "No".into(),
        Opt::Mode(i) => format!("Mode {}", i + 1),
        Opt::Color(c) => c.word().to_string(),
        Opt::CardType(t) => format!("{t:?}"),
        Opt::Subtype(s) => s.clone(),
        Opt::CardName(n) => n.clone(),
        Opt::Player(p) => SeatId::from_player_id(*p).as_str().to_string(),
        Opt::Source(id) => g.chars(*id).name.clone(),
        Opt::Keyword(k) => k.clone(),
        Opt::Counter(c) => format_counter_kind(c),
        Opt::Destination { zone, .. } => format!("{zone:?}"),
        Opt::Text(t) => t.clone(),
    }
}

fn build_interaction_decision(g: &Game, pi: &PendingInteraction) -> DuelDecisionDto {
    match pi {
        PendingInteraction::ManaColor { seat, source, colors, .. } => {
            let id = ObjectId(*source);
            let name = g.chars(id).name.clone();
            DuelDecisionDto::ChooseColor {
                can_cancel: true,
                seat: *seat,
                source_id: obj_id_str(id),
                prompt: format!("{name}: Choose mana color"),
                legal_colors: colors.clone(),
            }
        }
        PendingInteraction::Cast { seat, card, candidates, stage } => {
            build_cast_or_act_stage(g, *seat, ObjectId(*card), candidates, *stage)
        }
        PendingInteraction::Activate { seat, source, candidates, stage, .. } => {
            build_cast_or_act_stage(g, *seat, ObjectId(*source), candidates, *stage)
        }
    }
}

fn choices_of(a: &Action) -> Option<&mtg_engine::Choices> {
    match a {
        Action::Cast { choices, .. } | Action::Activate { choices, .. } => Some(choices),
        _ => None,
    }
}

pub fn fireball_damage(x: u32, count: usize) -> u32 {
    x.checked_div(count as u32).unwrap_or(0)
}

/// Fireball has one optional slot with a cost determined by count. Enumerating
/// every subset would exhaust the action cap and hide legal targets or X values.
/// Keep every singleton and a payable example at each larger count. The session
/// validates the player's actual set against the engine before committing.
pub fn cast_candidates(g: &Game, player: PlayerId, card: ObjectId) -> Vec<Action> {
    let Some(obj) = g.objects.get(card.index()) else { return Vec::new() };
    if obj.def.name != "Fireball" {
        return g.legal_actions_of_card(player, card).into_iter()
            .filter(|a| matches!(a, Action::Cast { card: c, .. } if *c == card))
            .collect();
    }
    let Some(slot) = obj.def.spell.as_ref().and_then(|s| s.slots.first()) else { return Vec::new() };
    let mut out = Vec::new();
    for action in g.legal_actions_of_card_pinned(player, card, &[], &[vec![]]) {
        let Action::Cast { choices, .. } = &action else { continue };
        let mut targets = g.legal_targets_x(slot, card, player, Some(choices.x));
        // Give the AI useful multi-kill examples before friendly targets.
        targets.sort_by_key(|t| match *t {
            Target::Object(id) if g.obj(id).controller != player =>
                (0, g.chars(id).toughness.unwrap_or(0) - g.obj(id).damage),
            Target::Player(p) if p != player => (1, 0),
            _ => (2, 0),
        });
        let aimed = |set| Action::Cast {
            card,
            choices: mtg_engine::Choices { targets: vec![set], ..choices.clone() },
        };
        for &target in &targets {
            let single = aimed(vec![target]);
            if g.check_action(player, &single).is_ok() {
                out.push(single);
            }
        }
        for n in 2..=targets.len().min(slot.max as usize) {
            let example = aimed(targets[..n].to_vec());
            if g.check_action(player, &example).is_err() { break; }
            out.push(example);
        }
        out.push(action);
    }
    out
}

fn build_cast_or_act_stage(
    g: &Game,
    seat: SeatId,
    source: ObjectId,
    candidates: &[Action],
    stage: InteractionStage,
) -> DuelDecisionDto {
    let src_name = g.chars(source).name.clone();
    match stage {
        InteractionStage::ChooseSacrifice => DuelDecisionDto::ChooseCards {
            seat,
            can_cancel: true,
            prompt: format!("{src_name} · Choose {} to sacrifice",
                match src_name.as_str() { "Sacrifice" => "a creature", "Atog" | "Dwarven Weaponsmith" => "an artifact", _ => "a permanent" }),
            zone: ZoneId::Battlefield,
            min_cards: 1,
            max_cards: 1,
            band_groups: None,
            legal_card_ids: candidates.iter().filter_map(choices_of)
                .flat_map(|ch| ch.sacrifice.iter().copied()).map(obj_id_str).collect(),
        },
        InteractionStage::ChooseMode => {
            let mut mode_indices: Vec<usize> = candidates
                .iter()
                .filter_map(|a| choices_of(a)?.modes.first().copied())
                .collect();
            mode_indices.sort();
            mode_indices.dedup();
            let modes = mode_indices
                .into_iter()
                .map(|m| ModalOptionDto {
                    mode_index: m,
                    label: match (src_name.as_str(), m) {
                        ("Alabaster Potion", 0) => "Gain X life".into(),
                        ("Alabaster Potion", 1) => "Prevent X damage".into(),
                        ("Healing Salve", 0) => "Gain 3 life".into(),
                        ("Healing Salve", 1) => "Prevent 3 damage".into(),
                        ("Blue Elemental Blast", 0) => "Counter a red spell".into(),
                        ("Blue Elemental Blast", 1) => "Destroy a red permanent".into(),
                        ("Red Elemental Blast", 0) => "Counter a blue spell".into(),
                        ("Red Elemental Blast", 1) => "Destroy a blue permanent".into(),
                        _ => format!("{src_name} — Mode {}", m + 1),
                    },
                })
                .collect();
            DuelDecisionDto::ChooseMode {
                can_cancel: true,
                seat,
                source_id: obj_id_str(source),
                source_name: src_name,
                min_modes: 1,
                max_modes: 1,
                modes,
            }
        }
        InteractionStage::ChooseX => {
            let xs: Vec<u32> = candidates
                .iter()
                .filter_map(|a| choices_of(a).map(|c| c.x))
                .collect();
            let min_x = xs.iter().copied().min().unwrap_or(0);
            let max_x = xs.iter().copied().max().unwrap_or(0);
            let mut cost_by_x = BTreeMap::new();
            if seat == SeatId::Player && src_name == "Fireball" {
                for ch in candidates.iter().filter_map(choices_of).filter(|ch| ch.targets.first().is_some_and(Vec::is_empty)) {
                    cost_by_x.insert(ch.x, format_mana_cost(&g.spell_cost(seat.to_player_id(), source, ch)));
                }
            }
            DuelDecisionDto::ChooseXValue {
                can_cancel: true,
                seat,
                source_id: obj_id_str(source),
                source_name: src_name,
                min_x,
                max_x,
                cost_by_x,
            }
        }
        InteractionStage::ChooseTargets => {
            let x = candidates.first().and_then(choices_of).map_or(0, |c| c.x);
            let prompt = if x > 0 || format_mana_cost(&g.obj(source).def.mana_cost).contains("{X}") {
                format!("Choose target for {src_name} (X={x})")
            } else {
                format!("Choose target for {src_name}")
            };
            let slot_count = candidates
                .iter()
                .filter_map(|a| choices_of(a).map(|c| c.targets.len()))
                .max()
                .unwrap_or(1);
            let mut reqs = Vec::with_capacity(slot_count);
            for slot in 0..slot_count {
                let mut legal: Vec<String> = Vec::new();
                let mut payment_by_count = BTreeMap::new();
                let mut min_t = usize::MAX;
                let mut max_t = 0usize;
                for a in candidates {
                    if let Some(ch) = choices_of(a) {
                        if let Some(ts) = ch.targets.get(slot) {
                            if seat == SeatId::Player && src_name == "Fireball" && !payment_by_count.contains_key(&ts.len()) {
                                let player = seat.to_player_id();
                                let Some(ids) = g.cast_payment_sources(player, source, ch) else { continue };
                                payment_by_count.insert(ts.len(), CastPaymentDto {
                                    mana_cost: format_mana_cost(&g.spell_cost(player, source, ch)),
                                    auto_tap_ids: ids.into_iter().map(obj_id_str).collect(),
                                    damage_each: fireball_damage(ch.x, ts.len()),
                                });
                            }
                            min_t = min_t.min(ts.len());
                            max_t = max_t.max(ts.len());
                            for &t in ts {
                                let s = target_to_str(t);
                                if !legal.contains(&s) {
                                    legal.push(s);
                                }
                            }
                        }
                    }
                }
                if min_t == usize::MAX {
                    min_t = 0;
                }
                reqs.push(TargetRequirementDto {
                    index: slot,
                    prompt: prompt.clone(),
                    min_targets: min_t,
                    max_targets: max_t,
                    legal_target_ids: legal,
                    payment_by_count,
                });
            }
            DuelDecisionDto::ChooseTargets {
                can_cancel: true,
                seat,
                source_id: obj_id_str(source),
                source_name: src_name,
                requirements: reqs,
            }
        }
    }
}

// The action enumerator caps combinations. Once targets are fixed, rebuild
// the single-permanent cost from the full pool, including tokens and duplicates.
pub fn sacrifice_stage(g: &Game, player: PlayerId, candidates: &mut Vec<Action>) -> Option<InteractionStage> {
    let base = candidates.first()?;
    if choices_of(base)?.sacrifice.len() != 1 { return None; }
    let (pool, 1) = g.cost_pick_pool(player, base, 0)? else { return None };
    let legal: Vec<_> = pool.into_iter().filter_map(|id| {
        let mut action = base.clone();
        match &mut action {
            Action::Cast { choices, .. } | Action::Activate { choices, .. } => choices.sacrifice = vec![id],
            _ => return None,
        }
        g.check_action(player, &action).ok().map(|_| action)
    }).collect();
    if !legal.is_empty() { *candidates = legal; }
    Some(InteractionStage::ChooseSacrifice)
}

pub fn next_interaction_stage(g: &Game, player: PlayerId, candidates: &mut Vec<Action>) -> Option<InteractionStage> {
    let mut modes: Vec<&Vec<usize>> = candidates
        .iter()
        .filter_map(|a| choices_of(a).map(|c| &c.modes))
        .collect();
    modes.sort();
    modes.dedup();
    if modes.len() > 1 && modes.iter().any(|m| !m.is_empty()) {
        return Some(InteractionStage::ChooseMode);
    }

    let mut xs: Vec<u32> = candidates
        .iter()
        .filter_map(|a| choices_of(a).map(|c| c.x))
        .collect();
    xs.sort();
    xs.dedup();
    if xs.len() > 1 {
        return Some(InteractionStage::ChooseX);
    }

    // Even a forced target deserves a preview before spending resources.
    // Random targets and targets chosen by an opponent are filled in by
    // the engine. A zero-capacity placeholder has no user choice.
    let has_targets = candidates.iter().filter_map(choices_of).any(|c| c.targets.iter().any(|slot| !slot.is_empty()));
    let fireball = candidates.iter().any(|a| {
        matches!(a, Action::Cast { card, choices } if !choices.targets.is_empty() && g.obj(*card).def.name == "Fireball")
    });
    if has_targets || fireball {
        return Some(InteractionStage::ChooseTargets);
    }

    sacrifice_stage(g, player, candidates)
}

/// Extract detailed mana source metadata for `src/engine/auto-tapper.ts`.
pub fn list_mana_sources(g: &Game, seat: SeatId) -> Vec<ManaSourceInfoDto> {
    let player = seat.to_player_id();
    let legal = g.legal_actions(player);
    let mut seen: Vec<(ObjectId, usize)> = Vec::new();
    let mut out = Vec::new();

    for a in &legal {
        let Action::ActivateMana { source, index, .. } = a else { continue };
        if seen.contains(&(*source, *index)) {
            continue;
        }
        seen.push((*source, *index));
        let o = g.obj(*source);
        let c = g.chars(*source);
        let abilities = g.mana_abilities_of(*source);
        let Some(ma) = abilities.get(*index) else { continue };

        let colors: Vec<ManaSymbolDto> = match &ma.produce {
            ManaProduce::Color(col) => vec![color_to_sym(*col)],
            ManaProduce::Colorless => vec![ManaSymbolDto::C],
            ManaProduce::AnyColor | ManaProduce::AnyCombo => vec![
                ManaSymbolDto::W,
                ManaSymbolDto::U,
                ManaSymbolDto::B,
                ManaSymbolDto::R,
                ManaSymbolDto::G,
            ],
            ManaProduce::OneOf(cols) | ManaProduce::ComboOf(cols) => {
                cols.iter().copied().map(color_to_sym).collect()
            }
            ManaProduce::OneOfOrColorless(cols) => {
                let mut v: Vec<ManaSymbolDto> = cols.iter().copied().map(color_to_sym).collect();
                v.push(ManaSymbolDto::C);
                v
            }
            _ => vec![ManaSymbolDto::C],
        };

        let is_land = c.types.has(CardType::Land);
        let is_basic_land = is_land && c.types.has_supertype(Supertype::Basic);
        let is_creature = c.types.has(CardType::Creature);
        let is_utility = is_land && !o.def.activated.is_empty();
        let sacrifices_self = ma.cost.parts.iter().any(|p| matches!(p, CostPart::SacSelf));
        let mut self_damage = 0u32;
        for p in &ma.cost.parts {
            match p {
                CostPart::PayLife(n) | CostPart::DamageYou(n) => self_damage += *n,
                _ => {}
            }
        }
        // Detect City of Brass / Mana Confluence / Brass-style tap-for-mana damage triggers
        if o.def.name == "City of Brass" {
            self_damage = self_damage.max(1);
        }

        let action_id = match &ma.produce {
            ManaProduce::Color(_) | ManaProduce::Colorless => {
                format!("mana:{}:{}", source.0, index)
            }
            _ if colors.len() == 1 && colors[0] != ManaSymbolDto::C => {
                format!("mana:{}:{}:{:?}", source.0, index, colors[0])
            }
            _ => format!("mana:{}:{}", source.0, index),
        };

        out.push(ManaSourceInfoDto {
            object_id: obj_id_str(*source),
            card_name: c.name.clone(),
            ability_index: *index,
            action_id,
            colors,
            amount: ma.amount.max(1),
            is_basic_land,
            is_land,
            is_creature,
            is_utility,
            sacrifices_self,
            self_damage,
            taps: ma.cost.tap,
        });
    }
    out
}

fn color_to_sym(c: Color) -> ManaSymbolDto {
    match c {
        Color::W => ManaSymbolDto::W,
        Color::U => ManaSymbolDto::U,
        Color::B => ManaSymbolDto::B,
        Color::R => ManaSymbolDto::R,
        Color::G => ManaSymbolDto::G,
    }
}

pub fn pending_life_payment(g: &Game) -> Option<u32> {
    let life: u32 = g.pay_question_cost()?.parts.iter().filter_map(|part| match part {
        CostPart::PayLife(n) => Some(*n),
        _ => None,
    }).sum();
    (life > 0).then_some(life)
}
