/**
 * Canonical 1997 MicroProse Shandalar — All 12 Treasure Dungeons, 5 Elemental Castles,
 * and 19 Overworld Lairs.
 *
 * Every site includes a connected multi-room chamber graph, faithful [DungeonAdvantage] /
 * [CastleAdvantage] modifiers, Power Nine / Restricted vault tables, and Tavern rumors.
 * 100% of card names exist verbatim in `public/data/pack0.manifest.json`.
 */

import type {
  BiomeId,
  DifficultyId,
  DungeonDef,
  DungeonRoomDef,
  ManaColor,
} from '../contracts/index.ts';

function buildTreasureDungeonRooms(params: {
  guardA: string;
  guardB: string;
  bossGuard: string;
  amuletColor: ManaColor;
  vaultLabel: string;
  vaultGold: number;
}): readonly DungeonRoomDef[] {
  return [
    {
      id: 'entrance',
      x: 0,
      y: 2,
      kind: 'entrance',
      label: 'Stone Threshold',
      connections: ['hall-entry'],
    },
    {
      id: 'hall-entry',
      x: 1,
      y: 2,
      kind: 'corridor',
      label: 'Torchlit Passage',
      connections: ['entrance', 'guard-north', 'guard-south'],
    },
    {
      id: 'guard-north',
      x: 2,
      y: 1,
      kind: 'guardian',
      label: 'Northern Watch',
      connections: ['hall-entry', 'fountain-west'],
      enemyId: params.guardA,
    },
    {
      id: 'guard-south',
      x: 2,
      y: 3,
      kind: 'guardian',
      label: 'Sunken Gallery',
      connections: ['hall-entry', 'alcove-east'],
      enemyId: params.guardB,
    },
    {
      id: 'fountain-west',
      x: 3,
      y: 1,
      kind: 'fountain',
      label: 'Fountain of Renewal',
      connections: ['guard-north', 'antechamber'],
      healAmount: 8,
    },
    {
      id: 'alcove-east',
      x: 3,
      y: 3,
      kind: 'amulet_alcove',
      label: 'Amulet Alcove',
      connections: ['guard-south', 'antechamber'],
      amuletColor: params.amuletColor,
    },
    {
      id: 'antechamber',
      x: 4,
      y: 2,
      kind: 'boss',
      label: 'Vault Guardian Hall',
      connections: ['fountain-west', 'alcove-east', 'vault'],
      enemyId: params.bossGuard,
    },
    {
      id: 'vault',
      x: 5,
      y: 2,
      kind: 'vault',
      label: params.vaultLabel,
      connections: ['antechamber'],
      rewardGold: params.vaultGold,
    },
  ];
}

