/**
 * New Shandalar — Authentic 1997 MicroProse Shandalar Card Renderer.
 *
 * - Real `5:7` full-frame classic 1997 MTG cards (Scryfall `normal` 4ED / Beta scans
 *   with seamless classic bordered `5:7` SVG card fallback).
 * - True `90°` sideways tapping inside self-spacing `.sh-card-slot` containers so
 *   sideways tapped cards NEVER overlap neighboring cards or lanes.
 * - Physical offset stacked basic land cards (real `5:7` cards with tiny corner `×N`
 *   numeral — ZERO horizontal rounded web pills!).
 * - Zero battlefield badge soup: normal cards stay clean and readable; ONLY modified /
 *   damaged P/T overrides and active counters show tiny unobtrusive corner numerals.
 * - Dedicated permanent Left-Column Full-Card Zoom panel (Desktop & Fold) + clean
 *   beveled stone Card Zoom modal for Phone (`<=600px`).
 */

import { shandalar1997DuelUrl } from '../contracts/assets';
import type {
  ManaColor,
  ManaSymbol,
  ObjectId,
  ObservableCard,
  ObservablePermanent,
} from '../contracts/duel-port';
import {
  cardArtLoader,
  getClassicCardBackSvg,
  mountCardFace,
  type CardFaceHandle,
  type CardFaceModel,
  type CardManifestEntry,
} from '../cards';

export type FrameTone = 'W' | 'U' | 'B' | 'R' | 'G' | 'multi' | 'artifact' | 'land';

export interface HandCardRenderState {
  readonly castable: boolean;
  readonly playableLand: boolean;
  readonly selected: boolean;
  readonly autoTapWarning?: string | null;
}

export interface PermanentRenderState {
  readonly activatable: boolean;
  readonly legalTarget: boolean;
  readonly selectedTarget: boolean;
  readonly legalAttacker: boolean;
  readonly selectedAttacker: boolean;
  readonly legalBlocker: boolean;
  readonly selectedBlocker: boolean;
  readonly autoTapPreview: boolean;
  readonly autoTapPip?: ManaSymbol | null;
  readonly autoTapWarning?: boolean;
  readonly showSummoningSickness?: boolean;
  readonly isLand?: boolean;
}

export interface LandStackGroup {
  readonly key: string;
  readonly cardName: string;
  readonly tapped: boolean;
  readonly permanents: readonly ObservablePermanent[];
  readonly manaColor: ManaSymbol;
  readonly activatable: boolean;
  readonly legalTarget: boolean;
  readonly selectedTarget: boolean;
  readonly autoTapCount: number;
  readonly autoTapWarning: boolean;
}

// ---------------------------------------------------------------------------
// Classification & Mana Helpers
// ---------------------------------------------------------------------------

export function getFrameTone(
  colors: readonly ManaColor[],
  typeLine: string,
  cardName?: string,
): FrameTone {
  const tl = typeLine.toLowerCase();
  if (tl.includes('land')) return 'land';
  if (colors.length > 1) return 'multi';
  if (colors.length === 1) return colors[0];
  if (tl.includes('artifact')) return 'artifact';
  const n = (cardName ?? '').toLowerCase();
  if (n === 'plains' || n === 'island' || n === 'swamp' || n === 'mountain' || n === 'forest') {
    return 'land';
  }
  return 'artifact';
}

export function getBasicLandManaSymbol(cardName: string): ManaSymbol {
  const n = cardName.trim().toLowerCase();
  if (n === 'plains') return 'W';
  if (n === 'island') return 'U';
  if (n === 'swamp') return 'B';
  if (n === 'mountain') return 'R';
  if (n === 'forest') return 'G';
  return 'C';
}

export function isStackableBasicLand(perm: ObservablePermanent): boolean {
  const tl = perm.typeLine.toLowerCase();
  const isBasic =
    tl.includes('basic land') ||
    ['plains', 'island', 'swamp', 'mountain', 'forest'].includes(perm.cardName.toLowerCase());
  if (!isBasic) return false;
  if (perm.attachments.length > 0) return false;
  if (perm.chosenValue || Object.keys(perm.counters).length > 0) return false;
  if (perm.power !== null || perm.toughness !== null) return false;
  return true;
}

export function parseManaSymbols(manaCost: string): string[] {
  if (!manaCost) return [];
  const matches = manaCost.match(/\{[^}]+\}/g);
  if (matches && matches.length > 0) {
    return matches.map((m) => m.slice(1, -1).toUpperCase());
  }
  return manaCost
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => s.toUpperCase());
}

