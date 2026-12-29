/**
 * New Shandalar — Authentic 1997 MicroProse `DECK.EXE` 3-Column Deck Builder (`deckbuilder-screen.ts`).
 *
 * Left: Permanent large 5:7 classic MTG Card Zoom + compact deck counts + Auto-Land + Done.
 * Center: Visual grid of real 5:7 full-frame classic MTG cards on dark forest-green felt
 *         with minimal W/U/B/R/G/Art/Land filters, Search, and Sort.
 * Right: Clean scrollable Deck List (`4x Lightning Bolt`) + `Deck 1 | 2 | 3` selector.
 */

import {
  BASIC_LAND_NAMES,
  DIFFICULTY_CONFIGS,
  RESTRICTED_POWER_CARDS,
  type AudioManagerPort,
  type CampaignState,
  type DeckEntry,
  type DeckLoadout,
  type ManaColor,
  type Pack0CardEntry,
} from '../contracts/index.ts';
import { campaignStore } from '../state/index.ts';
import {
  createCardViewToggleControl,
  type CardViewToggleHandle,
} from '../cards/index.ts';
import {
  ALL_MANA_COLORS,
  BASIC_LAND_BY_COLOR,
  bindCardFacePlaceholders,
  buildCardFaceModel,
  escapeHtml,
  getMaxCopiesForCard,
  mountCardFace,
  openCardInspector,
  registerScreenCardIndex,
  renderCardFacePlaceholderHtml,
  renderColorPip,
  renderManaCost,
  showScreenToast,
  type CardFaceHandle,
  type ScreenHandle,
} from './ui-helpers.ts';

const deckViewKey = 'new-shandalar:deck-view';

function prefersImages(): boolean {
  try {
    return localStorage.getItem(deckViewKey) === 'images';
  } catch {
    return false;
  }
}

export interface DeckBuilderScreenProps {
  readonly container: HTMLElement;
  readonly state: CampaignState;
  readonly cardIndex: ReadonlyMap<string, Pack0CardEntry>;
  readonly audio: AudioManagerPort;
  readonly returnLabel?: string;
  onDeckChanged?(state: CampaignState): void | Promise<void>;
  onClose(): void | Promise<void>;
}

type ColorFilter = 'ALL' | ManaColor | 'A' | 'L' | 'NEW';
type SortMode = 'name' | 'cost' | 'type';

const DUAL_LAND_COLORS: Readonly<Record<string, readonly [ManaColor, ManaColor]>> = {
  Tundra: ['W', 'U'],
  'Underground Sea': ['U', 'B'],
  Badlands: ['B', 'R'],
  Taiga: ['R', 'G'],
  Savannah: ['G', 'W'],
  Scrubland: ['W', 'B'],
  'Volcanic Island': ['U', 'R'],
  Bayou: ['B', 'G'],
  Plateau: ['R', 'W'],
  'Tropical Island': ['G', 'U'],
};

const ANY_COLOR_LANDS = new Set(['City of Brass', 'Gem Bazaar']);

function isLandCard(card: Pack0CardEntry | undefined, cardName: string): boolean {
  if (BASIC_LAND_NAMES.includes(cardName)) return true;
  if (cardName in DUAL_LAND_COLORS || ANY_COLOR_LANDS.has(cardName)) return true;
  return Boolean(card?.typeLine.toLowerCase().includes('land'));
}

function countSpellColorPips(
  entries: readonly DeckEntry[],
  cardIndex: ReadonlyMap<string, Pack0CardEntry>,
): Record<ManaColor, number> {
  const pips: Record<ManaColor, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const entry of entries) {
    const card = cardIndex.get(entry.cardName);
    if (!card || isLandCard(card, entry.cardName)) continue;
    const matches = card.manaCost.match(/\{[WUBRG]\}/gi) ?? [];
    for (const m of matches) {
      const c = m[1]?.toUpperCase() as ManaColor;
      if (c in pips) pips[c] += entry.count;
    }
  }
  return pips;
}

function countLandManaSources(
  entries: readonly DeckEntry[],
  cardIndex: ReadonlyMap<string, Pack0CardEntry>,
): Record<ManaColor, number> {
  const sources: Record<ManaColor, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const entry of entries) {
    const name = entry.cardName;
    if (name === 'Plains') sources.W += entry.count;
    else if (name === 'Island') sources.U += entry.count;
    else if (name === 'Swamp') sources.B += entry.count;
    else if (name === 'Mountain') sources.R += entry.count;
    else if (name === 'Forest') sources.G += entry.count;
    else if (name in DUAL_LAND_COLORS) {
      const [c1, c2] = DUAL_LAND_COLORS[name]!;
      sources[c1] += entry.count;
      sources[c2] += entry.count;
    } else if (ANY_COLOR_LANDS.has(name)) {
      for (const c of ALL_MANA_COLORS) sources[c] += entry.count;
    } else {
      const card = cardIndex.get(name);
      if (card && isLandCard(card, name)) {
        for (const c of card.colors) sources[c] += entry.count;
      }
    }
  }
  return sources;
}

