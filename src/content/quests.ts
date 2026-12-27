/**
 * Canonical 1997 Shandalar — Quest Templates & Tavern Wise Man Rumors.
 *
 * Covers Deliver Scroll, Slay Roamer, Defend Siege, and Clear Dungeon/Lair quests
 * rewarding Gold, Rare Cards, Amulets, and +1 Life Mana Links.
 * Every reward cardName matches `public/data/pack0.manifest.json` verbatim.
 */

import type {
  ActiveQuest,
  ManaColor,
  QuestTemplate,
  RumorEntry,
} from '../contracts/index.ts';

export const QUEST_RARE_REWARDS_BY_COLOR: Readonly<Record<ManaColor, readonly string[]>> = {
  W: [
    'Serra Angel',
    'Wrath of God',
    'Armageddon',
    'Land Tax',
    'Northern Paladin',
    'Crusade',
    'Kismet',
    'Swords to Plowshares',
    'Savannah Lions',
    'Elder Land Wurm',
    'Balance',
    'Prismatic Dragon',
  ],
  U: [
    'Mahamoti Djinn',
    'Serendib Efreet',
    'Control Magic',
    'Clone',
    'Vesuvan Doppelganger',
    'Psionic Blast',
    'Lord of Atlantis',
    'Air Elemental',
    'Mana Short',
    'Counterspell',
    'Time Elemental',
    'Copy Artifact',
  ],
  B: [
    'Sengir Vampire',
    'Hypnotic Specter',
    'Royal Assassin',
    'Nightmare',
    'Bad Moon',
    'Animate Dead',
    'Lord of the Pit',
    'Pestilence',
    'Mind Twist',
    'Sinkhole',
    'Sorceress Queen',
    'Necropolis of Azar',
  ],
  R: [
    'Shivan Dragon',
    'Ball Lightning',
    'Earthquake',
    'Fork',
    'Goblin King',
    'Sedge Troll',
    'Mana Flare',
    'Keldon Warlord',
    'Roc of Kher Ridges',
    'Lightning Bolt',
    'Gauntlet of Might',
    'Wheel of Fortune',
  ],
  G: [
    'Birds of Paradise',
    'Force of Nature',
    'Sylvan Library',
    'Berserk',
    'Regrowth',
    'Cockatrice',
    'Thicket Basilisk',
    'Elven Riders',
    'Verduran Enchantress',
    'Killer Bees',
    "Gaea's Liege",
    'Faerie Dragon',
  ],
};

export const QUEST_ARTIFACT_REWARDS: readonly string[] = [
  'Icy Manipulator',
  "Nevinyrral's Disk",
  'Juggernaut',
  'Triskelion',
  'Jayemdae Tome',
  'Ivory Tower',
  'Howling Mine',
  'Disrupting Scepter',
  'Black Vise',
  'Meekstone',
  'Winter Orb',
  'Fellwar Stone',
  "Mishra's Factory",
  'Strip Mine',
];

