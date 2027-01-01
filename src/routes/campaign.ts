/**
 * New Shandalar — Lazy-Loaded Campaign & Duel Route Orchestrator (`src/routes/campaign.ts`).
 *
 * Loaded dynamically ONLY when the player leaves Title (`Play Shandalar -> Begin`,
 * `Continue Game`, `Play a Duel`, `Deck Builder`, or `Import Save`).
 * Every screen & engine module below is further split via dynamic `import()` with
 * generation guards so late/cancelled route loads never corrupt active state or leak workers.
 */

import {
  COLOR_NAME_MAP,
  DIFFICULTY_CONFIGS,
  duelArenaForColor,
  getPack0CardsTxtUrl,
  getWasmUrl,
  mapTacticalToDuelAiPreset,
  type ActiveDuelContext,
  type ActiveQuest,
  type AudioManagerPort,
  type CampaignState,
  type DuelConfig,
  type DuelOutcome,
  type DungeonDef,
  type DungeonProgressState,
  type DungeonRoomDef,
  type EnemyArchetype,
  type GameOverReason,
  type ManaColor,
  type NewCampaignOptions,
  type RumorEntry,
  type StartingPermanentSpec,
  type TownState,
  type WorldMagicDef,
} from '../contracts/index.ts';
import {
  ALL_DUNGEONS_AND_CASTLES,
  ALL_ENEMIES,
  ARZAKON_BOSS,
  QUEST_ARTIFACT_REWARDS,
  QUEST_RARE_REWARDS_BY_COLOR,
  QUEST_TEMPLATES,
  ROAMING_ENEMIES,
  STARTER_DECKS,
  WISE_MAN_RUMOR_TEMPLATES,
  WORLD_MAGICS,
  buildStartingCampaignPackage,
  createWiseManRumor,
  generateTownShopStock,
  getArzakonForDifficulty,
  getDungeonAdvantagePermanent,
  getDungeonById,
  getEnemyById,
  getWorldMagicsForCityColor,
  instantiateQuest,
} from '../content/index.ts';
import {
  createCardViewToggleControl,
  type CardViewToggleHandle,
} from '../cards/preferences.ts';
import type {
  AnyDuelPort,
  DuelAdvantagePlaque,
  DuelArenaBiome,
  DuelLootSummary,
  DuelScreen,
} from '../duel-ui/index.ts';
import type { AsyncWorkerDuelAdapter } from '../engine/wasm-duel-adapter.ts';
import type { OverworldEncounter, WorldMapData } from '../overworld/index.ts';
import {
  campaignStore,
  createSeededStream,
  hashSeed,
  loadCampaignById,
} from '../state/index.ts';
import { layoutDungeon } from '../content/dungeon-layout.ts';
import { activeSieges, completeQuest, reconcileQuests } from '../state/quests.ts';
import { createMusicControl } from '../audio/music-control';
import { gameVersionLabel } from '../screens/game-version.ts';
import { loadSessionPack0, type SessionPack0Data } from './session-data.ts';

interface ActiveView {
  destroy(): void;
}

export interface CampaignRouterHost {
  readonly root: HTMLElement;
  readonly audio: AudioManagerPort;
  nextNavGen(): number;
  isCurrentNavGen(gen: number): boolean;
  onReturnToTitle(): Promise<void>;
  showRouteError(message: string, onRetry?: () => void): void;
  clearRouteError(): void;
}

export class CampaignRouter {
  private readonly host: CampaignRouterHost;
  private activeView: ActiveView | null = null;
  private pauseModalEl: HTMLElement | null = null;
  private pauseToggleHandle: CardViewToggleHandle | null = null;
  private cachedWorldMap: WorldMapData | null = null;
  private deckbuilderReturnScreen: 'overworld' | 'town' | 'title' = 'overworld';
  private saveThrottleTimer: number | null = null;
  private activeDuelScreen: DuelScreen | null = null;
  private activeDuelAdapter: AsyncWorkerDuelAdapter | null = null;
  private activeDuelAbort: AbortController | null = null;

  constructor(host: CampaignRouterHost) {
    this.host = host;
  }

  unmountCurrent(): void {
    this.closePauseModal();
    if (this.activeDuelAbort) {
      this.activeDuelAbort.abort();
      this.activeDuelAbort = null;
    }
    if (this.activeDuelScreen) {
      this.activeDuelScreen.destroy();
      this.activeDuelScreen = null;
    }
    if (this.activeDuelAdapter) {
      const adapter = this.activeDuelAdapter;
      this.activeDuelAdapter = null;
      void adapter.dispose();
    }
    if (this.activeView) {
      this.activeView.destroy();
      this.activeView = null;
    }
    this.host.root.innerHTML = '';
  }

  private scheduleBackgroundSave(): void {
    if (this.saveThrottleTimer !== null) return;
    this.saveThrottleTimer = window.setTimeout(() => {
      this.saveThrottleTimer = null;
      void campaignStore.commitSave();
    }, 600);
  }

  private async runGuardedRoute<T>(
    loader: () => Promise<T>,
    mount: (loaded: T, gen: number) => void | Promise<void>,
    retryFn: () => void,
    label: string,
  ): Promise<void> {
    const gen = this.host.nextNavGen();
    this.host.clearRouteError();
    try {
      const loaded = await loader();
      if (!this.host.isCurrentNavGen(gen)) return;
      await mount(loaded, gen);
    } catch (err) {
      if (!this.host.isCurrentNavGen(gen)) return;
      const msg = err instanceof Error ? err.message : `Failed to load ${label}.`;
      this.host.showRouteError(`Could not load ${label}: ${msg}`, retryFn);
    }
  }

  // -------------------------------------------------------------------------
  // Entry Actions Invoked From Title
  // -------------------------------------------------------------------------

  async continueSave(saveId: string): Promise<void> {
    const gen = this.host.nextNavGen();
    this.host.clearRouteError();
    try {
      const [loaded] = await Promise.all([loadCampaignById(saveId), loadSessionPack0()]);
      if (!this.host.isCurrentNavGen(gen) || !loaded) return;
      campaignStore.loadCampaign(loaded);
      this.cachedWorldMap = null;
      if (loaded.activeDuel) {
        await this.resumeSavedDuel(loaded.activeDuel);
        return;
      }
      if (loaded.screen === 'gameover' && loaded.gameOverReason) {
        await this.showGameOver(loaded.gameOverReason);
        return;
      }
      if (loaded.screen === 'victory') {
        await this.showVictory();
        return;
      }
      if (loaded.screen === 'dungeon' && loaded.currentDungeon) {
        await this.showDungeon(loaded.currentDungeon.dungeonId);
        return;
      }
      if (loaded.screen === 'town' && loaded.activeTownId) {
        await this.showTown(loaded.activeTownId);
        return;
      }
      await this.showOverworld();
    } catch (err) {
      if (!this.host.isCurrentNavGen(gen)) return;
      const msg = err instanceof Error ? err.message : 'Failed to continue save.';
      this.host.showRouteError(msg, () => {
        void this.continueSave(saveId);
      });
    }
  }

  async startNewCampaign(options: NewCampaignOptions): Promise<void> {
    const gen = this.host.nextNavGen();
    this.host.clearRouteError();
    try {
      await loadSessionPack0();
      if (!this.host.isCurrentNavGen(gen)) return;
      const pkg = buildStartingCampaignPackage(options.wizardColor, options.difficulty);
      const bonusEntries: { cardName: string; count: number }[] = [];
      const starterCounts = new Map<string, number>();
      for (const e of pkg.activeDeck) {
        starterCounts.set(e.cardName, (starterCounts.get(e.cardName) ?? 0) + e.count);
      }
      for (const [cardName, total] of Object.entries(pkg.collection)) {
        const extra = total - (starterCounts.get(cardName) ?? 0);
        if (extra > 0) bonusEntries.push({ cardName, count: extra });
      }

      const state = campaignStore.createNewCampaign({
        ...options,
        starterDeck: pkg.activeDeck,
        bonusCollection: bonusEntries,
        startingAmulets: pkg.amulets,
      });
      state.decks[0].name = pkg.deckName;
      this.cachedWorldMap = null;
      await campaignStore.commitSave();
      if (!this.host.isCurrentNavGen(gen)) return;
      await this.showOverworld();
    } catch (err) {
      if (!this.host.isCurrentNavGen(gen)) return;
      const msg = err instanceof Error ? err.message : 'Failed to start new campaign.';
      this.host.showRouteError(msg, () => {
        void this.startNewCampaign(options);
      });
    }
  }

