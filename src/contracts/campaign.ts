/**
 * New Shandalar — Campaign State, Persistence & Screen Contracts.
 */

import type {
  DeckEntry,
  DuelConfig,
  ManaColor,
  SerializedDuelSnapshot,
} from './duel-port.ts';
import type {
  CharacterPortraitKey,
  DuelArenaKey,
  PlayerPortraitKey,
} from './assets.ts';
import type {
  ActiveQuest,
  BiomeId,
  DifficultyId,
  RumorEntry,
  StakesMode,
  TownKind,
  WorldMagicId,
} from './content.ts';

export type ScreenId =
  | 'title'
  | 'overworld'
  | 'town'
  | 'dungeon'
  | 'deckbuilder'
  | 'duel'
  | 'victory'
  | 'gameover';

export type GameOverReason = 'slain' | 'starved' | 'dominion';

export type PrngStreamId =
  | 'worldgen'
  | 'encounter'
  | 'shop'
  | 'duelShuffle'
  | 'duelEffect';

export type PrngStateMap = Record<PrngStreamId, number>;

export type AmuletsBag = Record<ManaColor, number>;

export interface DeckLoadout {
  readonly id: string;
  name: string;
  cards: DeckEntry[];
  lockedLands: string[];
}

export interface NemesisCardRecord {
  readonly id: string;
  readonly cardName: string;
  readonly holderEnemyId: string;
  readonly holderName: string;
  readonly lostOnDay: number;
  readonly biome: BiomeId;
}

export interface TownState {
  readonly id: string;
  readonly name: string;
  readonly kind: TownKind;
  readonly color: ManaColor;
  readonly x: number;
  readonly y: number;
  manaLinked: boolean;
  tappedByColor: ManaColor | null;
  underSiegeByColor: ManaColor | null;
  siegeDaysRemaining: number | null;
  siegeEnemyEntityId: string | null;
  shopSeed: number;
  soldCardIndices: number[];
  availableWorldMagics: WorldMagicId[];
  questSeed: number;
  rumorBought: boolean;
}

export interface WorldSiteState {
  readonly id: string;
  readonly dungeonId: string;
  readonly name: string;
  readonly kind: 'castle' | 'dungeon' | 'lair' | 'shrine';
  readonly color: ManaColor;
  readonly x: number;
  readonly y: number;
  discovered: boolean;
  cleared: boolean;
  advantageRevealed: boolean;
  assignedAdvantagePermanent: string;
  treasureCardNames: string[];
  expedition?: DungeonProgressState;
}

export interface OverworldEnemyEntity {
  readonly entityId: string;
  readonly archetypeId: string;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  patrolAngle: number;
  chasing: boolean;
  isSiegeArmy: boolean;
  siegeColor?: ManaColor;
  targetTownId?: string;
  nemesisCardIds: string[];
  defeated: boolean;
  respawnDay?: number;
}

export interface WorldMapState {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  playerX: number;
  playerY: number;
  towns: TownState[];
  sites: WorldSiteState[];
  roamers: OverworldEnemyEntity[];
  quickeningDaysRemaining: number;
  arzakonSanctumUnlocked: boolean;
  arzakonSanctumPos: { x: number; y: number };
}

export interface DungeonProgressState {
  readonly dungeonId: string;
  readonly siteId: string;
  readonly isCastle: boolean;
  layoutSeed?: number;
  currentRoomId: string;
  visitedRoomIds: string[];
  clearedRoomIds: string[];
  carryOverLife: number;
  advantagePermanent: string;
  advantageRevealed: boolean;
  vaultOpened: boolean;
  bossDefeated: boolean;
}

export type DuelSourceKind =
  | 'overworld'
  | 'siege'
  | 'dungeon'
  | 'castle'
  | 'arzakon'
  | 'quick';

export interface DuelLogEntry {
  readonly cardName?: string;
  readonly seq: number;
  readonly text: string;
  readonly tone: 'neutral' | 'damage' | 'spell' | 'combat' | 'turn' | 'mana';
}

