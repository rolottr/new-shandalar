/**
 * New Shandalar — Canonical Campaign Content Contracts.
 *
 * Shared across `src/content/*`, `src/overworld/*`, `src/screens/*`,
 * `src/duel-ui/*`, `src/state/*`, and `src/main.ts`.
 */

import type {
  AiPresetId,
  DeckEntry,
  DungeonRuleModifiers,
  ManaColor,
} from './duel-port.ts';
import type {
  CharacterPortraitKey,
  DuelArenaKey,
  MusicTrackId,
  SfxId,
  VoiceStingerId,
  WorldMagicIconKey,
} from './assets.ts';

// ---------------------------------------------------------------------------
// Difficulty, Stakes, Biomes & AI Mapping
// ---------------------------------------------------------------------------

export type DifficultyId = 'apprentice' | 'magician' | 'sorcerer' | 'wizard';

export type StakesMode = 'nemesis' | 'classic' | 'freeplay';

export type BiomeId =
  | 'plains'
  | 'coast'
  | 'swamp'
  | 'mountain'
  | 'forest'
  | 'ocean'
  | 'road';

export type TacticalAiPreset = 'reckless' | 'midrange' | 'control' | 'guildlord';

export function mapTacticalToDuelAiPreset(
  preset: TacticalAiPreset | AiPresetId,
): AiPresetId {
  switch (preset) {
    case 'reckless':
      return 'apprentice';
    case 'midrange':
      return 'magician';
    case 'control':
      return 'sorcerer';
    case 'guildlord':
      return 'wizard';
    default:
      return preset;
  }
}

export interface DifficultyConfig {
  readonly id: DifficultyId;
  readonly label: string;
  readonly minDeckSize: number;
  readonly startingLife: number;
  readonly startingGold: number;
  readonly startingFood: number;
  readonly arzakonStartingLife: number;
  readonly enemyLifeBonus: number;
  readonly siegeFrequencyMultiplier: number;
}

export const DIFFICULTY_CONFIGS: Readonly<Record<DifficultyId, DifficultyConfig>> = {
  apprentice: {
    id: 'apprentice',
    label: 'Apprentice',
    minDeckSize: 40,
    startingLife: 16,
    startingGold: 300,
    startingFood: 35,
    arzakonStartingLife: 100,
    enemyLifeBonus: 0,
    siegeFrequencyMultiplier: 0.75,
  },
  magician: {
    id: 'magician',
    label: 'Magician',
    minDeckSize: 40,
    startingLife: 14,
    startingGold: 220,
    startingFood: 30,
    arzakonStartingLife: 200,
    enemyLifeBonus: 2,
    siegeFrequencyMultiplier: 1.0,
  },
  sorcerer: {
    id: 'sorcerer',
    label: 'Sorcerer',
    minDeckSize: 40,
    startingLife: 12,
    startingGold: 160,
    startingFood: 25,
    arzakonStartingLife: 300,
    enemyLifeBonus: 4,
    siegeFrequencyMultiplier: 1.25,
  },
  wizard: {
    id: 'wizard',
    label: 'Wizard',
    minDeckSize: 40,
    startingLife: 10,
    startingGold: 120,
    startingFood: 20,
    arzakonStartingLife: 400,
    enemyLifeBonus: 6,
    siegeFrequencyMultiplier: 1.5,
  },
};

// ---------------------------------------------------------------------------
// Pack-0 Canonical Card Manifest Types
// ---------------------------------------------------------------------------

export type Pack0Bucket =
  | 'core-4ed'
  | 'classic-abu'
  | 'promo-phpr'
  | 'astral-past'
  | 'ante'
  | 'banding';

export interface Pack0CardEntry {
  readonly name: string;
  readonly scryfallId: string;
  readonly oracleId: string;
  readonly preferredSet: string;
  readonly microproseCardId: number | null;
  readonly manaCost: string;
  readonly manaValue: number;
  readonly colors: readonly ManaColor[];
  readonly typeLine: string;
  readonly power?: string | null;
  readonly toughness?: string | null;
  readonly keywords: readonly string[];
  readonly bucket: Pack0Bucket;
  readonly slice1Candidate: boolean;
  readonly mechanicsTags: readonly string[];
  readonly notes?: string;
}

export interface Pack0Manifest {
  readonly schemaVersion: string;
  readonly generatedAt: string;
  readonly description: string;
  readonly counts: {
    readonly totalUniqueCards: number;
    readonly slice1Candidates: number;
    readonly byBucket: Readonly<Record<string, number>>;
    readonly byOriginSet: Readonly<Record<string, number>>;
  };
  readonly cards: readonly Pack0CardEntry[];
}

export const BASIC_LAND_NAMES: readonly string[] = [
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
];

export const RESTRICTED_POWER_CARDS: readonly string[] = [
  'Ancestral Recall',
  'Black Lotus',
  'Mox Emerald',
  'Mox Jet',
  'Mox Pearl',
  'Mox Ruby',
  'Mox Sapphire',
  'Time Walk',
  'Timetwister',
  'Balance',
  'Braingeyser',
  'Channel',
  'Demonic Tutor',
  'Fork',
  'Mind Twist',
  'Regrowth',
  'Sol Ring',
  'Wheel of Fortune',
];

// ---------------------------------------------------------------------------
// World Magic Spells (Canonical 12)
// ---------------------------------------------------------------------------

export type WorldMagicId =
  | 'sleight_of_hand'
  | 'hagglers_coin'
  | 'conjurers_will'
  | 'amulet_of_swampwalk'
  | 'leap_of_fate'
  | 'tome_of_enlightenment'
  | 'quickening'
  | 'fruit_of_sustenance'
  | 'staff_of_thunder'
  | 'dwarven_pick'
  | 'sword_of_resistance'
  | 'ring_of_the_guardian';

