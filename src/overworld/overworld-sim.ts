/**
 * Real-time 60 FPS Overworld Simulation Engine.
 * Drives smooth analog/click movement, biome speed modifiers, food & calendar day ticks,
 * roaming/chasing enemy AI, Spell of Dominion siege armies, World Magic active casts,
 * shrine/lair interactions, and encounter triggering.
 */

import type { ManaColor } from '../contracts/duel-port.ts';
import type {
  CampaignState,
  GameOverReason,
  OverworldEnemyEntity,
  TownState,
  WorldSiteState,
} from '../contracts/campaign.ts';
import type {
  AudioManagerPort,
  EnemyArchetype,
  WorldMagicId,
} from '../contracts/content.ts';
import { reconcileQuests } from '../state/quests.ts';
import { advanceTravel } from '../state/travel-time.ts';
import { DIFFICULTY_CONFIGS } from '../contracts/content.ts';
import { ALL_ENEMIES, getArzakonForDifficulty } from '../content/enemies.ts';
import {
  BASE_FOOD_PER_DAY,
  BASE_WALK_SPEED_PX,
  SECONDS_PER_DAY_1X,
  SUSTENANCE_FOREST_GAIN_PER_DAY,
  findNearestWalkableTile,
  findSmoothPath,
  getTileSpeedMultiplier,
  moveWithCircleSlide,
  type ComputedPath,
  type EnemyThreatHint,
  type TravelModifiers,
  type Vec2,
} from './pathfinding.ts';
import {
  TILE_SIZE,
  createSeededRng,
  type TerrainType,
  type WorldMapData,
} from './worldgen.ts';

export interface OverworldEncounter {
  entity: OverworldEnemyEntity;
  archetype: EnemyArchetype;
  isSiege: boolean;
  siegeTown?: TownState;
  isLair?: boolean;
  lairSite?: WorldSiteState;
  isArzakon?: boolean;
  nemesisCards: string[];
  playerAnteCard: string | null;
  enemyAnteCard: string | null;
}

export interface OverworldVfxEvent {
  kind: 'teleport' | 'thunder' | 'shrine' | 'siege_start' | 'siege_fallen' | 'sanctum_awake' | 'quickening';
  x: number;
  y: number;
  targetX?: number;
  targetY?: number;
  color?: ManaColor;
  message?: string;
}

export interface OverworldSimCallbacks {
  onPauseChange?: (paused: boolean) => void;
  onEnterTown: (townId: string) => void;
  onEnterDungeon: (siteId: string) => void;
  onEncounter: (encounter: OverworldEncounter) => void;
  onGameOver: (reason: GameOverReason) => void;
  onOpenDeckbuilder: () => void;
  onStateMutated?: () => void;
  onToast?: (message: string, tone?: 'info' | 'warn' | 'danger' | 'gold') => void;
  onVfx?: (event: OverworldVfxEvent) => void;
}

export const FALLBACK_ENEMY_CATALOG: EnemyArchetype[] = [
  {
    id: 'swamp-witch',
    name: 'Witch',
    title: 'Swamp Hexer',
    portraitKey: 'enemy-witch',
    colors: ['B'],
    biome: 'swamp',
    tier: 1,
    life: 8,
    speed: 0.85,
    bribeGold: 40,
    bribeAmulet: 'B',
    goldReward: 55,
    cardRewardCount: 1,
    amuletDrop: 'B',
    aiPreset: 'reckless',
    deck: [{ cardName: 'Swamp', count: 16 }, { cardName: 'Drudge Skeletons', count: 8 }, { cardName: 'Scathe Zombies', count: 8 }, { cardName: 'Unholy Strength', count: 8 }],
    flavorQuote: 'The bog claims every traveler who strays off the cobbles.',
  },
  {
    id: 'goblin-raider',
    name: 'Goblin Raider',
    title: 'Crag Pillager',
    portraitKey: 'enemy-goblin-raider',
    colors: ['R'],
    biome: 'mountain',
    tier: 1,
    life: 8,
    speed: 1.05,
    bribeGold: 35,
    bribeAmulet: 'R',
    goldReward: 50,
    cardRewardCount: 1,
    amuletDrop: 'R',
    aiPreset: 'reckless',
    deck: [{ cardName: 'Mountain', count: 16 }, { cardName: 'Mons\'s Goblin Raiders', count: 8 }, { cardName: 'Gray Ogre', count: 8 }, { cardName: 'Lightning Bolt', count: 8 }],
    flavorQuote: 'Shiny coin or blazing cards — hand over both!',
  },
  {
    id: 'white-knight',
    name: 'White Knight',
    title: 'Zealot of the Sun',
    portraitKey: 'enemy-white-knight',
    colors: ['W'],
    biome: 'plains',
    tier: 2,
    life: 12,
    speed: 0.95,
    bribeGold: 65,
    bribeAmulet: 'W',
    goldReward: 80,
    cardRewardCount: 1,
    amuletDrop: 'W',
    aiPreset: 'midrange',
    deck: [{ cardName: 'Plains', count: 16 }, { cardName: 'White Knight', count: 8 }, { cardName: 'Savannah Lions', count: 8 }, { cardName: 'Swords to Plowshares', count: 8 }],
    flavorQuote: 'Prove your mettle in honorable combat, wanderer.',
  },
  {
    id: 'illusionist',
    name: 'Illusionist',
    title: 'Mirage Weaver',
    portraitKey: 'enemy-illusionist',
    colors: ['U'],
    biome: 'coast',
    tier: 2,
    life: 11,
    speed: 0.92,
    bribeGold: 60,
    bribeAmulet: 'U',
    goldReward: 75,
    cardRewardCount: 1,
    amuletDrop: 'U',
    aiPreset: 'control',
    deck: [{ cardName: 'Island', count: 16 }, { cardName: 'Phantom Monster', count: 8 }, { cardName: 'Unsummon', count: 8 }, { cardName: 'Counterspell', count: 8 }],
    flavorQuote: 'Which horizon is real? Let us duel and see.',
  },
  {
    id: 'elvish-archer',
    name: 'Elvish Archer',
    title: 'Wildwood Ranger',
    portraitKey: 'enemy-elvish-archer',
    colors: ['G'],
    biome: 'forest',
    tier: 2,
    life: 11,
    speed: 1.0,
    bribeGold: 55,
    bribeAmulet: 'G',
    goldReward: 75,
    cardRewardCount: 1,
    amuletDrop: 'G',
    aiPreset: 'midrange',
    deck: [{ cardName: 'Forest', count: 16 }, { cardName: 'Llanowar Elves', count: 8 }, { cardName: 'Grizzly Bears', count: 8 }, { cardName: 'Giant Growth', count: 8 }],
    flavorQuote: 'Trespassers pay the forest tribute in mana or blood.',
  },
];

const ARZAKON_FALLBACK: EnemyArchetype = {
  id: 'boss-arzakon',
  name: 'Arzakon',
  title: 'Planeswalker of Dominion',
  portraitKey: 'boss-arzakon',
  colors: ['W', 'U', 'B', 'R', 'G'],
  biome: 'mountain',
  tier: 5,
  isBoss: true,
  isArzakon: true,
  voiceId: 'arzakon',
  arenaKey: 'arena-arzakon',
  life: 200,
  speed: 0,
  bribeGold: 999999,
  bribeAmulet: null,
  goldReward: 5000,
  cardRewardCount: 3,
  amuletDrop: null,
  aiPreset: 'guildlord',
  startingPermanent: 'Celestial Prism',
  deck: [],
  flavorQuote: 'Five castles fallen, yet the Great Barrier still shatters before me!',
};

