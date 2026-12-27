/**
 * Canonical 1997 Shandalar — 5 Mono-Color Starting Player Decks & Campaign Packages.
 *
 * Every cardName matches `public/data/pack0.manifest.json` verbatim.
 */

import { DIFFICULTY_CONFIGS } from '../contracts/index.ts';
import type {
  AmuletsBag,
  DeckEntry,
  DifficultyConfig,
  DifficultyId,
  ManaColor,
  StarterDeckTemplate,
} from '../contracts/index.ts';

export const STARTER_DECKS: Readonly<Record<ManaColor, StarterDeckTemplate>> = {
  W: {
    color: 'W',
    name: 'White Starter',
    title: 'White Planeswalker',
    description:
      'Disciplined knights, healing wards, and righteous steel from the sunlit plains.',
    startingAmulets: { W: 1 },
    deck: [
      { cardName: 'Plains', count: 16 },
      { cardName: 'Savannah Lions', count: 2 },
      { cardName: 'Tundra Wolves', count: 2 },
      { cardName: 'Benalish Hero', count: 2 },
      { cardName: 'Samite Healer', count: 2 },
      { cardName: 'White Knight', count: 2 },
      { cardName: 'Pearled Unicorn', count: 2 },
      { cardName: 'Mesa Pegasus', count: 2 },
      { cardName: 'Serra Angel', count: 1 },
      { cardName: 'Swords to Plowshares', count: 2 },
      { cardName: 'Disenchant', count: 2 },
      { cardName: 'Healing Salve', count: 2 },
      { cardName: 'Holy Strength', count: 2 },
      { cardName: 'Crusade', count: 1 },
    ],
    bonusCollection: [
      { cardName: 'Plains', count: 6 },
      { cardName: 'Pikemen', count: 2 },
      { cardName: 'Wall of Swords', count: 1 },
      { cardName: 'Righteousness', count: 2 },
      { cardName: 'Holy Armor', count: 2 },
      { cardName: 'Circle of Protection: Red', count: 1 },
      { cardName: 'Circle of Protection: Black', count: 1 },
      { cardName: 'Ivory Cup', count: 1 },
    ],
  },
  U: {
    color: 'U',
    name: 'Blue Starter',
    title: 'Blue Planeswalker',
    description:
      'Countermagic, cunning illusions, and soaring elementals summoned from the coastal mists.',
    startingAmulets: { U: 1 },
    deck: [
      { cardName: 'Island', count: 16 },
      { cardName: 'Merfolk of the Pearl Trident', count: 3 },
      { cardName: 'Zephyr Falcon', count: 2 },
      { cardName: 'Giant Tortoise', count: 2 },
      { cardName: 'Prodigal Sorcerer', count: 2 },
      { cardName: 'Phantom Monster', count: 2 },
      { cardName: 'Air Elemental', count: 1 },
      { cardName: 'Water Elemental', count: 1 },
      { cardName: 'Unsummon', count: 3 },
      { cardName: 'Counterspell', count: 2 },
      { cardName: 'Power Sink', count: 2 },
      { cardName: 'Unstable Mutation', count: 2 },
      { cardName: 'Flight', count: 1 },
      { cardName: 'Control Magic', count: 1 },
    ],
    bonusCollection: [
      { cardName: 'Island', count: 6 },
      { cardName: 'Wall of Air', count: 2 },
      { cardName: 'Phantasmal Forces', count: 1 },
      { cardName: 'Ghost Ship', count: 1 },
      { cardName: 'Blue Elemental Blast', count: 2 },
      { cardName: 'Spell Blast', count: 2 },
      { cardName: 'Twiddle', count: 1 },
      { cardName: 'Crystal Rod', count: 1 },
    ],
  },
  B: {
    color: 'B',
    name: 'Black Starter',
    title: 'Black Planeswalker',
    description:
      'Dark rituals, relentless undead, and ruthless life-draining sorcery from the shadowed bogs.',
    startingAmulets: { B: 1 },
    deck: [
      { cardName: 'Swamp', count: 16 },
      { cardName: 'Vampire Bats', count: 2 },
      { cardName: 'Drudge Skeletons', count: 3 },
      { cardName: 'Scathe Zombies', count: 2 },
      { cardName: 'Erg Raiders', count: 2 },
      { cardName: 'Black Knight', count: 2 },
      { cardName: 'Frozen Shade', count: 2 },
      { cardName: 'Sengir Vampire', count: 1 },
      { cardName: 'Dark Ritual', count: 3 },
      { cardName: 'Terror', count: 2 },
      { cardName: 'Drain Life', count: 2 },
      { cardName: 'Unholy Strength', count: 2 },
      { cardName: 'Weakness', count: 1 },
    ],
    bonusCollection: [
      { cardName: 'Swamp', count: 6 },
      { cardName: 'Bog Imp', count: 2 },
      { cardName: 'Bog Wraith', count: 1 },
      { cardName: 'Raise Dead', count: 2 },
      { cardName: 'Paralyze', count: 2 },
      { cardName: 'Wall of Bone', count: 1 },
      { cardName: 'Howl from Beyond', count: 1 },
      { cardName: 'Throne of Bone', count: 1 },
    ],
  },
  R: {
    color: 'R',
    name: 'Red Starter',
    title: 'Red Planeswalker',
    description: 'Swift goblin raiders, searing lightning, and roaring mountain fire.',
    startingAmulets: { R: 1 },
    deck: [
      { cardName: 'Mountain', count: 16 },
      { cardName: "Mons's Goblin Raiders", count: 3 },
      { cardName: 'Goblin Balloon Brigade', count: 2 },
      { cardName: 'Ironclaw Orcs', count: 2 },
      { cardName: 'Gray Ogre', count: 2 },
      { cardName: 'Hurloon Minotaur', count: 2 },
      { cardName: 'Hill Giant', count: 2 },
      { cardName: 'Dragon Whelp', count: 1 },
      { cardName: 'Lightning Bolt', count: 3 },
      { cardName: 'Fireball', count: 2 },
      { cardName: 'Disintegrate', count: 1 },
      { cardName: 'Shatter', count: 2 },
      { cardName: 'Firebreathing', count: 1 },
      { cardName: 'Stone Rain', count: 1 },
    ],
    bonusCollection: [
      { cardName: 'Mountain', count: 6 },
      { cardName: 'Brothers of Fire', count: 2 },
      { cardName: 'Uthden Troll', count: 1 },
      { cardName: 'Red Elemental Blast', count: 2 },
      { cardName: 'Giant Strength', count: 2 },
      { cardName: 'Blood Lust', count: 1 },
      { cardName: 'Wall of Fire', count: 1 },
      { cardName: 'Iron Star', count: 1 },
    ],
  },
  G: {
    color: 'G',
    name: 'Green Starter',
    title: 'Green Planeswalker',
    description:
      'Mana-weaving elves, towering beasts, and untamed primal growth from the deep forest.',
    startingAmulets: { G: 1 },
    deck: [
      { cardName: 'Forest', count: 16 },
      { cardName: 'Llanowar Elves', count: 3 },
      { cardName: 'Scryb Sprites', count: 2 },
      { cardName: 'Grizzly Bears', count: 3 },
      { cardName: 'Elvish Archers', count: 2 },
      { cardName: 'Giant Spider', count: 2 },
      { cardName: 'War Mammoth', count: 2 },
      { cardName: 'Craw Wurm', count: 1 },
      { cardName: 'Giant Growth', count: 3 },
      { cardName: 'Wild Growth', count: 2 },
      { cardName: 'Fog', count: 2 },
      { cardName: 'Regeneration', count: 1 },
      { cardName: 'Hurricane', count: 1 },
    ],
    bonusCollection: [
      { cardName: 'Forest', count: 6 },
      { cardName: 'Shanodin Dryads', count: 2 },
      { cardName: 'Durkwood Boars', count: 1 },
      { cardName: 'Crumble', count: 2 },
      { cardName: 'Stream of Life', count: 1 },
      { cardName: 'Tranquility', count: 1 },
      { cardName: 'Web', count: 2 },
      { cardName: 'Wooden Sphere', count: 1 },
    ],
  },
};

