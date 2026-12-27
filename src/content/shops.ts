/**
 * Canonical 1997 Shandalar — Village & Major City Markets, Card Pricing, Food & Amulets.
 *
 * - Fair 1997 card pricing by rarity/power (sell = 50% of buy).
 * - Color-biased stock generation respecting Haggler's Coin extra slots.
 * - Food cheaper in Villages than Major Cities.
 * - Power Nine & Restricted cards reserved for Treasure Dungeons, never ordinary shops.
 */

import type {
  ManaColor,
  Pack0CardEntry,
  ShopCardListing,
  TownKind,
  TownShopStock,
} from '../contracts/index.ts';
import { WISE_MAN_RUMOR_COST_BASE } from './quests.ts';

/**
 * Classic 1997 Shandalar Restricted List (100% verified in `public/data/pack0.manifest.json`).
 */
export const VERIFIED_RESTRICTED_CARDS: readonly string[] = [
  'Ancestral Recall',
  'Balance',
  'Berserk',
  'Black Lotus',
  'Black Vise',
  'Braingeyser',
  'Channel',
  'Copy Artifact',
  'Demonic Tutor',
  'Fastbond',
  'Fork',
  'Icy Manipulator',
  'Ivory Tower',
  'Library of Leng',
  'Mana Crypt',
  'Mana Vault',
  'Mind Twist',
  'Mox Emerald',
  'Mox Jet',
  'Mox Pearl',
  'Mox Ruby',
  'Mox Sapphire',
  'Regrowth',
  'Sol Ring',
  'Strip Mine',
  'Time Vault',
  'Time Walk',
  'Timetwister',
  'Wheel of Fortune',
];

export const RESTRICTED_CARD_SET: ReadonlySet<string> = new Set(VERIFIED_RESTRICTED_CARDS);

/** Power Nine, Ante & Dungeon-exclusive cards excluded from ordinary town markets. */
export const DUNGEON_ONLY_CARDS: ReadonlySet<string> = new Set([
  'Black Lotus',
  'Mox Pearl',
  'Mox Sapphire',
  'Mox Jet',
  'Mox Ruby',
  'Mox Emerald',
  'Ancestral Recall',
  'Time Walk',
  'Timetwister',
  'Demonic Tutor',
  'Sol Ring',
  'Mana Crypt',
  'Time Vault',
  'Wheel of Fortune',
  'Braingeyser',
  'Mind Twist',
  'Channel',
  'Fastbond',
  'Balance',
  'Regrowth',
  'Berserk',
  'Contract from Below',
  'Darkpact',
  'Demonic Attorney',
  'Bronze Tablet',
  'Rebirth',
  'Tempest Efreet',
]);

/** All 12 canonical MicroProse Astral (`PAST`) cards in `pack0.manifest.json`. */
export const ASTRAL_CARDS: readonly string[] = [
  'Aswan Jaguar',
  'Call from the Grave',
  'Faerie Dragon',
  'Gem Bazaar',
  'Goblin Polka Band',
  'Necropolis of Azar',
  'Orcish Catapult',
  "Pandora's Box",
  'Power Struggle',
  'Prismatic Dragon',
  'Rainbow Knights',
  'Whimsy',
];

export const DUAL_LANDS: readonly string[] = [
  'Tundra',
  'Underground Sea',
  'Badlands',
  'Taiga',
  'Savannah',
  'Scrubland',
  'Volcanic Island',
  'Bayou',
  'Plateau',
  'Tropical Island',
];

const DUAL_LAND_SET: ReadonlySet<string> = new Set(DUAL_LANDS);

const BASIC_LAND_SET: ReadonlySet<string> = new Set([
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
]);