  async importSave(rawJson: string): Promise<void> {
    const gen = this.host.nextNavGen();
    this.host.clearRouteError();
    const [imported] = await Promise.all([
      campaignStore.prepareImport(rawJson),
      loadSessionPack0(),
    ]);
    if (!this.host.isCurrentNavGen(gen)) return;
    this.cachedWorldMap = null;
    if (imported.activeDuel) {
      await this.resumeSavedDuel(imported.activeDuel, imported);
    } else {
      campaignStore.loadCampaign(imported);
      await campaignStore.commitSave();
      if (imported.currentDungeon && imported.screen === 'dungeon') {
        await this.showDungeon(imported.currentDungeon.dungeonId);
      } else {
        await this.showOverworld();
      }
    }
  }

  async openTitleDeckBuilder(): Promise<void> {
    const gen = this.host.nextNavGen();
    this.host.clearRouteError();
    try {
      const [pack0] = await Promise.all([loadSessionPack0()]);
      if (!this.host.isCurrentNavGen(gen)) return;
      if (!campaignStore.getState()) {
        const saves = await campaignStore.listSaves();
        if (!this.host.isCurrentNavGen(gen)) return;
        if (saves.length > 0) {
          const loaded = await loadCampaignById(saves[0]!.id);
          if (!this.host.isCurrentNavGen(gen)) return;
          if (loaded) {
            campaignStore.loadCampaign(loaded);
          }
        }
        if (!campaignStore.getState()) {
          const pkg = buildStartingCampaignPackage('R', 'magician');
          const fullCollection: { cardName: string; count: number }[] = pack0.manifest.cards.map(
            (c) => ({ cardName: c.name, count: 4 }),
          );
          const state = campaignStore.createNewCampaign({
            wizardName: 'Planeswalker',
            wizardColor: 'R',
            difficulty: 'magician',
            stakes: 'nemesis',
            manaBurn: false,
            starterDeck: pkg.activeDeck,
            bonusCollection: fullCollection,
            startingAmulets: pkg.amulets,
          });
          state.decks[0].name = pkg.deckName;
        }
      }
      this.deckbuilderReturnScreen = 'title';
      await this.showDeckbuilder();
    } catch (err) {
      if (!this.host.isCurrentNavGen(gen)) return;
      const msg = err instanceof Error ? err.message : 'Failed to open Deck Builder.';
      this.host.showRouteError(msg, () => {
        void this.openTitleDeckBuilder();
      });
    }
  }

  // -------------------------------------------------------------------------
  // Overworld
  // -------------------------------------------------------------------------

  async showOverworld(): Promise<void> {
    await this.runGuardedRoute(
      () => Promise.all([import('../overworld/overworld-screen.ts'), loadSessionPack0()]),
      async ([{ OverworldScreen }], gen) => {
        const state = campaignStore.requireState();
        this.unmountCurrent();
        if (state.screen === 'town' || state.screen === 'dungeon') state.pausedOnExit = true;
        state.screen = 'overworld';
        state.activeTownId = null;
        state.currentDungeon = null;

        const screen = new OverworldScreen(this.host.root, {
          state,
          enemies: ALL_ENEMIES,
          audio: this.host.audio,
          cachedMap: this.cachedWorldMap,
          onMapGenerated: (map) => {
            this.cachedWorldMap = map;
          },
          callbacks: {
            onEnterTown: (townId) => {
              void campaignStore.commitSave().then(() => this.showTown(townId));
            },
            onEnterDungeon: (siteOrDungeonId) => {
              void campaignStore.commitSave().then(() => this.enterSite(siteOrDungeonId));
            },
            onStartDuel: (encounter) => {
              void this.launchOverworldDuel(encounter);
            },
            onOpenDeckbuilder: () => {
              this.deckbuilderReturnScreen = 'overworld';
              void this.showDeckbuilder();
            },
            onGameOver: (reason) => {
              campaignStore.triggerGameOver(reason);
              void this.showGameOver(reason);
            },
            onPauseMenu: () => {
              this.openPauseModal();
            },
            onStateMutated: () => {
              this.scheduleBackgroundSave();
            },
          },
        });

        this.activeView = screen;
        await screen.mount();
        if (!this.host.isCurrentNavGen(gen)) {
          screen.destroy();
          return;
        }
        await campaignStore.commitSave();
      },
      () => {
        void this.showOverworld();
      },
      'Overworld',
    );
  }

  // -------------------------------------------------------------------------
  // Town Hub (Village / Major City)
  // -------------------------------------------------------------------------

  private buildTownQuests(state: CampaignState, town: TownState): ActiveQuest[] {
    const rng = createSeededStream(town.questSeed ^ (state.day >>> 2));
    const templates = rng.shuffle(QUEST_TEMPLATES);
    const otherTowns = (state.world?.towns ?? []).filter((t) => t.id !== town.id);
    const besiegedTowns = state.world ? activeSieges(state.world).filter(
      t => !state.activeQuests.some(q => q.kind === 'defend_siege' && !q.completed && q.targetTownId === t.id),
    ) : [];
    const sites = (state.world?.sites ?? []).filter(
      s => !s.cleared && !state.clearedDungeons.includes(s.dungeonId),
    );
    const hunted = new Set(state.activeQuests.filter(q => !q.completed).map(q => q.targetEnemyId));
    const activeIds = new Set(state.activeQuests.map((q) => q.templateId));
    const colorRares = QUEST_RARE_REWARDS_BY_COLOR[town.color];

    const generated: ActiveQuest[] = [];
    for (let i = 0; i < templates.length; i += 1) {
      const tpl = templates[i]!;
      if (generated.length === 3) break;
      const id = `q-${town.id}-${tpl.id}-${town.questSeed}-${i}`;
      if (activeIds.has(tpl.id) || state.completedQuestIds.includes(id)) continue;
      if (tpl.kind === 'defend_siege' && !besiegedTowns.length) continue;
      if (tpl.kind === 'deliver_scroll' && !otherTowns.length) continue;
      const type = tpl.kind === 'clear_lair' ? 'lair' : tpl.kind === 'clear_dungeon' ? 'dungeon' : null;
      const candidates = sites.filter(s => s.kind === type);
      if (type && !candidates.length) continue;

      const rewardCardName = rng.chance(0.75)
        ? rng.pick(colorRares)
        : rng.pick(QUEST_ARTIFACT_REWARDS);

      let targetTown = otherTowns.length > 0 ? rng.pick(otherTowns) : town;
      if (tpl.kind === 'defend_siege' && besiegedTowns.length > 0) {
        targetTown = rng.pick(besiegedTowns);
        besiegedTowns.splice(besiegedTowns.indexOf(targetTown), 1);
      }

      const targetEnemy = rng.pick(ROAMING_ENEMIES.filter(e => !hunted.has(e.id)));
      if (tpl.kind === 'slay_roamer') hunted.add(targetEnemy.id);
      const targetSite = candidates.length ? rng.pick(candidates) : undefined;

      generated.push(
        instantiateQuest({
          id,
          template: tpl,
          originTownId: town.id,
          originTownName: town.name,
          townColor: town.color,
          acceptedDay: state.day,
          targetTownId:
            tpl.kind === 'deliver_scroll' || tpl.kind === 'defend_siege'
              ? targetTown.id
              : undefined,
          targetTownName:
            tpl.kind === 'deliver_scroll' || tpl.kind === 'defend_siege'
              ? targetTown.name
              : undefined,
          targetEnemyId: tpl.kind === 'slay_roamer' ? targetEnemy.id : undefined,
          targetEnemyName: tpl.kind === 'slay_roamer' ? targetEnemy.name : undefined,
          targetDungeonId: targetSite?.dungeonId,
          targetDungeonName: targetSite?.name,
          rewardCardName,
        }),
      );
    }
    return generated;
  }