export const STARTER_DECK_LIST: readonly StarterDeckTemplate[] = [
  STARTER_DECKS.W,
  STARTER_DECKS.U,
  STARTER_DECKS.B,
  STARTER_DECKS.R,
  STARTER_DECKS.G,
];

export const DEFAULT_WIZARD_NAMES: Readonly<Record<ManaColor, string>> = {
  W: 'Alden the Radiant',
  U: 'Talia of the Spire',
  B: 'Malakor the Pale',
  R: 'Kaelen Firebrand',
  G: 'Sylva Thornweaver',
};

const BONUS_CARDS_BY_DIFFICULTY: Readonly<Record<DifficultyId, number>> = {
  apprentice: 16,
  magician: 12,
  sorcerer: 8,
  wizard: 6,
};

export interface StartingCampaignPackage {
  readonly color: ManaColor;
  readonly difficulty: DifficultyId;
  readonly difficultyConfig: DifficultyConfig;
  readonly startingLife: number;
  readonly gold: number;
  readonly food: number;
  readonly amulets: AmuletsBag;
  readonly deckName: string;
  readonly activeDeck: readonly DeckEntry[];
  readonly collection: Record<string, number>;
}

export function getStarterDeck(color: ManaColor): StarterDeckTemplate {
  return STARTER_DECKS[color];
}

export function buildStartingCampaignPackage(
  color: ManaColor,
  difficulty: DifficultyId,
): StartingCampaignPackage {
  const starter = STARTER_DECKS[color];
  const diff = DIFFICULTY_CONFIGS[difficulty];

  const offColorAmulets = difficulty === 'apprentice' ? 1 : 0;
  const primaryAmulets =
    difficulty === 'apprentice' ? 2 : difficulty === 'wizard' ? 0 : 1;

  const amulets: AmuletsBag = {
    W: color === 'W' ? primaryAmulets : offColorAmulets,
    U: color === 'U' ? primaryAmulets : offColorAmulets,
    B: color === 'B' ? primaryAmulets : offColorAmulets,
    R: color === 'R' ? primaryAmulets : offColorAmulets,
    G: color === 'G' ? primaryAmulets : offColorAmulets,
  };

  const collection: Record<string, number> = {};
  for (const entry of starter.deck) {
    collection[entry.cardName] = (collection[entry.cardName] ?? 0) + entry.count;
  }

  let remainingBonus = BONUS_CARDS_BY_DIFFICULTY[difficulty];
  for (const entry of starter.bonusCollection) {
    if (remainingBonus <= 0) break;
    const grant = Math.min(entry.count, remainingBonus);
    collection[entry.cardName] = (collection[entry.cardName] ?? 0) + grant;
    remainingBonus -= grant;
  }

  return {
    color,
    difficulty,
    difficultyConfig: diff,
    startingLife: diff.startingLife,
    gold: diff.startingGold,
    food: diff.startingFood,
    amulets,
    deckName: starter.name,
    activeDeck: starter.deck,
    collection,
  };
}