export function evaluateDeckLegality(
  deck: DeckLoadout,
  state: CampaignState,
): { legal: boolean; totalCards: number; minSize: number; issues: string[] } {
  const minSize = DIFFICULTY_CONFIGS[state.difficulty].minDeckSize;
  const issues: string[] = [];
  let totalCards = 0;

  for (const entry of deck.cards) {
    totalCards += entry.count;
    const isBasic = BASIC_LAND_NAMES.includes(entry.cardName);
    const maxCopies = getMaxCopiesForCard(state, entry.cardName);
    if (!isBasic && entry.count > maxCopies) {
      issues.push(`${entry.cardName}: ${entry.count}/${maxCopies}`);
    }
    const owned = state.collection[entry.cardName] ?? 0;
    if (!isBasic && entry.count > owned) {
      issues.push(`${entry.cardName}: own ${owned}`);
    }
  }

  if (totalCards < minSize) {
    issues.unshift(`Need ${minSize - totalCards} more (min ${minSize})`);
  }

  return {
    legal: issues.length === 0,
    totalCards,
    minSize,
    issues,
  };
}

export function computeAutoBalancedLands(
  deck: DeckLoadout,
  state: CampaignState,
  cardIndex: ReadonlyMap<string, Pack0CardEntry>,
  targetSize: 40 | 60,
): { nextCards: DeckEntry[]; landCount: number; summary: string } {
  const lockedSet = new Set(deck.lockedLands);
  const nonLandEntries: DeckEntry[] = [];
  const lockedLandEntries: DeckEntry[] = [];

  for (const entry of deck.cards) {
    const card = cardIndex.get(entry.cardName);
    if (isLandCard(card, entry.cardName)) {
      if (lockedSet.has(entry.cardName)) {
        lockedLandEntries.push({ ...entry });
      }
    } else {
      nonLandEntries.push({ ...entry });
    }
  }

  const nonLandCount = nonLandEntries.reduce((s, e) => s + e.count, 0);
  const lockedLandCount = lockedLandEntries.reduce((s, e) => s + e.count, 0);
  const idealForTarget = Math.max(targetSize - nonLandCount, Math.round(targetSize * 0.4));
  const desiredTotalLands = Math.max(lockedLandCount, idealForTarget);
  let remainingSlots = Math.max(0, desiredTotalLands - lockedLandCount);

  const pips = countSpellColorPips(nonLandEntries, cardIndex);
  const totalPips = ALL_MANA_COLORS.reduce((s, c) => s + pips[c], 0);
  const activeColors = ALL_MANA_COLORS.filter((c) => pips[c] > 0);
  const fallbackColor: ManaColor = activeColors[0] ?? state.wizardColor;

  const addedLands = new Map<string, number>();
  for (const locked of lockedLandEntries) {
    addedLands.set(locked.cardName, (addedLands.get(locked.cardName) ?? 0) + locked.count);
  }

  if (activeColors.length >= 2 && remainingSlots > 0) {
    const maxNonBasicCopies = state.worldMagics.includes('tome_of_enlightenment') ? 5 : 4;
    for (const [dualName, [c1, c2]] of Object.entries(DUAL_LAND_COLORS)) {
      if (remainingSlots <= 0) break;
      if (lockedSet.has(dualName)) continue;
      if (!activeColors.includes(c1) || !activeColors.includes(c2)) continue;
      const owned = state.collection[dualName] ?? 0;
      if (owned <= 0) continue;
      const take = Math.min(owned, maxNonBasicCopies, remainingSlots);
      if (take > 0) {
        addedLands.set(dualName, (addedLands.get(dualName) ?? 0) + take);
        remainingSlots -= take;
      }
    }
  }

  if (remainingSlots > 0) {
    if (totalPips === 0) {
      const basic = BASIC_LAND_BY_COLOR[fallbackColor];
      addedLands.set(basic, (addedLands.get(basic) ?? 0) + remainingSlots);
    } else {
      const shares = activeColors.map((color) => {
        const exact = (pips[color] / totalPips) * remainingSlots;
        const floor = Math.floor(exact);
        return { color, floor, frac: exact - floor };
      });
      let assigned = shares.reduce((s, x) => s + x.floor, 0);
      shares.sort((a, b) => b.frac - a.frac);
      for (const sh of shares) {
        if (assigned >= remainingSlots) break;
        sh.floor += 1;
        assigned += 1;
      }
      for (const sh of shares) {
        if (sh.floor <= 0) continue;
        const basic = BASIC_LAND_BY_COLOR[sh.color];
        addedLands.set(basic, (addedLands.get(basic) ?? 0) + sh.floor);
      }
    }
  }

  const landEntries: DeckEntry[] = Array.from(addedLands.entries())
    .filter(([, count]) => count > 0)
    .map(([cardName, count]) => ({ cardName, count }));

  const nextCards = [...nonLandEntries, ...landEntries];
  const landCount = landEntries.reduce((s, e) => s + e.count, 0);
  const summary = landEntries.map((e) => `${e.count} ${e.cardName}`).join(', ');
  return { nextCards, landCount, summary };
}