export interface WorldMagicDef {
  readonly id: WorldMagicId;
  readonly index: number;
  readonly name: string;
  readonly mode: 'passive' | 'active';
  readonly amuletColor: ManaColor | null;
  readonly goldCost: number;
  readonly cityColor: ManaColor;
  readonly iconKey: WorldMagicIconKey;
  readonly description: string;
  readonly hint: string;
}

// ---------------------------------------------------------------------------
// Starter Decks & Enemy Archetypes
// ---------------------------------------------------------------------------

export interface StarterDeckTemplate {
  readonly color: ManaColor;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly deck: readonly DeckEntry[];
  readonly bonusCollection: readonly DeckEntry[];
  readonly startingAmulets: Readonly<Partial<Record<ManaColor, number>>>;
}

export interface EnemyArchetype {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly enemyBinaryId?: number;
  readonly portraitKey: CharacterPortraitKey;
  readonly colors: readonly ManaColor[];
  readonly biome: BiomeId;
  readonly tier: 1 | 2 | 3 | 4 | 5;
  readonly isBoss?: boolean;
  readonly isGuildlord?: boolean;
  readonly isArzakon?: boolean;
  readonly castleId?: string;
  readonly voiceId?: VoiceStingerId;
  readonly arenaKey?: DuelArenaKey;
  readonly life: number;
  readonly speed: number;
  readonly bribeGold: number;
  readonly bribeAmulet?: ManaColor | null;
  readonly goldReward: number;
  readonly cardRewardCount: number;
  readonly amuletDrop: ManaColor | null;
  readonly aiPreset: TacticalAiPreset;
  readonly startingPermanent?: string | null;
  readonly deck: readonly DeckEntry[];
  readonly flavorQuote: string;
}

// ---------------------------------------------------------------------------
// Dungeons & Castles (12 Treasure Dungeons + 5 Elemental Castles)
// ---------------------------------------------------------------------------

export type DungeonRoomKind =
  | 'entrance'
  | 'corridor'
  | 'guardian'
  | 'shrine'
  | 'fountain'
  | 'amulet_alcove'
  | 'vault'
  | 'boss';

export interface DungeonRoomDef {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly kind: DungeonRoomKind;
  readonly label: string;
  readonly connections: readonly string[];
  readonly enemyId?: string;
  readonly rewardGold?: number;
  readonly healAmount?: number;
  readonly amuletColor?: ManaColor;
}

export interface DungeonDef {
  readonly id: string;
  readonly index: number;
  readonly name: string;
  readonly category: 'castle' | 'dungeon';
  readonly color: ManaColor | 'procedural';
  readonly bossId?: string;
  readonly arenaKey?: DuelArenaKey;
  readonly rooms: readonly DungeonRoomDef[];
  readonly advantagePermanentByDifficulty?: Readonly<Partial<Record<DifficultyId, string>>>;
  readonly defaultAdvantagePermanent: string;
  readonly modifiers: DungeonRuleModifiers;
  readonly treasurePool: readonly string[];
  readonly rumorHint: string;
}

// ---------------------------------------------------------------------------
// Quests, Rumors & Shops
// ---------------------------------------------------------------------------

export type TownKind = 'village' | 'city';

export type QuestKind =
  | 'deliver_scroll'
  | 'slay_roamer'
  | 'defend_siege'
  | 'clear_dungeon'
  | 'clear_lair';

export interface QuestReward {
  readonly gold: number;
  readonly cardName?: string;
  readonly amuletColor?: ManaColor;
  readonly manaLinkTownId?: string;
  readonly bonusLife?: number;
}

export interface QuestTemplate {
  readonly id: string;
  readonly kind: QuestKind;
  readonly title: string;
  readonly description: string;
  readonly preferredColor?: ManaColor;
  readonly baseGoldReward: number;
  readonly grantsManaLink: boolean;
}

export interface ActiveQuest {
  readonly id: string;
  readonly templateId: string;
  readonly kind: QuestKind;
  readonly title: string;
  readonly description: string;
  readonly originTownId: string;
  readonly targetTownId?: string;
  readonly targetEnemyId?: string;
  readonly targetEntityId?: string;
  readonly targetDungeonId?: string;
  readonly targetCount: number;
  readonly progressCount: number;
  readonly completed: boolean;
  readonly acceptedDay: number;
  readonly deadlineDay?: number;
  readonly reward: QuestReward;
}

export interface RumorEntry {
  readonly id: string;
  readonly dungeonId: string;
  readonly dungeonName: string;
  readonly cardName: string;
  readonly advantageHint?: string;
  readonly hintText: string;
  readonly discoveredDay: number;
  readonly townId: string;
}

export interface ShopCardListing {
  readonly cardName: string;
  readonly priceGold: number;
  readonly rarity: 'common' | 'uncommon' | 'rare' | 'restricted';
  readonly sold?: boolean;
}

export interface TownShopStock {
  readonly townId: string;
  readonly foodPricePerDay: number;
  readonly foodPackDays: number;
  readonly amuletPriceGold: number;
  readonly amuletColor: ManaColor;
  readonly rumorPriceGold: number;
  readonly healPriceGold: number;
  readonly cards: readonly ShopCardListing[];
}

// ---------------------------------------------------------------------------
// Audio Port Interface (implemented by src/audio/audio-manager.ts)
// ---------------------------------------------------------------------------

export interface AudioManagerPort {
  playMusic(track: MusicTrackId | null): void;
  playVoice(id: VoiceStingerId): void;
  playSfx(id: SfxId): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  setMusicVolume(volume: number): void;
  getMusicVolume(): number;
  setSfxVolume(volume: number): void;
  getSfxVolume(): number;
  unlockFromGesture?(): void;
}
