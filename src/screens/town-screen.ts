/**
 * New Shandalar — Authentic 1997 MicroProse Town & Village Screen (`town-screen.ts`).
 *
 * The viewport vignette carries the town painting beneath the service overlays.
 */

import { castUrl } from '../cast/atlas.ts';
import {
  BASIC_LAND_NAMES,
  RESTRICTED_POWER_CARDS,
  type ActiveQuest,
  type AudioManagerPort,
  type CampaignState,
  type ManaColor,
  type Pack0CardEntry,
  type RumorEntry,
  type ShopCardListing,
  type TownShopStock,
  type TownState,
  type WorldMagicDef,
} from '../contracts/index.ts';
import { questDirections } from '../state/quests.ts';
import { campaignStore } from '../state/index.ts';
import {
  ALL_MANA_COLORS,
  COLOR_LABELS,
  bindCardFacePlaceholders,
  buildCardFaceModel,
  countCardInActiveDeck,
  escapeHtml,
  estimateCardSellPrice,
  mountCardFace,
  openCardInspector,
  registerScreenCardIndex,
  render1997Amulet,
  render1997WorldsIcon,
  renderCardFacePlaceholderHtml,
  renderColorPip,
  showScreenToast,
  type CardFaceHandle,
  type ScreenHandle,
} from './ui-helpers.ts';

export type TownTabId = 'market' | 'tavern' | 'guild';
type TownOverlayId = null | 'buy' | 'sell' | 'food' | 'tavern' | 'guild';

export interface SellExcessItem {
  readonly cardName: string;
  readonly count: number;
  readonly gold: number;
}

export interface TownScreenProps {
  readonly container: HTMLElement;
  readonly state: CampaignState;
  readonly town: TownState;
  readonly stock: TownShopStock;
  readonly cardIndex: ReadonlyMap<string, Pack0CardEntry>;
  readonly audio: AudioManagerPort;
  readonly availableQuests: readonly ActiveQuest[];
  readonly worldMagicDefs: readonly WorldMagicDef[];
  readonly initialTab?: TownTabId;
  onBuyFood(days: number, totalGold: number): void | Promise<void>;
  onBuyAmulet(color: ManaColor, priceGold: number): void | Promise<void>;
  onBuyCard(listingIndex: number, listing: ShopCardListing): void | Promise<void>;
  onSellCard(cardName: string, count: number, goldEarned: number): void | Promise<void>;
  onSellExcess(items: readonly SellExcessItem[], totalGold: number): void | Promise<void>;
  onAcceptQuest(quest: ActiveQuest): void | Promise<void>;
  onTurnInQuest(questId: string): void | Promise<void>;
  onBuyRumor(priceGold: number): RumorEntry | null | void | Promise<RumorEntry | null | void>;
  onHealAtTemple(priceGold: number): void | Promise<void>;
  onBuyWorldMagic(magic: WorldMagicDef): void | Promise<void>;
  onOpenDeckBuilder(): void;
  onLeaveTown(): void;
}

