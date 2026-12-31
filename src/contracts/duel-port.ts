/**
 * New Shandalar — Repo-Owned Rules Engine Abstraction Boundary (`DuelPort`).
 *
 * Zero-dependency TypeScript contract that decouples the game UI, campaign
 * layer, golden scenario runner, and AI harness from whichever MTG rules engine
 * implementation wins Phase 0 evaluation.
 *
 * Design invariants:
 * - Deterministic: identical `DuelConfig` + `seed` + `PlayerChoice` sequence
 *   MUST produce identical `DuelEvent[]` deltas and `ObservableDuelView`s.
 * - Hidden-information safe: `view(seat)` NEVER exposes opponent hand contents
 *   or unrevealed library order.
 * - Delta-driven: `act()` emits ordered incremental `DuelEvent[]` deltas so UI
 *   and animations never need full-state diffing.
 * - Reversible mana / casting (CR 729.1): `checkpoint()` / `rollback()` rewind
 *   mana-ability activations and aborted spell casts cleanly.
 * - Persistable: `serialize()` / `restore()` support mid-duel IndexedDB saves
 *   and Android Foldable display-switch survival.
 */

// ---------------------------------------------------------------------------
// Core Identifiers & Primitives
// ---------------------------------------------------------------------------

export type SeatId = 'player' | 'opponent';

/** Engine-assigned stable identifier for a card/token/stack object within a duel. */
export type ObjectId = string;

/** Engine-assigned identifier for a specific legal action option in a decision. */
export type ActionId = string;

/** Opaque handle returned by `checkpoint()` for CR 729.1 rollback. */
export type CheckpointId = string;

/** Opaque snapshot payload suitable for IndexedDB storage. */
export type SerializedDuelSnapshot = string | Uint8Array;

export type ManaColor = 'W' | 'U' | 'B' | 'R' | 'G';
export type ManaSymbol = ManaColor | 'C';

export type ZoneId =
  | 'library'
  | 'hand'
  | 'battlefield'
  | 'graveyard'
  | 'stack'
  | 'exile'
  | 'command'
  | 'ante';

export type PhaseId =
  | 'beginning'
  | 'precombat_main'
  | 'combat'
  | 'postcombat_main'
  | 'ending';

export type StepId =
  | 'untap'
  | 'upkeep'
  | 'draw'
  | 'main'
  | 'beginning_of_combat'
  | 'declare_attackers'
  | 'declare_blockers'
  | 'first_strike_damage'
  | 'combat_damage'
  | 'end_of_combat'
  | 'end'
  | 'cleanup';

export type AiPresetId =
  | 'random'
  | 'apprentice'
  | 'magician'
  | 'sorcerer'
  | 'wizard'
  | 'arzakon';

export interface ManaPool {
  readonly W: number;
  readonly U: number;
  readonly B: number;
  readonly R: number;
  readonly G: number;
  readonly C: number;
}

// ---------------------------------------------------------------------------
// Game Configuration & Shandalar RPG Hooks
// ---------------------------------------------------------------------------

export interface DeckEntry {
  /** Canonical Oracle card name matching `data/pack0.manifest.json`. */
  readonly cardName: string;
  readonly count: number;
}

export interface StartingPermanentSpec {
  /** Canonical Oracle card name (e.g. "Black Vise", "Bad Moon", "Castle", "Celestial Prism"). */
  readonly cardName: string;
  readonly controller: SeatId;
  readonly owner?: SeatId;
  readonly tapped?: boolean;
  readonly counters?: Readonly<Record<string, number>>;
  /** Optional target cardName/object ref if the starting permanent is an Aura. */
  readonly attachedToCardName?: string;
}

export interface DungeonRuleModifiers {
  readonly dungeonName?: string;
  /** Cannot edit deck between dungeon duels (1997 rule flag 0x01). */
  readonly oneDeckForAllDuels?: boolean;
  /** Life losses persist across consecutive dungeon/castle duels (1997 rule flag 0x02). */
  readonly lifeLossesCarryOver?: boolean;
  /** Remaining life above base carries forward as bonus life. */
  readonly remainingLifeBonus?: boolean;
  /** Colors forbidden in the player's deck for this dungeon. */
  readonly forbiddenColors?: readonly ManaColor[];
  /** Card types forbidden in the player's deck (e.g. "Artifact", "Instant"). */
  readonly forbiddenCardTypes?: readonly string[];
  /** Canonical name of the dungeon's global permanent starting on the battlefield. */
  readonly globalPermanentCardName?: string;
  /** Controller of the dungeon's global permanent (defaults to 'opponent' per 1997 Shandalar). */
  readonly globalPermanentController?: SeatId;
}