const MANA_SPRITE_INDEX: Readonly<Record<string, number>> = {
  X: 0,
  '0': 1,
  '1': 2,
  '2': 3,
  '3': 4,
  '4': 5,
  '5': 6,
  '6': 7,
  '7': 8,
  '8': 9,
  '9': 10,
  '10': 11,
  '11': 12,
  '12': 13,
  '13': 14,
  '14': 15,
  '15': 16,
  '16': 17,
  '17': 18,
  '18': 19,
  '19': 20,
  '20': 21,
  C: 29,
  B: 30,
  U: 31,
  G: 32,
  R: 33,
  W: 34,
  T: 35,
};

const MANA_LABEL_MAP: Readonly<Record<string, string>> = {
  W: 'White Mana',
  U: 'Blue Mana',
  B: 'Black Mana',
  R: 'Red Mana',
  G: 'Green Mana',
  C: 'Colorless Mana',
  T: 'Tap',
  X: 'X Mana',
};

export function createManaSymbolSvg(token: string, size: 'xs' | 'sm' | 'md' = 'sm'): string {
  const sym = token.toUpperCase();
  const cls = `sh-mana-sym sh-mana-sym--${size}`;
  const spriteIdx = MANA_SPRITE_INDEX[sym];

  if (spriteIdx !== undefined) {
    const posPct = ((spriteIdx / 63) * 100).toFixed(4);
    const label = MANA_LABEL_MAP[sym] ?? `${sym} Mana`;
    const sheetUrl = shandalar1997DuelUrl('manasymbols');
    return `<span class="${cls} sh-mana-sprite pixel-art sh-mana--${escapeHtml(sym)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" style="background-image:url('${escapeHtml(sheetUrl)}');background-position:${posPct}% 0%;"></span>`;
  }

  const safe = escapeHtml(sym.slice(0, 3));
  return `<span class="${cls} sh-mana--generic" title="${safe} Mana" aria-label="${safe}">${safe}</span>`;
}

export function renderManaCostHtml(manaCost: string, size: 'xs' | 'sm' | 'md' = 'sm'): string {
  const symbols = parseManaSymbols(manaCost);
  if (symbols.length === 0) return '';
  return `<span class="sh-mana-cost">${symbols.map((s) => createManaSymbolSvg(s, size)).join('')}</span>`;
}

export function renderOracleTextHtml(text: string): string {
  if (!text) return '';
  const escaped = escapeHtml(text);
  const withSymbols = escaped.replace(/\{([^}]+)\}/g, (_m, tok: string) =>
    createManaSymbolSvg(tok, 'xs'),
  );
  return withSymbols
    .split(/\n+/)
    .map((para) => `<p>${para}</p>`)
    .join('');
}

// Keep keyword helpers exported for API compatibility
export function resolveKeywordVisual(rawKeyword: string): {
  readonly label: string;
  readonly short: string;
  readonly cls: string;
  readonly svg: string;
  readonly description: string;
} {
  return {
    label: rawKeyword,
    short: rawKeyword.slice(0, 4).toUpperCase(),
    cls: 'kw-generic',
    svg: '',
    description: rawKeyword,
  };
}

export function renderKeywordChipsHtml(_keywords: readonly string[], _compact = true): string {
  return '';
}

// ---------------------------------------------------------------------------
// Real `5:7` Classic Hand Card Element
// ---------------------------------------------------------------------------

export function createHandCardElement(
  card: ObservableCard,
  state: HandCardRenderState,
  index: number,
  faceHandles?: CardFaceHandle[],
): HTMLElement {
  const entry = cardArtLoader.getEntry(card.cardName);
  const colors = card.colors.length ? card.colors : entry?.colors ?? [];
  const typeLine = card.typeLine || entry?.typeLine || '';
  const manaCost = card.manaCost || entry?.manaCost || '';

  const el = document.createElement('button');
  el.type = 'button';
  el.className = [
    'sh-tcard',
    'sh-hand-card',
    state.castable ? 'is-castable' : '',
    state.playableLand ? 'is-playable-land' : '',
    state.selected ? 'is-selected' : '',
    !state.castable && !state.playableLand ? 'is-unplayable' : '',
  ]
    .filter(Boolean)
    .join(' ');

  el.dataset.objectId = card.objectId;
  el.dataset.cardName = card.cardName;
  el.dataset.handIndex = String(index);
  el.setAttribute('aria-label', `${card.cardName}${manaCost ? `, ${manaCost}` : ''}`);

  const model: CardFaceModel = {
    cardName: card.cardName,
    scryfallId: entry?.scryfallId,
    preferredSet: entry?.preferredSet,
    colors,
    typeLine,
    manaCost,
    oracleText: cardArtLoader.getOracleText(card.cardName),
    power: entry?.power ?? null,
    toughness: entry?.toughness ?? null,
    keywords: entry?.keywords,
  };
  const handle = mountCardFace(el, model, 'hand');
  faceHandles?.push(handle);

  if (state.autoTapWarning) {
    el.insertAdjacentHTML(
      'beforeend',
      `<span class="sh-autotap-warn-badge">${escapeHtml(state.autoTapWarning)}</span>`,
    );
  }

  return el;
}