  private async showTown(townId: string): Promise<void> {
    await this.runGuardedRoute(
      () => Promise.all([import('../screens/town-screen.ts'), loadSessionPack0()]),
      ([{ mountTownScreen }, pack0]) => {
        const state = campaignStore.requireState();
        const town = state.world?.towns.find((t) => t.id === townId);
        if (!town) {
          void this.showOverworld();
          return;
        }

        this.unmountCurrent();
        state.screen = 'town';
        state.activeTownId = townId;
        this.host.audio.playMusic('town');

        reconcileQuests(state);
        state.activeQuests = state.activeQuests.map((q) =>
          q.kind === 'deliver_scroll' && q.targetTownId === town.id && !q.completed
            ? completeQuest(q)
            : q,
        );
        void campaignStore.commitSave();

        const shopRng = createSeededStream(
          town.shopSeed ^ (state.worldMagics.includes('hagglers_coin') ? 0x51a7 : 0),
        );
        const stock = generateTownShopStock({
          townId: town.id,
          townColor: town.color,
          townKind: town.kind,
          hasHagglersCoin: state.worldMagics.includes('hagglers_coin'),
          manifestCards: pack0.manifest.cards,
          nextRandom: () => shopRng.next(),
        });
        const stockWithSold = {
          ...stock,
          cards: stock.cards.map((c, idx) => ({
            ...c,
            sold: town.soldCardIndices.includes(idx),
          })),
        };

        const availableQuests = this.buildTownQuests(state, town);
        const cityMagics: readonly WorldMagicDef[] =
          town.kind === 'city'
            ? town.availableWorldMagics.length > 0
              ? WORLD_MAGICS.filter((wm) => town.availableWorldMagics.includes(wm.id))
              : getWorldMagicsForCityColor(town.color)
            : [];

        const handle = mountTownScreen({
          container: this.host.root,
          state,
          town,
          stock: stockWithSold,
          cardIndex: pack0.cardIndex,
          audio: this.host.audio,
          availableQuests,
          worldMagicDefs: cityMagics,
          onBuyFood: async (days, totalGold) => {
            campaignStore.mutate((s) => {
              if (s.gold < totalGold) return;
              s.gold -= totalGold;
              s.food += days;
            });
            await campaignStore.commitSave();
          },
          onBuyAmulet: async (color, priceGold) => {
            campaignStore.mutate((s) => {
              if (s.gold < priceGold) return;
              s.gold -= priceGold;
              s.amulets[color] += 1;
            });
            await campaignStore.commitSave();
          },
          onBuyCard: async (listingIndex, listing) => {
            campaignStore.mutate((s) => {
              if (s.gold < listing.priceGold) return;
              const t = s.world?.towns.find((x) => x.id === town.id);
              if (!t || t.soldCardIndices.includes(listingIndex)) return;
              s.gold -= listing.priceGold;
              t.soldCardIndices.push(listingIndex);
            });
            campaignStore.addCard(listing.cardName, 1, true);
            await campaignStore.commitSave();
          },
          onSellCard: async (cardName, count, goldEarned) => {
            if (!campaignStore.removeCard(cardName, count)) return;
            campaignStore.mutate((s) => {
              s.gold += goldEarned;
              s.stats.goldEarned += goldEarned;
            });
            await campaignStore.commitSave();
          },
          onSellExcess: async (items, totalGold) => {
            for (const item of items) {
              campaignStore.removeCard(item.cardName, item.count);
            }
            campaignStore.mutate((s) => {
              s.gold += totalGold;
              s.stats.goldEarned += totalGold;
            });
            await campaignStore.commitSave();
          },
          onAcceptQuest: async (quest) => {
            campaignStore.mutate((s) => {
              if (!s.completedQuestIds.includes(quest.id) && !s.activeQuests.some(q => q.id === quest.id)) {
                s.activeQuests.push({ ...quest });
              }
            });
            await campaignStore.commitSave();
          },
          onTurnInQuest: async (questId) => {
            const s = campaignStore.requireState();
            const quest = s.activeQuests.find((q) => q.id === questId && q.completed);
            if (!quest || s.completedQuestIds.includes(questId)) return;
            if (quest.originTownId !== town.id && quest.targetTownId !== town.id) return;
            campaignStore.mutate((st) => {
              st.activeQuests = st.activeQuests.filter((q) => q.id !== questId);
              st.completedQuestIds.push(questId);
              st.gold += quest.reward.gold;
              st.stats.goldEarned += quest.reward.gold;
              st.stats.questsCompleted += 1;
              if (quest.reward.amuletColor) {
                st.amulets[quest.reward.amuletColor] += 1;
              }
            });
            if (quest.reward.cardName) {
              campaignStore.addCard(quest.reward.cardName, 1, true);
            }
            if (quest.reward.manaLinkTownId) {
              campaignStore.grantManaLink(quest.reward.manaLinkTownId);
            }
            await campaignStore.commitSave();
          },
          onBuyRumor: async (priceGold): Promise<RumorEntry | null> => {
            const s = campaignStore.requireState();
            if (s.gold < priceGold) return null;

            const knownDungeonIds = new Set(s.knownRumors.map((r) => r.dungeonId));
            const candidateSites = (s.world?.sites ?? []).filter(
              (site) =>
                (site.kind === 'dungeon' || site.kind === 'castle') &&
                !site.cleared &&
                !knownDungeonIds.has(site.dungeonId),
            );
            const targetSite =
              candidateSites[0] ??
              (s.world?.sites ?? []).find((site) => site.kind === 'dungeon' && !site.cleared);

            const rng = campaignStore.stream('shop');
            const template = rng.pick(WISE_MAN_RUMOR_TEMPLATES);
            const dungeonDef = targetSite
              ? getDungeonById(targetSite.dungeonId)
              : ALL_DUNGEONS_AND_CASTLES.find((d) => d.category === 'dungeon');
            if (!dungeonDef) return null;

            const treasureCard =
              targetSite?.treasureCardNames[0] ??
              dungeonDef.treasurePool[0] ??
              'Black Lotus';
            const advantageCard =
              targetSite?.assignedAdvantagePermanent ??
              getDungeonAdvantagePermanent(dungeonDef, s.difficulty);
            const color: ManaColor =
              targetSite?.color ??
              (dungeonDef.color === 'procedural' ? town.color : dungeonDef.color);

            const rumor = createWiseManRumor({
              id: `rumor-${dungeonDef.id}-${s.day}-${s.knownRumors.length}`,
              template,
              dungeonId: dungeonDef.id,
              dungeonName: dungeonDef.name,
              cardName: treasureCard,
              advantageCard,
              color,
              discoveredDay: s.day,
              townId: town.id,
            });

            campaignStore.mutate((st) => {
              st.gold -= priceGold;
              st.knownRumors.push(rumor);
              const t = st.world?.towns.find((x) => x.id === town.id);
              if (t) t.rumorBought = true;
              const site = st.world?.sites.find((x) => x.dungeonId === dungeonDef.id);
              if (site) {
                site.discovered = true;
                site.advantageRevealed = true;
              }
            });
            await campaignStore.commitSave();
            return rumor;
          },
          onHealAtTemple: async (priceGold) => {
            campaignStore.mutate((s) => {
              if (s.gold < priceGold) return;
              s.gold -= priceGold;
              s.life = campaignStore.getMaxLife(s);
            });
            await campaignStore.commitSave();
          },
          onBuyWorldMagic: async (magic) => {
            campaignStore.mutate((s) => {
              if (s.gold < magic.goldCost || s.worldMagics.includes(magic.id)) return;
              s.gold -= magic.goldCost;
              s.worldMagics.push(magic.id);
            });
            await campaignStore.commitSave();
          },
          onOpenDeckBuilder: () => {
            this.deckbuilderReturnScreen = 'town';
            void this.showDeckbuilder();
          },
          onLeaveTown: () => {
            void this.showOverworld();
          },
        });

        this.activeView = handle;
      },
      () => {
        void this.showTown(townId);
      },
      'Town',
    );
  }

  // -------------------------------------------------------------------------
  // Dungeon & Elemental Castle Labyrinth
  // -------------------------------------------------------------------------

  private enterSite(siteOrDungeonId: string): void {
    const state = campaignStore.requireState();
    const site = state.world?.sites.find(
      (s) => s.id === siteOrDungeonId || s.dungeonId === siteOrDungeonId,
    );
    const dungeonId = site?.dungeonId ?? siteOrDungeonId;
    const dungeon = getDungeonById(dungeonId);
    if (!dungeon) {
      void this.showOverworld();
      return;
    }

    const advantagePermanent =
      site?.assignedAdvantagePermanent ||
      getDungeonAdvantagePermanent(dungeon, state.difficulty);

    const entranceRoom =
      dungeon.rooms.find((r) => r.kind === 'entrance') ?? dungeon.rooms[0]!;

    const saved = site?.expedition;
    const previouslyCleared = site?.cleared || state.clearedDungeons.includes(dungeon.id);
    const progress: DungeonProgressState = saved
      ? { ...saved, currentRoomId: entranceRoom.id, carryOverLife: Math.max(1, state.life) }
      : {
          layoutSeed: hashSeed(state.seed) + dungeon.index,
          dungeonId: dungeon.id,
          siteId: site?.id ?? dungeon.id,
          isCastle: dungeon.category === 'castle',
          currentRoomId: entranceRoom.id,
          visitedRoomIds: previouslyCleared ? dungeon.rooms.map(r => r.id) : [entranceRoom.id],
          clearedRoomIds: previouslyCleared ? dungeon.rooms.map(r => r.id) : [entranceRoom.id],
          carryOverLife: Math.max(1, state.life),
          advantagePermanent,
          advantageRevealed: true,
          vaultOpened: Boolean(previouslyCleared),
          bossDefeated: dungeon.category === 'castle' && Boolean(previouslyCleared),
        };

    campaignStore.mutate((s) => {
      s.currentDungeon = progress;
      s.screen = 'dungeon';
      if (site) {
        site.discovered = true;
        site.advantageRevealed = true;
      }
    });
    void campaignStore.commitSave();
    void this.showDungeon(dungeon.id);
  }