export interface DuelRulesConfig {
  /** Classic 1997 Mana Burn: unspent mana emptying from a pool deals 1 life loss per mana. */
  readonly manaBurn: boolean;
  /** Whether the starting player skips their draw step on turn 1 (standard 2-player MTG). */
  readonly firstPlayerSkipsDraw: boolean;
  /** Whether ante is active for this duel (defaults to false unless explicitly enabled). */
  readonly anteEnabled: boolean;
  /** Maximum hand size before discard in cleanup (default 7). */
  readonly maxHandSize: number;
  /** Optional Arzakon final-battle scoring mode: tracks total life lost by opponent. */
  readonly arzakonBanishmentMode?: boolean;
}

export interface SeatConfig {
  readonly seat: SeatId;
  readonly displayName?: string;
  /** Supports Shandalar asymmetric starting life (e.g. 12 vs 25, or player 30 vs Arzakon 400). */
  readonly startingLife: number;
  /** Standard decklist (shuffled using deterministic `seed` unless `stackedLibrary` is provided). */
  readonly deck: readonly DeckEntry[];
  /**
   * Optional exact ordered library from top (index 0) to bottom, bypassing shuffle.
   * Primarily used by deterministic golden scenarios and puzzle/repro tests.
   */
  readonly stackedLibrary?: readonly string[];
  /** Optional exact opening hand (bypasses initial 7-card draw when provided). */
  readonly startingHand?: readonly string[];
  readonly anteCard?: string;
  /** Starting hand size when drawing normally (default 7). */
  readonly openingHandSize?: number;
}

export interface DuelConfig {
  readonly seed: number | string;
  readonly startingSeat: SeatId;
  readonly seats: Readonly<Record<SeatId, SeatConfig>>;
  /** Permanents placed on the battlefield before turn 1 begins (e.g. dungeon/castle/enemy advantages). */
  readonly startingPermanents?: readonly StartingPermanentSpec[];
  /** Optional Shandalar dungeon / castle global rules metadata. */
  readonly dungeonModifiers?: DungeonRuleModifiers;
  readonly rules: DuelRulesConfig;
  /** When true, bypasses mulligan prompts and begins directly at Turn 1. */
  readonly skipMulligans?: boolean;
}

// ---------------------------------------------------------------------------
// Structured Decisions & Player Choices
// ---------------------------------------------------------------------------

export interface LegalActionOption {
  readonly actionId: ActionId;
  readonly kind:
    | 'pass'
    | 'play_land'
    | 'cast_spell'
    | 'activate_ability'
    | 'special_action';
  readonly sourceId?: ObjectId;
  readonly cardName?: string;
  readonly abilityIndex?: number;
  readonly description: string;
  /** True when activating this option is a mana ability (CR 605) eligible for CR 729.1 rollback. */
  readonly isManaAbility?: boolean;
}

export interface TargetRequirement {
  readonly index: number;
  readonly prompt: string;
  readonly minTargets: number;
  readonly maxTargets: number;
  readonly legalTargetIds: readonly (ObjectId | SeatId)[];
  readonly paymentByCount?: Readonly<Record<number, {
    readonly manaCost: string;
    readonly autoTapIds: readonly ObjectId[];
    readonly damageEach: number;
  }>>;
}

export interface ModalOption {
  readonly modeIndex: number;
  readonly label: string;
}