export class OverworldSimulation {
  readonly map: WorldMapData;
  readonly state: CampaignState;
  readonly callbacks: OverworldSimCallbacks;
  private enemiesById = new Map<string, EnemyArchetype>();
  readonly activeSites = new Map<string, WorldSiteState>();
  private enemyList: EnemyArchetype[] = [];
  private audio?: AudioManagerPort;
  private rng: () => number;

  // Live movement & camera velocity telemetry
  vx = 0;
  vy = 0;
  facingX = 0;
  facingY = 1;
  isMoving = false;
  paused = false;

  // Input state
  private keysDown = new Set<string>();
  private touchAnalog: Vec2 = { x: 0, y: 0 };

  // Active & preview paths
  activePath: ComputedPath | null = null;
  activeWaypointIdx = 1;
  hoverPreviewPath: ComputedPath | null = null;
  pendingLandmarkId: string | null = null;

  // Simulation clocks & grace periods
  private dayFraction = 0;
  private nextSiegeDay = 11;
  private footstepAccum = 0;
  private saveSyncAccum = 0;
  private enterCooldownSec = 0;
  private encounterGraceSec = 2.0;
  private gateStart: { x: number; y: number; nearby: Set<string>; remaining: number } | null = null;
  private lastExitedLandmarkId: string | null = null;
  private lastEncounterEntityId: string | null = null;
  private chasedNotifiedIds = new Set<string>();

  constructor(
    map: WorldMapData,
    state: CampaignState,
    callbacks: OverworldSimCallbacks,
    options?: {
      enemies?: readonly EnemyArchetype[];
      audio?: AudioManagerPort;
      encounterRng?: () => number;
    },
  ) {
    this.map = map;
    this.state = state;
    this.callbacks = callbacks;
    if (state.pausedOnExit) this.pauseOnExit();
    this.audio = options?.audio;
    this.rng = options?.encounterRng ?? createSeededRng((state.seed ^ 0xa5a51234) + state.day * 97);

    const catalog = options?.enemies && options.enemies.length > 0
      ? [...options.enemies]
      : [...ALL_ENEMIES];
    this.enemyList = catalog;
    for (const e of catalog) {
      this.enemiesById.set(e.id, e);
    }

    // The map remounts after each duel. Retain spent lairs in the save only.
    for (const site of state.world?.sites ?? []) {
      if (site.kind === 'lair' && (site.cleared || state.clearedDungeons.includes(site.dungeonId))) continue;
      this.activeSites.set(site.id, site);
    }
    reconcileQuests(state);
    this.prepareBounties();
    this.dayFraction = state.day - Math.floor(state.day);
    this.nextSiegeDay = Math.floor(state.day) + this.computeNextSiegeInterval();
    this.syncSanctumUnlock();

    // If mounting directly on top of a town/site (e.g., returning from a Town or Dungeon screen),
    // guard passive walk-over against an instant re-entry loop while still allowing explicit taps!
    const world = state.world;
    if (world) {
      for (const town of world.towns) {
        if (Math.hypot(world.playerX - town.x, world.playerY - town.y) <= 70) {
          this.lastExitedLandmarkId = town.id;
          this.enterCooldownSec = 0.8;
          break;
        }
      }
      if (!this.lastExitedLandmarkId) {
        for (const site of this.activeSites.values()) {
          if (Math.hypot(world.playerX - site.x, world.playerY - site.y) <= 70) {
            this.lastExitedLandmarkId = site.id;
            this.enterCooldownSec = 0.8;
            break;
          }
        }
      }
    }
  }

  private prepareBounties(): void {
    const world = this.state.world;
    if (!world) return;
    const reserved = new Set(this.state.activeQuests.map(q => q.targetEntityId));
    this.state.activeQuests = this.state.activeQuests.map(q => {
      if (q.completed || q.kind !== 'slay_roamer' || !q.targetEnemyId) return q;
      const town = world.towns.find(t => t.id === q.originTownId);
      if (!town) return q;
      const reachable = (goal: Vec2) => {
        const path = findSmoothPath(this.map, town, goal, this.getTravelModifiers());
        return path && !path.clampedToShore;
      };
      const candidates = world.roamers.filter(r =>
        !r.isSiegeArmy && r.archetypeId === q.targetEnemyId
      );
      const assigned = candidates.find(r => r.entityId === q.targetEntityId);
      if (assigned && (assigned.respawnDay || (!assigned.defeated && reachable(assigned)))) return q;
      const nearby = candidates.find(r =>
        !r.defeated && !reserved.has(r.entityId) && Math.hypot(r.x - town.x, r.y - town.y) < 400 && reachable(r)
      );
      if (nearby) {
        reserved.add(nearby.entityId);
        return { ...q, targetEntityId: nearby.entityId };
      }

      // A catalogue name alone never guaranteed a living opponent in older campaigns.
      const posts: Vec2[] = [];
      const fallback: Vec2[] = [];
      for (let dx = -5; dx <= 5; dx++) {
        for (let dy = -5; dy <= 5; dy++) {
          const x = town.x + dx * TILE_SIZE;
          const y = town.y + dy * TILE_SIZE;
          if (Math.hypot(dx, dy) < 3 || Math.hypot(dx, dy) > 5) continue;
          const tileX = Math.floor(x / TILE_SIZE);
          const tileY = Math.floor(y / TILE_SIZE);
          if (tileX < 0 || tileY < 0 || tileX >= this.map.width || tileY >= this.map.height) continue;
          if (!this.map.walkable[tileY * this.map.width + tileX]) continue;
          fallback.push({ x, y });
          if (this.map.landmarks.some(l => Math.hypot(l.worldX - x, l.worldY - y) < 140)) continue;
          if (world.roamers.some(r => !r.defeated && Math.hypot(r.x - x, r.y - y) < 95)) continue;
          posts.push({ x, y });
        }
      }
      posts.sort((a, b) => Math.hypot(a.x - town.x, a.y - town.y) - Math.hypot(b.x - town.x, b.y - town.y));
      const post = posts.find(reachable) ?? fallback.find(reachable);
      if (!post) return q;
      const entityId = `bounty-${q.id}`;
      const foe: OverworldEnemyEntity = {
        entityId, archetypeId: q.targetEnemyId, ...post, homeX: post.x, homeY: post.y,
        patrolAngle: 0, chasing: false, isSiegeArmy: false, defeated: false, nemesisCardIds: [],
      };
      const existing = world.roamers.find(r => r.entityId === entityId);
      if (existing) Object.assign(existing, foe, { nemesisCardIds: existing.nemesisCardIds });
      else world.roamers.push(foe);
      reserved.add(entityId);
      return { ...q, targetEntityId: entityId };
    });
  }

  /** Number of tapped towns by a single wizard that triggers Spell of Dominion Game Over. */
  getDominionThreshold(): number {
    return this.hasWorldMagic('ring_of_the_guardian') ? 5 : 3;
  }

  hasWorldMagic(id: WorldMagicId): boolean {
    return this.state.worldMagics.includes(id);
  }

  getTravelModifiers(): TravelModifiers {
    const world = this.state.world;
    const quickeningActive = (world?.quickeningDaysRemaining ?? 0) > 0;
    return {
      hasSwampwalk: this.hasWorldMagic('amulet_of_swampwalk'),
      hasDwarvenPick: this.hasWorldMagic('dwarven_pick'),
      hasFruitOfSustenance: this.hasWorldMagic('fruit_of_sustenance'),
      quickeningMultiplier: quickeningActive ? 1.75 : 1.0,
    };
  }