  private async showDungeon(dungeonId: string): Promise<void> {
    await this.runGuardedRoute(
      () => Promise.all([import('../screens/dungeon-screen.ts'), loadSessionPack0()]),
      ([{ mountDungeonScreen }, pack0]) => {
        const state = campaignStore.requireState();
        const definition = getDungeonById(dungeonId);
        const progress = state.currentDungeon;
        if (!definition || !progress) {
          void this.showOverworld();
          return;
        }

        const dungeon = progress.layoutSeed === undefined
          ? definition
          : layoutDungeon(definition, progress.layoutSeed);
        this.unmountCurrent();
        state.screen = 'dungeon';
        this.host.audio.playMusic(dungeon.category === 'castle' ? 'boss' : 'dungeon');

        const site = state.world?.sites.find(
          (s) => s.id === progress.siteId || s.dungeonId === dungeon.id,
        );
        const vaultTreasureCards =
          site && site.treasureCardNames.length > 0
            ? site.treasureCardNames
            : dungeon.treasurePool.slice(0, 3);

        const handle = mountDungeonScreen({
          container: this.host.root,
          state,
          dungeon,
          progress,
          cardIndex: pack0.cardIndex,
          audio: this.host.audio,
          resolveEnemy: (enemyId) => getEnemyById(enemyId),
          vaultTreasureCards,
          onMoveToRoom: async (roomId) => {
            campaignStore.mutate((s) => {
              if (!s.currentDungeon) return;
              s.currentDungeon.currentRoomId = roomId;
              if (!s.currentDungeon.visitedRoomIds.includes(roomId)) {
                s.currentDungeon.visitedRoomIds.push(roomId);
              }
            });
            await campaignStore.commitSave();
          },
          onStartRoomDuel: async (room: DungeonRoomDef) => {
            await this.launchDungeonRoomDuel(dungeon, progress, room);
          },
          onClaimShrineHeal: async (room, healAmount) => {
            campaignStore.mutate((s) => {
              if (!s.currentDungeon || s.currentDungeon.clearedRoomIds.includes(room.id)) return;
              const cap = campaignStore.getMaxLife(s);
              s.currentDungeon.carryOverLife = Math.min(
                cap,
                s.currentDungeon.carryOverLife + healAmount,
              );
              s.life = s.currentDungeon.carryOverLife;
              s.currentDungeon.clearedRoomIds.push(room.id);
            });
            await campaignStore.commitSave();
          },
          onClaimAmulet: async (room, color) => {
            campaignStore.mutate((s) => {
              if (!s.currentDungeon || s.currentDungeon.clearedRoomIds.includes(room.id)) return;
              s.amulets[color] += 1;
              s.currentDungeon.clearedRoomIds.push(room.id);
            });
            await campaignStore.commitSave();
          },
          onClaimCorridorGold: async (room, gold) => {
            campaignStore.mutate((s) => {
              if (!s.currentDungeon || s.currentDungeon.clearedRoomIds.includes(room.id)) return;
              s.gold += gold;
              s.stats.goldEarned += gold;
              s.currentDungeon.clearedRoomIds.push(room.id);
            });
            await campaignStore.commitSave();
          },
          onOpenVault: async (room, treasureCards) => {
            if (state.currentDungeon !== progress || progress.vaultOpened) return;
            for (const cardName of treasureCards) {
              campaignStore.addCard(cardName, 1, true);
            }
            campaignStore.mutate((s) => {
              if (s.currentDungeon) {
                s.currentDungeon.vaultOpened = true;
                if (!s.currentDungeon.clearedRoomIds.includes(room.id)) {
                  s.currentDungeon.clearedRoomIds.push(room.id);
                }
              }
              if (!s.clearedDungeons.includes(dungeon.id)) {
                s.clearedDungeons.push(dungeon.id);
                s.stats.dungeonsCleared += 1;
              }
              const stSite = s.world?.sites.find((x) => x.dungeonId === dungeon.id);
              if (stSite) stSite.cleared = true;
              reconcileQuests(s);
            });
            await campaignStore.commitSave();
          },
          onRetreat: async () => {
            campaignStore.mutate((s) => {
              if (s.currentDungeon) {
                if (site) site.expedition = s.currentDungeon;
                s.life = Math.max(1, s.currentDungeon.carryOverLife);
              }
              s.pausedOnExit = true;
              s.currentDungeon = null;
            });
            await campaignStore.commitSave();
            await this.showOverworld();
          },
          onChallengeArzakon: async () => {
            await this.launchArzakonDuel();
          },
        });

        this.activeView = handle;
      },
      () => {
        void this.showDungeon(dungeonId);
      },
      'Dungeon',
    );
  }

  // -------------------------------------------------------------------------
  // Deck Builder
  // -------------------------------------------------------------------------

  private async showDeckbuilder(): Promise<void> {
    await this.runGuardedRoute(
      () => Promise.all([import('../screens/deckbuilder-screen.ts'), loadSessionPack0()]),
      ([{ mountDeckBuilderScreen }, pack0]) => {
        const state = campaignStore.requireState();
        this.unmountCurrent();
        state.screen = 'deckbuilder';

        const handle = mountDeckBuilderScreen({
          container: this.host.root,
          state,
          cardIndex: pack0.cardIndex,
          audio: this.host.audio,
          returnLabel:
            this.deckbuilderReturnScreen === 'town'
              ? 'Return to Town'
              : this.deckbuilderReturnScreen === 'title'
                ? 'Main Menu'
                : 'Return to Map',
          onDeckChanged: async () => {
            await campaignStore.commitSave();
          },
          onClose: async () => {
            if (this.deckbuilderReturnScreen === 'title') {
              if (campaignStore.getState()) {
                await campaignStore.commitSave();
              }
              await this.returnToTitle();
              return;
            }
            await campaignStore.commitSave();
            if (this.deckbuilderReturnScreen === 'town' && state.activeTownId) {
              await this.showTown(state.activeTownId);
            } else {
              await this.showOverworld();
            }
          },
        });

        this.activeView = handle;
      },
      () => {
        void this.showDeckbuilder();
      },
      'Deck Builder',
    );
  }

  // -------------------------------------------------------------------------
  // Duel Launching & Resolution
  // -------------------------------------------------------------------------

  private arenaBiomeFromColor(color: ManaColor | 'arzakon'): DuelArenaBiome {
    if (color === 'arzakon') return 'arzakon';
    return COLOR_NAME_MAP[color];
  }

  async launchQuickDuel(color: ManaColor): Promise<void> {
    const starter = STARTER_DECKS[color];
    const opponent =
      ROAMING_ENEMIES.find((e) => !e.colors.includes(color) && e.tier === 2) ??
      ROAMING_ENEMIES[0]!;

    const duelSeed = (Date.now() ^ 0x5a5a5a) >>> 0;
    const config: DuelConfig = {
      seed: duelSeed,
      startingSeat: 'player',
      seats: {
        player: {
          seat: 'player',
          displayName: starter.title,
          startingLife: 20,
          deck: starter.deck,
        },
        opponent: {
          seat: 'opponent',
          displayName: opponent.name,
          startingLife: 20,
          deck: opponent.deck,
        },
      },
      rules: {
        manaBurn: false,
        firstPlayerSkipsDraw: true,
        anteEnabled: false,
        maxHandSize: 7,
      },
      skipMulligans: false,
    };

    const ctx: ActiveDuelContext = {
      duelId: `quick-${duelSeed}`,
      source: 'quick',
      enemyId: opponent.id,
      enemyName: opponent.name,
      enemyTitle: opponent.title,
      enemyPortraitKey: opponent.portraitKey,
      arenaKey: opponent.arenaKey ?? duelArenaForColor(opponent.colors[0] ?? 'B'),
      config,
      goldReward: opponent.goldReward,
      cardRewardCount: 0,
      snapshot: null,
    };

    await this.mountDuelContext(ctx, opponent, undefined, color);
  }