export type DuelDecision =
  | {
      readonly kind: 'mulligan';
      readonly seat: SeatId;
      readonly mulliganCount: number;
      readonly hand: readonly ObservableCard[];
    }
  | {
      readonly kind: 'priority';
      readonly seat: SeatId;
      readonly phase: PhaseId;
      readonly step: StepId;
      readonly canUndoMana: boolean;
      readonly legalActions: readonly LegalActionOption[];
    }
  | {
      readonly kind: 'choose_targets';
      readonly canCancel?: boolean;
      readonly seat: SeatId;
      readonly sourceId: ObjectId;
      readonly sourceName: string;
      readonly requirements: readonly TargetRequirement[];
    }
  | {
      readonly kind: 'declare_attackers';
      readonly seat: SeatId;
      readonly legalAttackerIds: readonly ObjectId[];
      readonly defendingSeats: readonly SeatId[];
    }
  | {
      readonly kind: 'declare_blockers';
      readonly seat: SeatId;
      readonly attackingCreatureIds: readonly ObjectId[];
      /** Map from attacker ObjectId to legal blocker ObjectIds for that attacker. */
      readonly legalBlockersByAttacker: Readonly<Record<ObjectId, readonly ObjectId[]>>;
      /** Per-blocker upper bounds when more than one assignment is allowed. */
      readonly blockLimits?: Readonly<Record<ObjectId, number>>;
    }
  | {
      readonly kind: 'divide_effect';
      readonly seat: SeatId;
      readonly sourceName: string;
      readonly effect: string;
      readonly total: number;
      readonly minEach: number;
      readonly suggested: readonly DamageAssignment[];
    }
  | {
      readonly kind: 'assign_combat_damage';
      readonly seat: SeatId;
      readonly attackerId: ObjectId;
      readonly totalDamage: number;
      readonly hasTrample: boolean;
      readonly blockerIds: readonly ObjectId[];
      readonly defenderSeat: SeatId;
    }
  | {
      readonly kind: 'choose_mode';
      readonly canCancel?: boolean;
      readonly seat: SeatId;
      readonly sourceId: ObjectId;
      readonly sourceName: string;
      readonly minModes: number;
      readonly maxModes: number;
      readonly modes: readonly ModalOption[];
    }
  | {
      readonly kind: 'choose_x_value';
      readonly canCancel?: boolean;
      readonly seat: SeatId;
      readonly sourceId: ObjectId;
      readonly sourceName: string;
      readonly minX: number;
      readonly maxX: number;
      readonly costByX?: Readonly<Record<number, string>>;
    }
  | {
      readonly kind: 'choose_cards';
      readonly canCancel?: boolean;
      readonly seat: SeatId;
      readonly prompt: string;
      readonly zone: ZoneId;
      readonly minCards: number;
      readonly maxCards: number;
      readonly legalCardIds: readonly ObjectId[];
      readonly bandGroups?: readonly {
        readonly partners: readonly ObjectId[];
        readonly required: ObjectId | null;
      }[];
    }
  | {
      readonly kind: 'choose_color';
      readonly canCancel?: boolean;
      readonly seat: SeatId;
      readonly sourceId: ObjectId;
      readonly prompt: string;
      readonly legalColors: readonly ManaColor[];
    }
  | {
      readonly kind: 'yes_no';
      readonly sylvanPayment?: { readonly cardId: ObjectId | null; readonly lifeCost: number };
      readonly seat: SeatId;
      readonly sourceId?: ObjectId;
      readonly prompt: string;
    }
  | {
      readonly kind: 'choose_mana_payment';
      readonly canCancel?: boolean;
      readonly seat: SeatId;
      readonly sourceId: ObjectId;
      readonly remainingCost: string;
      readonly availablePool: ManaPool;
    };

export interface AttackerDeclaration {
  readonly attackerId: ObjectId;
  readonly defendingSeat: SeatId;
}

export interface BlockerDeclaration {
  readonly blockerId: ObjectId;
  readonly attackerId: ObjectId;
}

export interface DamageAssignment {
  readonly targetId: ObjectId | SeatId;
  readonly amount: number;
}