  getEnemyArchetype(archetypeId: string): EnemyArchetype {
    const found = this.enemiesById.get(archetypeId);
    if (found) return found;
    // Match by suffix/partial or fallback cleanly
    for (const e of this.enemyList) {
      if (e.id.includes(archetypeId) || archetypeId.includes(e.id)) return e;
    }
    return this.enemyList[0] ?? FALLBACK_ENEMY_CATALOG[0]!;
  }

  getEnemyThreats(): EnemyThreatHint[] {
    const world = this.state.world;
    if (!world) return [];
    const threats: EnemyThreatHint[] = [];
    for (const r of world.roamers) {
      if (r.defeated) continue;
      threats.push({
        id: r.entityId,
        x: r.x,
        y: r.y,
        aggroRadius: r.isSiegeArmy ? 175 : 155,
      });
    }
    return threats;
  }

  isKeyDown(code: string): boolean {
    return this.keysDown.has(code.toLowerCase());
  }

  setKeyState(code: string, down: boolean): void {
    const k = code.toLowerCase();
    if (down) {
      if (this.paused) this.setPaused(false);
      this.cancelWalkPath();
      this.keysDown.add(k);
    } else {
      this.keysDown.delete(k);
    }
  }

  clearInputs(): void {
    this.keysDown.clear();
    this.touchAnalog = { x: 0, y: 0 };
  }

  setTouchAnalog(dx: number, dy: number): void {
    const mag = Math.hypot(dx, dy);
    if (mag < 0.08) {
      this.touchAnalog = { x: 0, y: 0 };
    } else if (mag > 1) {
      this.touchAnalog = { x: dx / mag, y: dy / mag };
    } else {
      this.touchAnalog = { x: dx, y: dy };
    }
  }

  pauseOnExit(): void {
    this.setPaused(true);
    this.cancelWalkPath();
    this.state.pausedOnExit = true;
    this.gateStart = null;
  }

  private atGate(enemy: OverworldEnemyEntity): boolean {
    const world = this.state.world;
    return !!world && !enemy.defeated &&
      Math.hypot(world.playerX - enemy.x, world.playerY - enemy.y) <= 2 * TILE_SIZE;
  }

  private beginHeadStart(): void {
    // Only enemies already at the exit wait. Riding past other enemies,
    // pausing again or changing speed cannot extend this head start.
    const world = this.state.world;
    if (!world) return;
    const { playerX: x, playerY: y } = world;
    const nearby = new Set(world.roamers
      .filter(r => this.atGate(r))
      .map(r => r.entityId));
    this.gateStart = nearby.size ? { x, y, nearby, remaining: 1.5 } : null;
  }

  get waitingEnemyNearby(): boolean {
    return this.state.pausedOnExit
      ? !!this.state.world?.roamers.some(r => this.atGate(r))
      : this.gateStart !== null;
  }

  setPaused(paused: boolean): void {
    if (paused || this.paused) this.callbacks.onPauseChange?.(paused);
    this.paused = paused;
    if (!paused && this.state.pausedOnExit) {
      this.beginHeadStart();
      delete this.state.pausedOnExit;
    }
    if (paused) {
      this.clearInputs();
      this.vx = 0;
      this.vy = 0;
      this.isMoving = false;
    }
  }

  togglePause(): boolean {
    this.setPaused(!this.paused);
    return this.paused;
  }

  setSpeedMultiplier(speed: CampaignState['speedMultiplier']): void {
    this.state.speedMultiplier = speed;
    this.callbacks.onStateMutated?.();
  }

  cycleSpeed(): CampaignState['speedMultiplier'] {
    const speed = this.state.speedMultiplier;
    const next = speed === 1 ? 2 : speed === 2 ? 3 : speed === 3 ? 0.5 : 1;
    this.setSpeedMultiplier(next);
    return next;
  }

  /** Compute live path preview when hovering on map (without walking yet). */
  computeHoverPreview(worldX: number, worldY: number): ComputedPath | null {
    const world = this.state.world;
    if (!world) return null;
    const dist = Math.hypot(worldX - world.playerX, worldY - world.playerY);
    if (dist < 18) {
      this.hoverPreviewPath = null;
      return null;
    }
    this.hoverPreviewPath = findSmoothPath(
      this.map,
      { x: world.playerX, y: world.playerY },
      { x: worldX, y: worldY },
      this.getTravelModifiers(),
      this.getEnemyThreats(),
    );
    return this.hoverPreviewPath;
  }

  clearHoverPreview(): void {
    this.hoverPreviewPath = null;
  }

  bountyTarget(id: string): OverworldEnemyEntity | undefined {
    if (!this.state.activeQuests.some(q => q.kind === 'slay_roamer' && !q.completed && q.targetEntityId === id)) return;
    return this.state.world?.roamers.find(r => !r.defeated && r.entityId === id);
  }

  /** Lookup coordinates & generous walk-in entry radius for any landmark ID. */
  getLandmarkEntryInfo(landmarkId: string): { x: number; y: number; radius: number } | null {
    const world = this.state.world;
    if (!world) return null;
    if (landmarkId === 'sanctum-arzakon' && world.arzakonSanctumUnlocked) {
      return { x: world.arzakonSanctumPos.x, y: world.arzakonSanctumPos.y, radius: 64 };
    }
    const bounty = this.bountyTarget(landmarkId);
    if (bounty) return { x: bounty.x, y: bounty.y, radius: 32 };
    const town = world.towns.find((t) => t.id === landmarkId);
    if (town) {
      return { x: town.x, y: town.y, radius: town.kind === 'city' ? 64 : 56 };
    }
    const site = this.activeSites.get(landmarkId);
    if (site) {
      return { x: site.x, y: site.y, radius: site.kind === 'castle' ? 64 : 56 };
    }
    return null;
  }

  /** Click/tap-to-walk command toward a world coordinate (or landmark). */
  commandWalkTo(worldX: number, worldY: number, landmarkId?: string | null): ComputedPath | null {
    const world = this.state.world;
    if (!world) return null;

    if (landmarkId) {
      const info = this.getLandmarkEntryInfo(landmarkId);
      if (!info) return null;
      const targetX = info.x;
      const targetY = info.y;
      const dist = Math.hypot(targetX - world.playerX, targetY - world.playerY);

      // Explicit tap/click on an adjacent or close-range location enters IMMEDIATELY,
      // bypassing passive exit grace so re-entering a town/dungeon always feels instant!
      if (dist <= (this.bountyTarget(landmarkId) ? info.radius : 76)) {
        this.lastExitedLandmarkId = null;
        this.enterCooldownSec = 0;
        this.tryInteractWithLandmark(landmarkId);
        return {
          waypoints: [
            { x: world.playerX, y: world.playerY },
            { x: targetX, y: targetY },
          ],
          totalDistancePx: dist,
          estimatedDays: 0,
          estimatedFoodDelta: 0,
          passesEnemyAggro: false,
          dangerSegments: [false],
          clampedToShore: false,
        };
      }

      const path = findSmoothPath(
        this.map,
        { x: world.playerX, y: world.playerY },
        { x: targetX, y: targetY },
        this.getTravelModifiers(),
        this.getEnemyThreats(),
      );
      if (!path || path.waypoints.length < 2) {
        if (dist <= 96 && !this.bountyTarget(landmarkId)) {
          this.lastExitedLandmarkId = null;
          this.enterCooldownSec = 0;
          this.tryInteractWithLandmark(landmarkId);
          return {
            waypoints: [
              { x: world.playerX, y: world.playerY },
              { x: targetX, y: targetY },
            ],
            totalDistancePx: dist,
            estimatedDays: 0,
            estimatedFoodDelta: 0,
            passesEnemyAggro: false,
            dangerSegments: [false],
            clampedToShore: false,
          };
        }
        return null;
      }

      // Preserve exit grace for any OTHER landmark we just left so tapping a distant town
      // never immediately re-opens the town we are standing next to!
      if (this.lastExitedLandmarkId === landmarkId) {
        this.lastExitedLandmarkId = null;
        this.enterCooldownSec = 0;
      }
      this.activePath = path;
      this.activeWaypointIdx = 1;
      this.pendingLandmarkId = landmarkId;
      if (this.paused) {
        this.setPaused(false);
      }
      return path;
    }

    const path = findSmoothPath(
      this.map,
      { x: world.playerX, y: world.playerY },
      { x: worldX, y: worldY },
      this.getTravelModifiers(),
      this.getEnemyThreats(),
    );
    if (!path || path.waypoints.length < 2) return null;

    this.activePath = path;
    this.activeWaypointIdx = 1;
    this.pendingLandmarkId = null;
    if (this.paused) {
      this.setPaused(false);
    }
    return path;
  }

