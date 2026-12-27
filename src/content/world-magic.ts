/**
 * Canonical 1997 MicroProse Shandalar — All 12 World Magic Spells.
 *
 * 7 Passive blessings/artifacts and 5 Active amulet-risking spells.
 * Icon keys match `public/assets/icons/wm-*.webp` via `src/contracts/assets.ts`.
 */

import type { ManaColor, WorldMagicDef, WorldMagicId } from '../contracts/index.ts';

export const WORLD_MAGICS: readonly WorldMagicDef[] = [
  {
    id: 'sleight_of_hand',
    index: 0,
    name: 'Sleight of Hand',
    mode: 'passive',
    amuletColor: null,
    goldCost: 1100,
    cityColor: 'B',
    iconKey: 'wm-sleight',
    description:
      'Allows you to swap your staked ante card with another random card from your deck once before any ante duel begins.',
    hint: "A clever duelist can switch antes. An ethical one won't.",
  },
  {
    id: 'hagglers_coin',
    index: 1,
    name: "Haggler's Coin",
    mode: 'passive',
    amuletColor: null,
    goldCost: 900,
    cityColor: 'W',
    iconKey: 'wm-haggler',
    description:
      'Increases the number of cards available for purchase in every village and major city market across Shandalar.',
    hint: 'Each village and city offers more cards for sale.',
  },
  {
    id: 'conjurers_will',
    index: 2,
    name: "Conjurer's Will",
    mode: 'active',
    amuletColor: 'B',
    goldCost: 950,
    cityColor: 'B',
    iconKey: 'wm-conjurer',
    description:
      'Risk one Black Amulet to open your Spellbook and adjust your active deck anywhere on the overworld without entering a town.',
    hint: 'Risk one black amulet to adjust your deck outdoors.',
  },
  {
    id: 'amulet_of_swampwalk',
    index: 3,
    name: 'Amulet of Swampwalk',
    mode: 'passive',
    amuletColor: null,
    goldCost: 750,
    cityColor: 'B',
    iconKey: 'wm-swampwalk',
    description:
      'Eliminates the movement speed penalty when traveling across murky Swamps and bogs on the overworld.',
    hint: 'The Dragonfly provides a way to fly through swamps unslowed.',
  },
  {
    id: 'leap_of_fate',
    index: 4,
    name: 'Leap of Fate',
    mode: 'active',
    amuletColor: 'U',
    goldCost: 1800,
    cityColor: 'U',
    iconKey: 'wm-leap',
    description:
      'Risk one Blue Amulet to teleport instantaneously to any passable tile across the continent of Shandalar.',
    hint: 'Risk one blue amulet to instantly cross any distance.',
  },
  {
    id: 'tome_of_enlightenment',
    index: 5,
    name: 'Tome of Enlightenment',
    mode: 'passive',
    amuletColor: null,
    goldCost: 2200,
    cityColor: 'U',
    iconKey: 'wm-tome',
    description:
      'Raises the maximum number of copies of any non-basic, non-restricted card allowed in your deck from 4 to 5.',
    hint: 'The limit on duplicate spells in your deck is eased by one.',
  },
  {
    id: 'quickening',
    index: 6,
    name: 'Quickening',
    mode: 'active',
    amuletColor: 'G',
    goldCost: 850,
    cityColor: 'G',
    iconKey: 'wm-quickening',
    description:
      'Risk one Green Amulet to surge forward with greatly heightened overworld travel speed for several days.',
    hint: 'Risk one green amulet for a temporary burst of speed.',
  },
  {
    id: 'fruit_of_sustenance',
    index: 7,
    name: 'Fruit of Sustenance',
    mode: 'passive',
    amuletColor: null,
    goldCost: 800,
    cityColor: 'G',
    iconKey: 'wm-sustenance',
    description:
      'While traveling through Forests, you gather wild provisions and gain food each day instead of consuming rations.',
    hint: 'In the forests, you gain more food than you can eat.',
  },
  {
    id: 'staff_of_thunder',
    index: 8,
    name: 'Staff of Thunder',
    mode: 'active',
    amuletColor: 'R',
    goldCost: 1500,
    cityColor: 'R',
    iconKey: 'wm-thunder',
    description:
      'Risk one Red Amulet to call down arcane lightning and immediately banish the nearest roaming creature on the overworld.',
    hint: 'Risk one red amulet to destroy the nearest creature.',
  },
  {
    id: 'dwarven_pick',
    index: 9,
    name: 'Dwarven Pick',
    mode: 'passive',
    amuletColor: null,
    goldCost: 750,
    cityColor: 'R',
    iconKey: 'wm-pick',
    description:
      'Carves swift highland trails, significantly increasing your travel speed across rugged Mountain peaks.',
    hint: 'Ancient power in this pick hastens mountain travels.',
  },
  {
    id: 'sword_of_resistance',
    index: 10,
    name: 'Sword of Resistance',
    mode: 'active',
    amuletColor: 'W',
    goldCost: 1050,
    cityColor: 'W',
    iconKey: 'wm-sword',
    description:
      'Risk one White Amulet to teleport directly to any town currently under siege by an Elemental Guildlord army.',
    hint: 'Risk one white amulet to reach a city under siege.',
  },
  {
    id: 'ring_of_the_guardian',
    index: 11,
    name: 'Ring of the Guardian',
    mode: 'passive',
    amuletColor: null,
    goldCost: 2400,
    cityColor: 'W',
    iconKey: 'wm-ring',
    description:
      'Strengthens the Great Barrier so that an enemy Guildlord must tap 5 towns instead of 4 to complete the Spell of Dominion.',
    hint: 'The wizards now need 5 mana taps to cast Dominion.',
  },
] as const;

export const WORLD_MAGIC_BY_ID: Readonly<Record<WorldMagicId, WorldMagicDef>> =
  Object.fromEntries(WORLD_MAGICS.map((wm) => [wm.id, wm])) as Record<
    WorldMagicId,
    WorldMagicDef
  >;

/** Secondary city guild availability so every Major City stocks a rich 3–4 spell selection. */
const SECONDARY_CITY_AVAILABILITY: Readonly<Record<WorldMagicId, readonly ManaColor[]>> = {
  sleight_of_hand: ['B', 'U'],
  hagglers_coin: ['W', 'R'],
  conjurers_will: ['B'],
  amulet_of_swampwalk: ['B', 'G'],
  leap_of_fate: ['U'],
  tome_of_enlightenment: ['U', 'W'],
  quickening: ['G'],
  fruit_of_sustenance: ['G', 'W'],
  staff_of_thunder: ['R'],
  dwarven_pick: ['R', 'G'],
  sword_of_resistance: ['W'],
  ring_of_the_guardian: ['W', 'U', 'B', 'R', 'G'],
};

export function getWorldMagicById(id: WorldMagicId): WorldMagicDef {
  return WORLD_MAGIC_BY_ID[id];
}

export function getWorldMagicsForCityColor(color: ManaColor): readonly WorldMagicDef[] {
  return WORLD_MAGICS.filter((wm) => SECONDARY_CITY_AVAILABILITY[wm.id].includes(color));
}