export type PlayerChoice =
  | { readonly kind: 'concede' }
  | { readonly kind: 'cancel_interaction' }
  | { readonly kind: 'undo_mana' }
  | { readonly kind: 'mulligan'; readonly keep: boolean; readonly bottomCardIds?: readonly ObjectId[] }
  | { readonly kind: 'priority'; readonly actionId: ActionId }
  | { readonly kind: 'choose_targets'; readonly confirmedNoTargets?: boolean; readonly targetsByRequirement: readonly (readonly (ObjectId | SeatId)[])[] }
  | { readonly kind: 'declare_attackers'; readonly attackers: readonly AttackerDeclaration[] }
  | { readonly kind: 'declare_blockers'; readonly blockers: readonly BlockerDeclaration[] }
  | { readonly kind: 'divide_effect'; readonly assignments: readonly DamageAssignment[] }
  | { readonly kind: 'assign_combat_damage'; readonly assignments: readonly DamageAssignment[] }
  | { readonly kind: 'choose_mode'; readonly modeIndices: readonly number[] }
  | { readonly kind: 'choose_x_value'; readonly x: number }
  | { readonly kind: 'choose_cards'; readonly cardIds: readonly ObjectId[] }
  | { readonly kind: 'choose_color'; readonly color: ManaColor }
  | { readonly kind: 'yes_no'; readonly answer: boolean }
  | { readonly kind: 'choose_mana_payment'; readonly payment: Partial<ManaPool> };

// ---------------------------------------------------------------------------
// Incremental Event Deltas (`DuelEvent`) & `StepResult`
// ---------------------------------------------------------------------------

export type DuelEvent =
  | { readonly seq: number; readonly type: 'game_started'; readonly startingSeat: SeatId; readonly seed: number | string }
  | { readonly seq: number; readonly type: 'turn_started'; readonly turnNumber: number; readonly activeSeat: SeatId; readonly isExtraTurn: boolean }
  | { readonly seq: number; readonly type: 'phase_changed'; readonly phase: PhaseId; readonly step: StepId }
  | { readonly seq: number; readonly type: 'priority_passed'; readonly seat: SeatId }
  | { readonly seq: number; readonly type: 'mana_added'; readonly seat: SeatId; readonly sourceId: ObjectId; readonly color: ManaSymbol; readonly amount: number }
  | { readonly seq: number; readonly type: 'mana_spent'; readonly seat: SeatId; readonly spent: Partial<ManaPool> }
  | { readonly seq: number; readonly type: 'mana_burned'; readonly seat: SeatId; readonly amount: number; readonly newLife: number }
  | { readonly seq: number; readonly type: 'zone_changed'; readonly isToken?: boolean; readonly destroyed?: boolean; readonly objectId: ObjectId; readonly cardName?: string; readonly from: ZoneId; readonly to: ZoneId; readonly owner: SeatId; readonly controller: SeatId }
  | { readonly seq: number; readonly type: 'spell_cast'; readonly objectId: ObjectId; readonly cardName: string; readonly caster: SeatId; readonly targets: readonly (ObjectId | SeatId)[]; readonly xValue?: number; readonly isCopy?: boolean }
  | { readonly seq: number; readonly type: 'ability_activated'; readonly stackObjectId: ObjectId; readonly sourceId: ObjectId; readonly controller: SeatId; readonly description: string; readonly targets: readonly (ObjectId | SeatId)[] }
  | { readonly seq: number; readonly type: 'ability_triggered'; readonly stackObjectId: ObjectId; readonly sourceId: ObjectId; readonly controller: SeatId; readonly description: string }
  | { readonly seq: number; readonly type: 'stack_resolved'; readonly stackObjectId: ObjectId; readonly cardName?: string; readonly countered?: boolean; readonly fizzled?: boolean }
  | { readonly seq: number; readonly type: 'regenerated'; readonly objectId: ObjectId; readonly cardName: string }
  | { readonly seq: number; readonly type: 'permanent_tapped'; readonly objectId: ObjectId; readonly tapped: boolean }
  | { readonly seq: number; readonly type: 'damage_dealt'; readonly sourceId: ObjectId; readonly targetId: ObjectId | SeatId; readonly amount: number; readonly isCombat: boolean }
  | { readonly seq: number; readonly type: 'damage_prevented'; readonly sourceId: ObjectId; readonly targetId: ObjectId | SeatId; readonly preventedAmount: number; readonly preventionSourceId: ObjectId }
  | { readonly seq: number; readonly type: 'life_changed'; readonly seat: SeatId; readonly delta: number; readonly newLife: number; readonly reason: string }
  | { readonly seq: number; readonly type: 'counter_changed'; readonly objectId: ObjectId; readonly counterType: string; readonly delta: number; readonly newCount: number }
  | { readonly seq: number; readonly type: 'attachment_changed'; readonly auraOrEquipmentId: ObjectId; readonly attachedToId: ObjectId | null }
  | { readonly seq: number; readonly type: 'controller_changed'; readonly objectId: ObjectId; readonly previousController: SeatId; readonly newController: SeatId }
  | { readonly seq: number; readonly type: 'combat_attackers_declared'; readonly attackers: readonly AttackerDeclaration[] }
  | { readonly seq: number; readonly type: 'combat_blockers_declared'; readonly blockers: readonly BlockerDeclaration[] }
  | { readonly seq: number; readonly type: 'regeneration_shield_created'; readonly objectId: ObjectId; readonly shieldCount: number }
  | { readonly seq: number; readonly type: 'regeneration_replaced'; readonly objectId: ObjectId }
  | { readonly seq: number; readonly type: 'extra_turn_created'; readonly seat: SeatId; readonly sourceId: ObjectId }
  | { readonly seq: number; readonly type: 'card_discarded'; readonly seat: SeatId; readonly objectId: ObjectId; readonly cardName: string; readonly random: boolean }
  | { readonly seq: number; readonly type: 'player_lost'; readonly seat: SeatId; readonly reason: string }
  | { readonly seq: number; readonly type: 'game_ended'; readonly outcome: DuelOutcome };