  cancelWalkPath(): void {
    this.activePath = null;
    this.pendingLandmarkId = null;
  }

  /** Grant brief grace after returning from a town, dungeon, or fled encounter. */
  grantReturnGrace(exitedTownId?: string | null, fledEntityId?: string | null): void {
    this.enterCooldownSec = 1.0;
    this.encounterGraceSec = 2.4;
    this.lastExitedLandmarkId = exitedTownId ?? null;
    this.lastEncounterEntityId = fledEntityId ?? null;
    this.cancelWalkPath();
    this.clearInputs();
  }

  /** Push a bribed/fled enemy away slightly so it doesn't immediately re-collide. */
  disengageEnemy(entityId: string, banish = false): void {
    const world = this.state.world;
    if (!world) return;
    const ent = world.roamers.find((r) => r.entityId === entityId);
    if (!ent) {
      this.grantReturnGrace(null, entityId);
      return;
    }
    if (banish) {
      ent.defeated = true;
      ent.chasing = false;
      ent.respawnDay = Math.floor(this.state.day) + 6;
      if (ent.isSiegeArmy && ent.targetTownId) {
        const town = world.towns.find((t) => t.id === ent.targetTownId);
        if (town && town.siegeEnemyEntityId === ent.entityId) {
          town.underSiegeByColor = null;
          town.siegeDaysRemaining = null;
          town.siegeEnemyEntityId = null;
          reconcileQuests(this.state);
        }
      }
      return;
    }
    ent.chasing = false;
    const dx = ent.x - world.playerX;
    const dy = ent.y - world.playerY;
    const dist = Math.hypot(dx, dy) || 1;
    const pushed = moveWithCircleSlide(
      this.map,
      ent.x,
      ent.y,
      (dx / dist) * 110,
      (dy / dist) * 110,
      16,
    );
    ent.x = pushed.x;
    ent.y = pushed.y;
    this.grantReturnGrace(null, entityId);
  }

  /**
   * Cast one of the 5 Active World Magic spells (risking 1 matching Amulet).
   * Returns `{ ok, message }` for HUD feedback.
   */
  castWorldMagic(
    spellId: WorldMagicId,
    target?: { worldX?: number; worldY?: number; townId?: string; entityId?: string },
  ): { ok: boolean; message: string } {
    const world = this.state.world;
    if (!world) return { ok: false, message: 'World not initialized.' };

    if (!this.hasWorldMagic(spellId)) {
      return { ok: false, message: 'You have not learned this World Magic spell yet.' };
    }

    switch (spellId) {
      case 'conjurers_will': {
        if (this.state.amulets.B < 1) {
          return { ok: false, message: 'Requires 1 Black Amulet to cast Conjurer\'s Will.' };
        }
        this.state.amulets.B -= 1;
        this.audio?.playSfx('spellBlack');
        this.callbacks.onStateMutated?.();
        this.callbacks.onOpenDeckbuilder();
        return { ok: true, message: 'Conjurer\'s Will opens your spellbook outdoors!' };
      }

      case 'quickening': {
        if (this.state.amulets.G < 1) {
          return { ok: false, message: 'Requires 1 Green Amulet to cast Quickening.' };
        }
        this.state.amulets.G -= 1;
        world.quickeningDaysRemaining = Math.max(world.quickeningDaysRemaining, 0) + 6;
        this.audio?.playSfx('spellGreen');
        this.callbacks.onVfx?.({
          kind: 'quickening',
          x: world.playerX,
          y: world.playerY,
          color: 'G',
          message: 'Quickening! Movement speed surged for 6 days.',
        });
        this.callbacks.onToast?.('Quickening active — swift stride for 6 days!', 'gold');
        this.callbacks.onStateMutated?.();
        return { ok: true, message: 'Quickening active for 6 days!' };
      }

      case 'staff_of_thunder': {
        if (this.state.amulets.R < 1) {
          return { ok: false, message: 'Requires 1 Red Amulet to unleash Staff of Thunder.' };
        }
        const living = world.roamers.filter((r) => !r.defeated);
        if (living.length === 0) {
          return { ok: false, message: 'No wandering creatures on the continent to strike.' };
        }
        let chosen: OverworldEnemyEntity | undefined;
        if (target?.entityId) {
          chosen = living.find((r) => r.entityId === target.entityId);
        }
        if (!chosen) {
          let bestD = Infinity;
          for (const r of living) {
            const d = Math.hypot(r.x - world.playerX, r.y - world.playerY);
            if (d < bestD) {
              bestD = d;
              chosen = r;
            }
          }
        }
        if (!chosen) return { ok: false, message: 'No valid target found.' };

        this.state.amulets.R -= 1;
        const arch = this.getEnemyArchetype(chosen.archetypeId);
        const tx = chosen.x;
        const ty = chosen.y;
        this.disengageEnemy(chosen.entityId, true);
        this.audio?.playSfx('spellRed');
        this.callbacks.onVfx?.({
          kind: 'thunder',
          x: world.playerX,
          y: world.playerY,
          targetX: tx,
          targetY: ty,
          color: 'R',
          message: `${arch.name} banished by Staff of Thunder!`,
        });
        this.callbacks.onToast?.(`Staff of Thunder obliterated ${arch.name}!`, 'gold');
        this.callbacks.onStateMutated?.();
        return { ok: true, message: `Banished ${arch.name}!` };
      }

      case 'sword_of_resistance': {
        if (this.state.amulets.W < 1) {
          return { ok: false, message: 'Requires 1 White Amulet to cast Sword of Resistance.' };
        }
        const besiegedTowns = world.towns.filter((t) => t.underSiegeByColor !== null);
        if (besiegedTowns.length === 0) {
          return { ok: false, message: 'No town is currently under siege.' };
        }
        const town =
          (target?.townId ? besiegedTowns.find((t) => t.id === target.townId) : null) ??
          besiegedTowns[0]!;

        this.state.amulets.W -= 1;
        const fromX = world.playerX;
        const fromY = world.playerY;

        // Teleport right next to the siege army or town gate
        const siegeArmy = town.siegeEnemyEntityId
          ? world.roamers.find((r) => r.entityId === town.siegeEnemyEntityId && !r.defeated)
          : null;
        const destX = siegeArmy ? siegeArmy.x : town.x;
        const destY = siegeArmy ? siegeArmy.y + 42 : town.y + 46;
        const safeTile = findNearestWalkableTile(
          this.map,
          Math.floor(destX / TILE_SIZE),
          Math.floor(destY / TILE_SIZE),
          8,
        );
        if (safeTile) {
          world.playerX = (safeTile.x + 0.5) * TILE_SIZE;
          world.playerY = (safeTile.y + 0.5) * TILE_SIZE;
        } else {
          world.playerX = town.x;
          world.playerY = town.y;
        }
        this.cancelWalkPath();
        this.enterCooldownSec = 1.4;
        this.audio?.playSfx('teleport');
        this.callbacks.onVfx?.({
          kind: 'teleport',
          x: fromX,
          y: fromY,
          targetX: world.playerX,
          targetY: world.playerY,
          color: 'W',
        });
        this.callbacks.onToast?.(`Teleported to defend ${town.name}!`, 'gold');
        this.callbacks.onStateMutated?.();
        return { ok: true, message: `Teleported to ${town.name}!` };
      }

      case 'leap_of_fate': {
        if (this.state.amulets.U < 1) {
          return { ok: false, message: 'Requires 1 Blue Amulet to cast Leap of Fate.' };
        }
        if (target?.worldX === undefined || target?.worldY === undefined) {
          return { ok: false, message: 'Select a destination on the continent.' };
        }
        const tx = Math.floor(target.worldX / TILE_SIZE);
        const ty = Math.floor(target.worldY / TILE_SIZE);
        const safeTile = findNearestWalkableTile(this.map, tx, ty, 12);
        if (!safeTile) {
          return { ok: false, message: 'Cannot teleport into deep ocean.' };
        }
        this.state.amulets.U -= 1;
        const fromX = world.playerX;
        const fromY = world.playerY;
        world.playerX = (safeTile.x + 0.5) * TILE_SIZE;
        world.playerY = (safeTile.y + 0.5) * TILE_SIZE;
        this.cancelWalkPath();
        this.enterCooldownSec = 1.0;
        this.encounterGraceSec = 1.5;
        this.audio?.playSfx('teleport');
        this.callbacks.onVfx?.({
          kind: 'teleport',
          x: fromX,
          y: fromY,
          targetX: world.playerX,
          targetY: world.playerY,
          color: 'U',
        });
        this.callbacks.onToast?.('Leap of Fate carried you across Shandalar!', 'gold');
        this.callbacks.onStateMutated?.();
        return { ok: true, message: 'Teleported across Shandalar!' };
      }

      default:
        return { ok: false, message: 'Passive World Magic is always active.' };
    }
  }