  private async launchOverworldDuel(encounter: OverworldEncounter): Promise<void> {
    const state = campaignStore.requireState();
    const arch = encounter.archetype;
    const isArzakon = Boolean(encounter.isArzakon || arch.isArzakon);
    const enemyLife = isArzakon
      ? DIFFICULTY_CONFIGS[state.difficulty].arzakonStartingLife
      : arch.life + DIFFICULTY_CONFIGS[state.difficulty].enemyLifeBonus;

    const startingPermanents: StartingPermanentSpec[] = [];
    if (arch.startingPermanent) {
      startingPermanents.push({
        cardName: arch.startingPermanent,
        controller: 'opponent',
      });
    }

    const duelSeed = campaignStore.stream('duelShuffle').deriveSeed();
    const activeDeck = campaignStore.getActiveDeck(state);
    const config: DuelConfig = {
      seed: duelSeed,
      startingSeat: 'player',
      seats: {
        player: {
          seat: 'player',
          displayName: state.wizardName,
          startingLife: Math.max(1, state.life),
          deck: activeDeck.cards,
          anteCard: encounter.playerAnteCard ?? undefined,
        },
        opponent: {
          seat: 'opponent',
          displayName: arch.name,
          startingLife: enemyLife,
          // A nemesis carries the lost card separately from their normal deck.
          deck: !encounter.lairSite && encounter.nemesisCards.length && encounter.enemyAnteCard
            ? [...arch.deck, { cardName: encounter.enemyAnteCard, count: 1 }]
            : arch.deck,
          anteCard: encounter.enemyAnteCard ?? undefined,
        },
      },
      startingPermanents: startingPermanents.length > 0 ? startingPermanents : undefined,
      rules: {
        manaBurn: state.manaBurn,
        firstPlayerSkipsDraw: true,
        anteEnabled: state.stakes !== 'freeplay' && !isArzakon,
        maxHandSize: 7,
        arzakonBanishmentMode: isArzakon,
      },
      skipMulligans: false,
    };

    const ctx: ActiveDuelContext = {
      duelId: `duel-${state.day}-${duelSeed}`,
      source: isArzakon ? 'arzakon' : encounter.isSiege ? 'siege' : 'overworld',
      enemyId: arch.id,
      enemyName: arch.name,
      enemyTitle: arch.title,
      enemyPortraitKey: arch.portraitKey,
      arenaKey: isArzakon
        ? 'arena-arzakon'
        : arch.arenaKey ?? duelArenaForColor(arch.colors[0] ?? 'B'),
      config,
      playerAnteCard: encounter.playerAnteCard,
      enemyAnteCard: encounter.enemyAnteCard,
      nemesisCardIds: encounter.entity.nemesisCardIds,
      goldReward: arch.goldReward,
      cardRewardCount: arch.cardRewardCount,
      amuletDrop: arch.amuletDrop,
      overworldEntityId: encounter.entity.entityId,
      townId: encounter.siegeTown?.id,
      lairSiteId: encounter.lairSite?.id,
      isArzakon,
      snapshot: null,
    };

    await campaignStore.commitMidDuel(ctx);
    await this.mountDuelContext(ctx, arch);
  }

  private async launchDungeonRoomDuel(
    dungeon: DungeonDef,
    progress: DungeonProgressState,
    room: DungeonRoomDef,
  ): Promise<void> {
    const state = campaignStore.requireState();
    const arch: EnemyArchetype =
      (room.enemyId ? getEnemyById(room.enemyId) : undefined) ??
      (dungeon.bossId ? getEnemyById(dungeon.bossId) : undefined) ??
      ROAMING_ENEMIES[0]!;

    const startingPermanents: StartingPermanentSpec[] = [];
    if (progress.advantagePermanent) {
      startingPermanents.push({
        cardName: progress.advantagePermanent,
        controller: dungeon.modifiers.globalPermanentController ?? 'opponent',
      });
    }
    if (arch.startingPermanent && arch.startingPermanent !== progress.advantagePermanent) {
      startingPermanents.push({
        cardName: arch.startingPermanent,
        controller: 'opponent',
      });
    }

    const duelSeed = campaignStore.stream('duelShuffle').deriveSeed();
    const activeDeck = campaignStore.getActiveDeck(state);
    const config: DuelConfig = {
      seed: duelSeed,
      startingSeat: 'player',
      seats: {
        player: {
          seat: 'player',
          displayName: state.wizardName,
          startingLife: Math.max(1, progress.carryOverLife),
          deck: activeDeck.cards,
        },
        opponent: {
          seat: 'opponent',
          displayName: arch.name,
          startingLife: arch.life + DIFFICULTY_CONFIGS[state.difficulty].enemyLifeBonus,
          deck: arch.deck,
        },
      },
      startingPermanents: startingPermanents.length > 0 ? startingPermanents : undefined,
      dungeonModifiers: {
        ...dungeon.modifiers,
        dungeonName: dungeon.name,
        globalPermanentCardName: progress.advantagePermanent,
      },
      rules: {
        manaBurn: state.manaBurn,
        firstPlayerSkipsDraw: true,
        anteEnabled: false,
        maxHandSize: 7,
      },
      skipMulligans: false,
    };

    const ctx: ActiveDuelContext = {
      duelId: `dungeon-${dungeon.id}-${room.id}-${duelSeed}`,
      source: dungeon.category === 'castle' ? 'castle' : 'dungeon',
      enemyId: arch.id,
      enemyName: arch.name,
      enemyTitle: arch.title,
      enemyPortraitKey: arch.portraitKey,
      arenaKey:
        dungeon.arenaKey ??
        arch.arenaKey ??
        duelArenaForColor(dungeon.color === 'procedural' ? 'B' : dungeon.color),
      config,
      goldReward: arch.goldReward,
      cardRewardCount: arch.cardRewardCount,
      amuletDrop: arch.amuletDrop,
      dungeonId: dungeon.id,
      roomId: room.id,
      snapshot: null,
    };

    const plaque: DuelAdvantagePlaque = {
      kind: dungeon.category === 'castle' ? 'castle' : 'dungeon',
      title: dungeon.name,
      permanentName: progress.advantagePermanent,
      rulesSummary: 'Life losses carry over between chambers.',
    };

    await campaignStore.commitMidDuel(ctx);
    await this.mountDuelContext(ctx, arch, plaque);
  }

  private async launchArzakonDuel(): Promise<void> {
    const state = campaignStore.requireState();
    const arzakon = getArzakonForDifficulty(state.difficulty);
    const duelSeed = campaignStore.stream('duelShuffle').deriveSeed();
    const activeDeck = campaignStore.getActiveDeck(state);

    const config: DuelConfig = {
      seed: duelSeed,
      startingSeat: 'player',
      seats: {
        player: {
          seat: 'player',
          displayName: state.wizardName,
          startingLife: Math.max(campaignStore.getMaxLife(state), state.life),
          deck: activeDeck.cards,
        },
        opponent: {
          seat: 'opponent',
          displayName: arzakon.name,
          startingLife: arzakon.life,
          deck: arzakon.deck,
        },
      },
      startingPermanents: [{ cardName: 'Celestial Prism', controller: 'opponent' }],
      rules: {
        manaBurn: state.manaBurn,
        firstPlayerSkipsDraw: true,
        anteEnabled: false,
        maxHandSize: 7,
        arzakonBanishmentMode: true,
      },
      skipMulligans: false,
    };

    const ctx: ActiveDuelContext = {
      duelId: `arzakon-${duelSeed}`,
      source: 'arzakon',
      enemyId: ARZAKON_BOSS.id,
      enemyName: ARZAKON_BOSS.name,
      enemyTitle: ARZAKON_BOSS.title,
      enemyPortraitKey: ARZAKON_BOSS.portraitKey,
      arenaKey: 'arena-arzakon',
      config,
      goldReward: 5000,
      cardRewardCount: 0,
      isArzakon: true,
      snapshot: null,
    };

    const plaque: DuelAdvantagePlaque = {
      kind: 'arzakon',
      title: "Arzakon's Sanctum — Final Battle",
      permanentName: 'Celestial Prism',
      rulesSummary: 'Each life Arzakon loses banishes him for +10 years!',
    };

    await campaignStore.commitMidDuel(ctx);
    await this.mountDuelContext(ctx, arzakon, plaque);
  }