function buildCastleRooms(params: {
  gateGuard: string;
  wingGuardA: string;
  wingGuardB: string;
  innerGuard: string;
  guildlordId: string;
  amuletColor: ManaColor;
  throneLabel: string;
}): readonly DungeonRoomDef[] {
  return [
    {
      id: 'entrance',
      x: 0,
      y: 2,
      kind: 'entrance',
      label: 'Castle Drawbridge',
      connections: ['outer-ward'],
    },
    {
      id: 'outer-ward',
      x: 1,
      y: 2,
      kind: 'guardian',
      label: 'Outer Bastion',
      connections: ['entrance', 'north-wing', 'south-wing'],
      enemyId: params.gateGuard,
    },
    {
      id: 'north-wing',
      x: 2,
      y: 1,
      kind: 'guardian',
      label: 'Arcane Cloister',
      connections: ['outer-ward', 'shrine-chapel'],
      enemyId: params.wingGuardA,
    },
    {
      id: 'south-wing',
      x: 2,
      y: 3,
      kind: 'guardian',
      label: 'Armory Corridor',
      connections: ['outer-ward', 'amulet-reliquary'],
      enemyId: params.wingGuardB,
    },
    {
      id: 'shrine-chapel',
      x: 3,
      y: 1,
      kind: 'shrine',
      label: 'Sanctuary Font',
      connections: ['north-wing', 'inner-keep'],
      healAmount: 10,
    },
    {
      id: 'amulet-reliquary',
      x: 3,
      y: 3,
      kind: 'amulet_alcove',
      label: 'Reliquary Chamber',
      connections: ['south-wing', 'inner-keep'],
      amuletColor: params.amuletColor,
    },
    {
      id: 'inner-keep',
      x: 4,
      y: 2,
      kind: 'guardian',
      label: 'Inner Sanctum Gate',
      connections: ['shrine-chapel', 'amulet-reliquary', 'throne-approach'],
      enemyId: params.innerGuard,
    },
    {
      id: 'throne-approach',
      x: 5,
      y: 2,
      kind: 'corridor',
      label: 'Hall of Banners',
      connections: ['inner-keep', 'throne-room'],
    },
    {
      id: 'throne-room',
      x: 6,
      y: 2,
      kind: 'boss',
      label: params.throneLabel,
      connections: ['throne-approach', 'vault'],
      enemyId: params.guildlordId,
    },
    {
      id: 'vault',
      x: 7,
      y: 2,
      kind: 'vault',
      label: 'Guildlord Treasury',
      connections: ['throne-room'],
      rewardGold: 1500,
    },
  ];
}

// ===========================================================================
// 5 CANONICAL 1997 ELEMENTAL CASTLES (indices 0–4)
// ===========================================================================

