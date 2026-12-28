/**
 * New Shandalar — Reactive Campaign State Store.
 *
 * Central owner of active `CampaignState`, 5 isolated PRNG streams, deck &
 * collection helpers, Mana Links, World Magic rules, and IndexedDB persistence.
 */

import {
  BASIC_LAND_NAMES,
  DIFFICULTY_CONFIGS,
  RESTRICTED_POWER_CARDS,
  playerPortraitForColor,
} from '../contracts/index.ts';
import type {
  ActiveDuelContext,
  AmuletsBag,
  CampaignState,
  DeckEntry,
  DeckLoadout,
  GameOverReason,
  ManaColor,
  NewCampaignOptions,
  PrngStreamId,
  ScreenId,
  VictorySummary,
  WorldMagicId,
} from '../contracts/index.ts';
import { PrngManager, PrngStream } from './prng.ts';
import {
  commitBeforeAnimate,
  deleteCampaign,
  exportSaveJson,
  importSaveJson,
  listSaveSummaries,
  loadLatestCampaign,
  saveMidDuelSnapshot,
} from './save-db.ts';

export type CampaignListener = (state: CampaignState | null) => void;

const FALLBACK_STARTER_BY_COLOR: Readonly<Record<ManaColor, readonly DeckEntry[]>> = {
  W: [
    { cardName: 'Plains', count: 16 },
    { cardName: 'Savannah Lions', count: 4 },
    { cardName: 'White Knight', count: 4 },
    { cardName: 'Tundra Wolves', count: 4 },
    { cardName: 'Serra Angel', count: 2 },
    { cardName: 'Swords to Plowshares', count: 4 },
    { cardName: 'Disenchant', count: 3 },
    { cardName: 'Healing Salve', count: 3 },
  ],
  U: [
    { cardName: 'Island', count: 16 },
    { cardName: 'Merfolk of the Pearl Trident', count: 4 },
    { cardName: 'Phantom Monster', count: 4 },
    { cardName: 'Air Elemental', count: 2 },
    { cardName: 'Prodigal Sorcerer', count: 3 },
    { cardName: 'Counterspell', count: 4 },
    { cardName: 'Unsummon', count: 4 },
    { cardName: 'Twiddle', count: 3 },
  ],
  B: [
    { cardName: 'Swamp', count: 16 },
    { cardName: 'Drudge Skeletons', count: 4 },
    { cardName: 'Black Knight', count: 4 },
    { cardName: 'Hypnotic Specter', count: 3 },
    { cardName: 'Sengir Vampire', count: 2 },
    { cardName: 'Dark Ritual', count: 4 },
    { cardName: 'Terror', count: 4 },
    { cardName: 'Drain Life', count: 3 },
  ],
  R: [
    { cardName: 'Mountain', count: 16 },
    { cardName: 'Mons\'s Goblin Raiders', count: 4 },
    { cardName: 'Gray Ogre', count: 4 },
    { cardName: 'Hurloon Minotaur', count: 4 },
    { cardName: 'Shivan Dragon', count: 2 },
    { cardName: 'Lightning Bolt', count: 4 },
    { cardName: 'Fireball', count: 3 },
    { cardName: 'Stone Rain', count: 3 },
  ],
  G: [
    { cardName: 'Forest', count: 16 },
    { cardName: 'Llanowar Elves', count: 4 },
    { cardName: 'Grizzly Bears', count: 4 },
    { cardName: 'Craw Wurm', count: 3 },
    { cardName: 'Shanodin Dryads', count: 3 },
    { cardName: 'Giant Growth', count: 4 },
    { cardName: 'Wild Growth', count: 3 },
    { cardName: 'Tranquility', count: 3 },
  ],
};

function createCampaignId(): string {
  const rnd = Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .padStart(6, '0');
  return `shandalar-${Date.now().toString(36)}-${rnd}`;
}

export class CampaignStore {
  private state: CampaignState | null = null;
  private prng: PrngManager | null = null;
  private readonly listeners = new Set<CampaignListener>();
  private persistQueue: Promise<void> = Promise.resolve();

  private enqueuePersist(task: () => Promise<void>): Promise<void> {
    const next = this.persistQueue.then(task, task);
    this.persistQueue = next.catch(() => undefined);
    return next;
  }

  getState(): CampaignState | null {
    return this.state;
  }

  requireState(): CampaignState {
    if (!this.state) {
      throw new Error('No active Shandalar campaign loaded.');
    }
    return this.state;
  }