export function mountDeckBuilderScreen(props: DeckBuilderScreenProps): ScreenHandle {
  let searchQuery = '';
  let colorFilter: ColorFilter = 'ALL';
  let sortMode: SortMode = 'cost';
  let targetDeckSize: 40 | 60 = 40;
  let mobilePane: 'cards' | 'deck' = 'cards';
  let imageMode = prefersImages();
  let disposeDeckFaces: (() => void) | null = null;
  let zoomCardName: string | null = null;
  let destroyed = false;
  let leftZoomHandle: CardFaceHandle | null = null;
  let disposeCollectionFaces: (() => void) | null = null;
  let toggleHandles: CardViewToggleHandle[] = [];
  let activeInspectorClose: (() => void) | null = null;

  registerScreenCardIndex(props.cardIndex);

  const disposeMountedControls = () => {
    disposeDeckFaces?.();
    disposeDeckFaces = null;
    disposeCollectionFaces?.();
    disposeCollectionFaces = null;
    leftZoomHandle?.dispose();
    leftZoomHandle = null;
    for (const h of toggleHandles) h.dispose();
    toggleHandles = [];
  };

  const getState = (): CampaignState => campaignStore.getState() ?? props.state;

  const commitMutation = (mutator: (st: CampaignState) => void) => {
    if (campaignStore.getState()) {
      campaignStore.mutate(mutator);
    } else {
      mutator(props.state);
    }
    void props.onDeckChanged?.(getState());
  };

  /** Fast in-place update of Left Permanent Card Zoom without re-rendering grid */
  const updateLeftZoomInPlace = (cardName: string) => {
    if (zoomCardName === cardName) return;
    zoomCardName = cardName;
    const zoomCaption = props.container.querySelector<HTMLElement>('#s97-deck-zoom-caption');
    const card = props.cardIndex.get(cardName);
    if (leftZoomHandle) {
      leftZoomHandle.update(buildCardFaceModel(card, cardName), 'inspect');
    }
    if (zoomCaption) {
      const st = getState();
      const isBasic = BASIC_LAND_NAMES.includes(cardName);
      const owned = st.collection[cardName] ?? 0;
      const inDeck =
        st.decks[st.activeDeckIndex]?.cards.find((c) => c.cardName === cardName)?.count ?? 0;
      zoomCaption.textContent = `${cardName} — ${isBasic ? 'Basic' : `Own ${owned}`} | Deck ${inDeck}`;
    }
  };

  const modifyDeckCard = (cardName: string, delta: 1 | -1) => {
    const st = getState();
    const deck = st.decks[st.activeDeckIndex]!;
    const current = deck.cards.find((c) => c.cardName === cardName)?.count ?? 0;
    const isBasic = BASIC_LAND_NAMES.includes(cardName);
    const owned = isBasic ? 99 : (st.collection[cardName] ?? 0);
    const maxAllowed = getMaxCopiesForCard(st, cardName);

    if (delta > 0) {
      if (current >= owned) {
        showScreenToast(props.container, `You only own ${owned} of ${cardName}.`, 'warn');
        return;
      }
      if (!isBasic && current >= maxAllowed) {
        const msg = RESTRICTED_POWER_CARDS.includes(cardName)
          ? `${cardName} is Restricted (max 1).`
          : `Maximum ${maxAllowed} copies allowed.`;
        showScreenToast(props.container, msg, 'warn');
        return;
      }
      props.audio.playSfx('cardPlay');
    } else {
      if (current <= 0) return;
      props.audio.playSfx('cardDraw');
    }

    zoomCardName = cardName;
    commitMutation((s) => {
      const d = s.decks[s.activeDeckIndex]!;
      const nextCount = current + delta;
      if (nextCount <= 0) {
        d.cards = d.cards.filter((c) => c.cardName !== cardName);
        d.lockedLands = d.lockedLands.filter((l) => l !== cardName);
      } else if (current === 0) {
        d.cards = [...d.cards, { cardName, count: nextCount }];
      } else {
        d.cards = d.cards.map((c) =>
          c.cardName === cardName ? { ...c, count: nextCount } : c,
        );
      }
    });
    render();
  };

  const getFilteredCollection = (
    st: CampaignState,
  ): { cardName: string; owned: number; card: Pack0CardEntry | undefined }[] => {
    const names = new Set<string>(Object.keys(st.collection));
    for (const basic of BASIC_LAND_NAMES) names.add(basic);

    const newSet = new Set(st.newlyAcquiredCards);
    const q = searchQuery.trim().toLowerCase();
    const list: { cardName: string; owned: number; card: Pack0CardEntry | undefined }[] = [];

    for (const cardName of names) {
      const isBasic = BASIC_LAND_NAMES.includes(cardName);
      const owned = st.collection[cardName] ?? 0;
      if (!isBasic && owned <= 0) continue;

      const card = props.cardIndex.get(cardName);
      if (q) {
        const hay = `${cardName} ${card?.typeLine ?? ''} ${card?.keywords.join(' ') ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const land = isLandCard(card, cardName);
      if (colorFilter === 'NEW') {
        if (!newSet.has(cardName)) continue;
      } else if (colorFilter === 'L') {
        if (!land) continue;
      } else if (colorFilter === 'A') {
        if (land || (card && card.colors.length > 0)) continue;
      } else if (colorFilter !== 'ALL') {
        if (land) {
          if (BASIC_LAND_BY_COLOR[colorFilter] !== cardName) {
            const dual = DUAL_LAND_COLORS[cardName];
            if (!dual || !dual.includes(colorFilter)) continue;
          }
        } else if (!card || !card.colors.includes(colorFilter)) {
          continue;
        }
      }

      list.push({ cardName, owned: isBasic ? Math.max(owned, 20) : owned, card });
    }

    list.sort((a, b) => {
      if (sortMode === 'name') return a.cardName.localeCompare(b.cardName);
      if (sortMode === 'type') {
        const ta = a.card?.typeLine ?? '';
        const tb = b.card?.typeLine ?? '';
        return ta.localeCompare(tb) || a.cardName.localeCompare(b.cardName);
      }
      const aLand = isLandCard(a.card, a.cardName) ? 1 : 0;
      const bLand = isLandCard(b.card, b.cardName) ? 1 : 0;
      if (aLand !== bLand) return aLand - bLand;
      const mvA = a.card?.manaValue ?? 0;
      const mvB = b.card?.manaValue ?? 0;
      return mvA - mvB || a.cardName.localeCompare(b.cardName);
    });

    return list;
  };

  const countDeckBreakdown = (deck: DeckLoadout): { lands: number; creatures: number; spells: number } => {
    let lands = 0;
    let creatures = 0;
    let spells = 0;
    for (const e of deck.cards) {
      const card = props.cardIndex.get(e.cardName);
      const tl = (card?.typeLine ?? '').toLowerCase();
      if (isLandCard(card, e.cardName)) lands += e.count;
      else if (tl.includes('creature')) creatures += e.count;
      else spells += e.count;
    }
    return { lands, creatures, spells };
  };

  const renderDeckListGroups = (deck: DeckLoadout): string => {
    const groups: { title: string; entries: DeckEntry[]; isLand?: boolean }[] = [
      { title: 'Creatures', entries: [] },
      { title: 'Spells', entries: [] },
      { title: 'Lands', entries: [], isLand: true },
    ];

    for (const entry of deck.cards) {
      const card = props.cardIndex.get(entry.cardName);
      const tl = (card?.typeLine ?? '').toLowerCase();
      if (isLandCard(card, entry.cardName)) groups[2]!.entries.push(entry);
      else if (tl.includes('creature')) groups[0]!.entries.push(entry);
      else groups[1]!.entries.push(entry);
    }

    const lockedSet = new Set(deck.lockedLands);

    return groups
      .filter((g) => g.entries.length > 0)
      .map((g) => {
        g.entries.sort((a, b) => {
          const mvA = props.cardIndex.get(a.cardName)?.manaValue ?? 0;
          const mvB = props.cardIndex.get(b.cardName)?.manaValue ?? 0;
          return mvA - mvB || a.cardName.localeCompare(b.cardName);
        });
        const total = g.entries.reduce((s, e) => s + e.count, 0);
        return `
          <div>
            <div class="s97-deck-group-title tabular-nums">
              <span>${escapeHtml(g.title)}</span>
              <span>${total}</span>
            </div>
            <div class="${imageMode ? 's97-deck-images' : 's97-deck-rows'}">
              ${g.entries
                .map((e) => {
                  const card = props.cardIndex.get(e.cardName);
                  const locked = lockedSet.has(e.cardName);
                  const name = escapeHtml(e.cardName);
                  const lock = g.isLand ? `<button type="button" class="s97-lock-btn ${locked ? 'is-locked' : ''}"
                    data-lock-land="${name}" aria-pressed="${locked}" aria-label="Lock ${name} for Auto-Land"
                    title="${locked ? 'Locked for Auto-Land' : 'Lock land for Auto-Land'}">${locked ? 'Lock' : 'Free'}</button>` : '';
                  if (imageMode) {
                    return `<div class="s97-deck-image">
                      <button type="button" data-zoom-modal="${name}" data-hover-card="${name}" aria-label="Inspect ${name}, ${e.count} copies">
                        ${renderCardFacePlaceholderHtml(buildCardFaceModel(card, e.cardName), 'tile')}
                        <span><b>${e.count}x</b> ${name}</span>
                      </button>
                      <div class="s97-deck-edits">
                        ${lock}
                        <button type="button" class="s97-btn s97-btn--sm" data-deck-remove="${name}" aria-label="Remove one ${name}">−1</button>
                      </div>
                    </div>`;
                  }
                  return `
                    <div
                      class="s97-deck-row"
                      data-deck-remove="${escapeHtml(e.cardName)}"
                      data-hover-card="${escapeHtml(e.cardName)}"
                      title="Click to remove 1 copy"
                    >
                      <span class="tabular-nums" style="color:var(--s97-gold);font-weight:700;min-width:22px">${e.count}x</span>
                      <span class="s97-deck-row-name">${escapeHtml(e.cardName)}</span>
                      <span class="s97-mana-row">${renderManaCost(card?.manaCost)}</span>
                      ${lock}
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;
      })
      .join('');
  };

  const render = () => {
    if (destroyed) return;
    const prevFeltScrollTop =
      props.container.querySelector<HTMLElement>('.s97-deck-collection-felt')?.scrollTop ?? 0;
    const prevDeckScrollTop =
      props.container.querySelector<HTMLElement>('.s97-deck-list-scroll')?.scrollTop ?? 0;

    disposeMountedControls();

    const st = getState();
    const deck = st.decks[st.activeDeckIndex]!;
    const legality = evaluateDeckLegality(deck, st);
    const breakdown = countDeckBreakdown(deck);
    const pips = countSpellColorPips(deck.cards, props.cardIndex);
    const sources = countLandManaSources(deck.cards, props.cardIndex);
    const filtered = getFilteredCollection(st);
    const newSet = new Set(st.newlyAcquiredCards);
    const deckCounts = new Map<string, number>();
    for (const e of deck.cards) deckCounts.set(e.cardName, e.count);

    // Ensure zoom card always shows a real card
    if (!zoomCardName) {
      zoomCardName = deck.cards[0]?.cardName ?? filtered[0]?.cardName ?? 'Mountain';
    }
    const zCard = props.cardIndex.get(zoomCardName);
    const zBasic = BASIC_LAND_NAMES.includes(zoomCardName);
    const zOwned = st.collection[zoomCardName] ?? 0;
    const zInDeck = deckCounts.get(zoomCardName) ?? 0;

    const filterDefs: { id: ColorFilter; label: string; color?: ManaColor }[] = [
      { id: 'ALL', label: 'All' },
      { id: 'W', label: 'W', color: 'W' },
      { id: 'U', label: 'U', color: 'U' },
      { id: 'B', label: 'B', color: 'B' },
      { id: 'R', label: 'R', color: 'R' },
      { id: 'G', label: 'G', color: 'G' },
      { id: 'A', label: 'Art' },
      { id: 'L', label: 'Land' },
    ];
    if (st.newlyAcquiredCards.length > 0) {
      filterDefs.push({ id: 'NEW', label: `New (${st.newlyAcquiredCards.length})` });
    }

    const pipSummary = ALL_MANA_COLORS.filter((c) => pips[c] > 0 || sources[c] > 0)
      .map(
        (c) =>
          `<span style="display:inline-flex;align-items:center;gap:4px">${renderColorPip(c, 'sm')}${pips[c]} pips / ${sources[c]} lands</span>`,
      )
      .join('');

    props.container.innerHTML = `
      <main class="s97-screen s97-deck-screen" data-screen="deckbuilder">
        <!-- Phone-only compact 2-row header -->
        <header class="s97-deck-mobile-bar">
          <div class="s97-deck-mobile-row">
            <select class="s97-select" id="deck-mobile-slot-select" style="flex:1 1 0;min-width:0" aria-label="Active Deck">
              ${st.decks
                .map(
                  (d, idx) =>
                    `<option value="${idx}" ${idx === st.activeDeckIndex ? 'selected' : ''}>Deck ${idx + 1}: ${escapeHtml(d.name)}</option>`,
                )
                .join('')}
            </select>
            <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="deck-mobile-autoland" style="flex-shrink:0">Auto-Land</button>
            <button type="button" class="s97-btn s97-btn--sm s97-btn--primary" id="deck-mobile-done" style="flex-shrink:0">Done</button>
          </div>
          <div class="s97-deck-mobile-cv" id="deck-mobile-cv-mount"></div>
          <div class="s97-deck-mobile-row">
            <button type="button" class="s97-btn s97-btn--sm ${mobilePane === 'cards' ? 's97-btn--active' : ''}" style="flex:1" data-mobile-pane="cards">
              Cards (${filtered.length})
            </button>
            <button type="button" class="s97-btn s97-btn--sm ${mobilePane === 'deck' ? 's97-btn--active' : ''}" style="flex:1" data-mobile-pane="deck">
              Deck (${legality.totalCards} ${legality.legal ? 'OK' : '!'})
            </button>
          </div>
        </header>

        <div class="s97-deck-grid-shell">
          <!-- LEFT COLUMN: Permanent Large Classic 5:7 Card Zoom -->
          <aside class="s97-deck-left" data-testid="deck-zoom-panel">
            <div class="s97-deck-zoom-frame">
              <div id="s97-deck-zoom-host" class="s97-zoom-card-host"></div>
            </div>

            <div id="s97-deck-zoom-caption" class="s97-stone-inset tabular-nums" style="font-size:0.76rem;color:var(--s97-gold);text-align:center">
              ${escapeHtml(zoomCardName)} — ${zBasic ? 'Basic' : `Own ${zOwned}`} | Deck ${zInDeck}
            </div>

            <div class="s97-stone-inset s97-deck-stats-box tabular-nums" data-testid="deck-legality-badge">
              <div class="s97-legality-line ${legality.legal ? '' : 'is-illegal'}">
                ${
                  legality.legal
                    ? `${legality.totalCards} Cards — Legal`
                    : `${legality.totalCards} Cards — ${escapeHtml(legality.issues[0] ?? 'Illegal')}`
                }
              </div>
              <div style="color:var(--s97-ink-dim)">
                ${breakdown.lands} Lands | ${breakdown.creatures} Creatures | ${breakdown.spells} Spells
              </div>
              <div class="s97-pip-line">
                ${pipSummary || '<span>No colored cards</span>'}
              </div>
            </div>

            <div class="s97-deck-left-actions">
              <div class="s97-deck-left-actions-row">
                <select class="s97-select" id="autoland-target-size" aria-label="Auto-Land target size">
                  <option value="40" ${targetDeckSize === 40 ? 'selected' : ''}>40 Cards</option>
                  <option value="60" ${targetDeckSize === 60 ? 'selected' : ''}>60 Cards</option>
                </select>
                <button type="button" class="s97-btn s97-btn--quiet" id="autoland-btn">
                  Auto-Land
                </button>
              </div>
              <button type="button" class="s97-btn s97-btn--primary" id="deckbuilder-close-btn">
                ${escapeHtml(props.returnLabel ?? 'Done')}
              </button>
            </div>
          </aside>

          <!-- CENTER COLUMN: Visual Grid of Real 5:7 Classic MTG Cards -->
          <section class="s97-deck-center ${mobilePane !== 'cards' ? 'is-mobile-hidden' : ''}" data-testid="spellbook-collection-pane">
            <div class="s97-deck-filterbar">
              <div class="s97-mana-filter-group" aria-label="Mana Color Filters">
                ${filterDefs
                  .map(
                    (f) => `
                      <button
                        type="button"
                        class="s97-btn s97-filter-btn ${colorFilter === f.id ? 's97-btn--active' : 's97-btn--quiet'}"
                        data-color-filter="${f.id}"
                      >
                        ${f.color ? renderColorPip(f.color, 'sm') : escapeHtml(f.label)}
                      </button>
                    `,
                  )
                  .join('')}
              </div>

              <input
                type="search"
                id="deck-search-input"
                class="s97-input s97-deck-search"
                placeholder="Search cards..."
                value="${escapeHtml(searchQuery)}"
                aria-label="Search cards"
              />

              <select class="s97-select" id="deck-sort-select" aria-label="Sort cards">
                <option value="cost" ${sortMode === 'cost' ? 'selected' : ''}>Sort: Cost</option>
                <option value="name" ${sortMode === 'name' ? 'selected' : ''}>Sort: Name</option>
                <option value="type" ${sortMode === 'type' ? 'selected' : ''}>Sort: Type</option>
              </select>

              <div class="s97-deck-desktop-cv" id="deck-desktop-cv-mount"></div>
            </div>

            <div class="s97-seedeck-bg s97-deck-collection-felt">
              ${
                filtered.length === 0
                  ? '<p style="margin:12px;color:var(--s97-ink)">No cards match this filter.</p>'
                  : `<div class="s97-collection-card-grid">
                      ${filtered
                        .map(({ cardName, owned, card }) => {
                          const inDeck = deckCounts.get(cardName) ?? 0;
                          const isBasic = BASIC_LAND_NAMES.includes(cardName);
                          const isNew = newSet.has(cardName);
                          const maxCopies = getMaxCopiesForCard(st, cardName);
                          const capLabel = isBasic ? 'Basic' : `${Math.min(owned, maxCopies)}`;
                          return `
                            <div
                              class="s97-coll-card ${inDeck > 0 ? 'is-in-deck' : ''}"
                              data-coll-add="${escapeHtml(cardName)}"
                              data-hover-card="${escapeHtml(cardName)}"
                              role="button"
                              tabindex="0"
                              title="Click to add 1 copy (Right-click to remove)"
                            >
                              ${isNew ? '<span class="s97-new-tag">NEW</span>' : ''}
                              <button
                                type="button"
                                class="s97-zoom-tap-btn"
                                data-zoom-modal="${escapeHtml(cardName)}"
                                aria-label="Zoom ${escapeHtml(cardName)}"
                              >Zoom</button>
                              ${renderCardFacePlaceholderHtml(buildCardFaceModel(card, cardName), 'tile')}
                              <div class="s97-coll-card-foot tabular-nums">
                                <span>${isBasic ? 'Basic' : `Own ${owned}`}</span>
                                <strong>${inDeck}/${capLabel}</strong>
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
              }
            </div>
          </section>

          <!-- RIGHT COLUMN: Classic Scrollable Deck List -->
          <aside class="s97-deck-right ${mobilePane !== 'deck' ? 'is-mobile-hidden' : ''}" data-testid="spellbook-deck-pane">
            <div class="s97-deck-slots-bar">
              ${st.decks
                .map(
                  (_d, idx) => `
                    <button
                      type="button"
                      class="s97-btn ${idx === st.activeDeckIndex ? 's97-btn--active' : ''}"
                      data-loadout-idx="${idx}"
                    >
                      Deck ${idx + 1}
                    </button>
                  `,
                )
                .join('')}
            </div>

            <div class="s97-deck-name-bar">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(deck.name)}</span>
              <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="deck-rename-btn">Rename</button>
            </div>

            <div class="s97-deck-slots-bar s97-deck-modes" role="group" aria-label="Deck view">
              ${['List', 'Images'].map((mode) => {
                const active = (mode === 'Images') === imageMode;
                return `<button type="button" class="s97-btn ${active ? 's97-btn--active' : ''}"
                  aria-pressed="${active}" data-deck-view="${mode.toLowerCase()}">${mode}</button>`;
              }).join('')}
            </div>
            <div class="s97-deck-list-scroll">
              ${
                deck.cards.length === 0
                  ? '<p style="margin:8px;font-size:0.82rem;color:var(--s97-ink-dim)">Click cards in your collection to add them to this deck.</p>'
                  : renderDeckListGroups(deck)
              }
            </div>
          </aside>
        </div>
      </main>
    `;

    // Mount compact Card View toggles (Desktop toolbar + Phone header above Cards|Deck)
    const desktopCvMount = props.container.querySelector<HTMLElement>('#deck-desktop-cv-mount');
    if (desktopCvMount) {
      const h = createCardViewToggleControl({ compact: true, idPrefix: 'deck-cv-desktop' });
      desktopCvMount.appendChild(h.element);
      toggleHandles.push(h);
    }
    const mobileCvMount = props.container.querySelector<HTMLElement>('#deck-mobile-cv-mount');
    if (mobileCvMount) {
      const h = createCardViewToggleControl({ compact: true, idPrefix: 'deck-cv-mobile' });
      mobileCvMount.appendChild(h.element);
      toggleHandles.push(h);
    }

    // Mount Left Permanent Card Zoom via shared dual-mode face host
    const zoomHost = props.container.querySelector<HTMLElement>('#s97-deck-zoom-host');
    if (zoomHost && zoomCardName) {
      leftZoomHandle = mountCardFace(
        zoomHost,
        buildCardFaceModel(zCard, zoomCardName),
        'inspect',
      );
    }

    // Restore scroll offsets and lazily observe ONLY visible collection cards!
    const feltEl = props.container.querySelector<HTMLElement>('.s97-deck-collection-felt');
    if (feltEl) {
      if (prevFeltScrollTop > 0) feltEl.scrollTop = prevFeltScrollTop;
      disposeCollectionFaces = bindCardFacePlaceholders(
        feltEl,
        (cardName) => buildCardFaceModel(props.cardIndex.get(cardName), cardName),
        { lazyObserve: true, scrollRoot: feltEl },
      );
    }
    const deckScrollEl = props.container.querySelector<HTMLElement>('.s97-deck-list-scroll');
    if (deckScrollEl) {
      deckScrollEl.scrollTop = prevDeckScrollTop;
      if (imageMode) {
        disposeDeckFaces = bindCardFacePlaceholders(
          deckScrollEl,
          (name) => buildCardFaceModel(props.cardIndex.get(name), name),
          { lazyObserve: true, scrollRoot: deckScrollEl },
        );
      }
    }

    wireEvents();
  };

  const runAutoLand = () => {
    const st = getState();
    const deck = st.decks[st.activeDeckIndex]!;
    const result = computeAutoBalancedLands(deck, st, props.cardIndex, targetDeckSize);
    commitMutation((s) => {
      s.decks[s.activeDeckIndex]!.cards = result.nextCards;
    });
    props.audio.playSfx('landTap');
    showScreenToast(props.container, `Balanced ${result.landCount} lands (${result.summary}).`, 'success');
    render();
  };

  const wireEvents = () => {
    const searchInput = props.container.querySelector<HTMLInputElement>('#deck-search-input');
    searchInput?.addEventListener('input', () => {
      searchQuery = searchInput.value;
      render();
      const refreshed = props.container.querySelector<HTMLInputElement>('#deck-search-input');
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(searchQuery.length, searchQuery.length);
      }
    });

    const sortSelect = props.container.querySelector<HTMLSelectElement>('#deck-sort-select');
    sortSelect?.addEventListener('change', () => {
      sortMode = (sortSelect.value as SortMode) || 'cost';
      render();
    });

    const targetSelect = props.container.querySelector<HTMLSelectElement>('#autoland-target-size');
    targetSelect?.addEventListener('change', () => {
      targetDeckSize = Number(targetSelect.value) === 60 ? 60 : 40;
    });

    props.container.querySelector('#autoland-btn')?.addEventListener('click', runAutoLand);
    props.container.querySelector('#deck-mobile-autoland')?.addEventListener('click', runAutoLand);

    const doClose = () => {
      if (getState().newlyAcquiredCards.length > 0) {
        commitMutation((s) => {
          s.newlyAcquiredCards = [];
        });
      }
      void props.onClose();
    };
    props.container.querySelector('#deckbuilder-close-btn')?.addEventListener('click', doClose);
    props.container.querySelector('#deck-mobile-done')?.addEventListener('click', doClose);

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-loadout-idx]')) {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.loadoutIdx) as 0 | 1 | 2;
        commitMutation((s) => {
          s.activeDeckIndex = idx;
        });
        props.audio.playSfx('cardDraw');
        render();
      });
    }

    const mobileSlotSelect = props.container.querySelector<HTMLSelectElement>('#deck-mobile-slot-select');
    mobileSlotSelect?.addEventListener('change', () => {
      const idx = Number(mobileSlotSelect.value) as 0 | 1 | 2;
      commitMutation((s) => {
        s.activeDeckIndex = idx;
      });
      props.audio.playSfx('cardDraw');
      render();
    });

    props.container.querySelector('#deck-rename-btn')?.addEventListener('click', () => {
      const st = getState();
      const currentName = st.decks[st.activeDeckIndex]!.name;
      const nextName = window.prompt('Rename Deck:', currentName);
      if (nextName && nextName.trim()) {
        commitMutation((s) => {
          s.decks[s.activeDeckIndex]!.name = nextName.trim().slice(0, 28);
        });
        render();
      }
    });

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-mobile-pane]')) {
      btn.addEventListener('click', () => {
        mobilePane = btn.dataset.mobilePane === 'deck' ? 'deck' : 'cards';
        render();
      });
    }

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-color-filter]')) {
      btn.addEventListener('click', () => {
        colorFilter = (btn.dataset.colorFilter as ColorFilter) ?? 'ALL';
        render();
      });
    }

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-deck-view]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.deckView === 'images';
        if (next === imageMode) return;
        imageMode = next;
        try {
          localStorage.setItem(deckViewKey, imageMode ? 'images' : 'list');
        } catch { /* Storage is optional for the current session. */ }
        render();
        props.container.querySelector<HTMLElement>('[data-deck-view][aria-pressed=true]')?.focus({ preventScroll: true });
      });
    }

    // Hover -> update Left Large Card Zoom cleanly in place
    for (const el of props.container.querySelectorAll<HTMLElement>('[data-hover-card]')) {
      el.addEventListener('mouseenter', () => {
        const name = el.dataset.hoverCard;
        if (name) updateLeftZoomInPlace(name);
      });
    }

    // Click collection card -> add 1; right-click -> remove 1
    for (const el of props.container.querySelectorAll<HTMLElement>('[data-coll-add]')) {
      el.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-zoom-modal]')) return;
        const name = el.dataset.collAdd;
        if (name) modifyDeckCard(name, 1);
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const name = el.dataset.collAdd;
        if (name) modifyDeckCard(name, -1);
      });
    }

    // Mobile tap-to-zoom button
    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-zoom-modal]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const name = btn.dataset.zoomModal;
        if (name) {
          activeInspectorClose = openCardInspector(
            props.container,
            props.cardIndex.get(name),
            name,
            getState(),
          );
        }
      });
    }

    // Click deck list row -> remove 1 copy
    for (const row of props.container.querySelectorAll<HTMLElement>('[data-deck-remove]')) {
      row.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-lock-land]')) return;
        const name = row.dataset.deckRemove;
        if (name) modifyDeckCard(name, -1);
      });
    }

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-lock-land]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const landName = btn.dataset.lockLand;
        if (!landName) return;
        commitMutation((s) => {
          const d = s.decks[s.activeDeckIndex]!;
          if (d.lockedLands.includes(landName)) {
            d.lockedLands = d.lockedLands.filter((l) => l !== landName);
          } else {
            d.lockedLands = [...d.lockedLands, landName];
          }
        });
        render();
      });
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (destroyed) return;
    if (props.container.querySelector('.s97-modal-backdrop--inspector')) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'Escape') {
      void props.onClose();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  render();

  return {
    refresh: render,
    destroy() {
      destroyed = true;
      window.removeEventListener('keydown', onKeyDown);
      activeInspectorClose?.();
      activeInspectorClose = null;
      disposeMountedControls();
    },
  };
}