export const ELEMENTAL_CASTLES: readonly DungeonDef[] = [
  {
    id: 'castle-necris',
    index: 0,
    name: 'Castle Necris',
    category: 'castle',
    color: 'B',
    bossId: 'guildlord-black',
    arenaKey: 'arena-black',
    defaultAdvantagePermanent: 'Bad Moon',
    advantagePermanentByDifficulty: {
      apprentice: 'Throne of Bone',
      magician: 'Gloom',
      sorcerer: 'Rod of Ruin',
      wizard: 'Greed',
    },
    modifiers: {
      dungeonName: 'Castle Necris',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Bad Moon',
      globalPermanentController: 'opponent',
    },
    rooms: buildCastleRooms({
      gateGuard: 'undead-knight',
      wingGuardA: 'lich-acolyte',
      wingGuardB: 'necromancer',
      innerGuard: 'vampire-lord',
      guildlordId: 'guildlord-black',
      amuletColor: 'B',
      throneLabel: 'Throne of Skavius Slan',
    }),
    treasurePool: ['Demonic Tutor', 'Mind Twist', 'Mox Jet', 'Sengir Vampire'],
    rumorHint:
      'Lichlord Skavius Slan broods atop Castle Necris in the mire. Bring protection from Black and ample life.',
  },
  {
    id: 'mysthold',
    index: 1,
    name: 'Mysthold',
    category: 'castle',
    color: 'U',
    bossId: 'guildlord-blue',
    arenaKey: 'arena-blue',
    defaultAdvantagePermanent: 'Library of Leng',
    advantagePermanentByDifficulty: {
      apprentice: 'Crystal Rod',
      magician: 'Energy Flux',
      sorcerer: 'Flood',
      wizard: 'Leviathan',
    },
    modifiers: {
      dungeonName: 'Mysthold',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Library of Leng',
      globalPermanentController: 'opponent',
    },
    rooms: buildCastleRooms({
      gateGuard: 'sea-drake-mage',
      wingGuardA: 'mind-stealer',
      wingGuardB: 'astral-savant',
      innerGuard: 'tempest-djinn-master',
      guildlordId: 'guildlord-blue',
      amuletColor: 'U',
      throneLabel: 'Astral Spire of Starcryst',
    }),
    treasurePool: ['Ancestral Recall', 'Time Walk', 'Mox Sapphire', 'Mahamoti Djinn'],
    rumorHint:
      'Starcryst watches the tides from Mysthold. Countermagic and soaring djinns guard every stair.',
  },
  {
    id: 'wildwood-steading',
    index: 2,
    name: 'Wildwood Steading',
    category: 'castle',
    color: 'G',
    bossId: 'guildlord-green',
    arenaKey: 'arena-green',
    defaultAdvantagePermanent: 'Living Lands',
    advantagePermanentByDifficulty: {
      apprentice: 'Wooden Sphere',
      magician: 'Birds of Paradise',
      sorcerer: 'Verduran Enchantress',
      wizard: 'Sylvan Library',
    },
    modifiers: {
      dungeonName: 'Wildwood Steading',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Living Lands',
      globalPermanentController: 'opponent',
    },
    rooms: buildCastleRooms({
      gateGuard: 'druid',
      wingGuardA: 'thicket-keeper',
      wingGuardB: 'verduran-sage',
      innerGuard: 'force-of-nature-shaman',
      guildlordId: 'guildlord-green',
      amuletColor: 'G',
      throneLabel: 'Heartwood Throne of Morgane',
    }),
    treasurePool: ['Mox Emerald', 'Regrowth', 'Fastbond', 'Force of Nature'],
    rumorHint:
      'Morgane the Great Druid commands the ancient beasts of Wildwood Steading — even the forests walk at his call.',
  },
  {
    id: 'dragon-mount',
    index: 3,
    name: 'Dragon Mount',
    category: 'castle',
    color: 'R',
    bossId: 'guildlord-red',
    arenaKey: 'arena-red',
    defaultAdvantagePermanent: 'Dragon Engine',
    advantagePermanentByDifficulty: {
      apprentice: 'Iron Star',
      magician: 'Magnetic Mountain',
      sorcerer: 'Power Surge',
      wizard: 'Mana Flare',
    },
    modifiers: {
      dungeonName: 'Dragon Mount',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Dragon Engine',
      globalPermanentController: 'opponent',
    },
    rooms: buildCastleRooms({
      gateGuard: 'orcish-cannoneer',
      wingGuardA: 'dragon-whelp',
      wingGuardB: 'crag-titan',
      innerGuard: 'shivan-pyromancer',
      guildlordId: 'guildlord-red',
      amuletColor: 'R',
      throneLabel: "Caldera of Kzzy'n",
    }),
    treasurePool: ['Mox Ruby', 'Wheel of Fortune', 'Fork', 'Shivan Dragon'],
    rumorHint:
      "Kzzy'n the Dragon Lord rules Dragon Mount amid molten rivers. Guard against sudden lightning and Shivan fire.",
  },
  {
    id: 'citadel-of-the-sun',
    index: 4,
    name: 'Citadel of the Sun',
    category: 'castle',
    color: 'W',
    bossId: 'guildlord-white',
    arenaKey: 'arena-white',
    defaultAdvantagePermanent: 'Castle',
    advantagePermanentByDifficulty: {
      apprentice: 'Ivory Cup',
      magician: 'Karma',
      sorcerer: 'Castle',
      wizard: 'Elder Land Wurm',
    },
    modifiers: {
      dungeonName: 'Citadel of the Sun',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Castle',
      globalPermanentController: 'opponent',
    },
    rooms: buildCastleRooms({
      gateGuard: 'white-knight',
      wingGuardA: 'crusader',
      wingGuardB: 'sun-inquisitor',
      innerGuard: 'serras-herald',
      guildlordId: 'guildlord-white',
      amuletColor: 'W',
      throneLabel: "Solar Dais of Alsadim K'mer",
    }),
    treasurePool: ['Mox Pearl', 'Balance', 'Wrath of God', 'Serra Angel'],
    rumorHint:
      "Alsadim K'mer's paladins hold the marble halls of the Citadel of the Sun. Expect swift angels and purifying wraths.",
  },
];

// ===========================================================================
// ALL 12 CANONICAL 1997 TREASURE DUNGEONS (indices 5–16)
// ===========================================================================

