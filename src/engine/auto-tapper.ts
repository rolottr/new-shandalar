/**
 * New Shandalar — Lexicographic Previewing Auto-Tapper.
 *
 * Computes the safest, least-committal mana-tapping sequence for casting a spell
 * or activating an ability:
 * 1. NEVER taps lethal self-damage (e.g. City of Brass at 1 life).
 * 2. NEVER sacrifices Black Lotus (or any self-sacrificing mana source) if safe
 *    lands/mana rocks can cover the cost.
 * 3. Preserves utility lands (Strip Mine, Maze of Ith, Library of Alexandria, etc.)
 *    and mana creatures (Llanowar Elves, Birds of Paradise) over plain lands.
 * 4. Preserves multi-color / dual lands and double-pip colors needed by remaining
 *    cards in hand.
 * 5. Avoids unnecessary mana excess (especially when 1997 Mana Burn is enabled).
 */

import type {
  ManaColor,
  ManaPool,
  ManaSymbol,
  ObjectId,
  ObservableCard,
} from '../contracts/duel-port.ts';

export interface ManaSourceInfo {
  readonly objectId: ObjectId;
  readonly cardName: string;
  readonly abilityIndex: number;
  readonly actionId: string;
  readonly colors: readonly ManaSymbol[];
  readonly amount: number;
  readonly isBasicLand: boolean;
  readonly isLand: boolean;
  readonly isCreature: boolean;
  readonly isUtility: boolean;
  readonly sacrificesSelf: boolean;
  readonly selfDamage: number;
  readonly taps: boolean;
}

export interface ParsedManaCost {
  readonly generic: number;
  readonly colorless: number;
  readonly colored: Readonly<Record<ManaColor, number>>;
  readonly xCount: number;
}

export interface AutoTapStep {
  readonly sourceId: ObjectId;
  readonly cardName: string;
  readonly abilityIndex: number;
  readonly actionId: string;
  readonly chosenColor: ManaSymbol;
  readonly amount: number;
  readonly selfDamage: number;
  readonly sacrificesSelf: boolean;
}

export interface AutoTapInput {
  readonly manaCost: string;
  readonly xValue?: number;
  readonly currentPool: ManaPool;
  readonly currentLife: number;
  readonly manaBurnEnabled?: boolean;
  readonly sources: readonly ManaSourceInfo[];
  readonly remainingHand?: readonly ObservableCard[];
  /** Exclude the card currently being cast from double-pip preservation demand. */
  readonly castingCardId?: ObjectId;
}

export interface AutoTapPlan {
  readonly canPay: boolean;
  readonly steps: readonly AutoTapStep[];
  readonly previewSourceIds: readonly ObjectId[];
  readonly totalSelfDamage: number;
  readonly usesSacrifice: boolean;
  readonly leftoverMana: number;
}

const COLORS: readonly ManaColor[] = ['W', 'U', 'B', 'R', 'G'];

export function parseManaCostString(costStr: string): ParsedManaCost {
  let generic = 0;
  let colorless = 0;
  let xCount = 0;
  const colored: Record<ManaColor, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };

  const tokens = costStr.match(/\{[^}]+\}/g) ?? [];
  for (const raw of tokens) {
    const sym = raw.slice(1, -1).trim().toUpperCase();
    if (sym === 'X') {
      xCount += 1;
    } else if (sym === 'C') {
      colorless += 1;
    } else if (sym === 'W' || sym === 'U' || sym === 'B' || sym === 'R' || sym === 'G') {
      colored[sym] += 1;
    } else {
      const n = Number.parseInt(sym, 10);
      if (Number.isFinite(n) && n > 0) {
        generic += n;
      }
    }
  }
  return { generic, colorless, colored, xCount };
}