  update(dtSec: number): void {
    advanceTravel(dtSec, this.state.speedMultiplier, dt => {
      this.step(dt);
      return !this.paused;
    });
  }

  private step(dt: number): void {
    const world = this.state.world;
    if (!world || this.paused) {
      this.vx = 0;
      this.vy = 0;
      this.isMoving = false;
      return;
    }

    const simDt = dt * this.state.speedMultiplier;
    if (this.gateStart) {
      const gate = this.gateStart;
      gate.remaining -= dt;
      if (gate.remaining <= 0 || Math.hypot(world.playerX - gate.x, world.playerY - gate.y) >= 2 * TILE_SIZE) {
        this.gateStart = null;
      }
    }
    this.enterCooldownSec = Math.max(0, this.enterCooldownSec - simDt);
    this.encounterGraceSec = Math.max(0, this.encounterGraceSec - simDt);
    const mods = this.getTravelModifiers();

    // 1. Resolve analog keyboard / touch joystick input
    let inputX = this.touchAnalog.x;
    let inputY = this.touchAnalog.y;
    const pressed = (key: string) => this.keysDown.has(key);
    if (pressed('keyw') || pressed('arrowup')) inputY -= 1;
    if (pressed('keys') || pressed('arrowdown')) inputY += 1;
    if (pressed('keya') || pressed('arrowleft')) inputX -= 1;
    if (pressed('keyd') || pressed('arrowright')) inputX += 1;

    const inputMag = Math.hypot(inputX, inputY);
    const curTx = Math.max(0, Math.min(this.map.width - 1, Math.floor(world.playerX / TILE_SIZE)));
    const curTy = Math.max(0, Math.min(this.map.height - 1, Math.floor(world.playerY / TILE_SIZE)));
    const tileMult = Math.max(0.35, getTileSpeedMultiplier(this.map, curTx, curTy, mods));
    const curTerrain: TerrainType = this.map.terrain[curTy * this.map.width + curTx] ?? 'plains';

    let moveDirX = 0;
    let moveDirY = 0;
    const stepDist = BASE_WALK_SPEED_PX * tileMult * simDt;

    if (inputMag > 0.08) {
      // Analog overrides click-to-walk cleanly
      this.cancelWalkPath();
      moveDirX = inputX / Math.max(1, inputMag);
      moveDirY = inputY / Math.max(1, inputMag);
    } else if (this.activePath && this.activeWaypointIdx < this.activePath.waypoints.length) {
      const wp = this.activePath.waypoints[this.activeWaypointIdx]!;
      const dx = wp.x - world.playerX;
      const dy = wp.y - world.playerY;
      const dist = Math.hypot(dx, dy);
      if (dist <= Math.max(10, stepDist)) {
        // Snap onto waypoint and advance
        const snapped = moveWithCircleSlide(this.map, world.playerX, world.playerY, dx, dy, 15);
        world.playerX = snapped.x;
        world.playerY = snapped.y;
        if (Math.hypot(wp.x - snapped.x, wp.y - snapped.y) > 0.001) {
          this.cancelWalkPath();
        } else {
          this.activeWaypointIdx++;
          if (this.activeWaypointIdx >= this.activePath.waypoints.length) {
            this.handlePathArrival();
            if (this.paused) return;
          }
        }
      } else {
        moveDirX = dx / dist;
        moveDirY = dy / dist;
      }
    }

    if (Math.hypot(moveDirX, moveDirY) > 0.01) {
      const prevX = world.playerX;
      const prevY = world.playerY;
      const nextPos = moveWithCircleSlide(
        this.map,
        prevX,
        prevY,
        moveDirX * stepDist,
        moveDirY * stepDist,
        15,
      );
      world.playerX = nextPos.x;
      world.playerY = nextPos.y;
      this.vx = (nextPos.x - prevX) / Math.max(dt, 1e-4);
      this.vy = (nextPos.y - prevY) / Math.max(dt, 1e-4);
      this.facingX = moveDirX;
      this.facingY = moveDirY;
      const moved = Math.hypot(nextPos.x - prevX, nextPos.y - prevY);
      this.isMoving = moved > 0.1;
      if (this.activePath && moved < 0.001) this.cancelWalkPath();

      this.footstepAccum += moved;
      if (this.footstepAccum >= 52) {
        this.footstepAccum = 0;
        this.audio?.playSfx('footstep');
      }
    } else {
      this.vx *= 0.72;
      this.vy *= 0.72;
      this.isMoving = false;
    }

    // If walking toward an explicitly tapped landmark, enter cleanly as soon as we reach its gate!
    if (this.pendingLandmarkId) {
      const targetInfo = this.getLandmarkEntryInfo(this.pendingLandmarkId);
      if (targetInfo && Math.hypot(world.playerX - targetInfo.x, world.playerY - targetInfo.y) <= targetInfo.radius) {
        this.handlePathArrival();
        return;
      }
    }

    // Clear lastExitedLandmarkId once player steps cleanly away from its gate
    if (this.lastExitedLandmarkId) {
      const exited = this.getLandmarkEntryInfo(this.lastExitedLandmarkId);
      if (!exited || Math.hypot(world.playerX - exited.x, world.playerY - exited.y) > 78) {
        this.lastExitedLandmarkId = null;
      }
    }

    // 2. Advance Calendar Days & Food Consumption
    // Time flows briskly while walking, and gently (0.35x) while camping unpaused on the map
    const timeFactor = this.isMoving ? 1.0 : 0.35;
    const dtDays = (simDt * timeFactor) / SECONDS_PER_DAY_1X;
    this.dayFraction += dtDays;
    this.state.day = Math.floor(this.state.day) + this.dayFraction;
    if (this.dayFraction >= 1.0) {
      const wholeDays = Math.floor(this.dayFraction);
      this.dayFraction -= wholeDays;
      this.state.day = Math.floor(this.state.day);
      this.onNewDay(Math.floor(this.state.day));
    }

    // Quickening buff timer
    if (world.quickeningDaysRemaining > 0) {
      world.quickeningDaysRemaining = Math.max(0, world.quickeningDaysRemaining - dtDays);
    }

    // Food consumption (or foraging gain in Forests with Fruit of Sustenance!)
    if (curTerrain === 'forest' && mods.hasFruitOfSustenance) {
      this.state.food = Math.min(99, this.state.food + dtDays * SUSTENANCE_FOREST_GAIN_PER_DAY);
    } else {
      this.state.food = Math.max(0, this.state.food - dtDays * BASE_FOOD_PER_DAY);
      if (this.state.food <= 0) {
        this.setPaused(true);
        this.callbacks.onStateMutated?.();
        this.callbacks.onGameOver('starved');
        return;
      }
    }

    // 3. Update Roamers & Siege Armies
    if (this.updateEnemiesAndSieges(simDt, dtDays)) {
      return; // Encounter or Game Over triggered!
    }

    // 4. Check Landmark Entry / Discovery
    this.checkLandmarks();

    // Periodic autosave/HUD sync heartbeat
    this.saveSyncAccum += dt;
    if (this.saveSyncAccum >= 1.0) {
      this.saveSyncAccum = 0;
      this.callbacks.onStateMutated?.();
    }
  }