export const QUEST_TEMPLATES: readonly QuestTemplate[] = [
  // --- Deliver Scroll ---
  {
    id: 'deliver-council-scroll',
    kind: 'deliver_scroll',
    title: 'Sealed Scroll for {targetTown}',
    description:
      'The mayor of {originTown} entrusts you with an arcane dispatch bound for {targetTown}. Deliver it before the seal fades.',
    baseGoldReward: 160,
    grantsManaLink: true,
  },
  {
    id: 'deliver-leyline-ledger',
    kind: 'deliver_scroll',
    title: 'Leyline Ledger to {targetTown}',
    description:
      'Scholars in {originTown} mapped shifting mana currents. Carry their parchment safely to the guildhall in {targetTown}.',
    baseGoldReward: 210,
    grantsManaLink: true,
  },
  {
    id: 'deliver-war-warning',
    kind: 'deliver_scroll',
    title: 'Urgent Warning to {targetTown}',
    description:
      'Scouts spotted Guildlord banners on the horizon. Ride hard to {targetTown} with this warning scroll and claim a rare spell.',
    baseGoldReward: 260,
    grantsManaLink: true,
  },

  // --- Slay Roamer ---
  {
    id: 'slay-border-menace',
    kind: 'slay_roamer',
    title: 'Hunt the {targetEnemy}',
    description:
      'A ruthless {targetEnemy} has been ambushing caravans along the roads near {originTown}. Defeat it in a duel and return to the Tavern.',
    baseGoldReward: 220,
    grantsManaLink: true,
  },
  {
    id: 'slay-arcane-predator',
    kind: 'slay_roamer',
    title: 'Bounty: {targetEnemy}',
    description:
      'The townsfolk offer gold, an elemental amulet, and a treasured card to any planeswalker who banishes the {targetEnemy} stalking {originTown}.',
    baseGoldReward: 340,
    grantsManaLink: true,
  },
  {
    id: 'slay-elder-champion',
    kind: 'slay_roamer',
    title: 'Vanquish the {targetEnemy}',
    description:
      'A dread {targetEnemy} is draining nearby shrines. Break its hold in combat to earn a Mana Link and a masterwork spell.',
    baseGoldReward: 480,
    grantsManaLink: true,
  },

  // --- Defend Siege ---
  {
    id: 'defend-city-gates',
    kind: 'defend_siege',
    title: 'Break the Siege of {targetTown}',
    description:
      "A Guildlord's warband is marching to tap {targetTown} for the Spell of Dominion! Intercept and defeat the besieging champion.",
    baseGoldReward: 420,
    grantsManaLink: true,
  },
  {
    id: 'defend-ley-sanctuary',
    kind: 'defend_siege',
    title: 'Save {targetTown} from Dominion',
    description:
      'Dark arcane engines gather outside {targetTown}. Shatter the siege force before its mana link falls to the enemy wizard.',
    baseGoldReward: 580,
    grantsManaLink: true,
  },

  // --- Clear Dungeon / Lair ---
  {
    id: 'clear-ancient-lair',
    kind: 'clear_lair',
    title: 'Purge {targetDungeon}',
    description:
      'Evil stirs within {targetDungeon}. Defeat its guardian and claim both its hoard and the gratitude of {originTown}.',
    baseGoldReward: 380,
    grantsManaLink: true,
  },
  {
    id: 'clear-power-vault',
    kind: 'clear_dungeon',
    title: 'Expedition to {targetDungeon}',
    description:
      'Ancient chronicles place a lost artifact of immense power inside {targetDungeon}. Plunder its vault and return victorious.',
    baseGoldReward: 650,
    grantsManaLink: true,
  },
];

