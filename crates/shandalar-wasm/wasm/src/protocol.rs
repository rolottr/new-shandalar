//! Exact JSON DTOs matching `src/contracts/duel-port.ts`.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub type ObjectIdStr = String;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BandGroupDto {
    pub partners: Vec<ObjectIdStr>,
    pub required: Option<ObjectIdStr>,
}

pub type ActionIdStr = String;
pub type CheckpointIdStr = String;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SeatId {
    Player,
    Opponent,
}

impl SeatId {
    pub fn to_player_id(self) -> mtg_engine::PlayerId {
        match self {
            SeatId::Player => mtg_engine::PlayerId(0),
            SeatId::Opponent => mtg_engine::PlayerId(1),
        }
    }

    pub fn from_player_id(p: mtg_engine::PlayerId) -> SeatId {
        if p.0 == 0 {
            SeatId::Player
        } else {
            SeatId::Opponent
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            SeatId::Player => "player",
            SeatId::Opponent => "opponent",
        }
    }

    pub fn other(self) -> SeatId {
        match self {
            SeatId::Player => SeatId::Opponent,
            SeatId::Opponent => SeatId::Player,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ManaColorDto {
    W,
    U,
    B,
    R,
    G,
}

impl ManaColorDto {
    pub fn from_engine(c: mtg_engine::mana::Color) -> Self {
        match c {
            mtg_engine::mana::Color::W => Self::W,
            mtg_engine::mana::Color::U => Self::U,
            mtg_engine::mana::Color::B => Self::B,
            mtg_engine::mana::Color::R => Self::R,
            mtg_engine::mana::Color::G => Self::G,
        }
    }

    pub fn to_engine(self) -> mtg_engine::mana::Color {
        match self {
            Self::W => mtg_engine::mana::Color::W,
            Self::U => mtg_engine::mana::Color::U,
            Self::B => mtg_engine::mana::Color::B,
            Self::R => mtg_engine::mana::Color::R,
            Self::G => mtg_engine::mana::Color::G,
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "W" => Some(Self::W),
            "U" => Some(Self::U),
            "B" => Some(Self::B),
            "R" => Some(Self::R),
            "G" => Some(Self::G),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ManaSymbolDto {
    W,
    U,
    B,
    R,
    G,
    C,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ZoneId {
    Library,
    Hand,
    Battlefield,
    Graveyard,
    Stack,
    Exile,
    Command,
    Ante,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PhaseId {
    Beginning,
    PrecombatMain,
    Combat,
    PostcombatMain,
    Ending,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepId {
    Untap,
    Upkeep,
    Draw,
    Main,
    BeginningOfCombat,
    DeclareAttackers,
    DeclareBlockers,
    FirstStrikeDamage,
    CombatDamage,
    EndOfCombat,
    End,
    Cleanup,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManaPoolDto {
    #[serde(rename = "W", default)]
    pub w: u32,
    #[serde(rename = "U", default)]
    pub u: u32,
    #[serde(rename = "B", default)]
    pub b: u32,
    #[serde(rename = "R", default)]
    pub r: u32,
    #[serde(rename = "G", default)]
    pub g: u32,
    #[serde(rename = "C", default)]
    pub c: u32,
}

impl ManaPoolDto {
    pub fn from_counts(counts: [u32; 6]) -> Self {
        Self {
            w: counts[0],
            u: counts[1],
            b: counts[2],
            r: counts[3],
            g: counts[4],
            c: counts[5],
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SeedValue {
    Number(u64),
    Float(f64),
    Text(String),
}

impl SeedValue {
    pub fn to_u64(&self) -> u64 {
        match self {
            SeedValue::Number(n) => (*n).max(1),
            SeedValue::Float(f) => (*f as u64).max(1),
            SeedValue::Text(s) => {
                // Deterministic FNV-1a 64-bit hash
                let mut h: u64 = 0xcbf29ce484222325;
                for b in s.as_bytes() {
                    h ^= *b as u64;
                    h = h.wrapping_mul(0x100000001b3);
                }
                h.max(1)
            }
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckEntryDto {
    pub card_name: String,
    pub count: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartingPermanentSpecDto {
    pub card_name: String,
    pub controller: SeatId,
    #[serde(default)]
    pub owner: Option<SeatId>,
    #[serde(default)]
    pub tapped: Option<bool>,
    #[serde(default)]
    pub counters: Option<BTreeMap<String, i32>>,
    #[serde(default)]
    pub attached_to_card_name: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DungeonRuleModifiersDto {
    #[serde(default)]
    pub dungeon_name: Option<String>,
    #[serde(default)]
    pub one_deck_for_all_duels: Option<bool>,
    #[serde(default)]
    pub life_losses_carry_over: Option<bool>,
    #[serde(default)]
    pub remaining_life_bonus: Option<bool>,
    #[serde(default)]
    pub forbidden_colors: Option<Vec<ManaColorDto>>,
    #[serde(default)]
    pub forbidden_card_types: Option<Vec<String>>,
    #[serde(default)]
    pub global_permanent_card_name: Option<String>,
    #[serde(default)]
    pub global_permanent_controller: Option<SeatId>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuelRulesConfigDto {
    #[serde(default)]
    pub mana_burn: bool,
    #[serde(default = "default_true")]
    pub first_player_skips_draw: bool,
    #[serde(default)]
    pub ante_enabled: bool,
    #[serde(default = "default_max_hand")]
    pub max_hand_size: usize,
    #[serde(default)]
    pub arzakon_banishment_mode: Option<bool>,
}

fn default_true() -> bool {
    true
}

fn default_max_hand() -> usize {
    7
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeatConfigDto {
    pub seat: SeatId,
    #[serde(default)]
    pub display_name: Option<String>,
    pub starting_life: i32,
    #[serde(default)]
    pub deck: Vec<DeckEntryDto>,
    #[serde(default)]
    pub stacked_library: Option<Vec<String>>,
    #[serde(default)]
    pub starting_hand: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ante_card: Option<String>,
    #[serde(default)]
    pub opening_hand_size: Option<usize>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeatsMapDto {
    pub player: SeatConfigDto,
    pub opponent: SeatConfigDto,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuelConfigDto {
    pub seed: SeedValue,
    pub starting_seat: SeatId,
    pub seats: SeatsMapDto,
    #[serde(default)]
    pub starting_permanents: Option<Vec<StartingPermanentSpecDto>>,
    #[serde(default)]
    pub dungeon_modifiers: Option<DungeonRuleModifiersDto>,
    pub rules: DuelRulesConfigDto,
    #[serde(default)]
    pub skip_mulligans: Option<bool>,
}

// ---------------------------------------------------------------------------
// Structured Decisions & Player Choices
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LegalActionKind {
    Pass,
    PlayLand,
    CastSpell,
    ActivateAbility,
    SpecialAction,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegalActionOptionDto {
    pub action_id: ActionIdStr,
    pub kind: LegalActionKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_id: Option<ObjectIdStr>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub card_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ability_index: Option<usize>,
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_mana_ability: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetRequirementDto {
    pub index: usize,
    pub prompt: String,
    pub min_targets: usize,
    pub max_targets: usize,
    pub legal_target_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub payment_by_count: BTreeMap<usize, CastPaymentDto>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastPaymentDto {
    pub mana_cost: String,
    pub auto_tap_ids: Vec<ObjectIdStr>,
    pub damage_each: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModalOptionDto {
    pub mode_index: usize,
    pub label: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SylvanPaymentDto {
    pub card_id: Option<ObjectIdStr>,
    pub life_cost: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DuelDecisionDto {
    #[serde(rename_all = "camelCase")]
    Mulligan {
        seat: SeatId,
        mulligan_count: u32,
        hand: Vec<ObservableCardDto>,
    },
    #[serde(rename_all = "camelCase")]
    Priority {
        seat: SeatId,
        phase: PhaseId,
        step: StepId,
        can_undo_mana: bool,
        legal_actions: Vec<LegalActionOptionDto>,
    },
    #[serde(rename_all = "camelCase")]
    ChooseTargets {
        seat: SeatId,
        can_cancel: bool,
        source_id: ObjectIdStr,
        source_name: String,
        requirements: Vec<TargetRequirementDto>,
    },
    #[serde(rename_all = "camelCase")]
    DeclareAttackers {
        seat: SeatId,
        legal_attacker_ids: Vec<ObjectIdStr>,
        defending_seats: Vec<SeatId>,
    },
    #[serde(rename_all = "camelCase")]
    DeclareBlockers {
        seat: SeatId,
        attacking_creature_ids: Vec<ObjectIdStr>,
        legal_blockers_by_attacker: BTreeMap<ObjectIdStr, Vec<ObjectIdStr>>,
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        block_limits: BTreeMap<ObjectIdStr, u32>,
    },
    #[serde(rename_all = "camelCase")]
    DivideEffect {
        seat: SeatId,
        source_name: String,
        effect: String,
        total: i32,
        min_each: i32,
        suggested: Vec<DamageAssignmentDto>,
    },
    #[serde(rename_all = "camelCase")]
    AssignCombatDamage {
        seat: SeatId,
        attacker_id: ObjectIdStr,
        total_damage: i32,
        has_trample: bool,
        blocker_ids: Vec<ObjectIdStr>,
        defender_seat: SeatId,
    },
    #[serde(rename_all = "camelCase")]
    ChooseMode {
        seat: SeatId,
        can_cancel: bool,
        source_id: ObjectIdStr,
        source_name: String,
        min_modes: usize,
        max_modes: usize,
        modes: Vec<ModalOptionDto>,
    },
    #[serde(rename_all = "camelCase")]
    ChooseXValue {
        seat: SeatId,
        can_cancel: bool,
        source_id: ObjectIdStr,
        source_name: String,
        min_x: u32,
        max_x: u32,
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        cost_by_x: BTreeMap<u32, String>,
    },
    #[serde(rename_all = "camelCase")]
    ChooseCards {
        can_cancel: bool,
        seat: SeatId,
        prompt: String,
        zone: ZoneId,
        min_cards: usize,
        max_cards: usize,
        legal_card_ids: Vec<ObjectIdStr>,
        #[serde(skip_serializing_if = "Option::is_none")]
        band_groups: Option<Vec<BandGroupDto>>,
    },
    #[serde(rename_all = "camelCase")]
    ChooseColor {
        seat: SeatId,
        can_cancel: bool,
        source_id: ObjectIdStr,
        prompt: String,
        legal_colors: Vec<ManaColorDto>,
    },
    #[serde(rename_all = "camelCase")]
    YesNo {
        seat: SeatId,
        #[serde(skip_serializing_if = "Option::is_none")]
        source_id: Option<ObjectIdStr>,
        prompt: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        sylvan_payment: Option<SylvanPaymentDto>,
    },
    #[serde(rename_all = "camelCase")]
    ChooseManaPayment {
        seat: SeatId,
        source_id: ObjectIdStr,
        remaining_cost: String,
        available_pool: ManaPoolDto,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttackerDeclarationDto {
    pub attacker_id: ObjectIdStr,
    pub defending_seat: SeatId,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockerDeclarationDto {
    pub blocker_id: ObjectIdStr,
    pub attacker_id: ObjectIdStr,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DamageAssignmentDto {
    pub target_id: String,
    pub amount: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PlayerChoiceDto {
    CancelInteraction,
    UndoMana,
    #[serde(rename_all = "camelCase")]
    Mulligan {
        keep: bool,
        #[serde(default)]
        bottom_card_ids: Option<Vec<ObjectIdStr>>,
    },
    #[serde(rename_all = "camelCase")]
    Priority { action_id: ActionIdStr },
    #[serde(rename_all = "camelCase")]
    ChooseTargets {
        targets_by_requirement: Vec<Vec<String>>,
        #[serde(default)]
        confirmed_no_targets: bool,
    },
    #[serde(rename_all = "camelCase")]
    DeclareAttackers {
        attackers: Vec<AttackerDeclarationDto>,
    },
    #[serde(rename_all = "camelCase")]
    DeclareBlockers {
        blockers: Vec<BlockerDeclarationDto>,
    },
    #[serde(rename_all = "camelCase")]
    DivideEffect { assignments: Vec<DamageAssignmentDto> },
    #[serde(rename_all = "camelCase")]
    AssignCombatDamage {
        assignments: Vec<DamageAssignmentDto>,
    },
    #[serde(rename_all = "camelCase")]
    ChooseMode { mode_indices: Vec<usize> },
    #[serde(rename_all = "camelCase")]
    ChooseXValue { x: u32 },
    #[serde(rename_all = "camelCase")]
    ChooseCards { card_ids: Vec<ObjectIdStr> },
    #[serde(rename_all = "camelCase")]
    ChooseColor { color: ManaColorDto },
    #[serde(rename_all = "camelCase")]
    YesNo { answer: bool },
    #[serde(rename_all = "camelCase")]
    ChooseManaPayment { payment: ManaPoolDto },
}

// ---------------------------------------------------------------------------
// Events, Outcomes, StepResult, RollbackResult
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DuelEventDto {
    #[serde(rename_all = "camelCase")]
    GameStarted {
        seq: u64,
        starting_seat: SeatId,
        seed: SeedValue,
    },
    #[serde(rename_all = "camelCase")]
    TurnStarted {
        seq: u64,
        turn_number: u32,
        active_seat: SeatId,
        is_extra_turn: bool,
    },
    #[serde(rename_all = "camelCase")]
    PhaseChanged {
        seq: u64,
        phase: PhaseId,
        step: StepId,
    },
    #[serde(rename_all = "camelCase")]
    PriorityPassed { seq: u64, seat: SeatId },
    #[serde(rename_all = "camelCase")]
    ManaAdded {
        seq: u64,
        seat: SeatId,
        source_id: ObjectIdStr,
        color: ManaSymbolDto,
        amount: u32,
    },
    #[serde(rename_all = "camelCase")]
    ManaSpent {
        seq: u64,
        seat: SeatId,
        spent: ManaPoolDto,
    },
    #[serde(rename_all = "camelCase")]
    ManaBurned {
        seq: u64,
        seat: SeatId,
        amount: u32,
        new_life: i32,
    },
    #[serde(rename_all = "camelCase")]
    ZoneChanged {
        seq: u64,
        object_id: ObjectIdStr,
        #[serde(skip_serializing_if = "Option::is_none")]
        is_token: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        destroyed: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        card_name: Option<String>,
        from: ZoneId,
        to: ZoneId,
        owner: SeatId,
        controller: SeatId,
    },
    #[serde(rename_all = "camelCase")]
    SpellCast {
        seq: u64,
        object_id: ObjectIdStr,
        card_name: String,
        caster: SeatId,
        targets: Vec<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        x_value: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        is_copy: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    AbilityActivated {
        seq: u64,
        stack_object_id: ObjectIdStr,
        source_id: ObjectIdStr,
        controller: SeatId,
        description: String,
        targets: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    AbilityTriggered {
        seq: u64,
        stack_object_id: ObjectIdStr,
        source_id: ObjectIdStr,
        controller: SeatId,
        description: String,
    },
    #[serde(rename_all = "camelCase")]
    StackResolved {
        seq: u64,
        stack_object_id: ObjectIdStr,
        #[serde(skip_serializing_if = "Option::is_none")]
        card_name: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        countered: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        fizzled: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    Regenerated {
        seq: u64,
        object_id: ObjectIdStr,
        card_name: String,
    },
    #[serde(rename_all = "camelCase")]
    PermanentTapped {
        seq: u64,
        object_id: ObjectIdStr,
        tapped: bool,
    },
    #[serde(rename_all = "camelCase")]
    DamageDealt {
        seq: u64,
        source_id: ObjectIdStr,
        target_id: String,
        amount: i32,
        is_combat: bool,
    },
    #[serde(rename_all = "camelCase")]
    DamagePrevented {
        seq: u64,
        source_id: ObjectIdStr,
        target_id: String,
        prevented_amount: i32,
        prevention_source_id: ObjectIdStr,
    },
    #[serde(rename_all = "camelCase")]
    LifeChanged {
        seq: u64,
        seat: SeatId,
        delta: i32,
        new_life: i32,
        reason: String,
    },
    #[serde(rename_all = "camelCase")]
    CounterChanged {
        seq: u64,
        object_id: ObjectIdStr,
        counter_type: String,
        delta: i32,
        new_count: i32,
    },
    #[serde(rename_all = "camelCase")]
    AttachmentChanged {
        seq: u64,
        aura_or_equipment_id: ObjectIdStr,
        attached_to_id: Option<ObjectIdStr>,
    },
    #[serde(rename_all = "camelCase")]
    ControllerChanged {
        seq: u64,
        object_id: ObjectIdStr,
        previous_controller: SeatId,
        new_controller: SeatId,
    },
    #[serde(rename_all = "camelCase")]
    CombatAttackersDeclared {
        seq: u64,
        attackers: Vec<AttackerDeclarationDto>,
    },
    #[serde(rename_all = "camelCase")]
    CombatBlockersDeclared {
        seq: u64,
        blockers: Vec<BlockerDeclarationDto>,
    },
    #[serde(rename_all = "camelCase")]
    RegenerationShieldCreated {
        seq: u64,
        object_id: ObjectIdStr,
        shield_count: u32,
    },
    #[serde(rename_all = "camelCase")]
    RegenerationReplaced {
        seq: u64,
        object_id: ObjectIdStr,
    },
    #[serde(rename_all = "camelCase")]
    ExtraTurnCreated {
        seq: u64,
        seat: SeatId,
        source_id: ObjectIdStr,
    },
    #[serde(rename_all = "camelCase")]
    CardDiscarded {
        seq: u64,
        seat: SeatId,
        object_id: ObjectIdStr,
        card_name: String,
        random: bool,
    },
    #[serde(rename_all = "camelCase")]
    PlayerLost {
        seq: u64,
        seat: SeatId,
        reason: String,
    },
    #[serde(rename_all = "camelCase")]
    GameEnded { seq: u64, outcome: DuelOutcomeDto },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinalLifeDto {
    pub player: i32,
    pub opponent: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuelOutcomeDto {
    /// "player" | "opponent" | "draw"
    pub winner: String,
    pub reason: String,
    pub final_life: FinalLifeDto,
    pub turns_played: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opponent_life_lost: Option<i32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cards_gained: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cards_lost: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepErrorDto {
    pub code: String,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepResultDto {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<StepErrorDto>,
    pub events: Vec<DuelEventDto>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub automatic_steps: Vec<ObservableDuelViewDto>,
    pub next_decision: Option<DuelDecisionDto>,
    pub outcome: Option<DuelOutcomeDto>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackResultDto {
    pub ok: bool,
    pub checkpoint_id: CheckpointIdStr,
    pub events_reverted: u64,
    pub next_decision: Option<DuelDecisionDto>,
}

// ---------------------------------------------------------------------------
// ObservableDuelView (Strict Hidden-Information Boundary)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservableCardDto {
    pub object_id: ObjectIdStr,
    pub card_name: String,
    pub owner: SeatId,
    pub controller: SeatId,
    pub mana_cost: String,
    pub colors: Vec<ManaColorDto>,
    pub type_line: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_token: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservablePermanentDto {
    pub object_id: ObjectIdStr,
    pub card_name: String,
    pub owner: SeatId,
    pub controller: SeatId,
    pub mana_cost: String,
    pub colors: Vec<ManaColorDto>,
    pub type_line: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_token: Option<bool>,
    pub tapped: bool,
    pub summoning_sick: bool,
    pub power: Option<i32>,
    pub toughness: Option<i32>,
    pub damage_marked: i32,
    pub keywords: Vec<String>,
    pub counters: BTreeMap<String, i32>,
    pub attached_to_id: Option<ObjectIdStr>,
    pub attachments: Vec<ObjectIdStr>,
    pub regeneration_shields: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chosen_value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attacking_seat: Option<SeatId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocking_ids: Option<Vec<ObjectIdStr>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked_by_ids: Option<Vec<ObjectIdStr>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservableStackItemDto {
    pub object_id: ObjectIdStr,
    pub kind: String,
    pub card_name: String,
    pub source_id: ObjectIdStr,
    pub controller: SeatId,
    pub targets: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub divisions: Vec<DamageAssignmentDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x_value: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_copy: Option<bool>,
    pub description: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservableSelfStateDto {
    pub seat: SeatId,
    pub life: i32,
    pub mana_pool: ManaPoolDto,
    pub land_plays_remaining: u32,
    pub hand: Vec<ObservableCardDto>,
    pub library_count: usize,
    pub graveyard: Vec<ObservableCardDto>,
    pub exile: Vec<ObservableCardDto>,
    pub ante: Vec<ObservableCardDto>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservableOpponentStateDto {
    pub seat: SeatId,
    pub life: i32,
    pub mana_pool: ManaPoolDto,
    pub land_plays_remaining: u32,
    pub hand_count: usize,
    pub revealed_hand_cards: Vec<ObservableCardDto>,
    pub library_count: usize,
    pub graveyard: Vec<ObservableCardDto>,
    pub exile: Vec<ObservableCardDto>,
    pub ante: Vec<ObservableCardDto>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservableDuelViewDto {
    pub viewer_seat: SeatId,
    pub turn_number: u32,
    pub active_seat: SeatId,
    pub priority_seat: Option<SeatId>,
    pub phase: PhaseId,
    pub step: StepId,
    pub rules: DuelRulesConfigDto,
    #[serde(rename = "self")]
    pub self_state: ObservableSelfStateDto,
    pub opponent: ObservableOpponentStateDto,
    pub battlefield: Vec<ObservablePermanentDto>,
    pub stack: Vec<ObservableStackItemDto>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub choice_cards: Vec<ObservableCardDto>,
    pub outcome: Option<DuelOutcomeDto>,
    pub last_event_seq: u64,
}

// ---------------------------------------------------------------------------
// AI Request / Response & Mana Source Info (for Auto-Tapper)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiPresetInput {
    Random,
    Reckless,
    Midrange,
    Control,
    Guildlord,
    Apprentice,
    Magician,
    Sorcerer,
    Wizard,
    Arzakon,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChooseRequestDto {
    #[serde(default = "default_budget")]
    pub budget_nodes: u32,
    #[serde(default = "default_preset")]
    pub preset: AiPresetInput,
    #[serde(default)]
    pub seed: Option<u64>,
}

fn default_budget() -> u32 {
    120
}

fn default_preset() -> AiPresetInput {
    AiPresetInput::Midrange
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChooseResponseDto {
    pub ok: bool,
    pub choice: Option<PlayerChoiceDto>,
    pub should_concede: bool,
    pub nodes_evaluated: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManaSourceInfoDto {
    pub object_id: ObjectIdStr,
    pub card_name: String,
    pub ability_index: usize,
    pub action_id: ActionIdStr,
    pub colors: Vec<ManaSymbolDto>,
    pub amount: u32,
    pub is_basic_land: bool,
    pub is_land: bool,
    pub is_creature: bool,
    pub is_utility: bool,
    pub sacrifices_self: bool,
    pub self_damage: u32,
    pub taps: bool,
}