// ---------------------------------------------------------------------------
// Real `5:7` Classic Battlefield Permanent Card (True 90° Sideways Tapping!)
// ---------------------------------------------------------------------------

interface Attachment {
  card: ObservablePermanent;
  parent: ObservablePermanent;
}

export function groupAttachments(battlefield: readonly ObservablePermanent[]) {
  const byId = new Map(battlefield.map(p => [p.objectId, p]));
  const attachments = new Map<ObjectId, Attachment[]>();
  const tucked = new Set<ObjectId>();
  for (const card of battlefield) {
    const parent = card.attachedToId && byId.get(card.attachedToId);
    if (!parent) continue;

    // An Aura can enchant another Aura. Keep the chain with its root but
    // preserve each link for inspection. Cycles have no root to tuck under.
    let root = parent;
    const seen = new Set([card.objectId]);
    while (root.attachedToId && !seen.has(root.objectId)) {
      const next = byId.get(root.attachedToId);
      if (!next) break;
      seen.add(root.objectId);
      root = next;
    }
    if (seen.has(root.objectId)) continue;
    const list = attachments.get(root.objectId) ?? [];
    list.push({ card, parent });
    attachments.set(root.objectId, list);
    tucked.add(card.objectId);
  }
  return { attachments, tucked };
}

// Use the observable battlefield order consistently in piles, targeting and inspection.
export function permanentLabel(card: ObservablePermanent, battlefield: readonly ObservablePermanent[]): string {
  const copies = battlefield.filter(p => p.cardName === card.cardName);
  const index = copies.findIndex(p => p.objectId === card.objectId);
  return copies.length > 1 && index >= 0 ? `${card.cardName} (Copy\u00a0${index + 1})` : card.cardName;
}

function bindPilePicker(trigger: HTMLButtonElement, list: HTMLElement, title: string, quickTap?: () => void): void {
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'sh-bevel-btn sh-pile-close';
  close.textContent = 'Close';
  const heading = document.createElement('strong');
  heading.textContent = title;
  list.classList.add('sh-pile-choices');
  list.setAttribute('aria-label', title);
  list.prepend(heading, close);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    if (quickTap && event.detail && !event.shiftKey) {
      quickTap();
      return;
    }
    list.showPopover();
    const choice = list.querySelector<HTMLButtonElement>('.is-legal-target, .is-activatable') ??
      list.querySelector<HTMLButtonElement>('.sh-tcard');
    choice?.focus();
  });
  list.addEventListener('beforetoggle', (event) => {
    trigger.setAttribute('aria-expanded', String((event as ToggleEvent).newState === 'open'));
  });
  list.addEventListener('keydown', (event) => {
    if (!list.matches(':popover-open')) return;
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      list.hidePopover();
      trigger.focus({ preventScroll: true });
    }
  });
  list.addEventListener('focusout', (event) => {
    if (list.matches(':popover-open') && event.relatedTarget instanceof Node && !list.contains(event.relatedTarget)) {
      list.hidePopover();
    }
  });
  list.addEventListener('click', (event) => {
    if (!list.matches(':popover-open') || !(event.target instanceof Element && event.target.closest('button'))) return;
    list.hidePopover();
    trigger.focus({ preventScroll: true });
  }, true);
}

type BindPermanent = (button: HTMLButtonElement, card: ObservablePermanent) => void;