const MARQUEE_RARES: ReadonlySet<string> = new Set([
  'Serra Angel',
  'Shivan Dragon',
  'Sengir Vampire',
  'Mahamoti Djinn',
  'Force of Nature',
  'Wrath of God',
  'Armageddon',
  'Birds of Paradise',
  'Sylvan Library',
  'Hypnotic Specter',
  'Royal Assassin',
  'Nightmare',
  'Lord of the Pit',
  'Ball Lightning',
  'Earthquake',
  'Goblin King',
  'Gauntlet of Might',
  'Serendib Efreet',
  'Control Magic',
  'Clone',
  'Vesuvan Doppelganger',
  'Psionic Blast',
  'Stasis',
  'Land Tax',
  'Crusade',
  'Bad Moon',
  'Northern Paladin',
  'Sedge Troll',
  'Mana Flare',
  'Verduran Enchantress',
  'Cockatrice',
  'Thicket Basilisk',
  'Icy Manipulator',
  "Nevinyrral's Disk",
  'Juggernaut',
  'Triskelion',
  'Tetravus',
  'Clockwork Beast',
  'Colossus of Sardia',
  'Jayemdae Tome',
  'Howling Mine',
  'Disrupting Scepter',
  'Winter Orb',
  'Meekstone',
  'Ivory Tower',
  'Black Vise',
  'Forcefield',
  'Mana Vault',
  'Fork',
  'Copy Artifact',
  'Sinkhole',
  'Ice Storm',
  "Mishra's Factory",
  'Strip Mine',
  'Gem Bazaar',
]);

const STAPLE_UNCOMMONS: ReadonlySet<string> = new Set([
  'Swords to Plowshares',
  'Counterspell',
  'Lightning Bolt',
  'Dark Ritual',
  'Llanowar Elves',
  'Fireball',
  'Disintegrate',
  'Terror',
  'Drain Life',
  'Animate Dead',
  'Pestilence',
  'White Knight',
  'Black Knight',
  'Savannah Lions',
  'Air Elemental',
  'Water Elemental',
  'Prodigal Sorcerer',
  'Lord of Atlantis',
  'Kird Ape',
  'Dragon Whelp',
  'Uthden Troll',
  'Orcish Artillery',
  'Elvish Archers',
  'Whirling Dervish',
  'Elven Riders',
  'Killer Bees',
  'Disenchant',
  'Shatter',
  'Stone Rain',
  'Giant Growth',
  "Will-o'-the-Wisp",
  'Fellwar Stone',
  'Millstone',
  'The Rack',
  'Rod of Ruin',
  'Dragon Engine',
]);

export type ShopCardRarity = ShopCardListing['rarity'];

export type CardMetaLike = Pick<
  Pack0CardEntry,
  'name' | 'manaValue' | 'colors' | 'typeLine' | 'bucket'
>;

export function getCardRarity(card: CardMetaLike): ShopCardRarity {
  if (RESTRICTED_CARD_SET.has(card.name) || DUNGEON_ONLY_CARDS.has(card.name)) {
    return 'restricted';
  }
  if (
    DUAL_LAND_SET.has(card.name) ||
    MARQUEE_RARES.has(card.name) ||
    card.bucket === 'astral-past'
  ) {
    return 'rare';
  }
  if (
    STAPLE_UNCOMMONS.has(card.name) ||
    card.bucket === 'classic-abu' ||
    card.bucket === 'promo-phpr' ||
    card.manaValue >= 5
  ) {
    return 'uncommon';
  }
  return 'common';
}

export function getCardBuyPrice(card: CardMetaLike, townKind: TownKind = 'village'): number {
  if (BASIC_LAND_SET.has(card.name)) return 15;
  if (DUAL_LAND_SET.has(card.name)) return townKind === 'city' ? 680 : 650;

  const rarity = getCardRarity(card);
  let base: number;
  switch (rarity) {
    case 'common':
      base = 35 + Math.min(card.manaValue, 5) * 6;
      break;
    case 'uncommon':
      base = 115 + Math.min(card.manaValue, 6) * 14;
      break;
    case 'rare':
      base = 280 + Math.min(card.manaValue, 7) * 32;
      break;
    case 'restricted':
      base = 1800;
      break;
  }
  const mult = townKind === 'city' ? 1.05 : 1.0;
  return Math.round((base * mult) / 5) * 5;
}