/** Count double-pip & colored mana demand across remaining cards in hand. */
function computeHandColorDemand(
  hand: readonly ObservableCard[] | undefined,
  excludeId?: ObjectId,
): Record<ManaColor, number> {
  const demand: Record<ManaColor, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  if (!hand) return demand;
  for (const card of hand) {
    if (excludeId && card.objectId === excludeId) continue;
    const parsed = parseManaCostString(card.manaCost);
    for (const c of COLORS) {
      const pips = parsed.colored[c];
      if (pips >= 2) {
        // Double-pip spells (e.g. Counterspell {U}{U}, Crusade {W}{W}, Hypnotic Specter {1}{B}{B})
        // get strong preservation weight.
        demand[c] += pips * 4;
      } else if (pips === 1) {
        demand[c] += 1;
      }
    }
  }
  return demand;
}

/**
 * Lexicographic cost penalty for tapping a source (lower = tap first!).
 * Guarantees:
 * - Never taps lethal damage if any non-lethal source exists.
 * - Never sacrifices Black Lotus / self-sac sources unless impossible without.
 * - Avoids pain lands (City of Brass) if painless sources exist.
 * - Preserves utility lands, mana creatures, flexible multi-color lands, and double-pip colors.
 */
function sourceTapPenalty(
  src: ManaSourceInfo,
  chosenColor: ManaSymbol,
  handDemand: Record<ManaColor, number>,
  currentLife: number,
  manaBurnEnabled: boolean,
  remainingNeededTotal: number,
): number {
  let score = 0;

  // Tier 1: Lethal self-damage is strictly forbidden (checked separately as hard guard too)
  if (src.selfDamage >= currentLife) {
    score += 1_000_000_000;
  }

  // Tier 2: Never sacrifice Black Lotus or self-sacrificing sources if safe sources exist
  if (src.sacrificesSelf) {
    score += 10_000_000;
  }

  // Tier 3: Avoid self-damage (e.g. City of Brass)
  if (src.selfDamage > 0) {
    score += 1_000_000 * src.selfDamage;
  }

  // Tier 4: Preserve utility lands (Strip Mine, Maze of Ith, Mishra's Factory, Library of Alexandria)
  if (src.isUtility) {
    score += 100_000;
  }

  // Tier 5: Preserve mana creatures (Llanowar Elves, Birds of Paradise) so they can attack/block
  if (src.isCreature) {
    score += 20_000;
  }

  // Tier 6: Avoid excess leftover mana (critical when Mana Burn is enabled!)
  if (src.amount > remainingNeededTotal) {
    const excess = src.amount - remainingNeededTotal;
    score += excess * (manaBurnEnabled ? 50_000 : 4_000);
  }

  // Tier 7: Preserve flexible multi-color sources (dual lands, Fellwar Stone, Birds, Gem Bazaar)
  // over single-color / basic lands
  if (!src.isBasicLand) {
    score += 1_500;
  }
  score += (src.colors.length - 1) * 2_500;

  // Tier 8: Preserve colors with highest double-pip demand in remaining hand
  let maxOtherDemand = 0;
  for (const col of src.colors) {
    if (col !== 'C') {
      maxOtherDemand = Math.max(maxOtherDemand, handDemand[col]);
    }
  }
  score += maxOtherDemand * 120;
  if (chosenColor !== 'C') {
    score += handDemand[chosenColor] * 60;
  }

  return score;
}

/**
 * Compute a deterministic, lexicographically optimal auto-tap plan.
 */