export function tuckAttachments(
  slot: HTMLElement,
  host: ObservablePermanent,
  cards: readonly Attachment[] | undefined,
  battlefield: readonly ObservablePermanent[],
  bind: BindPermanent,
  faces: CardFaceHandle[],
): HTMLElement {
  if (!cards?.length) return slot;
  const group = document.createElement('div');
  group.className = 'sh-enchanted';
  const row = document.createElement('div');
  row.className = 'sh-aura-row';
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'sh-aura-more';
  const count = document.createElement('span');
  count.className = 'sh-aura-title';
  count.textContent = `Auras ×${cards.length}`;
  more.append(count);
  more.setAttribute('aria-label', `Choose among ${cards.length} Auras on ${permanentLabel(host, battlefield)}`);
  if (cards.length > 1) faces.push(mountCardFace(more, cards[0].card, 'tile'));
  bindPilePicker(more, row, `Auras on ${host.cardName}`);
  for (const { card, parent } of cards) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sh-tcard sh-perm sh-aura-tuck';
    button.dataset.objectId = card.objectId;
    button.dataset.cardName = card.cardName;
    button.dataset.hostId = parent.objectId;
    button.dataset.color = card.colors[0] ?? '';
    const side = card.controller === 'player' ? 'Your' : 'Foe’s';
    if (card.controller !== host.controller) button.dataset.controller = card.controller === 'player' ? 'You' : 'Foe';
    button.title = `${side} ${permanentLabel(card, battlefield)} on ${permanentLabel(parent, battlefield)}`;
    button.setAttribute('aria-label', button.title);
    const title = document.createElement('span');
    title.className = 'sh-aura-title';
    title.textContent = card.cardName;
    const details = document.createElement('span');
    details.textContent = permanentLabel(card, battlefield).slice(card.cardName.length) +
      (parent === host ? '' : ' on ' + permanentLabel(parent, battlefield));
    title.append(details);
    button.append(title);
    faces.push(mountCardFace(button, card, 'tile'));
    bind(button, card);
    row.append(button);
  }
  group.append(more, row, slot);
  return group;
}

export function landPicker(
  slot: HTMLElement, cards: readonly ObservablePermanent[], battlefield: readonly ObservablePermanent[],
  bind: BindPermanent, quickTap?: () => void,
): HTMLElement {
  const group = document.createElement('div');
  group.className = 'sh-land-pile';
  const list = document.createElement('div');
  list.popover = 'auto';
  const first = cards[0];
  const state = first.tapped ? 'Tapped' : 'Untapped';
  const trigger = slot.querySelector('button')!;
  if (quickTap) {
    trigger.title = 'Tap for mana · Hold to inspect or choose a copy';
    trigger.setAttribute('aria-description', trigger.title);
  }
  bindPilePicker(trigger, list, `${state} ${first.cardName} ×${cards.length}`, quickTap);
  for (const card of cards) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sh-tcard sh-land-choice';
    button.dataset.objectId = card.objectId;
    button.dataset.cardName = card.cardName;
    button.textContent = `${permanentLabel(card, battlefield)} · ${state}`;
    bind(button, card);
    list.append(button);
  }
  group.append(slot, list);
  return group;
}