export function getCardSellPrice(card: CardMetaLike): number {
  const buy = getCardBuyPrice(card, 'village');
  return Math.max(5, Math.round((buy * 0.5) / 5) * 5);
}

/** Food is famously cheaper in Villages than in Major Cities (1997 Shandalar). */
export function getFoodPricePerDay(townKind: TownKind): number {
  return townKind === 'city' ? 12 : 6;
}

export function getAmuletBuyPrice(
  townColor: ManaColor,
  amuletColor: ManaColor,
  townKind: TownKind,
): number {
  const base = townColor === amuletColor ? 180 : 280;
  return townKind === 'city' ? base : base + 40;
}

export function getTownHealPrice(townKind: TownKind): number {
  return townKind === 'city' ? 60 : 40;
}

export interface ShopStockOptions {
  readonly townId: string;
  readonly townColor: ManaColor;
  readonly townKind: TownKind;
  readonly hasHagglersCoin: boolean;
  readonly manifestCards: readonly CardMetaLike[];
  /** Deterministic RNG returning float in [0, 1) (pass `prng.stream('shop')` `.next()`). */
  readonly nextRandom: () => number;
}

/**
 * Generates color-biased card stock, food pricing, and amulet pricing for a Village or Major City.
 * Respects Haggler's Coin (+3 card slots in Villages, +4 in Major Cities).
 */
export function generateTownShopStock(options: ShopStockOptions): TownShopStock {
  const { townId, townColor, townKind, hasHagglersCoin, manifestCards, nextRandom } = options;

  const isCity = townKind === 'city';
  const baseSlots = isCity ? 10 : 6;
  const bonusSlots = hasHagglersCoin ? (isCity ? 4 : 3) : 0;
  const totalSlots = baseSlots + bonusSlots;

  const purchasable = manifestCards.filter(
    (c) => !DUNGEON_ONLY_CARDS.has(c.name) && !BASIC_LAND_SET.has(c.name),
  );

  const sameColor = purchasable.filter((c) => c.colors.includes(townColor));
  const artifactsAndLands = purchasable.filter((c) => c.colors.length === 0);
  const offColor = purchasable.filter(
    (c) => c.colors.length > 0 && !c.colors.includes(townColor),
  );

  const pickOne = (pool: readonly CardMetaLike[], used: Set<string>): CardMetaLike | null => {
    const candidates = pool.filter((c) => !used.has(c.name));
    if (candidates.length === 0) return null;
    const idx = Math.floor(nextRandom() * candidates.length);
    return candidates[idx] ?? null;
  };

  const used = new Set<string>();
  const cards: ShopCardListing[] = [];

  for (let i = 0; i < totalSlots; i += 1) {
    const roll = nextRandom();
    let pool: readonly CardMetaLike[];
    if (i === 0 || roll < 0.62) {
      pool = sameColor;
    } else if (roll < 0.86) {
      pool = artifactsAndLands;
    } else {
      pool = offColor;
    }

    let picked = pickOne(pool, used);
    if (picked && !isCity && DUAL_LAND_SET.has(picked.name) && nextRandom() < 0.75) {
      picked = pickOne(sameColor, used) ?? picked;
    }
    if (!picked) {
      picked = pickOne(purchasable, used);
    }
    if (!picked) break;

    used.add(picked.name);
    cards.push({
      cardName: picked.name,
      priceGold: getCardBuyPrice(picked, townKind),
      rarity: getCardRarity(picked),
      sold: false,
    });
  }

  return {
    townId,
    foodPricePerDay: getFoodPricePerDay(townKind),
    foodPackDays: 10,
    amuletPriceGold: getAmuletBuyPrice(townColor, townColor, townKind),
    amuletColor: townColor,
    rumorPriceGold: isCity ? WISE_MAN_RUMOR_COST_BASE + 10 : WISE_MAN_RUMOR_COST_BASE,
    healPriceGold: getTownHealPrice(townKind),
    cards,
  };
}
