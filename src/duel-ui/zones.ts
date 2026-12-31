import type { ObservableCard, ObservableDuelView, SeatId } from '../contracts/duel-port';
import { renderCardFacePlaceholderHtml } from '../cards';
import { escapeHtml } from './card-view';

const labels = { hand: 'Hand', library: 'Library', graveyard: 'Graveyard', exile: 'Exile' };
type Zone = keyof typeof labels;
export interface ZonePanel { seat: SeatId; zone: Zone }

const symbols = {
  hand: `<path fill="#af683d" d="M2 7l7-3 6 14-7 3z"/><path fill="#74a794" d="M7 3h10v16H7z"/>
    <path fill="#ffe1a0" d="M14 4l8 3-5 14-8-3z"/><path fill="#893920" stroke="none" d="M16 9l2 4-4 3-1-4z"/>`,
  library: `<path fill="#9a5434" d="M2 8l13-5 7 4v11L9 22l-7-4z"/>
    <path fill="#efcf94" d="M9 13l13-5v8L9 20z"/><path fill="#485d8a" d="M2 7l13-5 7 5-13 5z"/>
    <path fill="none" d="M9 16l12-4M2 12l7 4M9 12v9"/>`,
  graveyard: `<path fill="#a5a9ae" d="M5 19V8C5 0 19 0 19 8v11z"/><path fill="#606774" d="M3 18h18v4H3z"/>
    <path stroke="#302a29" stroke-width="2" d="M12 6v9M8 9h8"/>`,
  exile: `<ellipse cx="12" cy="12" rx="8" ry="10" fill="#573e83"/><ellipse cx="12" cy="12" rx="5" ry="7" fill="#17132d" stroke="#bc9ef9"/>
    <path fill="#fff5c3" d="M12 2l2 8 8 2-8 2-2 8-2-8-8-2 8-2z"/>`,
  log: `<path fill="#efcd89" d="M6 3h14v14q0 4-4 4H4l2-4z"/><path fill="#af7840" d="M6 3Q2 3 2 7h6q0-4-2-4M4 21q-3 0-3-4h13q0 4 3 4z"/>
    <path d="M10 7h7m-8 3h8m-8 3h6" stroke="#472815"/>`,
  menu: `<path fill="#ddb467" d="M10 1h4l1 3 2 1 3-1 2 3-2 3v4l2 3-2 3-3-1-2 1-1 3h-4l-1-3-2-1-3 1-2-3 2-3v-4L2 7l2-3 3 1 2-1z"/>
    <circle cx="12" cy="12" r="5" fill="#412c19" stroke="#fff1bc"/>`,
};

function icon(name: keyof typeof symbols): string {
  return `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" stroke="#25170d" stroke-width="1.25" stroke-linejoin="round">${symbols[name]}</svg>`;
}

export function duelTools(logOpen: boolean, hasAnte: boolean): string {
  return `<div class="sh-duel-tools">
    ${hasAnte ? `<button type="button" class="sh-bevel-btn" data-open-panel="ante" aria-label="Ante" aria-haspopup="dialog" title="View ante">
      <span class="sh-ante-icon" aria-hidden="true">♦</span>
    </button>` : ''}
    <button type="button" class="sh-bevel-btn" data-action="toggle-log" aria-label="Duel Log" title="Duel Log" aria-pressed="${logOpen}">${icon('log')}</button>
    <button type="button" class="sh-bevel-btn" data-action="toggle-menu" aria-label="Duel Options" aria-haspopup="dialog" title="Options, speed and priority (Esc clears combat selections first)">${icon('menu')}</button>
  </div>`;
}

function title(seat: SeatId, zone: Zone): string {
  return `${seat === 'player' ? 'Your' : 'Opponent’s'} ${labels[zone]}`;
}

// Never derive a zone from search options, previous observations or deck lists.
function contents(view: ObservableDuelView, seat: SeatId, zone: Zone): {
  count: number; cards: readonly ObservableCard[];
} {
  const side = seat === 'player' ? view.self : view.opponent;
  if (zone === 'library') return { count: side.libraryCount, cards: [] };
  if (zone === 'hand') return seat === 'player'
    ? { count: view.self.hand.length, cards: view.self.hand }
    : { count: view.opponent.handCount, cards: view.opponent.revealedHandCards };
  return { count: side[zone].length, cards: side[zone] };
}

export function zoneButtons(view: ObservableDuelView, seat: SeatId): string {
  return `<div class="sh-zones">${(Object.keys(labels) as Zone[]).map(zone => {
    const { count } = contents(view, seat, zone);
    const label = `${title(seat, zone)} (${count})`;
    return `<button type="button" data-open-pile="${seat}:${zone}" aria-label="${label}" title="${label}" aria-haspopup="dialog">${icon(zone)}<b>${count}</b></button>`;
  }).join('')}</div>`;
}

export function zoneInspector(view: ObservableDuelView, { seat, zone }: ZonePanel): string {
  const { count, cards } = contents(view, seat, zone);
  const known = cards.some(card => card.cardName);
  const tiles = Array.from({ length: count }, (_, index) => {
    const card = cards[index];
    if (!card?.cardName) {
      return `<div class="sh-zone-back" role="img" aria-label="Hidden card">${renderCardFacePlaceholderHtml({ cardName: '', hidden: true })}</div>`;
    }
    const name = escapeHtml(card.cardName);
    return `<button type="button" data-inspect-card="${name}" data-choice-key="inspect:${escapeHtml(card.objectId)}"
      aria-label="Inspect ${name}, card ${index + 1}">${renderCardFacePlaceholderHtml(card, 'hand')}</button>`;
  });
  return `<div class="sh-modal-backdrop" data-close-pile="backdrop">
    <div class="sh-modal sh-zone-panel stone-frame" role="dialog" aria-modal="true" aria-labelledby="zone-title">
      <div class="sh-modal-header-row">
        <h2 class="sh-modal-title" id="zone-title">${title(seat, zone)} (${count})</h2>
        <button type="button" class="sh-bevel-btn" data-close-pile="btn">Close</button>
      </div>
      ${!count ? '<p class="sh-modal-sub">This zone is empty.</p>' : `
        <p class="sh-modal-sub">${known ? 'Tap a card to inspect it.' : 'Card faces are hidden.'}</p>
        <div class="sh-choice-grid sh-zone-grid">${tiles.join('')}</div>`}
    </div>
  </div>`;
}