export function planAutoTap(input: AutoTapInput): AutoTapPlan {
  const parsed = parseManaCostString(input.manaCost);
  const xVal = Math.max(0, input.xValue ?? 0);
  const manaBurn = input.manaBurnEnabled ?? false;

  // Subtract mana already floating in pool first
  const pool: Record<ManaSymbol, number> = {
    W: input.currentPool.W,
    U: input.currentPool.U,
    B: input.currentPool.B,
    R: input.currentPool.R,
    G: input.currentPool.G,
    C: input.currentPool.C,
  };

  const needColored: Record<ManaColor, number> = { ...parsed.colored };
  for (const c of COLORS) {
    const use = Math.min(pool[c], needColored[c]);
    pool[c] -= use;
    needColored[c] -= use;
  }

  let needColorless = parsed.colorless;
  {
    const useC = Math.min(pool.C, needColorless);
    pool.C -= useC;
    needColorless -= useC;
  }

  let needGeneric = parsed.generic + parsed.xCount * xVal;
  // Drain remaining floating pool into generic cost (colorless first, then lowest-demand colors)
  const handDemand = computeHandColorDemand(input.remainingHand, input.castingCardId);
  const drainOrder: ManaSymbol[] = [
    'C',
    ...[...COLORS].sort((a, b) => handDemand[a] - handDemand[b]),
  ];
  for (const sym of drainOrder) {
    if (needGeneric <= 0) break;
    const use = Math.min(pool[sym], needGeneric);
    pool[sym] -= use;
    needGeneric -= use;
  }

  const totalRemaining = (): number =>
    needColorless +
    needGeneric +
    needColored.W +
    needColored.U +
    needColored.B +
    needColored.R +
    needColored.G;

  if (totalRemaining() === 0) {
    return {
      canPay: true,
      steps: [],
      previewSourceIds: [],
      totalSelfDamage: 0,
      usesSacrifice: false,
      leftoverMana: 0,
    };
  }

  // Filter out sources that would deal lethal self-damage on their own
  const usedObjectIds = new Set<ObjectId>();
  const steps: AutoTapStep[] = [];
  let lifeRemaining = input.currentLife;
  let totalSelfDamage = 0;
  let usesSacrifice = false;
  let floatingExtra = 0;

  // Phase 1: Satisfy colored pips (most constrained colors first!)
  const colorsByScarcity = [...COLORS]
    .filter((c) => needColored[c] > 0)
    .sort((a, b) => {
      const suppA = input.sources.filter((s) => s.colors.includes(a)).length;
      const suppB = input.sources.filter((s) => s.colors.includes(b)).length;
      return suppA - suppB;
    });

  for (const color of colorsByScarcity) {
    while (needColored[color] > 0) {
      const remTotal = totalRemaining();
      const candidates = input.sources.filter(
        (s) =>
          !usedObjectIds.has(s.objectId) &&
          s.colors.includes(color) &&
          s.selfDamage < lifeRemaining,
      );
      if (candidates.length === 0) {
        return {
          canPay: false,
          steps: [],
          previewSourceIds: [],
          totalSelfDamage: 0,
          usesSacrifice: false,
          leftoverMana: 0,
        };
      }
      candidates.sort(
        (a, b) =>
          sourceTapPenalty(a, color, handDemand, lifeRemaining, manaBurn, remTotal) -
          sourceTapPenalty(b, color, handDemand, lifeRemaining, manaBurn, remTotal),
      );
      const best = candidates[0]!;
      usedObjectIds.add(best.objectId);
      lifeRemaining -= best.selfDamage;
      totalSelfDamage += best.selfDamage;
      if (best.sacrificesSelf) usesSacrifice = true;

      const produced = Math.max(1, best.amount);
      const usedForColor = Math.min(produced, needColored[color]);
      needColored[color] -= usedForColor;
      const leftoverFromTap = produced - usedForColor;
      if (leftoverFromTap > 0) {
        const usedForGeneric = Math.min(leftoverFromTap, needGeneric);
        needGeneric -= usedForGeneric;
        floatingExtra += leftoverFromTap - usedForGeneric;
      }

      const actionId =
        best.colors.length > 1
          ? `mana:${best.objectId.replace(/^obj_/, '')}:${best.abilityIndex}:${color}`
          : best.actionId;

      steps.push({
        sourceId: best.objectId,
        cardName: best.cardName,
        abilityIndex: best.abilityIndex,
        actionId,
        chosenColor: color,
        amount: produced,
        selfDamage: best.selfDamage,
        sacrificesSelf: best.sacrificesSelf,
      });
    }
  }

  // Phase 2: Satisfy explicit colorless {C} pips
  while (needColorless > 0) {
    const remTotal = totalRemaining();
    const candidates = input.sources.filter(
      (s) =>
        !usedObjectIds.has(s.objectId) &&
        s.colors.includes('C') &&
        s.selfDamage < lifeRemaining,
    );
    if (candidates.length === 0) {
      return {
        canPay: false,
        steps: [],
        previewSourceIds: [],
        totalSelfDamage: 0,
        usesSacrifice: false,
        leftoverMana: 0,
      };
    }
    candidates.sort(
      (a, b) =>
        sourceTapPenalty(a, 'C', handDemand, lifeRemaining, manaBurn, remTotal) -
        sourceTapPenalty(b, 'C', handDemand, lifeRemaining, manaBurn, remTotal),
    );
    const best = candidates[0]!;
    usedObjectIds.add(best.objectId);
    lifeRemaining -= best.selfDamage;
    totalSelfDamage += best.selfDamage;
    if (best.sacrificesSelf) usesSacrifice = true;

    const produced = Math.max(1, best.amount);
    const usedC = Math.min(produced, needColorless);
    needColorless -= usedC;
    const leftoverFromTap = produced - usedC;
    if (leftoverFromTap > 0) {
      const usedG = Math.min(leftoverFromTap, needGeneric);
      needGeneric -= usedG;
      floatingExtra += leftoverFromTap - usedG;
    }

    steps.push({
      sourceId: best.objectId,
      cardName: best.cardName,
      abilityIndex: best.abilityIndex,
      actionId: best.actionId,
      chosenColor: 'C',
      amount: produced,
      selfDamage: best.selfDamage,
      sacrificesSelf: best.sacrificesSelf,
    });
  }

  // Phase 3: Satisfy generic cost
  while (needGeneric > 0) {
    const remTotal = totalRemaining();
    const candidates = input.sources.filter(
      (s) => !usedObjectIds.has(s.objectId) && s.selfDamage < lifeRemaining,
    );
    if (candidates.length === 0) {
      return {
        canPay: false,
        steps: [],
        previewSourceIds: [],
        totalSelfDamage: 0,
        usesSacrifice: false,
        leftoverMana: 0,
      };
    }

    const pickColorForGeneric = (src: ManaSourceInfo): ManaSymbol => {
      if (src.colors.includes('C')) return 'C';
      const sorted = [...src.colors].sort((a, b) => {
        const da = a === 'C' ? -1 : handDemand[a];
        const db = b === 'C' ? -1 : handDemand[b];
        return da - db;
      });
      return sorted[0] ?? 'C';
    };

    candidates.sort((a, b) => {
      const ca = pickColorForGeneric(a);
      const cb = pickColorForGeneric(b);
      return (
        sourceTapPenalty(a, ca, handDemand, lifeRemaining, manaBurn, remTotal) -
        sourceTapPenalty(b, cb, handDemand, lifeRemaining, manaBurn, remTotal)
      );
    });

    const best = candidates[0]!;
    const chosenColor = pickColorForGeneric(best);
    usedObjectIds.add(best.objectId);
    lifeRemaining -= best.selfDamage;
    totalSelfDamage += best.selfDamage;
    if (best.sacrificesSelf) usesSacrifice = true;

    const produced = Math.max(1, best.amount);
    const usedG = Math.min(produced, needGeneric);
    needGeneric -= usedG;
    floatingExtra += produced - usedG;

    const actionId =
      best.colors.length > 1 && chosenColor !== 'C'
        ? `mana:${best.objectId.replace(/^obj_/, '')}:${best.abilityIndex}:${chosenColor}`
        : best.actionId;

    steps.push({
      sourceId: best.objectId,
      cardName: best.cardName,
      abilityIndex: best.abilityIndex,
      actionId,
      chosenColor,
      amount: produced,
      selfDamage: best.selfDamage,
      sacrificesSelf: best.sacrificesSelf,
    });
  }

  return {
    canPay: true,
    steps,
    previewSourceIds: steps.map((s) => s.sourceId),
    totalSelfDamage,
    usesSacrifice,
    leftoverMana: floatingExtra,
  };
}