  private onNewDay(currentDay: number): void {
    const world = this.state.world;
    if (!world) return;

    // Respawn defeated roamers whose timer elapsed
    for (const r of world.roamers) {
      if (r.defeated && !r.isSiegeArmy && r.respawnDay !== undefined && currentDay >= r.respawnDay) {
        r.defeated = false;
        r.chasing = false;
        r.x = r.homeX;
        r.y = r.homeY;
        r.respawnDay = undefined;
      }
    }

    // Dispatch Spell of Dominion Siege Army from surviving Elemental Castles
    if (currentDay >= this.nextSiegeDay) {
      this.tryDispatchSiegeArmy(currentDay);
      this.nextSiegeDay = currentDay + this.computeNextSiegeInterval();
    }

    // Low food warning toast
    if (this.state.food <= 5 && this.state.food > 0) {
      this.callbacks.onToast?.(
        `Provisions running low (${Math.ceil(this.state.food)} days left)! Visit a village to buy Food.`,
        'warn',
      );
    }

    this.callbacks.onStateMutated?.();
  }

  private computeNextSiegeInterval(): number {
    const diffCfg = DIFFICULTY_CONFIGS[this.state.difficulty] ?? DIFFICULTY_CONFIGS.magician;
    const base = 13 / diffCfg.siegeFrequencyMultiplier;
    return Math.max(7, Math.round(base + (this.rng() - 0.5) * 4));
  }

  private tryDispatchSiegeArmy(currentDay: number): void {
    const world = this.state.world;
    if (!world) return;

    const activeSieges = world.towns.filter((t) => t.underSiegeByColor !== null);
    if (activeSieges.length >= 2) return; // Cap concurrent sieges so player can respond

    // Find surviving Elemental Castles
    const survivingCastles = world.sites.filter(
      (s) => s.kind === 'castle' && !s.cleared && !this.state.clearedDungeons.includes(s.dungeonId),
    );
    if (survivingCastles.length === 0) return;

    const castle = survivingCastles[Math.floor(this.rng() * survivingCastles.length)]!;
    const color = castle.color;

    // Pick a target town not already tapped or under siege (preferring player mana-linked or nearest)
    const candidateTowns = world.towns.filter(
      (t) => t.tappedByColor === null && t.underSiegeByColor === null,
    );
    if (candidateTowns.length === 0) return;

    candidateTowns.sort((a, b) => {
      const da = Math.hypot(a.x - castle.x, a.y - castle.y);
      const db = Math.hypot(b.x - castle.x, b.y - castle.y);
      return da - db;
    });
    const pickPool = candidateTowns.slice(0, Math.min(4, candidateTowns.length));
    const town = pickPool[Math.floor(this.rng() * pickPool.length)]!;

    // Pick a strong minion archetype matching the castle's color
    const nonBoss = this.enemyList.filter((e) => !e.isBoss && !e.isGuildlord && !e.isArzakon);
    const colorMinions = nonBoss.filter((e) => e.colors.includes(color));
    const pool = colorMinions.length > 0 ? colorMinions : nonBoss;
    const arch = pool[Math.floor(this.rng() * pool.length)] ?? FALLBACK_ENEMY_CATALOG[0]!;

    const entityId = `siege-${color}-${currentDay}-${Math.floor(this.rng() * 999)}`;
    const siegeEntity: OverworldEnemyEntity = {
      entityId,
      archetypeId: arch.id,
      x: castle.x,
      y: castle.y,
      homeX: town.x,
      homeY: town.y,
      patrolAngle: 0,
      chasing: false,
      isSiegeArmy: true,
      siegeColor: color,
      targetTownId: town.id,
      nemesisCardIds: [],
      defeated: false,
    };

    world.roamers.push(siegeEntity);
    town.underSiegeByColor = color;
    town.siegeDaysRemaining = 11;
    town.siegeEnemyEntityId = entityId;
    reconcileQuests(this.state);

    // Auto-pause + dramatic horn/voice alert on siege start!
    this.setPaused(true);
    this.audio?.playSfx('siegeHorn');
    this.audio?.playVoice('siege');
    this.callbacks.onVfx?.({
      kind: 'siege_start',
      x: castle.x,
      y: castle.y,
      targetX: town.x,
      targetY: town.y,
      color,
      message: `${town.name} is under siege by ${castle.name}!`,
    });
    this.callbacks.onToast?.(
      `SIEGE ALERT: Forces of ${castle.name} march on ${town.name}! (11 days remaining)`,
      'danger',
    );
    this.callbacks.onStateMutated?.();
  }