  private async resumeSavedDuel(ctx: ActiveDuelContext, imported?: CampaignState): Promise<void> {
    const arch = getEnemyById(ctx.enemyId) ?? ROAMING_ENEMIES[0]!;
    await this.mountDuelContext(ctx, arch, undefined, undefined, imported);
  }

  private async mountDuelContext(
    ctx: ActiveDuelContext,
    arch: EnemyArchetype,
    advantagePlaque?: DuelAdvantagePlaque,
    quickColor?: ManaColor,
    imported?: CampaignState,
  ): Promise<void> {
    await this.runGuardedRoute(
      () =>
        Promise.all([
          import('../duel-ui/index.ts'),
          import('../engine/wasm-duel-adapter.ts'),
          loadSessionPack0(),
        ]),
      ([{ DuelScreen }, { AsyncWorkerDuelAdapter }], gen) => {
        this.unmountCurrent();

        const state = ctx.source === 'quick' ? null : imported ?? campaignStore.getState();
        const isBoss = Boolean(ctx.isArzakon || arch.isBoss || arch.isGuildlord);
        this.host.audio.playMusic(isBoss ? 'boss' : 'duel');
        if (arch.voiceId) {
          this.host.audio.playVoice(arch.voiceId);
        }

        const playerColor: ManaColor = state?.wizardColor ?? quickColor ?? 'R';
        const arenaBiome: DuelArenaBiome = ctx.isArzakon
          ? 'arzakon'
          : this.arenaBiomeFromColor(arch.colors[0] ?? 'B');

        const abortController = new AbortController();
        this.activeDuelAbort = abortController;

        const portPromise: Promise<AnyDuelPort> = AsyncWorkerDuelAdapter.create({
          wasmUrl: getWasmUrl(),
          cardsTxtUrl: getPack0CardsTxtUrl(),
          signal: abortController.signal,
        }).then((adapter) => {
          if (!this.host.isCurrentNavGen(gen) || abortController.signal.aborted) {
            void adapter.dispose();
            throw new Error('Duel initialization cancelled.');
          }
          this.activeDuelAdapter = adapter;
          return adapter;
        });

        const nemesisRecord =
          state && ctx.nemesisCardIds && ctx.nemesisCardIds.length > 0
            ? state.nemesisCards.find((n) => ctx.nemesisCardIds!.includes(n.id))
            : undefined;

        let duelSettled = false;
        let application: Promise<DuelLootSummary> | null = null;
        const settleOnce = async (outcome: DuelOutcome): Promise<DuelLootSummary> => {
          duelSettled = true;
          // Retry a failed write without applying rewards or losses a second time.
          application ??= this.applyDuelOutcome(ctx, arch, outcome).catch(error => {
            if (state?.activeDuel === ctx) application = null;
            throw error;
          });
          const settledLoot = await application;
          if (ctx.source !== 'quick') await campaignStore.commitSave();
          return settledLoot;
        };

        const duelScreen = new DuelScreen({
          container: this.host.root,
          port: portPromise,
          onReady: imported ? async () => {
            if (!imported || abortController.signal.aborted) return;
            campaignStore.loadCampaign(imported);
            await campaignStore.commitSave();
            imported = undefined;
          } : undefined,
          onRetry: () => void this.mountDuelContext(ctx, arch, advantagePlaque, quickColor, imported),
          onReturn: () => void this.returnToTitle(),
          config: ctx.config,
          initialSnapshot: ctx.snapshot ?? undefined,
          initialLog: ctx.publicLog,
          arena: arenaBiome,
          playerMeta: {
            name: state?.wizardName ?? STARTER_DECKS[playerColor].title,
            color: playerColor,
            startingLife: ctx.config.seats.player.startingLife,
          },
          opponentMeta: {
            name: ctx.enemyName,
            title: ctx.enemyTitle,
            color: arch.colors.length === 1 ? arch.colors[0] : 'multicolor',
            startingLife: ctx.config.seats.opponent.startingLife,
          },
          aiPreset: ctx.isArzakon ? 'arzakon' : mapTacticalToDuelAiPreset(arch.aiPreset),
          ante:
            ctx.playerAnteCard || ctx.enemyAnteCard || nemesisRecord
              ? {
                  playerCardName: ctx.playerAnteCard ?? undefined,
                  opponentCardName: ctx.enemyAnteCard ?? nemesisRecord?.cardName ?? undefined,
                  isNemesisReclaim: Boolean(nemesisRecord),
                  nemesisCardName: nemesisRecord?.cardName,
                }
              : undefined,
          advantagePlaque,
          audio: {
            music: this.host.audio,
            playSfx: (sfx) => this.host.audio.playSfx(sfx),
            playVoice: (voiceId) => this.host.audio.playVoice(voiceId),
          },
          onSaveSnapshot: ctx.source === 'quick' ? undefined : async (snapshot, log) => {
            if (duelSettled || abortController.signal.aborted) return;
            if (ctx.source !== 'quick' && campaignStore.getState()) {
              ctx.snapshot = snapshot;
              ctx.publicLog = log;
              await campaignStore.commitMidDuel(ctx);
            }
          },
          onPauseSave: ctx.source === 'quick' ? undefined : async (snapshot, log) => {
            if (duelSettled) {
              await this.returnToTitle();
              return;
            }
            if (ctx.source !== 'quick' && campaignStore.getState()) {
              ctx.snapshot = snapshot;
              ctx.publicLog = log;
              await campaignStore.commitMidDuel(ctx);
            }
            await this.returnToTitle();
          },
          resolveLootSummary: settleOnce,
          continueLabel: ctx.source === 'quick' ? 'Return to Title' : 'Continue Campaign',
          onComplete: (outcome: DuelOutcome) => {
            if (!abortController.signal.aborted) void this.afterDuelCompleted(ctx, outcome);
          },
        });

        this.activeDuelScreen = duelScreen;
      },
      () => {
        void this.mountDuelContext(ctx, arch, advantagePlaque, quickColor, imported);
      },
      'Duel',
    );
  }