export const TREASURE_DUNGEONS: readonly DungeonDef[] = [
  {
    id: 'paths-of-chronus',
    index: 5,
    name: 'The Paths of Chronus',
    category: 'dungeon',
    color: 'U',
    bossId: 'astral-savant',
    arenaKey: 'arena-blue',
    defaultAdvantagePermanent: 'Power Struggle',
    modifiers: {
      dungeonName: 'The Paths of Chronus',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Power Struggle',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'illusionist',
      guardB: 'mind-stealer',
      bossGuard: 'astral-savant',
      amuletColor: 'U',
      vaultLabel: 'Chronus Time Vault',
      vaultGold: 650,
    }),
    treasurePool: ['Time Walk', 'Time Vault', 'Timetwister'],
    rumorHint:
      'Time itself bends inside The Paths of Chronus — seekers whisper of Time Walk sealed within.',
  },
  {
    id: 'ruins-of-su-chan',
    index: 6,
    name: 'Ruins of Su-Chan',
    category: 'dungeon',
    color: 'W',
    bossId: 'serra-paladin',
    arenaKey: 'arena-white',
    defaultAdvantagePermanent: 'Crusade',
    modifiers: {
      dungeonName: 'Ruins of Su-Chan',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Crusade',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'benalish-captain',
      guardB: 'white-knight',
      bossGuard: 'serra-paladin',
      amuletColor: 'W',
      vaultLabel: 'Sanctum of Su-Chan',
      vaultGold: 550,
    }),
    treasurePool: ['Mox Pearl', 'Balance', 'Tundra'],
    rumorHint:
      'Beneath the fallen arches of the Ruins of Su-Chan gleams a Mox Pearl under an eternal Crusade.',
  },
  {
    id: 'mound-of-the-warrior-kings',
    index: 7,
    name: 'Mound of the Warrior Kings',
    category: 'dungeon',
    color: 'R',
    bossId: 'crag-titan',
    arenaKey: 'arena-red',
    defaultAdvantagePermanent: 'Orcish Oriflamme',
    modifiers: {
      dungeonName: 'Mound of the Warrior Kings',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      forbiddenCardTypes: ['Artifact'],
      globalPermanentCardName: 'Orcish Oriflamme',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'orcish-cannoneer',
      guardB: 'dragon-whelp',
      bossGuard: 'crag-titan',
      amuletColor: 'R',
      vaultLabel: 'Barrow of the Kings',
      vaultGold: 620,
    }),
    treasurePool: ['Mox Ruby', 'Wheel of Fortune', 'Badlands'],
    rumorHint:
      'The Mound of the Warrior Kings rejects artifice, yet holds a blazing Mox Ruby in its royal barrow.',
  },
  {
    id: 'azars-crypt',
    index: 8,
    name: "Azar's Crypt",
    category: 'dungeon',
    color: 'B',
    bossId: 'vampire-lord',
    arenaKey: 'arena-black',
    defaultAdvantagePermanent: 'Bad Moon',
    modifiers: {
      dungeonName: "Azar's Crypt",
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Bad Moon',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'undead-knight',
      guardB: 'necromancer',
      bossGuard: 'vampire-lord',
      amuletColor: 'B',
      vaultLabel: "Azar's Sarcophagus",
      vaultGold: 680,
    }),
    treasurePool: ['Mox Jet', 'Demonic Tutor', 'Underground Sea'],
    rumorHint:
      "Under a cursed Bad Moon in Azar's Crypt rest Demonic Tutor and the shadow-gem Mox Jet.",
  },
  {
    id: 'soulchant-monastery',
    index: 9,
    name: 'Soulchant Monastery',
    category: 'dungeon',
    color: 'W',
    bossId: 'sun-inquisitor',
    arenaKey: 'arena-white',
    defaultAdvantagePermanent: 'Crusade',
    modifiers: {
      dungeonName: 'Soulchant Monastery',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      forbiddenColors: ['B'],
      globalPermanentCardName: 'Crusade',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'samite-healer',
      guardB: 'crusader',
      bossGuard: 'sun-inquisitor',
      amuletColor: 'W',
      vaultLabel: 'Choir Reliquary',
      vaultGold: 600,
    }),
    treasurePool: ['Sol Ring', 'Savannah', 'Land Tax'],
    rumorHint:
      'Soulchant Monastery bars Black mana at its threshold, guarding a radiant Sol Ring inside.',
  },
  {
    id: 'cave-of-the-ice-worm',
    index: 10,
    name: 'Cave of the Ice Worm',
    category: 'dungeon',
    color: 'U',
    bossId: 'conjurer',
    arenaKey: 'arena-blue',
    defaultAdvantagePermanent: 'Power Struggle',
    modifiers: {
      dungeonName: 'Cave of the Ice Worm',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Power Struggle',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'merfolk-raider',
      guardB: 'sea-drake-mage',
      bossGuard: 'conjurer',
      amuletColor: 'U',
      vaultLabel: 'Glacial Hoard',
      vaultGold: 700,
    }),
    treasurePool: ['Ancestral Recall', 'Mox Sapphire', 'Tropical Island'],
    rumorHint:
      'Deep in the frozen tunnels of the Cave of the Ice Worm lies Ancestral Recall itself.',
  },
  {
    id: 'dungeons-of-graaz-keep',
    index: 11,
    name: 'Dungeons of Graaz Keep',
    category: 'dungeon',
    color: 'B',
    bossId: 'lich-acolyte',
    arenaKey: 'arena-black',
    defaultAdvantagePermanent: 'Bad Moon',
    modifiers: {
      dungeonName: 'Dungeons of Graaz Keep',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Bad Moon',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'witch',
      guardB: 'warlock',
      bossGuard: 'lich-acolyte',
      amuletColor: 'B',
      vaultLabel: "Graaz's Iron Vault",
      vaultGold: 520,
    }),
    treasurePool: ['Mind Twist', 'Necropolis of Azar', 'Scrubland'],
    rumorHint:
      'Prisoners of Graaz Keep spoke of Mind Twist locked behind iron bars beneath a Bad Moon.',
  },
  {
    id: 'tower-of-whim',
    index: 12,
    name: 'Tower of Whim',
    category: 'dungeon',
    color: 'U',
    bossId: 'prism-weaver',
    arenaKey: 'arena-blue',
    defaultAdvantagePermanent: 'Howling Mine',
    modifiers: {
      dungeonName: 'Tower of Whim',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Howling Mine',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'illusionist',
      guardB: 'conjurer',
      bossGuard: 'prism-weaver',
      amuletColor: 'U',
      vaultLabel: 'Astral Observatory Chest',
      vaultGold: 650,
    }),
    treasurePool: ['Timetwister', 'Braingeyser', 'Volcanic Island'],
    rumorHint:
      'Cards fly like autumn leaves inside the Tower of Whim, where Timetwister awaits a bold mage.',
  },
  {
    id: 'arjonots-tomb',
    index: 13,
    name: "Arjonot's Tomb",
    category: 'dungeon',
    color: 'G',
    bossId: 'wurm-caller',
    arenaKey: 'arena-green',
    defaultAdvantagePermanent: 'Marsh Viper',
    modifiers: {
      dungeonName: "Arjonot's Tomb",
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Marsh Viper',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'druid',
      guardB: 'thicket-keeper',
      bossGuard: 'wurm-caller',
      amuletColor: 'G',
      vaultLabel: "Arjonot's Root Vault",
      vaultGold: 660,
    }),
    treasurePool: ['Mox Emerald', 'Regrowth', 'Bayou'],
    rumorHint:
      "Overgrown vines shield Arjonot's Tomb, hiding a glowing Mox Emerald and primal Regrowth.",
  },
  {
    id: 'altar-of-the-cyclops',
    index: 14,
    name: 'Altar of the Cyclops',
    category: 'dungeon',
    color: 'R',
    bossId: 'shivan-pyromancer',
    arenaKey: 'arena-red',
    defaultAdvantagePermanent: 'Orcish Oriflamme',
    modifiers: {
      dungeonName: 'Altar of the Cyclops',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Orcish Oriflamme',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'flame-shaman',
      guardB: 'kird-warlord',
      bossGuard: 'shivan-pyromancer',
      amuletColor: 'R',
      vaultLabel: 'Cyclops Offering Chest',
      vaultGold: 700,
    }),
    treasurePool: ['Channel', 'Fork', 'Plateau'],
    rumorHint:
      'High in the smoking crags, the Altar of the Cyclops conceals Fork and forbidden Channel magic.',
  },
  {
    id: 'vault-of-the-maker',
    index: 15,
    name: 'Vault of the Maker',
    category: 'dungeon',
    color: 'U',
    bossId: 'urzas-artificer',
    arenaKey: 'arena-blue',
    defaultAdvantagePermanent: 'Icy Manipulator',
    modifiers: {
      dungeonName: 'Vault of the Maker',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Icy Manipulator',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'clockwork-automaton',
      guardB: 'prism-weaver',
      bossGuard: 'urzas-artificer',
      amuletColor: 'U',
      vaultLabel: "The Maker's Inner Coffer",
      vaultGold: 900,
    }),
    treasurePool: ['Black Lotus', 'Mana Crypt', 'Icy Manipulator'],
    rumorHint:
      'Legends agree: the fabled Black Lotus rests inside the heavily guarded Vault of the Maker!',
  },
  {
    id: 'lost-mines-of-suret',
    index: 16,
    name: 'Lost Mines of Suret',
    category: 'dungeon',
    color: 'G',
    bossId: 'force-of-nature-shaman',
    arenaKey: 'arena-green',
    defaultAdvantagePermanent: 'Marsh Viper',
    modifiers: {
      dungeonName: 'Lost Mines of Suret',
      oneDeckForAllDuels: true,
      lifeLossesCarryOver: true,
      globalPermanentCardName: 'Marsh Viper',
      globalPermanentController: 'opponent',
    },
    rooms: buildTreasureDungeonRooms({
      guardA: 'elvish-archers',
      guardB: 'verduran-sage',
      bossGuard: 'force-of-nature-shaman',
      amuletColor: 'G',
      vaultLabel: 'Suret Gem Seam',
      vaultGold: 640,
    }),
    treasurePool: ['Berserk', 'Fastbond', 'Taiga'],
    rumorHint:
      'The Lost Mines of Suret glitter with uncut gems, Fastbond, and the fury of Berserk.',
  },
];

