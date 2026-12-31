import type { ObjectId, ObservableCard, ObservableDuelView, TargetRequirement } from '../contracts/duel-port';
import { renderCardFacePlaceholderHtml } from '../cards';
import { escapeHtml, renderManaCostHtml } from './card-view';

export function pileTargetCards(view: ObservableDuelView, req: TargetRequirement): boolean {
  const ids = new Set([view.self, view.opponent].flatMap(seat =>
    [...seat.graveyard, ...seat.exile, ...seat.ante].map(card => card.objectId)));
  return req.legalTargetIds.length > 0 && req.legalTargetIds.every(id => ids.has(id));
}

export function renderCardChoices(
  view: ObservableDuelView,
  ids: readonly ObjectId[],
  selected: ReadonlySet<ObjectId>,
  mode: 'target' | 'card' | 'band',
  available?: ReadonlySet<ObjectId>,
): string {
  const known = new Map<ObjectId, { card: ObservableCard; location: string }>();
  function add(cards: readonly ObservableCard[], location: string): void {
    cards.forEach((card, i) => known.set(card.objectId, { card, location: location ? `${location} #${i + 1}` : '' }));
  }
  add(view.choiceCards ?? [], '');
  if (mode === 'band') {
    for (const card of view.battlefield) {
      known.set(card.objectId, { card, location: card.keywords.includes('Banding') ? 'Banding' : 'No banding' });
    }
  } else {
    for (const card of view.battlefield) {
      const stats = card.power == null ? '' : `${card.power}/${card.toughness}`;
      const auras = card.attachments.map(id => view.battlefield.find(p => p.objectId === id)?.cardName);
      const location = [stats, card.tapped && 'Tapped', card.owner !== card.controller && 'Stolen', ...auras].filter(Boolean).join(', ');
      known.set(card.objectId, { card, location });
    }
  }
  add(view.self.hand, 'Your hand');
  add(view.opponent.revealedHandCards, 'Revealed hand');
  for (const seat of [view.self, view.opponent]) {
    const owner = seat === view.self ? 'Your' : 'Foe’s';
    add(seat.graveyard, owner + ' graveyard');
    add(seat.exile, owner + ' exile');
    add(seat.ante, owner + ' ante');
  }

  return `<div class="sh-choice-grid">${ids.map((id, index) => {
    const info = known.get(id);
    const card = info?.card.cardName ? info.card : undefined;
    const name = escapeHtml(card?.cardName || 'Hidden card');
    const picked = selected.has(id);
    const location = escapeHtml(info?.location || (card ? 'Card' : 'Hidden'));
    const permanent = view.battlefield.some(p => p.objectId === id);
    const label = permanent
      ? `${name} #${index + 1}${location === 'Card' ? '' : ' (' + location + ')'}`
      : location;
    const inspect = card ? `data-inspect-card="${name}" data-choice-key="inspect:${escapeHtml(id)}"` : '';
    const action = `data-pick-${mode === 'band' ? 'card' : mode}="${escapeHtml(id)}" data-choice-key="pick:${escapeHtml(id)}" aria-pressed="${picked}"`;
    const face = card ? { cardName: card.cardName } : { cardName: '', hidden: true };
    return `<div class="sh-choice-tile stone-inset">
      <button type="button" class="sh-choice-pick" aria-label="${permanent ? label : name + ', ' + label}" ${action} ${available && !picked && !available.has(id) ? 'disabled' : ''}>
        <span class="sh-choice-source">${picked ? '✓ ' : ''}${label}</span>
        ${renderCardFacePlaceholderHtml(face, 'hand')}
        <strong>${name}</strong>
        ${card ? `<span>${escapeHtml(card.typeLine)}</span>${renderManaCostHtml(card.manaCost)}` : ''}
      </button>
      ${card ? `<button type="button" class="sh-bevel-btn sh-bevel-btn--sm"
        aria-label="Inspect ${name}" ${inspect}>Inspect</button>` : ''}
    </div>`;
  }).join('')}</div>`;
}