  private async applyDuelOutcome(
    ctx: ActiveDuelContext,
    arch: EnemyArchetype,
    outcome: DuelOutcome,
  ): Promise<DuelLootSummary> {
    if (ctx.source === 'quick') return {};

    const state = campaignStore.requireState();
    const won = outcome.winner === 'player';
    const lost = outcome.winner === 'opponent';
    const cardsWon: string[] = [];
    const cardsLost: string[] = [];
    const lifeBefore = state.life;
    const reclaimedCards: string[] = [];
    let goldDelta = 0;

    if (ctx.isArzakon) {
      const { computeCanonicalBanishmentSummary } = await import('../screens/endgame-screen.ts');
      if (campaignStore.getState() !== state) throw new Error('Campaign changed during settlement');
      const arzakonStart = ctx.config.seats.opponent.startingLife;
      const lifeLost = Math.max(
        outcome.opponentLifeLost ?? arzakonStart - Math.max(0, outcome.finalLife.opponent),
        0,
      );
      campaignStore.mutate((s) => {
        s.stats.duelsPlayed += 1;
        if (won) s.stats.duelsWon += 1;
        else if (lost) s.stats.duelsLost += 1;
        s.stats.arzakonLifeLost = Math.max(s.stats.arzakonLifeLost, lifeLost);
        s.activeDuel = null;
      });
      const summary = computeCanonicalBanishmentSummary(campaignStore.requireState());
      campaignStore.triggerVictory({ ...summary, arzakonDefeated: won });
      return {
        arzakonBaseYears: summary.baseYears,
        arzakonTotalYears: summary.totalBanishmentYears,
        subtitle: `Arzakon banished for ${summary.totalBanishmentYears} years!`,
      };
    }

    // Finish loading dependencies before changing the campaign. A queued
    // mid-duel save should never observe only part of the final result.
    const overworldGeo = lost && ctx.overworldEntityId && state.world
      ? await Promise.all([import('../overworld/worldgen.ts'), import('../overworld/pathfinding.ts')])
      : null;
    if (campaignStore.getState() !== state) throw new Error('Campaign changed during settlement');

    campaignStore.mutate((s) => {
      s.stats.duelsPlayed += 1;
      s.activeDuel = null;
      if (won) {
        s.stats.duelsWon += 1;
        s.stats.enemiesDefeated += 1;
        goldDelta = ctx.goldReward;
        s.gold += goldDelta;
        s.stats.goldEarned += goldDelta;
        if (ctx.amuletDrop) {
          s.amulets[ctx.amuletDrop] += 1;
        }
      } else if (lost) {
        s.stats.duelsLost += 1;
      }
    });

    const stakes = state.stakes !== 'freeplay' && ctx.config.rules.anteEnabled;
    const losses = stakes ? [...(outcome.cardsLost ?? [])] : [];
    const gains = stakes ? [...(outcome.cardsGained ?? [])] : [];
    // Pre-ante-zone saves only carry the original wagers in the campaign context.
    if (stakes && lost && ctx.playerAnteCard && !ctx.config.seats.player.anteCard) losses.push(ctx.playerAnteCard);
    if (stakes && won && ctx.enemyAnteCard && !ctx.config.seats.opponent.anteCard) gains.push(ctx.enemyAnteCard);
    for (const cardName of losses) {
      if (!campaignStore.removeCard(cardName, 1)) continue;
      cardsLost.push(cardName);
      if (state.stakes === 'nemesis' && lost) {
        const nemId = `nem-${Date.now().toString(36)}-${cardsLost.length}`;
        campaignStore.mutate((s) => {
          s.nemesisCards.push({
            id: nemId, cardName,
            holderEnemyId: ctx.overworldEntityId ?? ctx.enemyId,
            holderName: ctx.enemyName,
            lostOnDay: s.day,
            biome: arch.biome,
          });
          const ent = s.world?.roamers.find((r) => r.entityId === ctx.overworldEntityId);
          if (ent) ent.nemesisCardIds.push(nemId);
        });
      }
    }
    for (const name of gains) {
      campaignStore.addCard(name, 1, true);
      cardsWon.push(name);
    }

    if (won) {
      const reclaimedIds = new Set(ctx.nemesisCardIds ?? []);
      const reclaimedRecords =
        reclaimedIds.size > 0
          ? state.nemesisCards.filter((n) => reclaimedIds.has(n.id))
          : [];
      if (!ctx.enemyAnteCard && reclaimedRecords.length === 0 && ctx.cardRewardCount > 0) {
        const rng = campaignStore.stream('encounter');
        const pool = arch.deck.filter(
          (d) => !['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(d.cardName),
        );
        for (let i = 0; i < Math.min(ctx.cardRewardCount, 2); i += 1) {
          if (pool.length > 0) {
            const pick = rng.pick(pool).cardName;
            campaignStore.addCard(pick, 1, true);
            cardsWon.push(pick);
          }
        }
      }

      if (reclaimedRecords.length > 0) {
        // A roamer wagers the first stolen card itself. A lair guard
        // wagers a separate card from its deck, even if the names match.
        const lairGuard = ctx.lairSiteId || ctx.overworldEntityId?.startsWith('lair-guard-');
        let settledWager = !lairGuard && ctx.enemyAnteCard && gains.includes(ctx.enemyAnteCard) ? ctx.enemyAnteCard : null;
        for (const rec of reclaimedRecords) {
          if (rec.cardName === settledWager) {
            settledWager = null;
          } else {
            campaignStore.addCard(rec.cardName, 1, true);
            cardsWon.push(rec.cardName);
          }
          reclaimedCards.push(rec.cardName);
        }
        campaignStore.mutate((s) => {
          s.nemesisCards = s.nemesisCards.filter((n) => !reclaimedIds.has(n.id));
          s.stats.nemesisReclaimed += reclaimedRecords.length;
        });
      }

      campaignStore.mutate((s) => {
        // Pre-upgrade mid-duel saves identify lairs only by their synthetic guardian ID.
        const lairId = ctx.lairSiteId ?? ctx.overworldEntityId?.match(/^lair-guard-(.+)$/)?.[1];
        const lair = s.world?.sites.find(site => site.kind === 'lair' && site.id === lairId);
        if (lair) lair.cleared = true;
        const foe = s.world?.roamers.find(r => r.entityId === ctx.overworldEntityId);
        if (foe) {
          foe.defeated = true;
          foe.nemesisCardIds = [];
        }
        if (ctx.source === 'siege' && ctx.townId && s.world) {
          const t = s.world.towns.find((x) => x.id === ctx.townId);
          if (t && t.siegeEnemyEntityId === ctx.overworldEntityId) {
            t.underSiegeByColor = null;
            t.siegeDaysRemaining = null;
            t.siegeEnemyEntityId = null;
          }
        }
        s.activeQuests = s.activeQuests.map(q => {
          if (q.completed || (q.targetEntityId && q.targetEntityId !== ctx.overworldEntityId)) return q;
          if (q.kind === 'slay_roamer' && ctx.source === 'overworld' && foe && !foe.isSiegeArmy &&
              q.targetEnemyId === ctx.enemyId) return completeQuest(q);
          if (q.kind === 'defend_siege' && ctx.source === 'siege' && ctx.townId &&
              q.targetTownId === ctx.townId) return completeQuest(q);
          return q;
        });
        reconcileQuests(s);
      });

      if (ctx.source === 'siege' && ctx.townId) {
        campaignStore.grantManaLink(ctx.townId);
      }

      if (ctx.dungeonId && ctx.roomId) {
        const dungeon = getDungeonById(ctx.dungeonId);
        campaignStore.mutate((s) => {
          if (s.currentDungeon) {
            s.currentDungeon.carryOverLife = Math.max(1, outcome.finalLife.player);
            s.life = s.currentDungeon.carryOverLife;
            if (!s.currentDungeon.clearedRoomIds.includes(ctx.roomId!)) {
              s.currentDungeon.clearedRoomIds.push(ctx.roomId!);
            }
            if (arch.isGuildlord) {
              s.currentDungeon.bossDefeated = true;
              if (!s.defeatedBosses.includes(arch.id)) {
                s.defeatedBosses.push(arch.id);
              }
              if (!s.clearedDungeons.includes(ctx.dungeonId!)) {
                s.clearedDungeons.push(ctx.dungeonId!);
                s.stats.castlesCleared += 1;
              }
              const site = s.world?.sites.find((x) => x.dungeonId === ctx.dungeonId);
              if (site) site.cleared = true;
              const bossColor = arch.colors[0];
              if (bossColor && s.world) {
                s.townSiegeTaps[bossColor] = 0;
                for (const t of s.world.towns) {
                  if (t.tappedByColor === bossColor) t.tappedByColor = null;
                  if (t.underSiegeByColor === bossColor) {
                    const army = s.world.roamers.find(r => r.entityId === t.siegeEnemyEntityId);
                    if (army) army.defeated = true;
                    t.siegeEnemyEntityId = null;
                    t.underSiegeByColor = null;
                    t.siegeDaysRemaining = null;
                  }
                }
              }
              reconcileQuests(s);
              if (s.stats.castlesCleared >= 5 && s.world) {
                s.world.arzakonSanctumUnlocked = true;
              }
            }
          }
        });
        if (dungeon?.category === 'castle' && arch.isGuildlord) {
          this.host.audio.playVoice('victory');
        }
      }
    } else if (lost) {
      campaignStore.mutate((s) => {
        if (s.currentDungeon) {
          const site = s.world?.sites.find(x => x.id === s.currentDungeon?.siteId);
          if (site) site.expedition = s.currentDungeon;
          s.pausedOnExit = true;
          s.currentDungeon = null;
        }
        s.life = Math.max(0, Math.floor(s.life * 0.5));
        if (s.life === 0) {
          s.screen = 'gameover';
          s.gameOverReason = 'slain';
        }
        if (ctx.overworldEntityId && s.world && overworldGeo) {
          const [{ TILE_SIZE }, { moveWithCircleSlide }] = overworldGeo;
          const ent = s.world.roamers.find((r) => r.entityId === ctx.overworldEntityId);
          if (ent) {
            ent.chasing = false;
            const dx = ent.x - s.world.playerX;
            const dy = ent.y - s.world.playerY;
            const dist = Math.hypot(dx, dy);
            const pushDist = 150;
            const dirX = dist > 1 ? dx / dist : Math.cos(ent.patrolAngle || 0.7);
            const dirY = dist > 1 ? dy / dist : Math.sin(ent.patrolAngle || 0.7);
            const minX = TILE_SIZE * 2;
            const maxX = Math.max(minX, (s.world.width - 2) * TILE_SIZE);
            const minY = TILE_SIZE * 2;
            const maxY = Math.max(minY, (s.world.height - 2) * TILE_SIZE);
            const targetX = Math.min(maxX, Math.max(minX, ent.x + dirX * pushDist));
            const targetY = Math.min(maxY, Math.max(minY, ent.y + dirY * pushDist));
            if (this.cachedWorldMap) {
              const pushed = moveWithCircleSlide(
                this.cachedWorldMap,
                ent.x,
                ent.y,
                targetX - ent.x,
                targetY - ent.y,
                16,
              );
              ent.x = pushed.x;
              ent.y = pushed.y;
              if (Math.hypot(ent.x - s.world.playerX, ent.y - s.world.playerY) < 110) {
                const homeDist = Math.hypot(ent.homeX - s.world.playerX, ent.homeY - s.world.playerY);
                if (homeDist >= 110) {
                  ent.x = ent.homeX;
                  ent.y = ent.homeY;
                }
              }
            } else {
              ent.x = targetX;
              ent.y = targetY;
            }
            ent.patrolAngle = Math.atan2(dirY, dirX);
          }
        }
      });
    }

    return {
      goldDelta,
      campaignLife: lost ? { before: lifeBefore, after: campaignStore.requireState().life } : undefined,
      cardsWon,
      cardsLost,
      amuletWon: won ? ctx.amuletDrop ?? undefined : undefined,
      nemesisReclaimed: reclaimedCards.at(-1),
      reclaimedCards,
    };
  }

  private async afterDuelCompleted(
    ctx: ActiveDuelContext,
    outcome: DuelOutcome,
  ): Promise<void> {
    if (ctx.source === 'quick') {
      await this.returnToTitle();
      return;
    }

    const state = campaignStore.requireState();
    if (state.activeDuel) {
      campaignStore.mutate((s) => {
        s.activeDuel = null;
      });
      await campaignStore.commitSave();
    }
    if (ctx.isArzakon || state.screen === 'victory') {
      await this.showVictory();
      return;
    }

    if (outcome.winner === 'opponent' && state.life <= 0) {
      await this.showGameOver('slain');
      return;
    }

    if (ctx.dungeonId && state.currentDungeon) {
      await this.showDungeon(ctx.dungeonId);
      return;
    }

    await this.showOverworld();
  }

  // -------------------------------------------------------------------------
  // Endgame Screens (Victory / Game Over)
  // -------------------------------------------------------------------------

  private async showVictory(): Promise<void> {
    await this.runGuardedRoute(
      () => import('../screens/endgame-screen.ts'),
      ({ computeCanonicalBanishmentSummary, mountVictoryScreen }) => {
        this.unmountCurrent();
        const state = campaignStore.requireState();
        const summary = computeCanonicalBanishmentSummary(state);
        this.host.audio.playMusic('overworld');
        this.host.audio.playVoice('victory');

        this.activeView = mountVictoryScreen({
          container: this.host.root,
          state,
          summary,
          audio: this.host.audio,
          onExportSave: () => campaignStore.exportCurrentSave(),
          onReturnToTitle: () => {
            void this.returnToTitle();
          },
          onStartNewCampaign: () => {
            void this.returnToTitle();
          },
        });
      },
      () => {
        void this.showVictory();
      },
      'Victory screen',
    );
  }

  private async showGameOver(reason: GameOverReason): Promise<void> {
    await this.runGuardedRoute(
      () => import('../screens/endgame-screen.ts'),
      ({ mountGameOverScreen }) => {
        this.unmountCurrent();
        const state = campaignStore.requireState();
        this.host.audio.playMusic(null);
        this.host.audio.playSfx('defeatSting');

        this.activeView = mountGameOverScreen({
          container: this.host.root,
          state,
          reason,
          audio: this.host.audio,
          hasAutosave: true,
          onLoadAutosave: async () => {
            const reloaded = await loadCampaignById(state.id);
            if (reloaded) {
              reloaded.life = Math.max(4, Math.floor(campaignStore.getMaxLife(reloaded) * 0.5));
              reloaded.food = Math.max(10, reloaded.food);
              reloaded.gameOverReason = null;
              reloaded.screen = 'overworld';
              campaignStore.loadCampaign(reloaded);
              await campaignStore.commitSave();
              await this.showOverworld();
            }
          },
          onStartNewCampaign: () => {
            void this.returnToTitle();
          },
          onReturnToTitle: () => {
            void this.returnToTitle();
          },
        });
      },
      () => {
        void this.showGameOver(reason);
      },
      'Game Over screen',
    );
  }

  // -------------------------------------------------------------------------
  // Pause / Save / Audio / Card View Modal (Overworld Game Menu)
  // -------------------------------------------------------------------------

  private closePauseModal(): void {
    if (this.pauseToggleHandle) {
      this.pauseToggleHandle.dispose();
      this.pauseToggleHandle = null;
    }
    if (this.pauseModalEl) {
      this.host.root.inert = false;
      this.pauseModalEl.remove();
      this.pauseModalEl = null;
    }
  }

  private openPauseModal(): void {
    if (this.pauseModalEl) {
      this.closePauseModal();
      return;
    }
    const state = campaignStore.getState();
    const overlay = document.createElement('div');
    overlay.className = 'shandalar-pause-backdrop';

    overlay.innerHTML = `
      <div class="stone-frame shandalar-pause-dialog" role="dialog" aria-label="Game Menu">
        <div class="sh-menu-heading shandalar-pause-title">
          <h2>Game Menu</h2>
          ${gameVersionLabel}
        </div>
        ${
          state
            ? `<p class="stone-inset shandalar-pause-meta">
                ${state.wizardName} — Day <span class="tabular-nums">${Math.max(1, Math.floor(state.day))}</span> |
                Castles <span class="tabular-nums">${state.stats.castlesCleared}/5</span>
              </p>`
            : ''
        }
        <div class="shandalar-pause-settings" data-pause-card-view></div>
        <div class="shandalar-pause-actions">
          <button class="ornate-btn ornate-btn--primary" data-pause="resume" type="button">Resume Game</button>
          <label class="ornate-btn sh-game-speed">Game Speed
            <select data-travel-speed>
              ${[0.5, 1, 2, 3].map(speed => `<option value="${speed}" ${speed === state?.speedMultiplier ? 'selected' : ''}>${speed}×${speed === 0.5 ? ' Slow' : speed === 1 ? ' Standard' : ''}</option>`).join('')}
            </select>
          </label>
          <button class="ornate-btn" data-pause="save" type="button">Save Game</button>
          <button class="ornate-btn" data-pause="export" type="button">Export Save File</button>
          <button class="ornate-btn" data-pause="mute" type="button">
            ${this.host.audio.isMuted() ? 'Unmute all audio' : 'Mute all audio'}
          </button>
          <button class="ornate-btn ornate-btn--danger" data-pause="title" type="button">Main Menu</button>
        </div>
        <div data-pause-status class="shandalar-pause-status"></div>
      </div>
    `;

    const cardViewHost = overlay.querySelector<HTMLElement>('[data-pause-card-view]');
    if (cardViewHost) {
      this.pauseToggleHandle = createCardViewToggleControl({ compact: true });
      cardViewHost.append(this.pauseToggleHandle.element, createMusicControl(this.host.audio));
    }

    const speed = overlay.querySelector<HTMLSelectElement>('[data-travel-speed]')!;
    speed.addEventListener('change', () => {
      const value = Number(speed.value);
      if (state && (value === 0.5 || value === 1 || value === 2 || value === 3)) {
        state.speedMultiplier = value;
        void campaignStore.commitSave();
      }
    });
    const statusEl = overlay.querySelector<HTMLElement>('[data-pause-status]');
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        this.closePauseModal();
        return;
      }
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pause]');
      if (!btn) return;
      const action = btn.dataset.pause;
      if (action === 'resume') {
        this.closePauseModal();
      } else if (action === 'save') {
        void campaignStore.commitSave().then(() => {
          if (statusEl) statusEl.textContent = 'Game saved.';
        });
      } else if (action === 'export' && state) {
        const json = campaignStore.exportCurrentSave();
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `shandalar-${state.wizardName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-day-${Math.max(1, Math.floor(state.day))}.json`;
        a.click();
        URL.revokeObjectURL(url);
        if (statusEl) statusEl.textContent = 'Save file exported.';
      } else if (action === 'mute') {
        const nextMuted = !this.host.audio.isMuted();
        this.host.audio.setMuted(nextMuted);
        btn.textContent = nextMuted ? 'Unmute all audio' : 'Mute all audio';
        cardViewHost?.querySelector('.sh-music-volume')?.replaceWith(createMusicControl(this.host.audio));
      } else if (action === 'title') {
        void campaignStore.commitSave().then(() => this.returnToTitle());
      }
    });

    this.host.root.inert = true;
    document.body.appendChild(overlay);
    this.pauseModalEl = overlay;
  }

  private async returnToTitle(): Promise<void> {
    this.unmountCurrent();
    await this.host.onReturnToTitle();
  }
}

export type { SessionPack0Data };