export function instantiateQuest(params: {
  readonly id: string;
  readonly template: QuestTemplate;
  readonly originTownId: string;
  readonly originTownName: string;
  readonly townColor: ManaColor;
  readonly acceptedDay: number;
  readonly targetTownId?: string;
  readonly targetTownName?: string;
  readonly targetEnemyId?: string;
  readonly targetEnemyName?: string;
  readonly targetDungeonId?: string;
  readonly targetDungeonName?: string;
  readonly rewardCardName?: string;
}): ActiveQuest {
  const interpolate = (text: string): string =>
    text
      .replaceAll('{originTown}', params.originTownName)
      .replaceAll('{targetTown}', params.targetTownName ?? params.originTownName)
      .replaceAll('{targetEnemy}', params.targetEnemyName ?? 'roaming mage')
      .replaceAll('{targetDungeon}', params.targetDungeonName ?? 'the ancient ruins');

  const deadlineDays =
    params.template.kind === 'defend_siege'
      ? 16
      : params.template.kind === 'deliver_scroll'
        ? 25
        : 40;

  return {
    id: params.id,
    templateId: params.template.id,
    kind: params.template.kind,
    title: interpolate(params.template.title),
    description: interpolate(params.template.description),
    originTownId: params.originTownId,
    targetTownId: params.targetTownId,
    targetEnemyId: params.targetEnemyId,
    targetDungeonId: params.targetDungeonId,
    targetCount: 1,
    progressCount: 0,
    completed: false,
    acceptedDay: params.acceptedDay,
    deadlineDay: params.acceptedDay + deadlineDays,
    reward: {
      gold: params.template.baseGoldReward,
      cardName: params.rewardCardName,
      amuletColor: params.townColor,
      manaLinkTownId: params.template.grantsManaLink ? params.originTownId : undefined,
      bonusLife: params.template.grantsManaLink ? 1 : 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Tavern Wise Man — Power Nine & Dungeon Rumors
// ---------------------------------------------------------------------------

export interface WiseManRumorTemplate {
  readonly id: string;
  readonly goldCost: number;
  readonly introLine: string;
  readonly bodyTemplate: string;
}

export const WISE_MAN_RUMOR_COST_BASE = 40;

export const WISE_MAN_RUMOR_TEMPLATES: readonly WiseManRumorTemplate[] = [
  {
    id: 'rumor-power-vault',
    goldCost: 40,
    introLine: 'The hooded Wise Man leans over a guttering tallow candle...',
    bodyTemplate:
      '"Mark my words, traveler: {cardName} lies sealed inside the vault of {dungeonName}. Beware — {advantageCard} rules every duel within its stone halls."',
  },
  {
    id: 'rumor-chronicler',
    goldCost: 40,
    introLine: 'An elderly archivist taps a rolled parchment map against the bar...',
    bodyTemplate:
      '"Survivors of {dungeonName} swore they glimpsed {cardName} in the deepest chamber, guarded under the ancient enchantment of {advantageCard}."',
  },
  {
    id: 'rumor-caravan',
    goldCost: 50,
    introLine: 'A scarred planeswalker trades secrets for coin in the quiet corner...',
    bodyTemplate:
      '"Seek {dungeonName} if you dare claim {cardName}. Pack your spellbook wisely — its {colorName} guardians begin each duel with {advantageCard} in play."',
  },
  {
    id: 'rumor-oracle',
    goldCost: 35,
    introLine: 'The tavern seer traces a glowing rune across spilled ale...',
    bodyTemplate:
      '"I saw {cardName} gleaming beneath {dungeonName}. Yet carry healing, for wounds linger from room to room while {advantageCard} watches over the crypt."',
  },
];

export const TAVERN_AMBIENT_GOSSIP: readonly string[] = [
  'The five Elemental Guildlords grow bolder — if any wizard taps four towns, the Spell of Dominion will shatter the Great Barrier.',
  'Villages sell provisions far cheaper than Major Cities, though only Major Cities house the Guilds of World Magic.',
  'Carry a Red Amulet with Staff of Thunder and you can blast an ambush right off the road before blades are drawn.',
  'The Ring of the Guardian forces the enemy wizards to tap five towns instead of four to cast the Spell of Dominion.',
  'Only after all five Elemental Castles fall will Arzakon step forth from beyond the Great Barrier.',
  'Tome of Enlightenment lets a master mage weave five copies of a spell where lesser mages are bound to four.',
];

const COLOR_DISPLAY_NAME: Readonly<Record<ManaColor, string>> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
};

export function createWiseManRumor(params: {
  readonly id: string;
  readonly template: WiseManRumorTemplate;
  readonly dungeonId: string;
  readonly dungeonName: string;
  readonly cardName: string;
  readonly advantageCard: string;
  readonly color: ManaColor;
  readonly discoveredDay: number;
  readonly townId: string;
}): RumorEntry {
  const hintText = params.template.bodyTemplate
    .replaceAll('{dungeonName}', params.dungeonName)
    .replaceAll('{cardName}', params.cardName)
    .replaceAll('{advantageCard}', params.advantageCard)
    .replaceAll('{colorName}', COLOR_DISPLAY_NAME[params.color]);

  return {
    id: params.id,
    dungeonId: params.dungeonId,
    dungeonName: params.dungeonName,
    cardName: params.cardName,
    advantageHint: params.advantageCard,
    hintText,
    discoveredDay: params.discoveredDay,
    townId: params.townId,
  };
}