  /** Returns true if an encounter or game-over halted the frame. */
  private updateEnemiesAndSieges(simDt: number, dtDays: number): boolean {
    const world = this.state.world;
    if (!world) return false;

    const px = world.playerX;
    const py = world.playerY;

    // Update active town siege countdowns
    for (const town of world.towns) {
      if (town.underSiegeByColor && town.siegeDaysRemaining !== null) {
        town.siegeDaysRemaining = Math.max(0, town.siegeDaysRemaining - dtDays);
        if (town.siegeDaysRemaining <= 0) {
          const siegeColor = town.underSiegeByColor;
          town.tappedByColor = siegeColor;
          town.underSiegeByColor = null;
          town.siegeDaysRemaining = null;
          if (town.siegeEnemyEntityId) {
            const army = world.roamers.find((r) => r.entityId === town.siegeEnemyEntityId);
            if (army) army.defeated = true;
          }
          town.siegeEnemyEntityId = null;
          reconcileQuests(this.state);

          // Strip player's Mana Link if held
          if (town.manaLinked) {
            town.manaLinked = false;
            this.state.manaLinkedTownIds = this.state.manaLinkedTownIds.filter((id) => id !== town.id);
            this.state.life = Math.max(1, this.state.life - 1);
          }

          this.state.townSiegeTaps[siegeColor] = (this.state.townSiegeTaps[siegeColor] ?? 0) + 1;
          const taps = this.state.townSiegeTaps[siegeColor]!;
          const limit = this.getDominionThreshold();

          this.callbacks.onVfx?.({
            kind: 'siege_fallen',
            x: town.x,
            y: town.y,
            color: siegeColor,
          });
          this.callbacks.onToast?.(
            `${town.name} has been TAPPED for the Spell of Dominion (${taps}/${limit})!`,
            'danger',
          );
          this.callbacks.onStateMutated?.();

          if (taps >= limit) {
            this.setPaused(true);
            this.callbacks.onGameOver('dominion');
            return true;
          }
        }
      }
    }

    // Update every active roamer & siege army
    for (const ent of world.roamers) {
      if (ent.defeated || this.gateStart?.nearby.has(ent.entityId)) continue;
      const arch = this.getEnemyArchetype(ent.archetypeId);
      const baseSpeed = BASE_WALK_SPEED_PX * 0.56 * Math.max(0.65, Math.min(1.25, arch.speed));
      const distToPlayer = Math.hypot(px - ent.x, py - ent.y);

      if (ent.isSiegeArmy && ent.targetTownId) {
        const targetTown = world.towns.find((t) => t.id === ent.targetTownId);
        if (targetTown) {
          const dx = targetTown.x - ent.x;
          const dy = targetTown.y - ent.y;
          const distTown = Math.hypot(dx, dy);
          if (distTown > 36) {
            const step = baseSpeed * 0.72 * simDt;
            const moved = moveWithCircleSlide(
              this.map,
              ent.x,
              ent.y,
              (dx / distTown) * step,
              (dy / distTown) * step,
              14,
            );
            ent.x = moved.x;
            ent.y = moved.y;
          } else {
            // Orbit menacingly around the besieged gates
            ent.patrolAngle += simDt * 1.4;
            ent.x = targetTown.x + Math.cos(ent.patrolAngle) * 34;
            ent.y = targetTown.y + Math.sin(ent.patrolAngle) * 34;
          }
        }
      } else {
        const aggroRadius = ent.nemesisCardIds.length > 0 ? 185 : 150;
        const leashRadius = 290;

        if (!ent.chasing && distToPlayer < aggroRadius && this.encounterGraceSec <= 0) {
          ent.chasing = true;
          // Auto-pause briefly on first detection of a chasing predator so player can react!
          if (!this.chasedNotifiedIds.has(ent.entityId)) {
            this.chasedNotifiedIds.add(ent.entityId);
            this.setPaused(true);
            this.callbacks.onToast?.(
              `${arch.name} spotted you and gives chase! Tap or move to evade/engage.`,
              'warn',
            );
            return false;
          }
        } else if (ent.chasing && distToPlayer > leashRadius) {
          ent.chasing = false;
          this.chasedNotifiedIds.delete(ent.entityId);
        }

        if (ent.chasing) {
          const dx = px - ent.x;
          const dy = py - ent.y;
          const d = Math.max(1, distToPlayer);
          const chaseStep = baseSpeed * 0.94 * simDt;
          const moved = moveWithCircleSlide(
            this.map,
            ent.x,
            ent.y,
            (dx / d) * chaseStep,
            (dy / d) * chaseStep,
            14,
          );
          ent.x = moved.x;
          ent.y = moved.y;
        } else {
          // Gentle organic patrol orbit around home point
          ent.patrolAngle += simDt * 0.52;
          const targetX = ent.homeX + Math.cos(ent.patrolAngle) * 95;
          const targetY = ent.homeY + Math.sin(ent.patrolAngle * 0.7) * 85;
          const dx = targetX - ent.x;
          const dy = targetY - ent.y;
          const d = Math.hypot(dx, dy);
          if (d > 6) {
            const patrolStep = baseSpeed * 0.45 * simDt;
            const moved = moveWithCircleSlide(
              this.map,
              ent.x,
              ent.y,
              (dx / d) * patrolStep,
              (dy / d) * patrolStep,
              14,
            );
            ent.x = moved.x;
            ent.y = moved.y;
          }
        }
      }

      // Check player intercept!
      const canCollide =
        this.encounterGraceSec <= 0 || ent.entityId !== this.lastEncounterEntityId;
      if (canCollide && distToPlayer < 32) {
        this.triggerEnemyEncounter(ent);
        return true;
      }
    }

    return false;
  }

  private triggerEnemyEncounter(entity: OverworldEnemyEntity): void {
    const world = this.state.world;
    this.setPaused(true);
    this.cancelWalkPath();

    const arch = this.getEnemyArchetype(entity.archetypeId);
    const siegeTown =
      entity.isSiegeArmy && entity.targetTownId && world
        ? world.towns.find((t) => t.id === entity.targetTownId)
        : undefined;

    const nemesisCards = this.state.nemesisCards
      .filter((n) => entity.nemesisCardIds.includes(n.id) || n.holderEnemyId === entity.entityId)
      .map((n) => n.cardName);

    const playerAnteCard = this.pickRandomAnteCardFromActiveDeck();
    const enemyAnteCard =
      nemesisCards.length > 0
        ? nemesisCards[0]!
        : this.pickRandomEnemyAnteCard(arch);

    this.callbacks.onEncounter({
      entity,
      archetype: arch,
      isSiege: entity.isSiegeArmy,
      siegeTown,
      nemesisCards,
      playerAnteCard,
      enemyAnteCard,
    });
  }

  pickRandomAnteCardFromActiveDeck(excludeCard?: string | null): string | null {
    if (this.state.stakes === 'freeplay') return null;
    const activeDeck = this.state.decks[this.state.activeDeckIndex];
    if (!activeDeck || activeDeck.cards.length === 0) return null;
    const basics = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']);
    const nonBasics = activeDeck.cards
      .map((c) => c.cardName)
      .filter((name) => !basics.has(name) && name !== excludeCard);
    const pool = nonBasics.length > 0 ? nonBasics : activeDeck.cards.map((c) => c.cardName);
    if (pool.length === 0) return null;
    return pool[Math.floor(this.rng() * pool.length)] ?? null;
  }

  private pickRandomEnemyAnteCard(arch: EnemyArchetype): string | null {
    if (this.state.stakes === 'freeplay') return null;
    const basics = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']);
    const nonBasics = arch.deck.map((c) => c.cardName).filter((n) => !basics.has(n));
    const pool = nonBasics.length > 0 ? nonBasics : arch.deck.map((c) => c.cardName);
    if (pool.length === 0) return 'Sengir Vampire';
    return pool[Math.floor(this.rng() * pool.length)] ?? null;
  }

  private handlePathArrival(): void {
    const targetId = this.pendingLandmarkId;
    this.activePath = null;
    this.pendingLandmarkId = null;
    if (targetId) {
      const foe = this.bountyTarget(targetId);
      const world = this.state.world;
      if (foe && world && Math.hypot(foe.x - world.playerX, foe.y - world.playerY) > 32) {
        this.commandWalkTo(foe.x, foe.y, targetId);
        return;
      }
      this.tryInteractWithLandmark(targetId);
    }
  }