export interface DuelOutcome {
  readonly winner: SeatId | 'draw';
  readonly reason: string;
  readonly finalLife: Readonly<Record<SeatId, number>>;
  readonly turnsPlayed: number;
  /** Total life lost by opponent (used for 1997 Arzakon banishment score: 10 years per life lost). */
  readonly opponentLifeLost?: number;
  readonly cardsGained?: readonly string[];
  readonly cardsLost?: readonly string[];
}

export interface StepResult {
  readonly ok: boolean;
  readonly error?: {
    readonly code: 'INVALID_CHOICE' | 'WRONG_DECISION_KIND' | 'ILLEGAL_TARGET' | 'INSUFFICIENT_MANA' | 'GAME_OVER';
    readonly message: string;
  };
  /** Ordered incremental events emitted strictly by this `act()` step. */
  readonly events: readonly DuelEvent[];
  /** Read-only player views of completed steps without priority, before nextDecision. */
  readonly automaticSteps?: readonly ObservableDuelView[];
  /** Next pending decision, or `null` if the duel has ended. */
  readonly nextDecision: DuelDecision | null;
  readonly outcome: DuelOutcome | null;
}

export interface RollbackResult {
  readonly ok: boolean;
  readonly checkpointId: CheckpointId;
  readonly eventsReverted: number;
  readonly nextDecision: DuelDecision | null;
}

// ---------------------------------------------------------------------------
// Hidden-Information-Safe View (`ObservableDuelView`)
// ---------------------------------------------------------------------------

export interface ObservableCard {
  readonly objectId: ObjectId;
  readonly cardName: string;
  readonly owner: SeatId;
  readonly controller: SeatId;
  readonly manaCost: string;
  readonly colors: readonly ManaColor[];
  readonly typeLine: string;
  readonly isToken?: boolean;
}

export interface ObservablePermanent extends ObservableCard {
  readonly tapped: boolean;
  readonly summoningSick: boolean;
  readonly power: number | null;
  readonly toughness: number | null;
  readonly damageMarked: number;
  readonly keywords: readonly string[];
  readonly counters: Readonly<Record<string, number>>;
  readonly attachedToId: ObjectId | null;
  readonly attachments: readonly ObjectId[];
  readonly regenerationShields: number;
  readonly chosenValue?: string;
  readonly attackingSeat?: SeatId;
  readonly blockingIds?: readonly ObjectId[];
  readonly blockedByIds?: readonly ObjectId[];
}

export interface ObservableStackItem {
  readonly objectId: ObjectId;
  readonly kind: 'spell' | 'activated_ability' | 'triggered_ability';
  readonly cardName: string;
  readonly sourceId: ObjectId;
  readonly controller: SeatId;
  readonly targets: readonly (ObjectId | SeatId)[];
  readonly divisions?: readonly DamageAssignment[];
  readonly xValue?: number;
  readonly isCopy?: boolean;
  readonly description: string;
}