export function createPermanentElement(
  perm: ObservablePermanent,
  state: PermanentRenderState,
  faceHandles?: CardFaceHandle[],
): HTMLElement {
  const entry = cardArtLoader.getEntry(perm.cardName);
  const colors = perm.colors.length ? perm.colors : entry?.colors ?? [];
  const typeLine = perm.typeLine || entry?.typeLine || '';
  const isCreature = perm.power !== null && perm.toughness !== null;

  // Wrapper slot reserves exact horizontal width when rotated 90° so tapped cards NEVER collide!
  // Corner overlays (P/T override, counters) live inside the unrotated slot so they stay upright.
  const slot = document.createElement('label');
  slot.className = [
    'sh-card-slot',
    state.isLand ? 'sh-card-slot--land' : '',
    perm.tapped ? 'is-tapped' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const el = document.createElement('button');
  el.type = 'button';
  el.className = [
    'sh-tcard',
    'sh-perm',
    state.isLand ? 'sh-land-card' : '',
    isCreature ? 'sh-perm--creature' : 'sh-perm--noncreature',
    perm.tapped ? 'is-tapped' : '',
    perm.summoningSick && isCreature && (state.showSummoningSickness ?? true) ? 'is-sick' : '',
    state.activatable ? 'is-activatable' : '',
    state.legalTarget ? 'is-legal-target' : '',
    state.selectedTarget ? 'is-selected-target' : '',
    state.legalAttacker ? 'is-legal-attacker' : '',
    state.selectedAttacker || perm.attackingSeat ? 'is-attacking' : '',
    state.legalBlocker ? 'is-legal-blocker' : '',
    state.selectedBlocker || (perm.blockingIds && perm.blockingIds.length > 0) ? 'is-blocking' : '',
    perm.blockedByIds && perm.blockedByIds.length > 0 ? 'is-blocked' : '',
    state.autoTapPreview ? 'is-autotap-preview' : '',
    state.autoTapWarning ? 'is-autotap-warning' : '',
  ]
    .filter(Boolean)
    .join(' ');

  el.dataset.objectId = perm.objectId;
  el.dataset.cardName = perm.cardName;
  const owner = perm.owner === perm.controller ? '' : perm.owner === 'player' ? 'Owned by you' : 'Owned by foe';
  if (owner) el.title = owner;
  el.setAttribute(
    'aria-label',
    `${perm.cardName}${isCreature ? ` ${perm.power}/${perm.toughness}` : ''}${perm.tapped ? ' (tapped)' : ''}${owner ? ', ' + owner : ''}`,
  );

  // Keep the live numbers legible on small or rotated scans.
  let ptOverrideHtml = '';
  if (isCreature && perm.power !== null && perm.toughness !== null) {
    const baseP = entry?.power != null ? Number(entry.power) : perm.power;
    const baseT = entry?.toughness != null ? Number(entry.toughness) : perm.toughness;
    const effectiveT = perm.toughness - perm.damageMarked;
    const isModified =
      perm.damageMarked > 0 ||
      (!Number.isNaN(baseP) && perm.power !== baseP) ||
      (!Number.isNaN(baseT) && perm.toughness !== baseT);

    if (!isModified) {
      ptOverrideHtml = `<span class="sh-pt-override is-printed">${perm.power}/${perm.toughness}</span>`;
    } else {
      const isDamaged = perm.damageMarked > 0;
      const isBuffed =
        !isDamaged &&
        ((!Number.isNaN(baseP) && perm.power > baseP) ||
          (!Number.isNaN(baseT) && perm.toughness > baseT));
      const cls = isDamaged
        ? 'sh-pt-override is-damaged'
        : isBuffed
          ? 'sh-pt-override is-buffed'
          : 'sh-pt-override is-debuffed';
      ptOverrideHtml = `<span class="${cls}" title="Live P/T: ${perm.power}/${effectiveT}${isDamaged ? ` (${perm.damageMarked} damage)` : ''}">${perm.power}/${effectiveT}</span>`;
    }
  }

  // Only show counter/regen chips when non-zero (zero clutter on clean cards!)
  const counterParts: string[] = [];
  if (perm.chosenValue) {
    counterParts.push(`<span class="sh-counter-tag" title="Chosen value">${escapeHtml(perm.chosenValue)}</span>`);
  }
  for (const [cType, count] of Object.entries(perm.counters)) {
    if (count === 0) continue;
    const shortType = cType === '+1/+1' || cType === '-1/-1' ? cType : cType.slice(0, 3);
    counterParts.push(
      `<span class="sh-counter-tag" title="${escapeHtml(cType)}: ${count}">${escapeHtml(shortType)}×${count}</span>`,
    );
  }
  if (perm.regenerationShields > 0) {
    counterParts.push(
      `<span class="sh-counter-tag is-regen" title="Regeneration shield active">Regen</span>`,
    );
  }

  const model: CardFaceModel = {
    cardName: perm.cardName,
    scryfallId: entry?.scryfallId,
    preferredSet: entry?.preferredSet,
    colors,
    typeLine,
    manaCost: perm.manaCost || entry?.manaCost,
    oracleText: cardArtLoader.getOracleText(perm.cardName),
    power: perm.power,
    toughness: perm.toughness,
    keywords: perm.keywords.length ? perm.keywords : entry?.keywords,
  };
  const handle = mountCardFace(el, model, 'tile');
  faceHandles?.push(handle);

  if (!state.isLand) slot.dataset.name = perm.cardName;
  slot.appendChild(el);
  if (counterParts.length || ptOverrideHtml) {
    slot.insertAdjacentHTML(
      'beforeend',
      `${counterParts.length ? `<div class="sh-counter-corner">${counterParts.join('')}</div>` : ''}${ptOverrideHtml}`,
    );
  }
  return slot;
}

// ---------------------------------------------------------------------------
// Real `5:7` Physical Stacked Basic Land Card (True 90° Sideways Tapping!)
// ---------------------------------------------------------------------------

export function createLandStackElement(
  group: LandStackGroup,
  faceHandles?: CardFaceHandle[],
): HTMLElement {
  const count = group.permanents.length;
  const representative = group.permanents[0];
  const entry = cardArtLoader.getEntry(group.cardName);

  const slot = document.createElement('label');
  slot.className = [
    'sh-card-slot',
    'sh-card-slot--land',
    group.tapped ? 'is-tapped' : '',
    count > 1 ? 'has-stack' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const el = document.createElement('button');
  el.type = 'button';
  el.className = [
    'sh-tcard',
    'sh-land-card',
    group.tapped ? 'is-tapped' : '',
    group.activatable ? 'is-activatable' : '',
    group.legalTarget ? 'is-legal-target' : '',
    group.selectedTarget ? 'is-selected-target' : '',
    group.autoTapCount > 0 ? 'is-autotap-preview' : '',
    group.autoTapWarning ? 'is-autotap-warning' : '',
    count >= 2 ? 'is-stack-2' : '',
    count >= 3 ? 'is-stack-3' : '',
    count >= 4 ? 'is-stack-4' : '',
  ]
    .filter(Boolean)
    .join(' ');

  el.dataset.objectId = representative.objectId;
  el.dataset.cardName = group.cardName;
  el.dataset.landStackKey = group.key;
  el.setAttribute(
    'aria-label',
    `${count > 1 ? `${count}× ` : ''}${group.cardName}${group.tapped ? ' (tapped)' : ''}`,
  );

  const countTag = count > 1 ? `<span class="sh-stack-numeral">×${count}</span>` : '';
  const tapTag =
    group.autoTapCount > 0
      ? `<span class="sh-autotap-corner">Tap ${group.autoTapCount}</span>`
      : '';

  const model: CardFaceModel = {
    cardName: group.cardName,
    scryfallId: entry?.scryfallId,
    preferredSet: entry?.preferredSet,
    colors: representative.colors.length ? representative.colors : entry?.colors,
    typeLine: representative.typeLine || entry?.typeLine,
    manaCost: entry?.manaCost ?? '',
    oracleText: cardArtLoader.getOracleText(group.cardName),
    keywords: entry?.keywords,
  };
  const handle = mountCardFace(el, model, 'tile');
  faceHandles?.push(handle);

  slot.appendChild(el);
  if (countTag || tapTag) {
    slot.insertAdjacentHTML('beforeend', `${countTag}${tapTag}`);
  }
  return slot;
}

// ---------------------------------------------------------------------------
// Classic 1997 Card Zoom Modal (Phone tap-to-zoom / right-click pinned inspect)
// ---------------------------------------------------------------------------

// Vector faces load asynchronously and use a fixed printing area. Fit their
// lettering after mount and rotation, with full-size text available separately.
function fitInspectionText(face: HTMLElement): () => void {
  const fit = () => {
    if (!face.offsetWidth) return;
    for (const text of face.querySelectorAll<HTMLElement>('.sh-vface-title, .sh-vface-type, .sh-vface-rulesbox')) {
      text.style.removeProperty('font-size');
      let size = parseFloat(getComputedStyle(text).fontSize);
      while (size > 5 && (text.scrollHeight > text.clientHeight || text.scrollWidth > text.clientWidth)) {
        size -= 0.5;
        text.style.fontSize = size + 'px';
      }
    }
  };
  const resize = new ResizeObserver(fit);
  resize.observe(face);
  const changes = new MutationObserver(fit);
  changes.observe(face, { childList: true, subtree: true });
  document.fonts.addEventListener('loadingdone', fit);
  return () => {
    resize.disconnect();
    changes.disconnect();
    document.fonts.removeEventListener('loadingdone', fit);
  };
}

export class CardInspectorPopover {
  private readonly root: HTMLElement;
  private readonly onVisibilityChange?: (open: boolean) => void;
  private currentCardName: string | null = null;
  private isOpen = false;
  private backdropPointerDown = false;
  private previousActiveElement: HTMLElement | null = null;
  private faceHandle: CardFaceHandle | null = null;
  private showSeq = 0;
  private stopFitting?: () => void;
  private removeLiftFocusGuard: (() => void) | null = null;

  constructor(
    host: HTMLElement,
    options?: { readonly onVisibilityChange?: (open: boolean) => void },
    private readonly battlefield?: () => readonly ObservablePermanent[],
  ) {
    this.onVisibilityChange = options?.onVisibilityChange;
    this.root = document.createElement('div');
    this.root.className = 'sh-zoom-modal-backdrop';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Card Zoom');
    this.root.tabIndex = -1;
    this.root.hidden = true;
    this.root.addEventListener('pointerdown', (ev) => {
      this.backdropPointerDown = ev.target === this.root;
    });
    this.root.addEventListener('click', (ev) => {
      const shouldClose = ev.target === this.root && this.backdropPointerDown;
      this.backdropPointerDown = false;
      if (shouldClose) {
        this.hide();
      }
    });
    host.appendChild(this.root);
  }

  show(
    card:
      | ObservableCard
      | ObservablePermanent
      | {
          cardName: string;
          manaCost?: string;
          typeLine?: string;
          colors?: readonly ManaColor[];
        },
    _anchorRect?: DOMRect | null,
    _pinned = true,
    chooseCopy?: () => void,
  ): void {
    const seq = ++this.showSeq;
    this.stopFitting?.();
    this.faceHandle?.dispose();
    this.faceHandle = null;

    const entry: CardManifestEntry | undefined = cardArtLoader.getEntry(card.cardName);
    const colors = card.colors?.length ? card.colors : entry?.colors ?? [];
    const typeLine = card.typeLine || entry?.typeLine || '';
    const manaCost = card.manaCost || entry?.manaCost || '';
    const oracle = cardArtLoader.getOracleText(card.cardName) ?? '';
    const perm = isPermanent(card) ? card : null;
    const statusLine = formatLivePermanentStatus(perm, entry, this.battlefield?.());
    const power = entry?.power ?? perm?.power;
    const toughness = entry?.toughness ?? perm?.toughness;

    if (!this.isOpen) {
      this.previousActiveElement =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    this.backdropPointerDown = false;
    this.currentCardName = card.cardName;
    this.isOpen = true;
    this.root.hidden = false;

    this.root.setAttribute('aria-label', card.cardName);
    this.root.innerHTML = `
      <div class="sh-zoom-modal stone-frame">
        <div class="sh-zoom-modal-bar">
          <button type="button" class="sh-bevel-btn" data-read-oracle aria-pressed="false">Oracle text</button>
          ${chooseCopy ? '<button type="button" class="sh-bevel-btn" data-choose-copy>Choose copy</button>' : ''}
          <button type="button" class="sh-bevel-btn" data-close-zoom="true">Close</button>
        </div>
        <div class="sh-zoom-modal-face" data-zoom-modal-face="true"></div>
        <div class="sh-zoom-modal-meta parchment-panel" hidden>
          <div class="sh-zoom-meta-head"><strong>${escapeHtml(card.cardName)}</strong>${renderManaCostHtml(manaCost, 'sm')}</div>
          <div class="sh-zoom-meta-type">${escapeHtml(typeLine)}
            ${power != null && toughness != null ? ` · ${escapeHtml(String(power))}/${escapeHtml(String(toughness))}` : ''}
          </div>
          <div class="sh-zoom-meta-oracle" data-zoom-oracle="true">${oracle ? renderOracleTextHtml(oracle) : ''}</div>
        </div>
        ${statusLine ? `<div class="sh-zoom-meta-status">${escapeHtml(statusLine)}</div>` : ''}
      </div>
    `;

    const read = this.root.querySelector<HTMLButtonElement>('[data-read-oracle]')!;
    const meta = this.root.querySelector<HTMLElement>('.sh-zoom-modal-meta')!;
    const faceHost = this.root.querySelector<HTMLElement>('[data-zoom-modal-face]')!;
    read.addEventListener('click', () => {
      faceHost.hidden = !faceHost.hidden;
      meta.hidden = !faceHost.hidden;
      read.setAttribute('aria-pressed', String(faceHost.hidden));
      read.textContent = faceHost.hidden ? 'Show card' : 'Oracle text';
      read.closest('.sh-zoom-modal')!.scrollTop = 0;
    });

    const model: CardFaceModel = {
      cardName: card.cardName,
      scryfallId: entry?.scryfallId,
      preferredSet: entry?.preferredSet,
      colors,
      typeLine,
      manaCost,
      oracleText: oracle || undefined,
      power: power ?? null,
      toughness: toughness ?? null,
      keywords: perm?.keywords.length ? perm.keywords : entry?.keywords,
    };

    this.stopFitting = fitInspectionText(faceHost);
    this.faceHandle = mountCardFace(faceHost, model, 'inspect');

    if (!oracle) {
      void cardArtLoader.ensureDisplayRulesLoaded().then(() => {
        if (!this.isOpen || seq !== this.showSeq) return;
        const loadedOracle = cardArtLoader.getOracleText(card.cardName) ?? '';
        if (!loadedOracle) return;
        const oracleEl = this.root.querySelector<HTMLElement>('[data-zoom-oracle]');
        if (oracleEl) {
          oracleEl.innerHTML = renderOracleTextHtml(loadedOracle);
          oracleEl.hidden = false;
        }
        this.faceHandle?.update({ ...model, oracleText: loadedOracle }, 'inspect');
      });
    }

    this.root.querySelector('[data-choose-copy]')?.addEventListener('click', () => {
      this.hide();
      chooseCopy?.();
    });
    const closeBtn = this.root.querySelector<HTMLButtonElement>('[data-close-zoom]');
    closeBtn?.addEventListener('click', () => this.hide());
    this.onVisibilityChange?.(true);

    const ensureCloseFocus = (): void => {
      if (!this.isOpen || seq !== this.showSeq || !closeBtn?.isConnected) return;
      const active = document.activeElement;
      if (!active || active === this.root || !this.root.contains(active)) {
        closeBtn.focus({ preventScroll: true });
      }
    };

    closeBtn?.focus({ preventScroll: true });
    requestAnimationFrame(ensureCloseFocus);

    this.removeLiftFocusGuard?.();
    const onPointerLift = (): void => {
      if (!this.isOpen || seq !== this.showSeq) return;
      if (!this.backdropPointerDown) {
        window.setTimeout(ensureCloseFocus, 0);
        requestAnimationFrame(ensureCloseFocus);
      }
    };
    window.addEventListener('pointerup', onPointerLift, true);
    window.addEventListener('touchend', onPointerLift, true);
    this.removeLiftFocusGuard = () => {
      window.removeEventListener('pointerup', onPointerLift, true);
      window.removeEventListener('touchend', onPointerLift, true);
    };
  }

  hide(): void {
    const wasOpen = this.isOpen;
    this.showSeq += 1;
    this.stopFitting?.();
    this.stopFitting = undefined;
    this.removeLiftFocusGuard?.();
    this.removeLiftFocusGuard = null;
    this.faceHandle?.dispose();
    this.faceHandle = null;
    this.isOpen = false;
    this.backdropPointerDown = false;
    this.currentCardName = null;
    this.root.hidden = true;
    this.onVisibilityChange?.(false);
    const active = document.activeElement;
    if (
      wasOpen &&
      (!active || active === document.body || this.root.contains(active)) &&
      this.previousActiveElement?.isConnected &&
      this.previousActiveElement.offsetParent !== null
    ) {
      this.previousActiveElement.focus({ preventScroll: true });
    }
    this.previousActiveElement = null;
  }

  get element(): HTMLElement {
    return this.root;
  }

  get visible(): boolean {
    return this.isOpen;
  }

  get pinned(): boolean {
    return this.isOpen;
  }

  get inspectedCardName(): string | null {
    return this.currentCardName;
  }

  destroy(): void {
    this.stopFitting?.();
    this.removeLiftFocusGuard?.();
    this.removeLiftFocusGuard = null;
    this.faceHandle?.dispose();
    this.faceHandle = null;
    this.root.remove();
  }
}

/** Formats concise live status line for the Left-Column Permanent Card Zoom. */
export function formatLivePermanentStatus(
  perm: ObservablePermanent | null,
  entry?: CardManifestEntry,
  battlefield: readonly ObservablePermanent[] = [],
): string {
  if (!perm) return '';
  const parts: string[] = [];
  if (perm.owner !== perm.controller) parts.push(perm.owner === 'player' ? 'Owned by you' : 'Owned by foe');
  if (perm.power !== null && perm.toughness !== null) {
    const baseP = entry?.power != null ? Number(entry.power) : perm.power;
    const baseT = entry?.toughness != null ? Number(entry.toughness) : perm.toughness;
    if (perm.power !== baseP || perm.toughness !== baseT) {
      parts.push(`Live P/T ${perm.power}/${perm.toughness}`);
    }
  }
  if (perm.damageMarked > 0) parts.push(`${perm.damageMarked} dmg`);
  if (perm.tapped) parts.push('Tapped');
  if (perm.attackingSeat) parts.push('Attacking');
  if (perm.blockingIds?.length) parts.push('Blocking');
  if (perm.summoningSick && perm.power !== null) parts.push('Summoning Sickness');
  if (perm.chosenValue) parts.push(`Chosen ${perm.chosenValue}`);
  if (perm.regenerationShields > 0) parts.push(`Regen ×${perm.regenerationShields}`);
  for (const [ct, n] of Object.entries(perm.counters)) {
    if (n !== 0) parts.push(`${ct} ×${n}`);
  }
  const host = perm.attachedToId && battlefield.find((p) => p.objectId === perm.attachedToId);
  const label = permanentLabel(perm, battlefield);
  if (label !== perm.cardName) parts.unshift(label.slice(perm.cardName.length).trim());
  if (host) parts.push(`Attached to ${permanentLabel(host, battlefield)} · ${perm.controller === 'player' ? 'Your Aura' : 'Foe’s Aura'}`);
  const attachedNames = battlefield.filter((p) => p.attachedToId === perm.objectId).map(p => permanentLabel(p, battlefield));
  if (attachedNames.length > 0) {
    parts.push(`Enchanted: ${attachedNames.join(', ')}`);
  }
  return parts.join(' · ');
}

export function getCardBackImageSrc(): string {
  return getClassicCardBackSvg();
}

function isPermanent(card: unknown): card is ObservablePermanent {
  return Boolean(card && typeof card === 'object' && 'tapped' in card);
}

export function escapeHtml(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
