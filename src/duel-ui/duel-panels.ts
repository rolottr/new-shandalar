import type { DuelDecision, LegalActionOption, ObservableDuelView, ObservableStackItem, ObjectId, TargetRequirement } from '../contracts/duel-port';
import type { DuelAnteInfo } from './duel-screen';
import { cardArtLoader, renderCardFacePlaceholderHtml } from '../cards';
import { escapeHtml, permanentLabel, renderOracleTextHtml } from './card-view';

type NumberChoice = Extract<DuelDecision, { kind: 'choose_x_value' }>;

export function isRepeatChoice(dec: DuelDecision | null): dec is NumberChoice & { sourceName: 'LoopRepeat' } {
  return dec?.kind === 'choose_x_value' && dec.seat === 'player' && !dec.sourceId && dec.sourceName === 'LoopRepeat';
}

function abilityRules(name: string): string {
  const lines = cardArtLoader.getOracleText(name)?.split('\n').filter(line => line.includes(':')) ?? [];
  // Emphasize the printed consequence without inferring an activation count.
  const text = lines.join('\n').replace(/\. (?=If [^.\n]*\bsacrifice\b)/gi, '.\n');
  return renderOracleTextHtml(text).replace(/\bsacrifice\b/gi, '<strong class="sh-sacrifice">$&</strong>');
}

export function abilityPanel(name: string, actions: readonly LegalActionOption[]): string {
  const single = actions.length === 1;
  return `<div class="sh-modal-backdrop">
    <div class="sh-modal stone-frame sh-intent" role="dialog" aria-modal="true" aria-labelledby="ability-title">
      <h2 class="sh-modal-title" id="ability-title">${single ? 'Activate' : 'Choose an ability for'} ${escapeHtml(name)}?</h2>
      <div class="sh-intent-rules">${abilityRules(actions[0].cardName ?? name)}</div>
      <p class="sh-modal-sub">Activating can pay costs immediately.</p>
      <div class="sh-modal-actions">
        <button type="button" class="sh-bevel-btn" data-action="cancel-cast">Cancel</button>
        ${actions.map(a => `<button type="button" class="sh-bevel-btn sh-bevel-btn--primary"
          data-ability-action="${escapeHtml(a.actionId)}">${single && a.kind === 'activate_ability' ? 'Activate' : escapeHtml(a.description)}</button>`).join('')}
      </div>
    </div>
  </div>`;
}

export function repeatPanel(choice: NumberChoice, lastAbility?: string): string {
  const min = Math.max(1, choice.minX);
  return `<div class="sh-modal-backdrop">
    <div class="sh-modal stone-frame sh-intent" role="dialog" aria-modal="true" aria-labelledby="repeat-title">
      <h2 class="sh-modal-title" id="repeat-title">Repeat the sequence?</h2>
      <p>Previous actions stand. Each repeat reuses the same choices and pays the costs again while legal.</p>
      ${lastAbility ? `<div class="sh-intent-rules"><strong>Last activation · ${escapeHtml(lastAbility)}</strong>${abilityRules(lastAbility)}</div>` : ''}
      ${choice.maxX >= min ? `<label class="sh-repeat-count">Additional repeats (${min}–${choice.maxX})
        <input type="number" inputmode="numeric" min="${min}" max="${choice.maxX}" value="${min}" required data-repeat-count>
      </label>` : ''}
      <div class="sh-modal-actions">
        ${choice.minX === 0 ? '<button type="button" class="sh-bevel-btn" data-action="end-repeat">Stop repeating</button>' : ''}
        ${choice.maxX >= min ? '<button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-action="repeat">Repeat</button>' : ''}
      </div>
    </div>
  </div>`;
}

export type DuelPanel = 'stack' | 'ante' | 'rules' | 'targets';

export function panel(title: string, contents: string): string {
  return `<div class="sh-modal-backdrop" data-close-pile="backdrop">
    <section class="sh-modal sh-duel-panel stone-frame" role="dialog" aria-modal="true" aria-labelledby="duel-panel-title">
      <div class="sh-modal-header-row">
        <h2 class="sh-modal-title" id="duel-panel-title">${title}</h2>
        <button type="button" class="sh-bevel-btn" data-close-pile="btn">Close</button>
      </div>
      <div class="sh-panel-body">${contents}</div>
    </section>
  </div>`;
}

export function wagers(view: ObservableDuelView, ante?: DuelAnteInfo) {
  const yours = view.self.ante.map(c => c.cardName);
  const foe = view.opponent.ante.map(c => c.cardName);
  if (!yours.length && !foe.length) {
    if (ante?.playerCardName) yours.push(ante.playerCardName);
    if (ante?.opponentCardName) foe.push(ante.opponentCardName);
  }
  const reclaim = ante?.isNemesisReclaim ? ante.nemesisCardName || foe[0] : undefined;
  return yours.length || foe.length || reclaim ? { yours, foe, reclaim } : null;
}

export function antePanel({ yours, foe, reclaim }: NonNullable<ReturnType<typeof wagers>>): string {
  const card = (owner: string, name?: string) => name ? `
    <button type="button" class="sh-wager stone-inset" data-inspect-card="${escapeHtml(name)}">
      <strong>${owner}</strong>
      ${renderCardFacePlaceholderHtml({ cardName: name }, 'inspect')}
      <span>${escapeHtml(name)}</span>
    </button>` : '';
  return panel(reclaim ? 'Nemesis ante' : 'Ante', `
    ${reclaim ? `<p>Win to reclaim <strong>${escapeHtml(reclaim)}</strong>.</p>` : ''}
    <div class="sh-wagers">
      ${yours.map(name => card('Your ante', name)).join('')}
      ${foe.map(name => card('Foe’s ante', name)).join('')}
      ${reclaim && !foe.includes(reclaim) ? card('Reclaim', reclaim) : ''}
    </div>`);
}

