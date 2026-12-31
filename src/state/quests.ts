import type { ActiveQuest, CampaignState, TownState, WorldMapState } from '../contracts/index.ts';
import { ROAMING_ENEMIES } from '../content/enemies.ts';
import { QUEST_TEMPLATES } from '../content/quests.ts';

export function activeSieges(world: WorldMapState): TownState[] {
  return world.towns.filter(t => t.underSiegeByColor && world.roamers.some(r =>
    !r.defeated && r.isSiegeArmy && r.entityId === t.siegeEnemyEntityId && r.targetTownId === t.id
  ));
}

export function completeQuest(q: ActiveQuest): ActiveQuest {
  return { ...q, progressCount: q.targetCount, completed: true };
}

export function reconcileQuests(state: CampaignState): void {
  const world = state.world;
  if (!world) return;
  const sieges = activeSieges(world);
  const assigned = new Set(state.activeQuests.filter(q => !q.completed && q.kind === 'defend_siege')
    .map(q => q.targetTownId));
  state.activeQuests = state.activeQuests.filter(q => !state.completedQuestIds.includes(q.id)).map(q => {
    if (q.completed) return q;
    if (q.kind === 'slay_roamer' && !ROAMING_ENEMIES.some(e => e.id === q.targetEnemyId)) {
      const enemy = ROAMING_ENEMIES.find(e => q.title.includes(e.name)) ?? ROAMING_ENEMIES[0];
      return {
        ...q,
        targetEnemyId: enemy.id,
        targetEntityId: undefined,
        title: `Hunt the ${enemy.name}`,
        description: `The mayor asks you to defeat the ${enemy.name} patrolling nearby.`,
      };
    }
    if (q.kind === 'defend_siege') {
      const current = sieges.find(t => t.id === q.targetTownId);
      if (current && q.targetEntityId === current.siegeEnemyEntityId) return q;
      const town = current ?? sieges.find(t => !assigned.has(t.id));
      if (town) assigned.add(town.id);
      const ended = !town && world.sites.every(s =>
        s.kind !== 'castle' || s.cleared || state.clearedDungeons.includes(s.dungeonId)
      );
      const template = QUEST_TEMPLATES.find(t => t.id === q.templateId);
      return {
        ...q,
        targetTownId: town?.id,
        targetEntityId: town?.siegeEnemyEntityId ?? undefined,
        title: town && template ? template.title.replaceAll('{targetTown}', town.name) : ended ? 'Sieges ended' : 'Awaiting a siege',
        description: town && template
          ? template.description.replaceAll('{targetTown}', town.name)
          : ended ? 'All castles have fallen. No more siege armies can march.'
            : 'The previous siege is over. When another army marches, check Clues for its destination.',
      };
    }
    if (q.kind !== 'clear_dungeon' && q.kind !== 'clear_lair') return q;
    // Older boards drew both kinds from one pool. Honor the named site even if the kind was wrong.
    const site = world.sites.find(s => s.dungeonId === q.targetDungeonId || s.id === q.targetDungeonId);
    if (site && (site.cleared || state.clearedDungeons.includes(site.dungeonId))) return completeQuest(q);
    if (site) return q;
    const type = q.kind === 'clear_lair' ? 'lair' : 'dungeon';
    const replacement = world.sites.find(s =>
      s.kind === type && !s.cleared && !state.clearedDungeons.includes(s.dungeonId)
    );
    if (!replacement) return { ...q, targetDungeonId: undefined };
    return {
      ...q,
      targetDungeonId: replacement.dungeonId,
      title: `Clear ${replacement.name}`,
      description: `Travel to ${replacement.name} and defeat its guardians.`,
    };
  });
}

export function questDirections(state: CampaignState, q: ActiveQuest): string {
  const origin = state.world?.towns.find(t => t.id === q.originTownId)?.name ?? 'the issuing town';
  const target = state.world?.towns.find(t => t.id === q.targetTownId)?.name;
  const claim = `Claim at the Tavern in ${origin}${target && target !== origin ? ` or ${target}` : ''}.`;
  if (q.completed) return claim;
  switch (q.kind) {
    case 'deliver_scroll': return `Enter ${target} to deliver the scroll. ${claim}`;
    case 'defend_siege': return target ? `Enter ${target} to fight the siege army. ${claim}` : '';
    case 'slay_roamer': return `Use Clues to walk to the foe marked ◆ near ${origin}. Win the duel. ${claim}`;
    default: {
      const site = state.world?.sites.find(s => s.dungeonId === q.targetDungeonId);
      if (!site) return 'No uncleared sites remain for this commission.';
      return `${site.kind === 'lair' ? 'Win the lair duel' : 'Open the vault'} at ${site.name}. ${claim}`;
    }
  }
}