  subscribe(listener: CampaignListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  stream(id: PrngStreamId): PrngStream {
    if (!this.prng) {
      this.prng = new PrngManager(this.state?.prng ?? Date.now());
    }
    return this.prng.stream(id);
  }

  syncPrngToState(): void {
    if (this.state && this.prng) {
      this.state.prng = this.prng.exportState();
    }
  }

  async initFromStorage(): Promise<CampaignState | null> {
    const latest = await loadLatestCampaign();
    if (latest) {
      this.state = latest;
      this.prng = new PrngManager(latest.prng);
      this.emit();
    }
    return latest;
  }

  createNewCampaign(options: NewCampaignOptions): CampaignState {
    const seed = options.seed ?? ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0);
    const prng = new PrngManager(seed);
    const diff = DIFFICULTY_CONFIGS[options.difficulty];

    const starterDeck = (
      options.starterDeck && options.starterDeck.length > 0
        ? options.starterDeck
        : FALLBACK_STARTER_BY_COLOR[options.wizardColor]
    ).map((e) => ({ cardName: e.cardName, count: e.count }));

    const collection: Record<string, number> = {};
    for (const entry of starterDeck) {
      collection[entry.cardName] = (collection[entry.cardName] ?? 0) + entry.count;
    }
    if (options.bonusCollection) {
      for (const entry of options.bonusCollection) {
        collection[entry.cardName] = (collection[entry.cardName] ?? 0) + entry.count;
      }
    }

    const totalCards = Object.values(collection).reduce((sum, n) => sum + n, 0);
    const amulets: AmuletsBag = {
      W: options.startingAmulets?.W ?? 0,
      U: options.startingAmulets?.U ?? 0,
      B: options.startingAmulets?.B ?? 0,
      R: options.startingAmulets?.R ?? 0,
      G: options.startingAmulets?.G ?? 0,
    };

    const decks: [DeckLoadout, DeckLoadout, DeckLoadout] = [
      {
        id: 'deck-1',
        name: 'Deck 1',
        cards: starterDeck,
        lockedLands: [],
      },
      {
        id: 'deck-2',
        name: 'Deck 2',
        cards: starterDeck.map((e) => ({ ...e })),
        lockedLands: [],
      },
      {
        id: 'deck-3',
        name: 'Deck 3',
        cards: starterDeck.map((e) => ({ ...e })),
        lockedLands: [],
      },
    ];

    const now = new Date().toISOString();
    const state: CampaignState = {
      schemaVersion: 1,
      id: createCampaignId(),
      createdAt: now,
      updatedAt: now,
      seed,
      prng: prng.exportState(),
      wizardName: options.wizardName.trim() || 'Archmage',
      wizardColor: options.wizardColor,
      wizardPortraitKey: playerPortraitForColor(options.wizardColor),
      difficulty: options.difficulty,
      stakes: options.stakes,
      manaBurn: options.manaBurn,
      life: diff.startingLife,
      baseLife: diff.startingLife,
      manaLinkedTownIds: [],
      gold: diff.startingGold,
      food: diff.startingFood,
      day: 1,
      speedMultiplier: 1,
      amulets,
      worldMagics: [],
      collection,
      newlyAcquiredCards: [],
      decks,
      activeDeckIndex: 0,
      nemesisCards: [],
      activeQuests: [],
      completedQuestIds: [],
      knownRumors: [],
      clearedDungeons: [],
      defeatedBosses: [],
      townSiegeTaps: { W: 0, U: 0, B: 0, R: 0, G: 0 },
      world: null,
      activeTownId: null,
      currentDungeon: null,
      activeDuel: null,
      screen: 'overworld',
      gameOverReason: null,
      victoryData: null,
      stats: {
        duelsPlayed: 0,
        duelsWon: 0,
        duelsLost: 0,
        enemiesDefeated: 0,
        questsCompleted: 0,
        dungeonsCleared: 0,
        castlesCleared: 0,
        goldEarned: diff.startingGold,
        cardsCollected: totalCards,
        nemesisReclaimed: 0,
        powerNineFound: 0,
        arzakonLifeLost: 0,
        baseBanishmentYears: 0,
      },
    };

    this.state = state;
    this.prng = prng;
    this.emit();
    return state;
  }

  loadCampaign(state: CampaignState): void {
    this.state = state;
    this.prng = new PrngManager(state.prng);
    this.emit();
  }

  mutate(mutator: (state: CampaignState) => void): CampaignState {
    const state = this.requireState();
    mutator(state);
    this.syncPrngToState();
    state.updatedAt = new Date().toISOString();
    this.emit();
    return state;
  }

  async commitSave(): Promise<void> {
    if (!this.state) return;
    this.syncPrngToState();
    await this.enqueuePersist(async () => {
      if (!this.state) return;
      this.syncPrngToState();
      await commitBeforeAnimate(this.state);
    });
  }