  private checkLandmarks(): void {
    const world = this.state.world;
    if (!world) return;

    const px = world.playerX;
    const py = world.playerY;

    // Discover nearby sites within vision range
    for (const site of this.activeSites.values()) {
      if (!site.discovered && Math.hypot(px - site.x, py - site.y) < 280) {
        site.discovered = true;
      }
    }

    // While walking along an explicit targeted path to a landmark, ignore unrelated passive
    // intervening towns/sites so the wizard travels cleanly past them to `pendingLandmarkId`.
    if (this.pendingLandmarkId) return;

    if (this.enterCooldownSec > 0) return;

    // Check Towns (Villages & Major Cities) with generous building footprint radii
    for (const town of world.towns) {
      if (town.id === this.lastExitedLandmarkId) continue;
      const enterR = town.kind === 'city' ? 64 : 56;
      if (Math.hypot(px - town.x, py - town.y) <= enterR) {
        this.tryInteractWithLandmark(town.id);
        return;
      }
    }

    // Check Sites (Castles, Dungeons, Shrines, Lairs)
    for (const site of this.activeSites.values()) {
      if (site.id === this.lastExitedLandmarkId) continue;
      const enterR = site.kind === 'castle' ? 64 : 56;
      if (Math.hypot(px - site.x, py - site.y) <= enterR) {
        this.tryInteractWithLandmark(site.id);
        return;
      }
    }

    // Check Arzakon's Sanctum when unlocked
    if (world.arzakonSanctumUnlocked && this.lastExitedLandmarkId !== 'sanctum-arzakon') {
      if (Math.hypot(px - world.arzakonSanctumPos.x, py - world.arzakonSanctumPos.y) <= 64) {
        this.tryInteractWithLandmark('sanctum-arzakon');
      }
    }
  }

  tryInteractWithLandmark(landmarkId: string): void {
    const world = this.state.world;
    if (!world) return;

    const bounty = this.bountyTarget(landmarkId);
    if (bounty) {
      this.triggerEnemyEncounter(bounty);
      return;
    }
    if (landmarkId === 'sanctum-arzakon' && world.arzakonSanctumUnlocked) {
      this.setPaused(true);
      this.cancelWalkPath();
      const arzakonArch =
        getArzakonForDifficulty(this.state.difficulty) ??
        this.enemyList.find((e) => e.isArzakon) ??
        ARZAKON_FALLBACK;
      this.callbacks.onEncounter({
        entity: {
          entityId: 'arzakon-final-entity',
          archetypeId: arzakonArch.id,
          x: world.arzakonSanctumPos.x,
          y: world.arzakonSanctumPos.y,
          homeX: world.arzakonSanctumPos.x,
          homeY: world.arzakonSanctumPos.y,
          patrolAngle: 0,
          chasing: false,
          isSiegeArmy: false,
          nemesisCardIds: [],
          defeated: false,
        },
        archetype: arzakonArch,
        isSiege: false,
        isArzakon: true,
        nemesisCards: [],
        playerAnteCard: null,
        enemyAnteCard: null,
      });
      return;
    }

    const town = world.towns.find((t) => t.id === landmarkId);
    if (town) {
      // If a siege army is right at the town gates, intercept it first!
      if (town.underSiegeByColor && town.siegeEnemyEntityId) {
        const army = world.roamers.find(
          (r) => r.entityId === town.siegeEnemyEntityId && !r.defeated,
        );
        if (army) {
          this.triggerEnemyEncounter(army);
          return;
        }
      }
      this.setPaused(true);
      this.cancelWalkPath();
      this.enterCooldownSec = 1.0;
      this.lastExitedLandmarkId = town.id;
      this.callbacks.onEnterTown(town.id);
      return;
    }

    const site = this.activeSites.get(landmarkId);
    if (site) {
      if (site.kind === 'shrine') {
        this.activateShrine(site);
        return;
      }
      if (site.kind === 'lair') {
        this.setPaused(true);
        this.cancelWalkPath();
        const nonBoss = this.enemyList.filter((e) => !e.isBoss && !e.isGuildlord && !e.isArzakon);
        const matches = nonBoss.filter((e) => e.colors.includes(site.color));
        const pool = matches.length > 0 ? matches : nonBoss;
        const arch = pool[Math.floor(this.rng() * pool.length)] ?? FALLBACK_ENEMY_CATALOG[0]!;
        const entityId = `lair-guard-${site.id}`;
        const stolen = this.state.nemesisCards.filter(n => n.holderEnemyId === entityId);
        this.callbacks.onEncounter({
          entity: {
            entityId,
            archetypeId: arch.id,
            x: site.x,
            y: site.y,
            homeX: site.x,
            homeY: site.y,
            patrolAngle: 0,
            chasing: false,
            isSiegeArmy: false,
            nemesisCardIds: stolen.map(n => n.id),
            defeated: false,
          },
          archetype: arch,
          isSiege: false,
          isLair: true,
          lairSite: site,
          nemesisCards: stolen.map(n => n.cardName),
          playerAnteCard: this.pickRandomAnteCardFromActiveDeck(),
          enemyAnteCard: this.pickRandomEnemyAnteCard(arch),
        });
        return;
      }

      // Dungeon or Elemental Castle
      this.setPaused(true);
      this.cancelWalkPath();
      this.enterCooldownSec = 1.0;
      this.lastExitedLandmarkId = site.id;
      this.callbacks.onEnterDungeon(site.id);
    }
  }

  private activateShrine(site: WorldSiteState): void {
    this.enterCooldownSec = 2.0;
    this.lastExitedLandmarkId = site.id;
    const maxLife = this.state.baseLife + this.state.manaLinkedTownIds.length;
    if (site.cleared) {
      if (this.state.life < maxLife) {
        this.state.life = maxLife;
        this.audio?.playSfx('heal');
        this.callbacks.onToast?.(`The waters of ${site.name} restore your life to ${maxLife}.`, 'info');
        this.callbacks.onStateMutated?.();
      } else {
        this.callbacks.onToast?.(`${site.name}'s ancient blessing has already been claimed.`, 'info');
      }
      return;
    }

    site.cleared = true;
    this.state.life = maxLife;
    this.state.amulets[site.color] = (this.state.amulets[site.color] ?? 0) + 1;
    this.audio?.playSfx('heal');
    this.callbacks.onVfx?.({
      kind: 'shrine',
      x: site.x,
      y: site.y,
      color: site.color,
    });
    this.callbacks.onToast?.(
      `${site.name} blesses you! Life restored to ${maxLife} and +1 Amulet granted!`,
      'gold',
    );
    this.callbacks.onStateMutated?.();
  }

  /** Check whether all 5 Elemental Castles have been conquered to raise Arzakon's Sanctum. */
  syncSanctumUnlock(): void {
    const world = this.state.world;
    if (!world || world.arzakonSanctumUnlocked) return;
    const castles = world.sites.filter((s) => s.kind === 'castle');
    if (castles.length === 5 && castles.every((c) => c.cleared || this.state.clearedDungeons.includes(c.dungeonId))) {
      world.arzakonSanctumUnlocked = true;
      this.callbacks.onVfx?.({
        kind: 'sanctum_awake',
        x: world.arzakonSanctumPos.x,
        y: world.arzakonSanctumPos.y,
        message: "All five Castles have fallen — Arzakon's Sanctum rises!",
      });
      this.callbacks.onToast?.(
        "ALL FIVE CASTLES CONQUERED! Arzakon's Sanctum has materialized at the heart of Shandalar!",
        'gold',
      );
      this.callbacks.onStateMutated?.();
    }
  }
}