export interface ObservableSelfState {
  readonly seat: SeatId;
  readonly life: number;
  readonly manaPool: ManaPool;
  readonly landPlaysRemaining: number;
  /** Visible only to this seat. */
  readonly hand: readonly ObservableCard[];
  /** Library order is ALWAYS hidden; only card count is exposed. */
  readonly libraryCount: number;
  readonly graveyard: readonly ObservableCard[];
  readonly exile: readonly ObservableCard[];
  readonly ante: readonly ObservableCard[];
}

export interface ObservableOpponentState {
  readonly seat: SeatId;
  readonly life: number;
  readonly manaPool: ManaPool;
  readonly landPlaysRemaining: number;
  /**
   * STRICT HIDDEN-INFORMATION BOUNDARY:
   * Opponent hand contents are NEVER included here unless individually revealed
   * by an explicit game effect (e.g. Glasses of Urza / Telepathy).
   */
  readonly handCount: number;
  readonly revealedHandCards: readonly ObservableCard[];
  readonly libraryCount: number;
  readonly graveyard: readonly ObservableCard[];
  readonly exile: readonly ObservableCard[];
  readonly ante: readonly ObservableCard[];
}

export interface ObservableDuelView {
  readonly viewerSeat: SeatId;
  readonly turnNumber: number;
  readonly activeSeat: SeatId;
  readonly prioritySeat: SeatId | null;
  readonly phase: PhaseId;
  readonly step: StepId;
  readonly rules: DuelRulesConfig;
  readonly self: ObservableSelfState;
  readonly opponent: ObservableOpponentState;
  readonly battlefield: readonly ObservablePermanent[];
  readonly stack: readonly ObservableStackItem[];
  /** Cards shown exclusively to the deciding viewer for the current choice. */
  readonly choiceCards?: readonly ObservableCard[];
  readonly outcome: DuelOutcome | null;
  /** Sequence number of the last emitted `DuelEvent`, for sync verification. */
  readonly lastEventSeq: number;
}

// ---------------------------------------------------------------------------
// AI Options & Main `DuelPort` Contract
// ---------------------------------------------------------------------------

export interface AiChooseOptions {
  /** Cooperative cancellation signal (e.g. UI unmount, Fold resize, or time cap). */
  readonly signal?: { readonly aborted: boolean };
  /** Optional wall-clock soft ceiling in milliseconds alongside deterministic `budgetNodes`. */
  readonly timeLimitMs?: number;
  /** Optional deterministic RNG seed override for tie-breaking. */
  readonly seed?: number;
}

export interface DuelPort {
  /** Initialize a fresh deterministic duel with full Shandalar RPG hooks. */
  newGame(config: DuelConfig): StepResult;

  /** Return the current structured pending choice, or `null` if the duel has ended. */
  decision(): DuelDecision | null;

  /** Submit a structured choice for the current pending decision and return incremental deltas. */
  act(choice: PlayerChoice): StepResult;

  /**
   * Return a strictly hidden-information-safe projection for `seat`.
   * Implementations MUST NEVER leak opponent hand contents or unrevealed library order.
   */
  view(seat: SeatId): ObservableDuelView;

  /** Capture a lightweight rollback point before mana tapping / spell casting (CR 729.1). */
  checkpoint(): CheckpointId;

  /** Rewind duel state to a prior checkpoint (used for reversible mana tapping & aborted casts). */
  rollback(id: CheckpointId): RollbackResult;

  /** Serialize complete deterministic duel state for IndexedDB save/resume & Fold display switches. */
  serialize(): SerializedDuelSnapshot;

  /** Restore complete deterministic duel state from a snapshot produced by `serialize()`. */
  restore(snapshot: SerializedDuelSnapshot): void;

  /**
   * Compute a deterministic legal `PlayerChoice` for the current `decision()`
   * within a bounded search budget (`budgetNodes`), honoring cooperative cancellation.
   */
  aiChoose(
    budgetNodes: number,
    preset: AiPresetId,
    options?: AiChooseOptions,
  ): PlayerChoice;
}
