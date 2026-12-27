/**
 * New Shandalar — Smart Priority Auto-Pass Policy.
 *
 * Auto-passes empty priority while NEVER stealing tactical instant-speed windows:
 * - Before Blocks (`declare_attackers` priority)
 * - After Blocks (`declare_blockers` priority)
 * - First Strike (`first_strike_damage` priority)
 * - Opponent End of Turn (`end` step on opponent's turn)
 * - Respond to Stack (whenever `view.stack.length > 0`)
 * - Player's own Main phases (`precombat_main` / `postcombat_main`)
 * - Full Control override (`fullControl: true`) stops at EVERY priority window!
 */

import type {
  DuelDecision,
  ObservableDuelView,
  SeatId,
  StepId,
} from '../contracts/duel-port.ts';

export type PriorityWindowTag =
  | 'full_control'
  | 'respond_to_stack'
  | 'own_main'
  | 'before_blocks'
  | 'after_blocks'
  | 'first_strike'
  | 'opponent_eot'
  | 'manual_stop'
  | 'auto_pass_empty'
  | 'auto_pass_quiet_step'
  | 'auto_pass_turn_yield';

export interface SmartPriorityConfig {
  /** Full Control mode: never auto-pass any priority window. */
  fullControl: boolean;
  /** Temporary "Pass until end of turn" yield (still stops if opponent puts something on stack unless forced). */
  passUntilEndOfTurn: boolean;
  /** Turn number `passUntilEndOfTurn` applies to; resets automatically on turn change. */
  passUntilTurnNumber: number | null;
  /** Optional explicit user stops per step. */
  manualStops: Partial<Record<StepId, boolean>>;
}

export interface SmartPriorityVerdict {
  readonly shouldAutoPass: boolean;
  readonly reason: PriorityWindowTag;
}

export function createSmartPriorityConfig(): SmartPriorityConfig {
  return {
    fullControl: false,
    passUntilEndOfTurn: false,
    passUntilTurnNumber: null,
    manualStops: {},
  };
}

/**
 * Determine whether the UI should automatically submit `{ kind: 'priority', actionId: 'pass' }`
 * for the human player without stealing any meaningful instant-speed window.
 */
export function evaluateSmartPriority(
  decision: DuelDecision | null,
  view: ObservableDuelView,
  humanSeat: SeatId,
  config: SmartPriorityConfig,
): SmartPriorityVerdict {
  if (!decision || decision.kind !== 'priority' || decision.seat !== humanSeat) {
    return { shouldAutoPass: false, reason: 'manual_stop' };
  }

  // 1. Full Control override: NEVER auto-pass anything!
  if (config.fullControl) {
    return { shouldAutoPass: false, reason: 'full_control' };
  }

  // Determine whether the player has ANY meaningful non-pass, non-pure-mana action
  const hasMeaningfulAction = decision.legalActions.some(
    (a) => a.kind !== 'pass' && a.isManaAbility !== true,
  );

  // 2. Empty priority: only `pass` (or tapping mana with nothing to spend it on) is legal -> auto-pass immediately!
  if (!hasMeaningfulAction) {
    return { shouldAutoPass: true, reason: 'auto_pass_empty' };
  }

  // 3. Respond to Stack: NEVER steal a response window while something is on the stack!
  if (view.stack.length > 0) {
    return { shouldAutoPass: false, reason: 'respond_to_stack' };
  }

  // 4. Respect "Pass until end of turn" if still on the same turn and stack is empty
  if (
    config.passUntilEndOfTurn &&
    config.passUntilTurnNumber === view.turnNumber
  ) {
    return { shouldAutoPass: true, reason: 'auto_pass_turn_yield' };
  }

  // 5. Explicit manual stop on this step
  if (config.manualStops[decision.step]) {
    return { shouldAutoPass: false, reason: 'manual_stop' };
  }

  // 6. Own Main phases: always hold priority so player can play lands, cast creatures/sorceries, activate abilities
  if (
    view.activeSeat === humanSeat &&
    (decision.phase === 'precombat_main' || decision.phase === 'postcombat_main')
  ) {
    return { shouldAutoPass: false, reason: 'own_main' };
  }

  // 7. Critical Instant-Speed Combat & EOT Windows (NEVER stolen when player has an instant/ability!)
  if (decision.step === 'declare_attackers') {
    // Before Blocks window (e.g. tap/kill attacker, Maze of Ith, Icy Manipulator)
    return { shouldAutoPass: false, reason: 'before_blocks' };
  }
  if (decision.step === 'declare_blockers') {
    // After Blocks window (e.g. Giant Growth, Berserk, Fog, Lightning Bolt, Firebreathing, Regeneration)
    return { shouldAutoPass: false, reason: 'after_blocks' };
  }
  if (decision.step === 'first_strike_damage') {
    // First Strike damage window (between first-strike and regular combat damage)
    return { shouldAutoPass: false, reason: 'first_strike' };
  }
  if (decision.step === 'end' && view.activeSeat !== humanSeat) {
    // Opponent End of Turn window (classic MTG instant-speed burn/draw/untap window)
    return { shouldAutoPass: false, reason: 'opponent_eot' };
  }

  // 8. Quiet maintenance steps with empty stack (upkeep, draw, beginning_of_combat, end_of_combat, own end step, cleanup)
  // Auto-pass cleanly unless user set a manual stop or Full Control!
  return { shouldAutoPass: true, reason: 'auto_pass_quiet_step' };
}
