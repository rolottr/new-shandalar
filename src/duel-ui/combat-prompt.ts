import type { DuelDecision, ObjectId, ObservableDuelView, ObservablePermanent } from '../contracts/duel-port';
import { escapeHtml } from './card-view';

export function combatPrompt(
  view: ObservableDuelView,
  decision: DuelDecision | null,
  combatants: ReadonlyMap<ObjectId, ObservablePermanent>,
  selected: ReadonlySet<ObjectId>,
  pairs: ReadonlyMap<ObjectId, ObjectId>,
  activeBlocker: ObjectId | null,
  priority: string,
): { prompt: string; details: string } | null {
  const own = decision?.seat === 'player' ? decision : null;
  const choosing = own?.kind === 'declare_attackers' && own.legalAttackerIds.length > 0;
  const blocking = own?.kind === 'declare_blockers';
  if (!choosing && (!combatants.size || view.phase !== 'combat' || view.step === 'end_of_combat')) return null;
  const attackers = view.battlefield.filter(p => choosing ? selected.has(p.objectId) : p.attackingSeat);
  const departed = [...combatants.values()].filter(p => p.attackingSeat &&
    !attackers.some(a => a.objectId === p.objectId));

  const blocks = new Map(attackers.map(p => [p.objectId, [...(p.blockedByIds ?? [])]]));
  if (blocking) {
    for (const [blocker, attacker] of pairs) blocks.get(attacker)?.push(blocker);
  }
  const unblocked = [...blocks.values()].filter(ids => !ids.length).length;
  const count = choosing ? `${selected.size}/${own.legalAttackerIds.length} selected` : `${attackers.length} attacking`;
  const name = (id: ObjectId) => {
    const card = view.battlefield.find(p => p.objectId === id);
    return card ? escapeHtml(card.cardName) : `${escapeHtml(combatants.get(id)?.cardName ?? 'Blocker')} (gone)`;
  };
  const last = [...pairs].at(-1);
  const group = last ? attackers.findIndex(p => p.objectId === last[1]) + 1 : 0;
  let next = priority.replace('Your priority · ', '');
  if (choosing) next = selected.size ? 'Confirm attack' : 'Pick attackers';
  if (blocking) {
    next = !Object.values(own.legalBlockersByAttacker).some(ids => ids.length) ? 'No legal blockers'
      : activeBlocker ? 'Pick attacker' : last ? `${pairs.size} assigned · #${group}` : 'Pick blockers';
  }
  const pair = blocking && last && !activeBlocker ? `${name(last[0])} → ${name(last[1])}` : '';
  const summary = choosing ? count : `${count} · ${unblocked} unblocked`;
  const details = `<p>${summary}</p>
    ${!choosing && !blocking && view.step === 'declare_attackers' ? '<p>Block choices appear after priority passes if a legal block exists.</p>' : ''}
    ${blocking && activeBlocker ? `<p>Choose an attacker for ${name(activeBlocker)}.</p>` : ''}
    <ol class="sh-combat-list">${attackers.map(p => {
      const ids = blocks.get(p.objectId)!;
      return `<li><strong>${escapeHtml(p.cardName)}</strong>${choosing ? '' :
        ids.length ? ` · Blocked by ${ids.map(name).join(', ')}` : ' · Unblocked'}</li>`;
    }).join('')}</ol>
    ${departed.map(p => `<p>${escapeHtml(p.cardName)} left combat${p.blockedByIds?.length
      ? ` · Blocked by ${p.blockedByIds.map(name).join(', ')}` : ''}</p>`).join('')}`;
  const prompt = `<div class="sh-combat-prompt">
    <button type="button" class="sh-combat-count" data-action="combat-details" aria-haspopup="dialog"
      aria-label="${summary} · ${next} · Review combat">
      <span>${count}${choosing ? '' : `<span class="sh-combat-divider"> · </span><span>${unblocked} unblocked</span>`}</span>
      ${next ? `<strong>${next}</strong>` : ''}
      ${pair ? `<span class="sh-last-block">${pair}</span>` : ''}
    </button>
    ${choosing ? `<button type="button" class="sh-bevel-btn sh-bevel-btn--combat" data-action="attack-all"
      ${selected.size === own.legalAttackerIds.length ? 'disabled' : ''}>Attack All</button>` : ''}
    ${choosing || blocking ? `<button type="button" class="sh-bevel-btn" data-action="${choosing ? 'clear-attackers' : 'clear-blocks'}"
      ${(choosing ? selected.size : pairs.size) ? '' : 'disabled'}>Clear</button>` : ''}
  </div>`;
  return { prompt, details };
}