export const ALL_DUNGEONS_AND_CASTLES: readonly DungeonDef[] = [
  ...ELEMENTAL_CASTLES,
  ...TREASURE_DUNGEONS,
];

export const DUNGEON_BY_ID: Readonly<Record<string, DungeonDef>> = Object.fromEntries(
  ALL_DUNGEONS_AND_CASTLES.map((d) => [d.id, d]),
);

export function getDungeonById(id: string): DungeonDef | undefined {
  return DUNGEON_BY_ID[id];
}

export function getDungeonAdvantagePermanent(
  dungeon: DungeonDef,
  difficulty: DifficultyId,
): string {
  return (
    dungeon.advantagePermanentByDifficulty?.[difficulty] ??
    dungeon.defaultAdvantagePermanent
  );
}

// ===========================================================================
// 19 CANONICAL 1997 OVERWORLD LAIRS
// ===========================================================================

export interface OverworldLairDef {
  readonly id: string;
  readonly name: string;
  readonly biome: BiomeId;
  readonly guardianEnemyId: string;
  readonly goldReward: number;
  readonly rewardCard: string;
}

export const OVERWORLD_LAIRS: readonly OverworldLairDef[] = [
  { id: 'lair-restless-graveyard', name: 'Restless Graveyard', biome: 'swamp', guardianEnemyId: 'undead-knight', goldReward: 220, rewardCard: 'Animate Dead' },
  { id: 'lair-hallowed-ground', name: 'Hallowed Ground', biome: 'plains', guardianEnemyId: 'white-knight', goldReward: 220, rewardCard: 'Crusade' },
  { id: 'lair-active-volcano', name: 'Active Volcano', biome: 'mountain', guardianEnemyId: 'flame-shaman', goldReward: 240, rewardCard: 'Fireball' },
  { id: 'lair-faerie-glade', name: 'Faerie Glade', biome: 'forest', guardianEnemyId: 'elvish-archers', goldReward: 200, rewardCard: 'Faerie Dragon' },
  { id: 'lair-hidden-lagoon', name: 'Hidden Lagoon', biome: 'coast', guardianEnemyId: 'sea-drake-mage', goldReward: 230, rewardCard: 'Control Magic' },
  { id: 'lair-ruined-tower', name: 'Ruined Tower', biome: 'road', guardianEnemyId: 'illusionist', goldReward: 210, rewardCard: 'Counterspell' },
  { id: 'lair-loremasters-tower', name: "Loremaster's Tower", biome: 'coast', guardianEnemyId: 'astral-savant', goldReward: 320, rewardCard: 'Jayemdae Tome' },
  { id: 'lair-thieves-hideout', name: 'Thieves Hideout', biome: 'road', guardianEnemyId: 'red-nomad', goldReward: 260, rewardCard: 'Black Vise' },
  { id: 'lair-nomads-bazaar', name: "Nomad's Bazaar", biome: 'mountain', guardianEnemyId: 'sedge-beast', goldReward: 280, rewardCard: 'Gem Bazaar' },
  { id: 'lair-abandoned-shrine', name: 'Abandoned Shrine', biome: 'plains', guardianEnemyId: 'samite-healer', goldReward: 200, rewardCard: 'Swords to Plowshares' },
  { id: 'lair-dragons-lair', name: "Dragon's Lair", biome: 'mountain', guardianEnemyId: 'dragon-whelp', goldReward: 380, rewardCard: 'Shivan Dragon' },
  { id: 'lair-hall-of-the-sultan', name: 'Hall of the Sultan', biome: 'plains', guardianEnemyId: 'serra-paladin', goldReward: 350, rewardCard: 'Serra Angel' },
  { id: 'lair-gemcutters-guild', name: "Gemcutter's Guild", biome: 'road', guardianEnemyId: 'clockwork-automaton', goldReward: 340, rewardCard: 'Fellwar Stone' },
  { id: 'lair-spectral-arena', name: 'Spectral Arena', biome: 'swamp', guardianEnemyId: 'warlock', goldReward: 300, rewardCard: 'Arena' },
  { id: 'lair-pyramids-of-aska-tet', name: 'Pyramids of Aska-tet', biome: 'swamp', guardianEnemyId: 'necromancer', goldReward: 360, rewardCard: 'Royal Assassin' },
  { id: 'lair-lost-city-of-el-akram', name: "Lost City of El'Akram", biome: 'coast', guardianEnemyId: 'conjurer', goldReward: 360, rewardCard: 'Serendib Efreet' },
  { id: 'lair-guardians-ghost', name: "Guardian's Ghost", biome: 'plains', guardianEnemyId: 'crusader', goldReward: 290, rewardCard: 'Wrath of God' },
  { id: 'lair-oasis-of-muldoon', name: 'Oasis of Muldoon', biome: 'forest', guardianEnemyId: 'druid', goldReward: 260, rewardCard: 'Oasis' },
  { id: 'lair-diamond-mine', name: 'Diamond Mine', biome: 'mountain', guardianEnemyId: 'crag-titan', goldReward: 420, rewardCard: 'Mana Vault' },
];