export function mountTownScreen(props: TownScreenProps): ScreenHandle {
  let activeOverlay: TownOverlayId =
    props.initialTab === 'tavern'
      ? 'tavern'
      : props.initialTab === 'guild'
        ? 'guild'
        : props.initialTab === 'market'
          ? 'buy'
          : null;
  let selectedBuyIdx = 0;
  let selectedSellCard: string | null = null;
  let destroyed = false;
  let disposeShelfFaces: (() => void) | null = null;
  let previewFaceHandle: CardFaceHandle | null = null;
  let activeInspectorClose: (() => void) | null = null;

  registerScreenCardIndex(props.cardIndex);

  const disposeMountedCardFaces = () => {
    disposeShelfFaces?.();
    disposeShelfFaces = null;
    previewFaceHandle?.dispose();
    previewFaceHandle = null;
  };

  const getState = (): CampaignState => campaignStore.getState() ?? props.state;
  const getTown = (st: CampaignState): TownState =>
    st.world?.towns.find((t) => t.id === props.town.id) ?? props.town;

  const computeExcessCards = (
    st: CampaignState,
  ): { items: SellExcessItem[]; totalGold: number; totalCount: number } => {
    const items: SellExcessItem[] = [];
    let totalGold = 0;
    let totalCount = 0;
    const cap = st.worldMagics.includes('tome_of_enlightenment') ? 5 : 4;

    for (const [cardName, owned] of Object.entries(st.collection)) {
      if (BASIC_LAND_NAMES.includes(cardName)) continue;
      if (RESTRICTED_POWER_CARDS.includes(cardName)) continue;
      if (owned > cap) {
        const excess = owned - cap;
        const unitPrice = estimateCardSellPrice(props.cardIndex.get(cardName), cardName);
        const gold = excess * unitPrice;
        items.push({ cardName, count: excess, gold });
        totalGold += gold;
        totalCount += excess;
      }
    }
    return { items, totalGold, totalCount };
  };

  const renderBuyOverlay = (st: CampaignState, town: TownState): string => {
    const listings = props.stock.cards;
    if (selectedBuyIdx >= listings.length) selectedBuyIdx = 0;
    const focused = listings[selectedBuyIdx] ?? listings[0];
    const focusedCard = focused ? props.cardIndex.get(focused.cardName) : undefined;
    const focusedSold = focused
      ? Boolean(focused.sold || town.soldCardIndices.includes(selectedBuyIdx))
      : true;
    const focusedOwned = focused ? (st.collection[focused.cardName] ?? 0) : 0;
    const focusedInDeck = focused ? countCardInActiveDeck(st, focused.cardName) : 0;
    const canAffordFocused = Boolean(focused && !focusedSold && st.gold >= focused.priceGold);

    return `
      <section class="s97-stone-window s97-town-overlay" data-testid="town-buy-overlay">
        <div class="s97-window-bar">
          <span>
            Card Market — ${escapeHtml(town.name)}
            ${st.worldMagics.includes('hagglers_coin') ? " (Haggler's Coin Active)" : ''}
          </span>
          <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="town-close-overlay">Close</button>
        </div>

        <div class="s97-shop-layout">
          <aside class="s97-shop-zoom-col">
            ${
              focused
                ? `
                  <div
                    class="s97-zoom-card-host"
                    id="town-buy-zoom-host"
                    data-preview-card="${escapeHtml(focused.cardName)}"
                  ></div>
                  <div class="s97-stone-inset tabular-nums" style="font-size:0.8rem;display:flex;flex-direction:column;gap:3px">
                    <strong class="font-display" style="color:var(--s97-gold)">${escapeHtml(focused.cardName)}</strong>
                    <span>Price: <strong>${focused.priceGold} Gold</strong></span>
                    <span>In Collection: ${focusedOwned} &nbsp;|&nbsp; In Deck: ${focusedInDeck}</span>
                  </div>
                  <button
                    type="button"
                    class="s97-btn s97-btn--primary tabular-nums"
                    id="town-buy-focused-btn"
                    ${canAffordFocused ? '' : 'disabled'}
                  >
                    ${focusedSold ? 'Sold' : `Buy Card (${focused.priceGold}g)`}
                  </button>
                `
                : '<p style="margin:0;color:var(--s97-ink-dim)">No cards in stock.</p>'
            }
          </aside>

          <div class="s97-tradscrn-bg s97-shop-shelf-col">
            <div class="s97-card-shelf-grid">
              ${listings
                .map((listing, idx) => {
                  const isSold = Boolean(listing.sold || town.soldCardIndices.includes(idx));
                  const card = props.cardIndex.get(listing.cardName);
                  const isSelected = idx === selectedBuyIdx;
                  return `
                    <div
                      class="s97-card-slot ${isSelected ? 'is-selected' : ''} ${isSold ? 'is-sold' : ''}"
                      data-buy-slot="${idx}"
                      role="button"
                      tabindex="0"
                      aria-label="${escapeHtml(listing.cardName)} ${listing.priceGold} Gold"
                    >
                      ${renderCardFacePlaceholderHtml(buildCardFaceModel(card, listing.cardName), 'tile')}
                      <div class="s97-card-price-bar tabular-nums">
                        <span>${isSold ? 'Sold' : `${listing.priceGold}g`}</span>
                        <button
                          type="button"
                          class="s97-btn s97-btn--sm ${!isSold && st.gold >= listing.priceGold ? 's97-btn--primary' : ''}"
                          style="min-height:22px;padding:1px 6px;font-size:0.7rem"
                          data-buy-now-idx="${idx}"
                          ${isSold || st.gold < listing.priceGold ? 'disabled' : ''}
                        >
                          ${isSold ? 'Sold' : 'Buy'}
                        </button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>
      </section>
    `;
  };

  const renderSellOverlay = (st: CampaignState): string => {
    const ownedEntries = Object.entries(st.collection)
      .filter(([, count]) => count > 0)
      .sort(([a], [b]) => a.localeCompare(b));
    if (!selectedSellCard || !(st.collection[selectedSellCard] > 0)) {
      selectedSellCard = ownedEntries[0]?.[0] ?? null;
    }

    const focusedCard = selectedSellCard ? props.cardIndex.get(selectedSellCard) : undefined;
    const focusedCount = selectedSellCard ? (st.collection[selectedSellCard] ?? 0) : 0;
    const focusedInDeck = selectedSellCard ? countCardInActiveDeck(st, selectedSellCard) : 0;
    const focusedPrice = selectedSellCard
      ? estimateCardSellPrice(focusedCard, selectedSellCard)
      : 0;
    const excessInfo = computeExcessCards(st);
    const excessCap = st.worldMagics.includes('tome_of_enlightenment') ? 5 : 4;

    return `
      <section class="s97-stone-window s97-town-overlay" data-testid="town-sell-overlay">
        <div class="s97-window-bar">
          <span>Sell Cards from Collection</span>
          <div style="display:flex;gap:6px;align-items:center">
            <button
              type="button"
              class="s97-btn s97-btn--sm tabular-nums"
              id="sell-excess-btn"
              ${excessInfo.totalCount === 0 ? 'disabled' : ''}
            >
              Sell Excess (&gt;${excessCap})${excessInfo.totalCount > 0 ? `: +${excessInfo.totalGold}g` : ''}
            </button>
            <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="town-close-overlay">Close</button>
          </div>
        </div>

        <div class="s97-shop-layout">
          <aside class="s97-shop-zoom-col">
            ${
              selectedSellCard
                ? `
                  <div
                    class="s97-zoom-card-host"
                    id="town-sell-zoom-host"
                    data-preview-card="${escapeHtml(selectedSellCard)}"
                  ></div>
                  <div class="s97-stone-inset tabular-nums" style="font-size:0.8rem;display:flex;flex-direction:column;gap:3px">
                    <strong class="font-display" style="color:var(--s97-gold)">${escapeHtml(selectedSellCard)}</strong>
                    <span>Sell Value: <strong>${focusedPrice} Gold</strong></span>
                    <span>Owned: ${focusedCount} &nbsp;|&nbsp; In Deck: ${focusedInDeck}</span>
                  </div>
                  <button
                    type="button"
                    class="s97-btn s97-btn--primary tabular-nums"
                    id="town-sell-focused-btn"
                    ${focusedCount <= 0 ? 'disabled' : ''}
                  >
                    Sell 1 (+${focusedPrice}g)
                  </button>
                `
                : '<p style="margin:0;color:var(--s97-ink-dim)">No cards available to sell.</p>'
            }
          </aside>

          <div class="s97-tradscrn-bg s97-shop-shelf-col">
            <div class="s97-card-shelf-grid">
              ${ownedEntries
                .map(([cardName, count]) => {
                  const card = props.cardIndex.get(cardName);
                  const sellPrice = estimateCardSellPrice(card, cardName);
                  const isSelected = cardName === selectedSellCard;
                  return `
                    <div
                      class="s97-card-slot ${isSelected ? 'is-selected' : ''}"
                      data-sell-slot="${escapeHtml(cardName)}"
                      role="button"
                      tabindex="0"
                    >
                      ${renderCardFacePlaceholderHtml(buildCardFaceModel(card, cardName), 'tile')}
                      <div class="s97-card-price-bar tabular-nums">
                        <span>x${count}</span>
                        <span>+${sellPrice}g</span>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>
      </section>
    `;
  };

  const renderFoodOverlay = (st: CampaignState, town: TownState): string => {
    const packDays = props.stock.foodPackDays;
    const packCost = props.stock.foodPricePerDay * packDays;
    return `
      <section class="s97-stone-window s97-town-overlay s97-town-overlay--narrow" data-testid="town-food-overlay">
        <div class="s97-window-bar">
          <span>Buy Food — ${escapeHtml(town.name)}</span>
          <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="town-close-overlay">Close</button>
        </div>
        <div class="s97-scroll-body">
          <div class="s97-parchment" style="padding:16px;display:flex;flex-direction:column;gap:12px">
            <p style="margin:0;font-size:0.96rem">
              ${
                town.kind === 'village'
                  ? 'Local farmers offer travel provisions at modest village prices.'
                  : 'City merchants sell dried rations for long journeys across Shandalar.'
              }
            </p>
            <div class="tabular-nums" style="font-size:0.94rem">
              Current Food: <strong>${Math.max(0, Math.ceil(st.food))} days</strong>
              &nbsp;|&nbsp;
              Price: <strong>${props.stock.foodPricePerDay} Gold / day</strong>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <button
                type="button"
                class="s97-btn s97-btn--primary tabular-nums"
                id="buy-food-pack-btn"
                ${st.gold < packCost ? 'disabled' : ''}
              >
                Buy ${packDays} Days Food — ${packCost} Gold
              </button>
              <button
                type="button"
                class="s97-btn tabular-nums"
                id="buy-food-1-btn"
                ${st.gold < props.stock.foodPricePerDay ? 'disabled' : ''}
              >
                Buy 1 Day — ${props.stock.foodPricePerDay} Gold
              </button>
            </div>
          </div>
        </div>
      </section>
    `;
  };

  const renderTavernOverlay = (st: CampaignState, town: TownState): string => {
    const turnInQuests = st.activeQuests.filter(
      (q) => q.completed && (q.originTownId === town.id || q.targetTownId === town.id),
    );
    const activeIds = new Set(st.activeQuests.map((q) => q.id));
    const offeredQuests = props.availableQuests.filter(
      (q) => !activeIds.has(q.id) && !st.completedQuestIds.includes(q.id),
    );

    const formatRewardLine = (q: ActiveQuest): string => {
      const parts: string[] = [];
      if (q.reward.gold > 0) parts.push(`${q.reward.gold} Gold`);
      if (q.reward.cardName) parts.push(`Rare Card: ${q.reward.cardName}`);
      if (q.reward.amuletColor) parts.push(`${COLOR_LABELS[q.reward.amuletColor]} Amulet`);
      if (q.reward.manaLinkTownId && st.manaLinkedTownIds.includes(q.reward.manaLinkTownId)) {
        parts.push('Mana Link already held');
      } else if (q.reward.manaLinkTownId || q.reward.bonusLife) {
        parts.push(`+${q.reward.bonusLife ?? 1} Max Life Mana Link`);
      }
      return parts.join(' | ');
    };

    return `
      <section class="s97-stone-window s97-town-overlay" data-testid="town-tavern-overlay">
        <div class="s97-window-bar">
          <span>Tavern &amp; Wise Man — ${escapeHtml(town.name)}</span>
          <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="town-close-overlay">Close</button>
        </div>

        <div class="s97-scroll-body">
          <div class="s97-wiseman-banner" style="--tavern-sage:url('${castUrl('sage')}');image-rendering:auto">
            <strong class="font-display" style="color:var(--s97-gold);font-size:1.02rem">Tavern Wise Man</strong>
            <p style="margin:0;max-width:440px;font-size:0.86rem;color:var(--s97-ink)">
              Pay the Wise Man to learn where a hidden Power Nine relic or dungeon enchantment lies.
            </p>
            <div>
              <button
                type="button"
                class="s97-btn s97-btn--primary s97-btn--sm tabular-nums"
                id="buy-rumor-btn"
                ${town.rumorBought || st.gold < props.stock.rumorPriceGold ? 'disabled' : ''}
              >
                ${town.rumorBought ? 'Rumor Purchased' : `Pay ${props.stock.rumorPriceGold} Gold`}
              </button>
            </div>
          </div>

          ${
            turnInQuests.length > 0
              ? `<div class="s97-parchment s97-tavern-entry">
                  <strong class="font-display" style="font-size:0.98rem">Completed Quests Ready to Claim</strong>
                  ${turnInQuests
                    .map(
                      (q) => `
                        <div class="s97-tavern-row" style="border-top:1px solid #8a7248;padding-top:8px">
                          <div>
                            <strong>${escapeHtml(q.title)}</strong>
                            <div style="font-size:0.84rem;color:var(--s97-parchment-muted)">
                              Reward: ${escapeHtml(formatRewardLine(q))}
                            </div>
                          </div>
                          <button type="button" class="s97-btn s97-btn--primary" data-turnin-quest="${escapeHtml(q.id)}">
                            Claim Reward
                          </button>
                        </div>
                      `,
                    )
                    .join('')}
                </div>`
              : ''
          }

          <div class="s97-parchment s97-tavern-entry s97-tavern-entry--framed">
            <div class="s97-newsback-header">
              <strong class="font-display">Mayor's Commissions</strong>
              <span class="s97-newsback-sub">${escapeHtml(town.name)} Town Board</span>
            </div>
            <div class="s97-tavern-entry-body">
            ${
              offeredQuests.length === 0
                ? '<p style="margin:0;font-size:0.86rem;color:var(--s97-parchment-muted)">The Mayor has no further commissions in this town today.</p>'
                : offeredQuests
                    .map(
                      (q) => `
                        <div class="s97-tavern-row" style="border-top:1px solid #8a7248;padding-top:8px">
                          <div style="flex:1 1 320px">
                            <strong class="font-display">${escapeHtml(q.title)}</strong>
                            <p style="margin:3px 0;font-size:0.86rem">${escapeHtml(q.description)}</p>
                            <p style="margin:3px 0;font-size:0.86rem"><strong>${escapeHtml(questDirections(st, q))}</strong></p>
                            <div style="font-size:0.82rem;color:var(--s97-parchment-muted)">
                              <strong>Reward:</strong> ${escapeHtml(formatRewardLine(q))}
                            </div>
                          </div>
                          <button type="button" class="s97-btn s97-btn--primary" data-accept-quest="${escapeHtml(q.id)}">
                            Accept
                          </button>
                        </div>
                      `,
                    )
                    .join('')
            }
            </div>
          </div>

          ${
            st.knownRumors.length > 0
              ? `<div class="s97-clueback-panel s97-tavern-entry">
                  <strong class="font-display" style="font-size:0.94rem;color:var(--s97-gold)">Known Dungeon Clues (${st.knownRumors.length})</strong>
                  ${st.knownRumors
                    .map(
                      (r) => `
                        <div class="s97-clue-item">
                          <strong style="color:var(--s97-gold)">${escapeHtml(r.dungeonName)}</strong> — <strong>${escapeHtml(r.cardName)}</strong>: ${escapeHtml(r.hintText)}
                        </div>
                      `,
                    )
                    .join('')}
                </div>`
              : ''
          }
        </div>
      </section>
    `;
  };

  const renderGuildOverlay = (st: CampaignState, town: TownState): string => {
    const maxLife = st.baseLife + st.manaLinkedTownIds.length;
    const needsHeal = st.life < maxLife;
    const healCost = needsHeal ? props.stock.healPriceGold : 0;

    const cityMagics =
      town.kind === 'city'
        ? props.worldMagicDefs.filter(
            (m) =>
              town.availableWorldMagics.length === 0 ||
              town.availableWorldMagics.includes(m.id) ||
              m.cityColor === town.color,
          )
        : [];

    return `
      <section class="s97-stone-window s97-town-overlay" data-testid="town-guild-overlay">
        <div class="s97-window-bar">
          <span>${town.kind === 'city' ? `${COLOR_LABELS[town.color]} Wizard Guild & Temple` : 'Village Temple & Amulets'}</span>
          <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="town-close-overlay">Close</button>
        </div>

        <div class="s97-scroll-body">
          <div class="s97-parchment s97-tavern-entry">
            <div class="s97-tavern-row">
              <div style="display:flex;align-items:center;gap:10px" class="tabular-nums">
                ${render1997WorldsIcon(58, 36, 38, 'Temple Healing')}
                <div>
                  <strong class="font-display">Temple Healing</strong>
                  <div style="font-size:0.86rem">Current Life: <strong>${Math.round(st.life)} / ${maxLife}</strong></div>
                </div>
              </div>
              <button
                type="button"
                class="s97-btn s97-btn--primary tabular-nums"
                id="temple-heal-btn"
                ${!needsHeal || st.gold < healCost ? 'disabled' : ''}
              >
                ${needsHeal ? `Heal to Full (${healCost}g)` : 'Full Vitality'}
              </button>
            </div>

            <div class="s97-tavern-row" style="border-top:1px solid #8a7248;padding-top:8px">
              <div style="display:flex;align-items:center;gap:12px">
                <div class="s97-stone-inset" style="padding:4px 8px">
                  ${render1997Amulet(props.stock.amuletColor, 1.8)}
                </div>
                <div class="tabular-nums">
                  <strong class="font-display">${COLOR_LABELS[props.stock.amuletColor]} Mana Amulet</strong>
                  <div style="font-size:0.84rem">Owned: ${st.amulets[props.stock.amuletColor]}</div>
                </div>
              </div>
              <button
                type="button"
                class="s97-btn s97-btn--primary tabular-nums"
                id="buy-amulet-btn"
                ${st.gold < props.stock.amuletPriceGold ? 'disabled' : ''}
              >
                Buy Amulet (${props.stock.amuletPriceGold}g)
              </button>
            </div>
          </div>

          ${
            town.kind === 'city'
              ? `<div class="s97-parchment s97-tavern-entry">
                  <strong class="font-display" style="font-size:0.98rem">
                    World Magic Spells (${st.worldMagics.length} / 12 Learned)
                  </strong>
                  ${cityMagics
                    .map((wm) => {
                      const owned = st.worldMagics.includes(wm.id);
                      const canAfford = st.gold >= wm.goldCost;
                      return `
                        <div class="s97-wm-row" style="border-top:1px solid #8a7248">
                          <div class="s97-stone-inset" style="padding:2px">
                            ${render1997WorldsIcon(wm.index, 42, 44, wm.name)}
                          </div>
                          <div style="flex:1 1 auto">
                            <div style="font-weight:700">
                              <span class="font-display">${escapeHtml(wm.name)}</span>
                              <span style="font-size:0.78rem;color:var(--s97-parchment-muted);margin-left:6px">
                                (${wm.mode === 'passive' ? 'Passive' : `Active — ${wm.amuletColor ? COLOR_LABELS[wm.amuletColor] : ''} Amulet`})
                              </span>
                            </div>
                            <div style="font-size:0.84rem">${escapeHtml(wm.description)}</div>
                          </div>
                          ${
                            owned
                              ? '<span style="font-weight:700;color:#1b592c;white-space:nowrap">Owned</span>'
                              : `<button type="button" class="s97-btn s97-btn--primary tabular-nums" data-buy-wm="${escapeHtml(wm.id)}" ${!canAfford ? 'disabled' : ''}>Learn (${wm.goldCost}g)</button>`
                          }
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
              : `<div class="s97-parchment s97-tavern-entry" style="font-size:0.88rem">
                  Visit the five Major Cities of Shandalar to learn permanent World Magic Spells at their Wizard Guilds.
                </div>`
          }
        </div>
      </section>
    `;
  };

  const render = () => {
    if (destroyed) return;
    const prevShelf = props.container.querySelector<HTMLElement>('.s97-shop-shelf-col');
    const prevScrollTop = prevShelf?.scrollTop ?? 0;

    disposeMountedCardFaces();

    const st = getState();
    const town = getTown(st);
    const maxLife = st.baseLife + st.manaLinkedTownIds.length;

    let overlayHtml = '';
    if (activeOverlay === 'buy') overlayHtml = renderBuyOverlay(st, town);
    else if (activeOverlay === 'sell') overlayHtml = renderSellOverlay(st);
    else if (activeOverlay === 'food') overlayHtml = renderFoodOverlay(st, town);
    else if (activeOverlay === 'tavern') overlayHtml = renderTavernOverlay(st, town);
    else if (activeOverlay === 'guild') overlayHtml = renderGuildOverlay(st, town);

    props.container.innerHTML = `
      <main class="s97-screen" data-screen="town" data-town-kind="${town.kind}" data-town-color="${escapeHtml(town.color)}">
        <header class="s97-town-topbar">
          <div class="s97-town-title-group">
            ${renderColorPip(town.color)}
            <h1>${escapeHtml(town.name)}</h1>
            <span class="s97-stone-inset s97-town-tag">${town.kind === 'city' ? 'Major City' : 'Village'}</span>
            ${town.manaLinked ? '<span class="s97-stone-inset s97-town-tag s97-town-tag--linked">Mana Linked</span>' : ''}
            ${town.underSiegeByColor ? '<span class="s97-stone-inset s97-town-tag s97-town-tag--siege">Under Siege</span>' : ''}
          </div>

          <div class="s97-town-stats tabular-nums">
            <span class="s97-stat-cell">Life <strong>${Math.round(st.life)}/${maxLife}</strong></span>
            <span class="s97-stat-cell">Gold <strong>${Math.floor(st.gold)}</strong></span>
            <span class="s97-stat-cell">Food <strong>${Math.max(0, Math.ceil(st.food))}d</strong></span>
            <span class="s97-stat-cell">Day <strong>${Math.max(1, Math.floor(st.day))}</strong></span>
            <span class="s97-stat-cell" title="Amulets" style="gap:6px">
              ${ALL_MANA_COLORS.map((c) => `<span style="display:inline-flex;align-items:center;gap:2px">${render1997Amulet(c, 1.05)}${st.amulets[c]}</span>`).join('')}
            </span>
          </div>
        </header>

        <section class="s97-town-viewport">
          <div class="s97-town-viewport-vignette" aria-hidden="true">
            ${activeOverlay ? '' : `<i></i><i></i><i></i><i></i><i></i>
              <span class="market-flock"><b></b><b></b><b></b></span>`}
          </div>
          ${overlayHtml}
        </section>

        <nav class="s97-town-bottom-bar" aria-label="Town Commands">
          <button type="button" class="s97-btn ${activeOverlay === 'buy' ? 's97-btn--active' : ''}" data-town-cmd="buy">
            Buy Cards
          </button>
          <button type="button" class="s97-btn ${activeOverlay === 'sell' ? 's97-btn--active' : ''}" data-town-cmd="sell">
            Sell Cards
          </button>
          <button type="button" class="s97-btn ${activeOverlay === 'food' ? 's97-btn--active' : ''}" data-town-cmd="food">
            Buy Food
          </button>
          <button type="button" class="s97-btn ${activeOverlay === 'tavern' ? 's97-btn--active' : ''}" data-town-cmd="tavern">
            Tavern
          </button>
          <button type="button" class="s97-btn ${activeOverlay === 'guild' ? 's97-btn--active' : ''}" data-town-cmd="guild">
            ${town.kind === 'city' ? 'Guild' : 'Temple'}
          </button>
          <button type="button" class="s97-btn" id="town-deckbuilder-btn">
            Deck
          </button>
          <button type="button" class="s97-btn s97-btn--primary" id="town-leave-btn">
            Leave
          </button>
        </nav>
      </main>
    `;

    // Mount card faces ONLY when Buy or Sell overlay is open, lazily observed within the shelf viewport!
    if (activeOverlay === 'buy' || activeOverlay === 'sell') {
      const previewEl = props.container.querySelector<HTMLElement>('[data-preview-card]');
      const previewName = previewEl?.dataset.previewCard;
      if (previewEl && previewName) {
        previewFaceHandle = mountCardFace(
          previewEl,
          buildCardFaceModel(props.cardIndex.get(previewName), previewName),
          'inspect',
        );
      }

      const shelfEl = props.container.querySelector<HTMLElement>('.s97-shop-shelf-col');
      if (shelfEl) {
        if (prevScrollTop > 0) shelfEl.scrollTop = prevScrollTop;
        disposeShelfFaces = bindCardFacePlaceholders(
          shelfEl,
          (cardName) => buildCardFaceModel(props.cardIndex.get(cardName), cardName),
          { lazyObserve: true, scrollRoot: shelfEl },
        );
      }
    }

    wireEvents(st);
  };

  const wireEvents = (st: CampaignState) => {
    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-town-cmd]')) {
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.townCmd as TownOverlayId;
        activeOverlay = activeOverlay === cmd ? null : cmd;
        render();
      });
    }

    props.container.querySelector('#town-close-overlay')?.addEventListener('click', () => {
      activeOverlay = null;
      render();
    });

    props.container.querySelector('#town-deckbuilder-btn')?.addEventListener('click', () => {
      props.onOpenDeckBuilder();
    });

    props.container.querySelector('#town-leave-btn')?.addEventListener('click', () => {
      props.onLeaveTown();
    });

    for (const slot of props.container.querySelectorAll<HTMLElement>('[data-buy-slot]')) {
      slot.addEventListener('mouseenter', () => {
        const idx = Number(slot.dataset.buySlot);
        if (idx !== selectedBuyIdx) {
          selectedBuyIdx = idx;
          const listing = props.stock.cards[idx];
          const zoomImg = props.container.querySelector<HTMLImageElement>('#town-buy-zoom-img');
          if (listing && zoomImg) {
            render();
          }
        }
      });
      slot.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-buy-now-idx]')) return;
        const idx = Number(slot.dataset.buySlot);
        selectedBuyIdx = idx;
        if (window.innerWidth <= 680) {
          const listing = props.stock.cards[idx];
          if (listing) {
            activeInspectorClose = openCardInspector(
            props.container,
            props.cardIndex.get(listing.cardName),
            listing.cardName,
            getState(),
          );
          }
        } else {
          render();
        }
      });
    }

    const doBuy = async (idx: number) => {
      const listing = props.stock.cards[idx];
      if (!listing) return;
      await props.onBuyCard(idx, listing);
      props.audio.playSfx('goldCoin');
      showScreenToast(props.container, `Purchased ${listing.cardName}.`, 'success');
      render();
    };

    props.container.querySelector('#town-buy-focused-btn')?.addEventListener('click', () => {
      void doBuy(selectedBuyIdx);
    });

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-buy-now-idx]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.buyNowIdx);
        void doBuy(idx);
      });
    }

    for (const slot of props.container.querySelectorAll<HTMLElement>('[data-sell-slot]')) {
      slot.addEventListener('click', () => {
        const cardName = slot.dataset.sellSlot ?? null;
        if (!cardName) return;
        selectedSellCard = cardName;
        render();
      });
    }

    props.container.querySelector('#town-sell-focused-btn')?.addEventListener('click', async () => {
      if (!selectedSellCard) return;
      const price = estimateCardSellPrice(props.cardIndex.get(selectedSellCard), selectedSellCard);
      await props.onSellCard(selectedSellCard, 1, price);
      props.audio.playSfx('goldCoin');
      showScreenToast(props.container, `Sold ${selectedSellCard} for ${price} Gold.`, 'info');
      render();
    });

    props.container.querySelector('#sell-excess-btn')?.addEventListener('click', async () => {
      const excess = computeExcessCards(getState());
      if (excess.totalCount === 0) return;
      await props.onSellExcess(excess.items, excess.totalGold);
      props.audio.playSfx('goldCoin');
      showScreenToast(
        props.container,
        `Sold ${excess.totalCount} excess cards for ${excess.totalGold} Gold.`,
        'success',
      );
      render();
    });

    props.container.querySelector('#buy-food-pack-btn')?.addEventListener('click', async () => {
      const cost = props.stock.foodPricePerDay * props.stock.foodPackDays;
      await props.onBuyFood(props.stock.foodPackDays, cost);
      props.audio.playSfx('goldCoin');
      showScreenToast(props.container, `Bought ${props.stock.foodPackDays} days of food.`, 'success');
      render();
    });

    props.container.querySelector('#buy-food-1-btn')?.addEventListener('click', async () => {
      await props.onBuyFood(1, props.stock.foodPricePerDay);
      props.audio.playSfx('goldCoin');
      render();
    });

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-accept-quest]')) {
      btn.addEventListener('click', async () => {
        const qid = btn.dataset.acceptQuest;
        const quest = props.availableQuests.find((q) => q.id === qid);
        if (!quest) return;
        await props.onAcceptQuest(quest);
        props.audio.playSfx('cardDraw');
        showScreenToast(props.container, `Quest accepted: ${quest.title}`, 'success');
        render();
      });
    }

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-turnin-quest]')) {
      btn.addEventListener('click', async () => {
        const qid = btn.dataset.turninQuest;
        if (!qid) return;
        await props.onTurnInQuest(qid);
        props.audio.playSfx('questComplete');
        showScreenToast(props.container, 'Quest completed. Rewards bestowed.', 'success');
        render();
      });
    }

    props.container.querySelector('#buy-rumor-btn')?.addEventListener('click', async () => {
      const rumor = await props.onBuyRumor(props.stock.rumorPriceGold);
      props.audio.playSfx('goldCoin');
      if (rumor) {
        showScreenToast(
          props.container,
          `Rumor learned: ${rumor.cardName} in ${rumor.dungeonName}.`,
          'success',
        );
      }
      render();
    });

    props.container.querySelector('#temple-heal-btn')?.addEventListener('click', async () => {
      const maxLife = st.baseLife + st.manaLinkedTownIds.length;
      if (st.life >= maxLife) return;
      await props.onHealAtTemple(props.stock.healPriceGold);
      props.audio.playSfx('heal');
      showScreenToast(props.container, 'Vitality restored at the Temple.', 'success');
      render();
    });

    props.container.querySelector('#buy-amulet-btn')?.addEventListener('click', async () => {
      await props.onBuyAmulet(props.stock.amuletColor, props.stock.amuletPriceGold);
      props.audio.playSfx('goldCoin');
      showScreenToast(
        props.container,
        `Purchased ${COLOR_LABELS[props.stock.amuletColor]} Amulet.`,
        'success',
      );
      render();
    });

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-buy-wm]')) {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.buyWm;
        const magic = props.worldMagicDefs.find((m) => m.id === id);
        if (!magic) return;
        await props.onBuyWorldMagic(magic);
        props.audio.playSfx('questComplete');
        showScreenToast(props.container, `Learned World Magic: ${magic.name}.`, 'success');
        render();
      });
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (destroyed) return;
    if (props.container.querySelector('.s97-modal-backdrop--inspector')) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === '1') {
      activeOverlay = 'buy';
      render();
    } else if (e.key === '2') {
      activeOverlay = 'sell';
      render();
    } else if (e.key === '3') {
      activeOverlay = 'food';
      render();
    } else if (e.key === '4') {
      activeOverlay = 'tavern';
      render();
    } else if (e.key === '5') {
      activeOverlay = 'guild';
      render();
    } else if (e.key.toLowerCase() === 'd') {
      props.onOpenDeckBuilder();
    } else if (e.key === 'Escape') {
      if (activeOverlay !== null) {
        activeOverlay = null;
        render();
      } else {
        props.onLeaveTown();
      }
    }
  };

  window.addEventListener('keydown', onKeyDown);
  // Zero speculative card scans on Town entry — Buy/Sell load visible cards on demand only.
  render();

  return {
    refresh: render,
    destroy() {
      destroyed = true;
      window.removeEventListener('keydown', onKeyDown);
      activeInspectorClose?.();
      activeInspectorClose = null;
      disposeMountedCardFaces();
    },
  };
}