  async commitMidDuel(activeDuel: ActiveDuelContext | null): Promise<void> {
    if (!this.state) return;
    this.state.activeDuel = activeDuel;
    this.syncPrngToState();
    this.emit();
    await this.enqueuePersist(async () => {
      if (!this.state) return;
      this.syncPrngToState();
      await saveMidDuelSnapshot(this.state, this.state.activeDuel);
    });
  }

  setScreen(screen: ScreenId): void {
    if (!this.state) return;
    this.state.screen = screen;
    this.emit();
  }

  getMaxLife(state: CampaignState = this.requireState()): number {
    return state.baseLife + state.manaLinkedTownIds.length;
  }

  getDominionLimit(state: CampaignState = this.requireState()): number {
    return state.worldMagics.includes('ring_of_the_guardian') ? 5 : 3;
  }

  getMaxCopiesAllowed(
    cardName: string,
    state: CampaignState = this.requireState(),
  ): number {
    if (BASIC_LAND_NAMES.includes(cardName)) return 99;
    if (RESTRICTED_POWER_CARDS.includes(cardName)) return 1;
    return state.worldMagics.includes('tome_of_enlightenment') ? 5 : 4;
  }

  hasWorldMagic(id: WorldMagicId, state: CampaignState = this.requireState()): boolean {
    return state.worldMagics.includes(id);
  }

  getActiveDeck(state: CampaignState = this.requireState()): DeckLoadout {
    return state.decks[state.activeDeckIndex]!;
  }

  addCard(cardName: string, count = 1, markAsNew = true): void {
    this.mutate((state) => {
      state.collection[cardName] = (state.collection[cardName] ?? 0) + count;
      state.stats.cardsCollected += count;
      if (markAsNew && !state.newlyAcquiredCards.includes(cardName)) {
        state.newlyAcquiredCards.push(cardName);
      }
      if (RESTRICTED_POWER_CARDS.includes(cardName)) {
        state.stats.powerNineFound += count;
      }
    });
  }

  removeCard(cardName: string, count = 1): boolean {
    const state = this.requireState();
    const owned = state.collection[cardName] ?? 0;
    if (owned < count) return false;
    this.mutate((s) => {
      const remaining = owned - count;
      if (remaining <= 0) {
        delete s.collection[cardName];
      } else {
        s.collection[cardName] = remaining;
      }
      for (const deck of s.decks) {
        const entry = deck.cards.find((c) => c.cardName === cardName);
        if (entry && entry.count > remaining) {
          if (remaining <= 0) {
            deck.cards = deck.cards.filter((c) => c.cardName !== cardName);
          } else {
            deck.cards = deck.cards.map((c) =>
              c.cardName === cardName ? { ...c, count: remaining } : c,
            );
          }
        }
      }
    });
    return true;
  }

  grantManaLink(townId: string): void {
    this.mutate((state) => {
      if (!state.manaLinkedTownIds.includes(townId)) {
        state.manaLinkedTownIds.push(townId);
        state.life = Math.min(this.getMaxLife(state), state.life + 1);
      }
      const town = state.world?.towns.find((t) => t.id === townId);
      if (town) town.manaLinked = true;
    });
  }

  loseManaLink(townId: string): void {
    this.mutate((state) => {
      state.manaLinkedTownIds = state.manaLinkedTownIds.filter((id) => id !== townId);
      const maxLife = this.getMaxLife(state);
      if (state.life > maxLife) state.life = maxLife;
      const town = state.world?.towns.find((t) => t.id === townId);
      if (town) town.manaLinked = false;
    });
  }

  triggerGameOver(reason: GameOverReason): void {
    this.mutate((state) => {
      state.gameOverReason = reason;
      state.screen = 'gameover';
      state.activeDuel = null;
    });
    void this.commitSave();
  }

  triggerVictory(summary: VictorySummary): void {
    this.mutate((state) => {
      state.victoryData = summary;
      state.screen = 'victory';
      state.activeDuel = null;
    });
    void this.commitSave();
  }

  exportCurrentSave(): string {
    return exportSaveJson(this.requireState());
  }

  async prepareImport(rawJson: string): Promise<CampaignState> {
    const imported = importSaveJson(rawJson);
    const exists = (await this.listSaves()).some((save) => save.id === imported.id);
    return exists ? { ...imported, id: createCampaignId() } : imported;
  }

  async importSave(rawJson: string): Promise<CampaignState> {
    const imported = await this.prepareImport(rawJson);
    this.loadCampaign(imported);
    await this.commitSave();
    return imported;
  }

  async listSaves() {
    return listSaveSummaries();
  }

  async deleteSave(id: string): Promise<void> {
    await deleteCampaign(id);
    if (this.state?.id === id) {
      this.state = null;
      this.prng = null;
      this.emit();
    }
  }
}

export const campaignStore = new CampaignStore();