function effectText(item: ObservableStackItem): string {
  const text = cardArtLoader.getOracleText(item.cardName) ?? '';
  if (item.kind === 'spell') return text;
  if (item.description && item.description !== item.cardName + ' ability') return item.description;
  const lines = text.split('\n').filter(line => item.kind === 'triggered_ability'
    ? /^(When|Whenever|At) /i.test(line) : line.includes(':'));
  return lines.length === 1 ? lines[0] : '';
}

export function stackEntries(
  view: ObservableDuelView,
  describeTargets: (item: ObservableStackItem) => string,
  requirement: TargetRequirement | null,
  selected: readonly ObjectId[],
) {
  return [...view.stack].reverse().map((item, index) => {
    const { cardName, kind, objectId } = item;
    const type = kind === 'triggered_ability' ? 'Trigger' : kind === 'activated_ability' ? 'Activated ability'
      : cardArtLoader.getEntry(cardName)?.typeLine?.includes('Aura') ? 'Aura spell' : 'Spell';
    const number = view.stack.length - index;
    const source = kind !== 'spell' && view.battlefield.find(p => p.objectId === item.sourceId);
    const name = (source ? permanentLabel(source, view.battlefield) : cardName) + (item.xValue == null ? '' : ` (X=${item.xValue})`);
    const controller = item.controller === 'player' ? 'You' : 'Foe';
    const caption = `#${number} · ${controller} · ${type}${item.isCopy ? ' · Copy' : ''}`;
    return {
      cardName, name, number, caption, type, controller, objectId,
      targets: describeTargets(item),
      effect: effectText(item),
      legal: requirement?.legalTargetIds.includes(objectId),
      picked: selected.includes(objectId),
    };
  });
}

type StackEntry = ReturnType<typeof stackEntries>[number];

function details(entry: StackEntry): string {
  return `${entry.targets ? `<span class="sh-stack-targets">Targets ${escapeHtml(entry.targets)}</span>` : ''}
    ${entry.effect ? `<span class="sh-stack-effect">${renderOracleTextHtml(entry.effect)}</span>` : ''}`;
}

export function stackSummary(entries: StackEntry[]): string {
  const top = entries[0];
  const kind = top.type === 'Activated ability' ? 'Ability' : top.type === 'Aura spell' ? 'Aura' : top.type;
  return `<button type="button" class="sh-bevel-btn sh-stack-summary" data-open-panel="stack"
    data-stack-rail aria-haspopup="dialog" aria-label="Stack (${entries.length}), next ${escapeHtml(top.caption + ' ' + top.name)}">
    <strong>Stack ${entries.length} <span>${top.controller} ${kind}</span></strong>
    <span>${escapeHtml(top.name)}</span>
  </button>`;
}

export function stackDock(entries: StackEntry[]): string {
  const [top, ...rest] = entries;
  const inspect = (entry: StackEntry) => `type="button" data-inspect-card="${escapeHtml(entry.cardName)}"
    data-object-id="${escapeHtml(entry.objectId)}" aria-haspopup="dialog"
    data-stack-legal="${!!entry.legal}" aria-label="Inspect ${escapeHtml(entry.caption + ' ' + entry.name)}"`;
  return `<div class="sh-zoom-dock sh-stack-dock" data-stack-rail aria-label="Spell stack">
    <button type="button" class="sh-bevel-btn sh-stack-list" data-open-panel="stack" aria-haspopup="dialog">
      Stack (${entries.length}) · View all
    </button>
    ${rest.length ? `<div class="sh-stack-cascade">
      ${rest.map(entry => `<button class="sh-stack-entry${entry.picked ? ' is-selected' : ''}" ${inspect(entry)}>
        <small>${escapeHtml(entry.caption)}</small>
        <strong>${escapeHtml(entry.name)}</strong>
        ${entry.targets ? `<span>Targets ${escapeHtml(entry.targets)}</span>` : ''}
      </button>`).join('')}
    </div>` : ''}
    <button class="sh-stack-entry sh-stack-front stone-inset${top.picked ? ' is-selected' : ''}" ${inspect(top)}>
      <small>Next · ${escapeHtml(top.caption)}</small>
      <strong>${escapeHtml(top.name)}</strong>
      <span class="sh-stack-art">${renderCardFacePlaceholderHtml({ cardName: top.cardName }, 'inspect', 'sh-stack-thumb')}</span>
      ${details(top)}
    </button>
  </div>`;
}

export function stackPanel(entries: StackEntry[]): string {
  const title = entries.some(e => e.legal) ? 'Choose stack target' : `Stack (${entries.length})`;
  return panel(title, entries.map((entry, index) => `
    <div class="sh-stack-row stone-inset${entry.legal ? ' is-stack-target' : ''}">
      <button type="button" data-inspect-card="${escapeHtml(entry.cardName)}"
        data-choice-key="stack:${escapeHtml(entry.objectId)}" aria-haspopup="dialog"
        aria-label="Inspect #${entry.number} ${escapeHtml(entry.name)}">
        ${renderCardFacePlaceholderHtml({ cardName: entry.cardName }, 'hand')}
        ${entry.legal ? '<span>Inspect</span>' : ''}
      </button>
      <div>
        <small>${index ? '' : 'Next · '}${escapeHtml(entry.caption)}</small>
        <strong>${escapeHtml(entry.name)}</strong>
        ${details(entry)}
        ${entry.legal ? `<button type="button" class="sh-bevel-btn" aria-pressed="${entry.picked}"
          data-pick-target="${escapeHtml(entry.objectId)}">${entry.picked ? 'Remove target' : 'Target'} #${entry.number}</button>` : ''}
      </div>
    </div>`).join(''));
}