export interface ActiveDuelContext {
  readonly duelId: string;
  readonly source: DuelSourceKind;
  readonly enemyId: string;
  readonly enemyName: string;
  readonly enemyTitle: string;
  readonly enemyPortraitKey: CharacterPortraitKey;
  readonly arenaKey: DuelArenaKey;
  readonly config: DuelConfig;
  readonly playerAnteCard?: string | null;
  readonly enemyAnteCard?: string | null;
  readonly nemesisCardIds?: readonly string[];
  readonly goldReward: number;
  readonly cardRewardCount: number;
  readonly amuletDrop?: ManaColor | null;
  readonly overworldEntityId?: string;
  readonly lairSiteId?: string;
  readonly townId?: string;
  readonly dungeonId?: string;
  readonly roomId?: string;
  readonly isArzakon?: boolean;
  snapshot: SerializedDuelSnapshot | null;
  publicLog?: readonly DuelLogEntry[];
}

export interface CampaignStats {
  duelsPlayed: number;
  duelsWon: number;
  duelsLost: number;
  enemiesDefeated: number;
  questsCompleted: number;
  dungeonsCleared: number;
  castlesCleared: number;
  goldEarned: number;
  cardsCollected: number;
  nemesisReclaimed: number;
  powerNineFound: number;
  arzakonLifeLost: number;
  baseBanishmentYears: number;
}

export interface VictorySummary {
  readonly baseYears: number;
  readonly arzakonLifeLost: number;
  readonly totalBanishmentYears: number;
  readonly arzakonDefeated: boolean;
  readonly difficulty: DifficultyId;
  readonly daysTaken: number;
}

export interface CampaignState {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly createdAt: string;
  updatedAt: string;
  readonly seed: number;
  prng: PrngStateMap;

  wizardName: string;
  wizardColor: ManaColor;
  wizardPortraitKey: PlayerPortraitKey;
  difficulty: DifficultyId;
  stakes: StakesMode;
  manaBurn: boolean;

  life: number;
  baseLife: number;
  manaLinkedTownIds: string[];
  gold: number;
  food: number;
  day: number;
  speedMultiplier: 0.5 | 1 | 2 | 3;
  pausedOnExit?: boolean;

  amulets: AmuletsBag;
  worldMagics: WorldMagicId[];

  collection: Record<string, number>;
  newlyAcquiredCards: string[];
  decks: [DeckLoadout, DeckLoadout, DeckLoadout];
  activeDeckIndex: 0 | 1 | 2;

  nemesisCards: NemesisCardRecord[];
  activeQuests: ActiveQuest[];
  completedQuestIds: string[];
  knownRumors: RumorEntry[];
  clearedDungeons: string[];
  defeatedBosses: string[];
  townSiegeTaps: Record<ManaColor, number>;

  world: WorldMapState | null;
  activeTownId: string | null;
  currentDungeon: DungeonProgressState | null;
  activeDuel: ActiveDuelContext | null;

  screen: ScreenId;
  gameOverReason: GameOverReason | null;
  victoryData: VictorySummary | null;
  stats: CampaignStats;
}

export interface NewCampaignOptions {
  readonly wizardName: string;
  readonly wizardColor: ManaColor;
  readonly difficulty: DifficultyId;
  readonly stakes: StakesMode;
  readonly manaBurn: boolean;
  readonly seed?: number;
  readonly starterDeck?: readonly DeckEntry[];
  readonly bonusCollection?: readonly DeckEntry[];
  readonly startingAmulets?: Readonly<Partial<AmuletsBag>>;
}

export interface SaveSlotSummary {
  readonly id: string;
  readonly wizardName: string;
  readonly wizardColor: ManaColor;
  readonly wizardPortraitKey: PlayerPortraitKey;
  readonly difficulty: DifficultyId;
  readonly day: number;
  readonly life: number;
  readonly gold: number;
  readonly castlesCleared: number;
  readonly hasActiveDuel: boolean;
  readonly updatedAt: string;
}
