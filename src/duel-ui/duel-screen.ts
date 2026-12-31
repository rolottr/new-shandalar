/**
 * New Shandalar — Iconic 1997 MicroProse Shandalar Duel Tabletop.
 *
 * Authentic 1997 layout powered by our fast Rust-WASM `DuelPort` engine:
 * - Left Carved-Stone Beveled Column (Desktop `1440×900` & Fold `768×820`):
 *     1. Permanent Large `5:7` Full-Card Zoom Frame (zero floating hover popups!)
 *     2. Opponent & Player classic beveled portraits, Life globes, Deck/GY, Mana Pool, Undo Mana (`Z`)
 *     3. Classic 1997 Phase Strip (`Upkeep · Draw · Main 1 · Attack · Block · Damage · Main 2 · End`)
 *     4. Classic 3D Beveled Stone `Done (Space)` / `Attack` / `Block` + `Hold` / Speed / Log / Menu
 * - Right Classic 1997 MicroProse Shandalar Playmat (`terr_*patt.png`):
 *     - Real `5:7` full-frame classic MTG cards everywhere (Scryfall `normal` 4ED/Beta scans)
 *     - True `90°` sideways tapping inside self-spacing card slots (zero overlap)
 *     - Physical offset stacks for identical basic lands (tiny corner `×N` numeral, zero pills)
 *     - Opponent face-down card backs, Ante Card slot, LIFO Stack cascade, Player Hand
 *     - Subtle invisible QOL: Auto-Tapper golden glow preview, Smart Auto-Pass, `Space`/`A`/`B`/`Z`/`Ctrl`/`Esc`,
 *       London Mulligan with real `5:7` cards, drag-to-target & clean SVG combat/stack lines.
 * - Clean responsive Phone Portrait (`390×844`): full-width felt tabletop, compact beveled top/bottom bars,
 *   two-step target picker tray, and tap-to-zoom Card Modal.
 */

import { castUrl } from '../cast/atlas.ts';
import { namedOpponents } from '../cast/opponents.ts';
import type { DuelLogEntry as LogEntry } from '../contracts/campaign';
import { duelScenes } from '../screens/places/results.ts';
import {
  shandalar1997DuelUrl,
  shandalar1997LifePatternForColor,
  shandalar1997MarbleFaceForColor,
  shandalar1997PlaymatForColor,
  type SfxId,
  type VoiceStingerId,
} from '../contracts/assets';
import type {
  ActionId,
  AiChooseOptions,
  AiPresetId,
  AttackerDeclaration,
  BlockerDeclaration,
  DamageAssignment,
  DuelConfig,
  DuelDecision,
  DuelEvent,
  DuelOutcome,
  DuelPort,
  LegalActionOption,
  ManaColor,
  ManaPool,
  ManaSymbol,
  ObjectId,
  ObservableCard,
  ObservableDuelView,
  ObservablePermanent,
  ObservableStackItem,
  PlayerChoice,
  SeatId,
  SerializedDuelSnapshot,
  StepId,
  StepResult,
  TargetRequirement,
} from '../contracts/duel-port';
import {
  bindCardFacePlaceholders,
  cardArtLoader,
  createCardViewToggleControl,
  getCardViewMode,
  mountCardFace,
  renderCardFacePlaceholderHtml,
  subscribeCardViewMode,
  type CardFaceHandle,
  type CardFaceModel,
  type CardViewToggleHandle,
} from '../cards';
import {
  CardInspectorPopover,
  createHandCardElement,
  createLandStackElement,
  createManaSymbolSvg,
  createPermanentElement,
  escapeHtml,
  formatLivePermanentStatus,
  getBasicLandManaSymbol,
  getCardBackImageSrc,
  groupAttachments,
  tuckAttachments,
  isStackableBasicLand,
  parseManaSymbols,
  renderManaCostHtml,
  renderOracleTextHtml,
  type LandStackGroup,
} from './card-view';
import { createMusicControl, type MusicVolume } from '../audio/music-control';
import { SpellPreview } from './spell-preview';
import { DUEL_SPEEDS, savedSpeed, saveSpeed, type DuelSpeedMode } from './pacing';
import { duelTools, zoneButtons, zoneInspector, type ZonePanel } from './zones';
import { pileTargetCards, renderCardChoices } from './card-choices';
import './feedback.css';
import {
  changeStopMode, hasPriorityStop, phaseId, phaseRibbon, phaseSettings, playOverride,
  readStops, restoreDefaultStops, saveStops, stopKey, toggleStop,
} from './phase-ribbon';
import { createSmartPriorityConfig, evaluateSmartPriority } from '../engine/smart-priority';
import { DuelVfxLayer, frameBattlefield, type LocalRect } from './duel-vfx';
import {
  HandOrderTracker,
  settleCardIntoHand,
  type HandLiftRelease,
} from './hand-order';
import {
  DuelGestureController,
  type CardDragIntent,
} from './duel-gestures';

const ATTACK_TAP_GAP_MS = 250;

// ---------------------------------------------------------------------------
// Public Types (100% compatible with src/main.ts)
// ---------------------------------------------------------------------------

export type DuelArenaBiome = 'white' | 'blue' | 'black' | 'red' | 'green' | 'arzakon';
export type { DuelSpeedMode } from './pacing';

export type AnyDuelPort = {
  [K in keyof DuelPort]: (
    ...args: Parameters<DuelPort[K]>
  ) => ReturnType<DuelPort[K]> | Promise<ReturnType<DuelPort[K]>>;
};

export interface DuelParticipantMeta {
  readonly name: string;
  readonly title?: string;
  readonly color?: ManaColor | 'multicolor';
  readonly portraitUrl?: string;
  readonly startingLife?: number;
}

export interface DuelAnteInfo {
  readonly playerCardName?: string;
  readonly opponentCardName?: string;
  readonly isNemesisReclaim?: boolean;
  readonly nemesisCardName?: string;
}

export interface DuelAdvantagePlaque {
  readonly kind: 'dungeon' | 'castle' | 'arzakon';
  readonly title: string;
  readonly permanentName?: string;
  readonly rulesSummary?: string;
}

export interface DuelLootSummary {
  readonly campaignLife?: { readonly before: number; readonly after: number };
  readonly goldDelta?: number;
  readonly cardsWon?: readonly string[];
  readonly cardsLost?: readonly string[];
  readonly amuletWon?: ManaColor;
  readonly nemesisReclaimed?: string;
  readonly reclaimedCards?: readonly string[];
  readonly arzakonBaseYears?: number;
  readonly arzakonTotalYears?: number;
  readonly subtitle?: string;
}

export interface DuelAudioHooks {
  readonly music?: MusicVolume;
  readonly playSfx?: (sfx: SfxId) => void;
  readonly playVoice?: (voiceId: VoiceStingerId) => void;
}

export interface DuelScreenOptions {
  readonly container: HTMLElement;
  readonly port: AnyDuelPort | Promise<AnyDuelPort>;
  readonly config?: DuelConfig;
  readonly initialSnapshot?: SerializedDuelSnapshot;
  readonly initialLog?: readonly LogEntry[];
  readonly arena?: DuelArenaBiome;
  readonly arenaBackdropUrl?: string;
  readonly playerMeta?: DuelParticipantMeta;
  readonly opponentMeta?: DuelParticipantMeta;
  readonly aiPreset?: AiPresetId;
  readonly aiBudgetNodes?: number;
  readonly ante?: DuelAnteInfo;
  readonly advantagePlaque?: DuelAdvantagePlaque;
  readonly audio?: DuelAudioHooks;
  readonly initialSpeed?: DuelSpeedMode;
  readonly onSaveSnapshot?: (snapshot: SerializedDuelSnapshot, log: readonly LogEntry[]) => void | Promise<void>;
  readonly onPauseSave?: (snapshot: SerializedDuelSnapshot, log: readonly LogEntry[]) => void | Promise<void>;
  readonly resolveLootSummary?: (outcome: DuelOutcome) => DuelLootSummary | Promise<DuelLootSummary>;
  readonly onReady?: () => Promise<void>;
  readonly onReturn?: () => void;
  readonly onRetry?: () => void;
  readonly continueLabel?: string;
  readonly onComplete?: (outcome: DuelOutcome) => void;
}

interface AutoTapPlan {
  readonly sourceIds: ReadonlySet<ObjectId>;
  readonly pipBySourceId: ReadonlyMap<ObjectId, ManaSymbol>;
  readonly warningLabel: string | null;
  readonly warningIds: ReadonlySet<ObjectId>;
}

interface ZoomTarget {
  readonly objectId?: ObjectId;
  readonly cardName: string;
  readonly colors?: readonly ManaColor[];
  readonly typeLine?: string;
  readonly manaCost?: string;
  readonly power?: number | string | null;
  readonly toughness?: number | string | null;
  readonly statusLine?: string;
}

// ---------------------------------------------------------------------------
// DuelScreen Controller (Classic 1997 MicroProse Shandalar)
// ---------------------------------------------------------------------------

export class DuelScreen {
  private readonly options: DuelScreenOptions;
  private readonly root: HTMLElement;
  private readonly boardShell: HTMLElement;
  private readonly modalHost: HTMLElement;
  private readonly svgOverlay: SVGSVGElement;
  private readonly mobileZoomModal: CardInspectorPopover;
  private readonly vfx: DuelVfxLayer;
  private readonly handOrder = new HandOrderTracker();
  private readonly gestures: DuelGestureController;

  private hadActiveModal = false;
  private pointerButton: HTMLButtonElement | null = null;
  private choiceContext: object | null = null;
  private choiceFocus: { key: string; pointer: boolean } | null = null;
  private modalReturnFocusEl: HTMLElement | null = null;
  private modalReturnFocusSelector: string | null = null;
  private modalReturnFocusCaptured = false;

  // Managed card face & preference control handles (disposed on re-render / destroy)
  private renderedFaceHandles: CardFaceHandle[] = [];
  private leftZoomFaceHandle: CardFaceHandle | null = null;
  private leftZoomHostEl: HTMLElement | null = null;
  private disposeBoardPlaceholderFaces: (() => void) | null = null;
  private disposeModalPlaceholderFaces: (() => void) | null = null;
  private pauseCardViewToggle: CardViewToggleHandle | null = null;
  private unsubscribeCardView: (() => void) | null = null;

  private port: AnyDuelPort | null = null;
  private view: ObservableDuelView | null = null;
  private readonly stackTargetNames = new Map<ObjectId, string>();
  private decision: DuelDecision | null = null;

  private speedMode: DuelSpeedMode;
  private fullControl = false;
  private readonly phaseStops = readStops();
  private keepCurrentPriority = false;
  private editingStopsFor: SeatId | null = null;
  private phaseProgress: 'pending' | 'acted' | 'passed' = 'pending';
  private advancing = false;
  private waitNotice: { label: string; since: number } | null = null;
  private observing: {
    previous: ObservableDuelView | null;
    remaining: readonly ObservableDuelView[];
    view: ObservableDuelView;
    decision: DuelDecision;
    events: readonly DuelEvent[];
  } | null = null;
  private stackDrawerExpanded = false;
  private battleLogOpen = false;
  private pauseMenuOpen = false;
  private keepState?: 'pending' | 'menu';
  private menuOpenedAt = -Infinity;
  private concedeConfirmPending = false;

  // Permanent Left-Column Zoom target
  private activeZoom: ZoomTarget | null = null;

  // A drag can preselect a target, but cannot submit a later decision.
  private hoveredHandCardId: ObjectId | null = null;
  private pendingDragTargetId: ObjectId | SeatId | null = null;
  private savedHandScrollLeft = 0;
  private abilityPopoverObjectId: ObjectId | null = null;
  private pileModalState: ZonePanel | null = null;

  // Targeting state
  private confirmingEmptyTarget = false;
  private targetRequirementIndex = 0;
  private selectedTargetsByReq: (ObjectId | SeatId)[][] = [];

  // Combat tentative state
  private attackReadyAt = 0;
  private clearedAttackers = false;
  private confirmingSkipAttack = false;
  private confirmingLifePayment = false;
  private paymentReadyAt = 0;
  private selectedAttackerIds = new Set<ObjectId>();
  private selectedBlockerPairs = new Map<ObjectId, ObjectId>();
  private activeBlockerForAssign: ObjectId | null = null;
  private combatPauseUntil = 0;
  private damageAssignments = new Map<ObjectId | SeatId, number>();

  // Modal decision state
  private selectedCardIds = new Set<ObjectId>();
  private selectedMulliganBottomIds = new Set<ObjectId>();
  private selectedModeIndices = new Set<number>();
  private selectedXValue = 1;
  private selectedManaPayment: Record<ManaSymbol, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };

  private get canCancelPlay(): boolean {
    const dec = this.decision;
    return dec?.seat === 'player' && 'canCancel' in dec && dec.canCancel === true;
  }

  private prevLife: Record<SeatId, number> = { player: 20, opponent: 20 };
  private opponentStartingLife = 20;

  // Runtime & battle log
  private readonly battleLog: LogEntry[] = [];
  private readonly spellPreview = new SpellPreview(
    cardName => this.mobileZoomModal.show({ cardName }),
    () => {
      this.updateBoardScrollCues();
      this.renderSvgLines();
      this.scheduleNextAutomaticStep();
    },
  );
  private readonly abortSignal = { aborted: false };
  private destroyed = false;
  private busy = false;
  private needsRetry = false;
  private aiTimer: number | null = null;
  private autoPassTimer: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private settlementFailed = false;
  private duelSettled = false;
  private settledOutcome: DuelOutcome | null = null;
  private completionFired = false;
  private resolvedLoot: DuelLootSummary | null = null;

  constructor(options: DuelScreenOptions) {
    this.options = options;
    this.speedMode = options.initialSpeed ?? savedSpeed();
    this.opponentStartingLife =
      options.opponentMeta?.startingLife ??
      options.config?.seats.opponent.startingLife ??
      20;

    this.root = document.createElement('div');
    this.root.className = 'sh-duel-root';
    this.root.setAttribute('data-duel-screen', 'true');
    this.root.setAttribute('data-screen', 'duel');

    const playmatColor = resolvePlaymatColor(
      options.arena,
      options.opponentMeta?.color,
      options.playerMeta?.color,
    );
    const playmatTone =
      options.arena ??
      (playmatColor === 'arzakon'
        ? 'arzakon'
        : playmatColor === 'W'
          ? 'white'
          : playmatColor === 'U'
            ? 'blue'
            : playmatColor === 'B'
              ? 'black'
              : playmatColor === 'R'
                ? 'red'
                : 'green');
    const oppColor = normalizeSeatManaColor(options.opponentMeta?.color, 'B');
    const playerManaColor = normalizeSeatManaColor(options.playerMeta?.color, 'R');

    this.root.dataset.playmatTone = playmatTone;
    this.root.dataset.playerColor = playerManaColor;
    this.root.style.setProperty('--sh-playmat-url', `url("${shandalar1997PlaymatForColor(playmatColor)}")`);
    this.root.style.setProperty('--sh-marble-face-url', `url("${shandalar1997MarbleFaceForColor(playerManaColor)}")`);
    this.root.style.setProperty('--sh-marble-gold-url', `url("${shandalar1997DuelUrl('face_multi')}")`);
    this.root.style.setProperty('--sh-endduel-url', `url("${shandalar1997DuelUrl('winbk_endduel')}")`);
    this.root.style.setProperty('--sh-manapool-url', `url("${shandalar1997DuelUrl('winbk_manapool')}")`);
    this.root.style.setProperty('--sh-opp-life-patt', `url("${shandalar1997LifePatternForColor(oppColor)}")`);
    this.root.style.setProperty('--sh-player-life-patt', `url("${shandalar1997LifePatternForColor(playerManaColor)}")`);

    this.boardShell = document.createElement('div');
    this.boardShell.className = 'sh-duel-shell';
    this.boardShell.setAttribute('data-screen', 'duel');
    this.root.appendChild(this.boardShell);

    this.svgOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svgOverlay.setAttribute('class', 'sh-duel-svg-overlay');
    this.svgOverlay.setAttribute('aria-hidden', 'true');
    this.root.appendChild(this.svgOverlay);

    this.modalHost = document.createElement('div');
    this.modalHost.className = 'sh-modal-host';
    this.root.appendChild(this.modalHost);

    options.container.innerHTML = '';
    options.container.appendChild(this.root);

    this.vfx = new DuelVfxLayer(this.root, this.boardShell);
    this.vfx.setSpeedMode(this.speedMode);
    this.mobileZoomModal = new CardInspectorPopover(this.root, {
      onVisibilityChange: () => {
        this.syncModalInertAndFocus();
        if (this.mobileZoomModal.visible) this.clearAutoPass();
        else this.scheduleNextAutomaticStep();
      },
    }, () => this.view?.battlefield ?? []);

    this.gestures = new DuelGestureController(this.root, {
      isLocked: () =>
        this.destroyed ||
        this.duelSettled ||
        this.busy ||
        this.pauseMenuOpen ||
        Boolean(this.pileModalState) ||
        Boolean(this.view?.outcome),
      canReorderHand: () =>
        !this.destroyed &&
        !this.pauseMenuOpen &&
        !this.pileModalState &&
        !this.view?.outcome &&
        this.decision?.kind !== 'mulligan',
      isInHand: (objectId) => Boolean(this.view?.self.hand.some((c) => c.objectId === objectId)),
      classifyDrag: (objectId, upward) => this.classifyCardDrag(objectId, upward),
      isValidDropTarget: (intent, targetId) => this.isValidDragDropTarget(intent, targetId),
      onArrangeHand: (draggedId, release) => this.handleArrangeHand(draggedId, release),
      onDropPlayOnTable: (objectId) => this.handleDropPlayOnTable(objectId),
      onDropTarget: (intent, targetId, aboveHand) =>
        this.handleDropTargetGesture(intent, targetId, aboveHand),
      onLongPressInspect: (objectId) => this.inspectObjectInModal(objectId),
      onDragStartSfx: () => this.playSfx('cardDraw'),
    });

    this.renderLoadingState('Preparing Duel Table...');
    this.bindGlobalEvents();
    this.unsubscribeCardView = subscribeCardViewMode((mode) => {
      if (this.destroyed) return;
      if (mode === 'vector') {
        void cardArtLoader.ensureDisplayRulesLoaded();
      }
    });

    void this.bootstrap();
  }

  // -------------------------------------------------------------------------
  // Lifecycle & Boot
  // -------------------------------------------------------------------------

  private async bootstrap(): Promise<void> {
    try {
      void cardArtLoader.ensureManifestLoaded();
      if (getCardViewMode() === 'vector') {
        void cardArtLoader.ensureDisplayRulesLoaded();
      }
      const resolvedPort = await Promise.resolve(this.options.port);
      if (this.destroyed) return;
      this.port = resolvedPort;

      // Reuse Oracle rules text already parsed by the worker (zero extra network fetch!)
      const portWithTexts = resolvedPort as AnyDuelPort & {
        getCardTexts?: () => Promise<Record<string, string>>;
      };
      if (typeof portWithTexts.getCardTexts === 'function') {
        void portWithTexts
          .getCardTexts()
          .then((texts) => {
            if (!this.destroyed && texts) {
              cardArtLoader.registerOracleTexts(texts);
            }
          })
          .catch(() => {});
      }

      let opening: StepResult | undefined;
      if (this.options.initialSnapshot != null) {
        await Promise.resolve(resolvedPort.restore(this.options.initialSnapshot));
      } else if (this.options.config) {
        const res = await Promise.resolve(resolvedPort.newGame(this.options.config));
        if (!res.ok) {
          this.renderErrorState(res.error?.message ?? 'Failed to start duel.');
          return;
        }
        opening = res;
      }

      if (this.destroyed) return;
      await this.refreshFromEngine(opening);
      if (this.destroyed) return;
      await this.options.onReady?.();
      if (this.destroyed) return;

      if (this.view) {
        if (this.options.initialSnapshot != null) {
          // A save may predate the public log or contain untrusted imported data.
          const log = this.options.initialLog;
          if (Array.isArray(log)) {
            for (const line of log.slice(-45)) {
              if (Number.isSafeInteger(line?.seq) && line.seq <= this.view.lastEventSeq &&
                  typeof line.text === 'string' && (line.cardName == null || typeof line.cardName === 'string') &&
                  ['neutral', 'damage', 'spell', 'combat', 'turn', 'mana'].includes(line.tone)) {
                this.battleLog.push(line);
              }
            }
          }
          if (this.decision?.kind === 'priority') {
            for (const item of this.view.stack) {
              if (item.kind === 'spell') this.recordSpell(this.view.lastEventSeq, item, this.view, true);
            }
          }
        }
        this.prevLife = {
          player: this.view.self.life,
          opponent: this.view.opponent.life,
        };
        if (!this.options.opponentMeta?.startingLife && !this.options.config) {
          this.opponentStartingLife = Math.max(this.opponentStartingLife, this.view.opponent.life);
        }
        // Preload active-mode art for opening hand & starting permanents (NEVER forces 'normal'!)
        cardArtLoader.preloadCards([...this.view.self.hand, ...this.view.battlefield]);
        this.ensureDefaultZoomCard();
      }

      if (this.view?.outcome) void this.handleOutcomeReached(this.view.outcome);
      else {
        this.render();
        this.scheduleNextAutomaticStep();
      }
    } catch (err) {
      if (this.destroyed) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.renderErrorState(`Could not initialize duel engine: ${msg}`);
    }
  }

  private async refreshFromEngine(result?: StepResult): Promise<void> {
    if (!this.port || this.destroyed) return;
    const [nextView, nextDecision] = await Promise.all([
      Promise.resolve(this.port.view('player')),
      result ? result.nextDecision : this.port.decision(),
    ]);
    if (this.destroyed || this.duelSettled) return;

    if (!nextView || (!nextDecision && !nextView.outcome)) throw new Error('Duel state unavailable');
    const pending = new Set(nextView.stack.flatMap((item) => item.targets));
    for (const id of this.stackTargetNames.keys()) {
      if (!pending.has(id)) this.stackTargetNames.delete(id);
    }
    for (const card of [...nextView.battlefield, ...nextView.stack]) {
      if (pending.has(card.objectId)) this.stackTargetNames.set(card.objectId, card.cardName);
    }
    const events = result?.events ?? [];
    if (this.view?.turnNumber !== nextView.turnNumber) this.root.querySelector('.sh-duel-toast')?.remove();
    if (events.some(e => e.type === 'phase_changed')) {
      this.keepCurrentPriority = false;
      this.phaseProgress = 'pending';
    } else if (!this.view?.stack.length && events.some(e => e.type === 'priority_passed' && e.seat === 'player')) {
      this.keepCurrentPriority = false;
      this.phaseProgress = 'passed';
    } else if (this.phaseProgress === 'pending' && events.some(e =>
      (e.type === 'priority_passed' && e.seat === 'player') ||
      (e.type === 'spell_cast' && e.caster === 'player') ||
      (e.type === 'ability_activated' && e.controller === 'player')
    )) {
      this.phaseProgress = 'acted';
    }

    // The engine advances through automatic steps in one transaction. Present
    // real intermediate boards without exposing the following decision or
    // injecting synthetic actions into a replay or a saved game.
    if (nextDecision && !nextView.outcome && result?.automaticSteps?.length) {
      this.observing = { previous: this.view, remaining: result.automaticSteps, view: nextView, decision: nextDecision, events };
      this.advanceObservation();
    } else {
      this.recordEvents(events, nextView);
      this.setDecisionView(nextView, nextDecision);
    }
  }

  private advanceObservation(): void {
    const pending = this.observing;
    if (!pending) return;
    const index = pending.remaining.findIndex(frame => this.phaseStops.has(stopKey(frame)));
    if (index >= 0) {
      const frame = pending.remaining[index];
      pending.remaining = pending.remaining.slice(index + 1);
      this.setDecisionView(frame, null);
    } else {
      this.observing = null;
      this.recordEvents(pending.events, pending.view, pending.previous);
      this.setDecisionView(pending.view, pending.decision);
    }
  }

  private setDecisionView(nextView: ObservableDuelView, nextDecision: DuelDecision | null): void {
    // A turn editor belongs to the displayed decision, never to the next one.
    this.editingStopsFor = null;
    this.view = nextView;
    this.decision = nextDecision;
    if (nextDecision?.kind === 'yes_no' && nextDecision.sylvanPayment) {
      this.paymentReadyAt = performance.now() + 450;
    }
    if (!nextView.stack.length) this.stackDrawerExpanded = false;

    this.resetTransientSelectionState();
    this.syncDecisionInitialState();
    this.ensureDefaultZoomCard();
  }

  private ensureDefaultZoomCard(): void {
    if (!this.view) return;
    if (this.activeZoom?.objectId) {
      const id = this.activeZoom.objectId;
      if (this.view.self.hand.some(c => c.objectId === id) || this.view.stack.some(c => c.objectId === id) ||
          this.view.battlefield.some(c => c.objectId === id)) return;
    }
    this.activeZoom = null;
    const topStack = this.view.stack[this.view.stack.length - 1];
    if (topStack) {
      const entry = cardArtLoader.getEntry(topStack.cardName);
      this.activeZoom = {
        objectId: topStack.objectId,
        cardName: topStack.cardName,
        colors: entry?.colors,
        typeLine: entry?.typeLine,
        manaCost: entry?.manaCost,
        power: entry?.power ?? null,
        toughness: entry?.toughness ?? null,
        statusLine: topStack.controller === 'opponent' ? 'Cast by opponent' : 'Cast by you',
      };
      return;
    }
    const firstHand = this.view.self.hand[0];
    if (firstHand) {
      const entry = cardArtLoader.getEntry(firstHand.cardName);
      this.activeZoom = {
        objectId: firstHand.objectId,
        cardName: firstHand.cardName,
        colors: firstHand.colors,
        typeLine: firstHand.typeLine,
        manaCost: firstHand.manaCost,
        power: entry?.power ?? null,
        toughness: entry?.toughness ?? null,
      };
      return;
    }
    const firstPerm = this.view.battlefield[0];
    if (firstPerm) {
      this.activeZoom = {
        objectId: firstPerm.objectId,
        cardName: firstPerm.cardName,
        colors: firstPerm.colors,
        typeLine: firstPerm.typeLine,
        manaCost: firstPerm.manaCost,
        power: firstPerm.power,
        toughness: firstPerm.toughness,
      };
    }
  }

  /** Re-derives live statusLine for the active Left-Column Zoom card so tapped/aura/damage state is NEVER stale. */
  private refreshActiveZoomStatus(view: ObservableDuelView): void {
    const z = this.activeZoom;
    if (!z || !z.objectId) return;

    const livePerm = view.battlefield.find((p) => p.objectId === z.objectId);
    if (livePerm) {
      const entry = cardArtLoader.getEntry(livePerm.cardName);
      let countNote = '';
      if (isStackableBasicLand(livePerm)) {
        const stackCount = view.battlefield.filter(
          (p) =>
            p.controller === livePerm.controller &&
            p.cardName === livePerm.cardName &&
            p.tapped === livePerm.tapped &&
            isStackableBasicLand(p),
        ).length;
        if (stackCount > 1) countNote = `Stack of ${stackCount}`;
      }
      const liveNote = formatLivePermanentStatus(livePerm, entry, view.battlefield);
      this.activeZoom = {
        ...z,
        cardName: livePerm.cardName,
        colors: livePerm.colors,
        typeLine: livePerm.typeLine,
        manaCost: livePerm.manaCost,
        power: livePerm.power,
        toughness: livePerm.toughness,
        statusLine: [countNote, liveNote].filter(Boolean).join(' · '),
      };
      return;
    }

    const liveStack = view.stack.find((s) => s.objectId === z.objectId);
    if (liveStack) {
      this.activeZoom = {
        ...z,
        statusLine: liveStack.controller === 'opponent' ? 'Cast by opponent' : 'Cast by you',
      };
      return;
    }

    // Object moved off battlefield/stack (e.g. resolved to graveyard or returned to hand): clear transient status.
    if (z.statusLine) {
      this.activeZoom = {
        ...z,
        statusLine: '',
      };
    }
  }

  /** Instantaneously updates the permanent Left-Column Card Zoom panel with ZERO full re-render! */
  private setLeftZoom(target: ZoomTarget): void {
    this.activeZoom = target;
    const host = this.boardShell.querySelector<HTMLElement>('[data-left-zoom-host]');
    const statusEl = this.boardShell.querySelector<HTMLElement>('[data-left-zoom-status]');
    const nameEl = this.boardShell.querySelector<HTMLElement>('[data-left-zoom-name]');
    if (host) {
      const entry = cardArtLoader.getEntry(target.cardName);
      const model: CardFaceModel = {
        cardName: target.cardName,
        scryfallId: entry?.scryfallId,
        preferredSet: entry?.preferredSet,
        colors: target.colors ?? entry?.colors,
        typeLine: target.typeLine ?? entry?.typeLine,
        manaCost: target.manaCost ?? entry?.manaCost,
        oracleText: cardArtLoader.getOracleText(target.cardName),
        power: target.power ?? entry?.power ?? null,
        toughness: target.toughness ?? entry?.toughness ?? null,
        keywords: entry?.keywords,
      };
      if (this.leftZoomFaceHandle && this.leftZoomHostEl === host) {
        this.leftZoomFaceHandle.update(model, 'inspect');
      } else {
        this.leftZoomFaceHandle?.dispose();
        this.leftZoomHostEl = host;
        this.leftZoomFaceHandle = mountCardFace(host, model, 'inspect');
      }
      host.setAttribute('aria-label', target.cardName);
      const rules = this.boardShell.querySelector<HTMLElement>('.sh-zoom-rules');
      if (rules) rules.innerHTML = renderOracleTextHtml(model.oracleText ?? '');
    }
    if (nameEl) {
      nameEl.textContent = target.cardName;
    }
    if (statusEl) {
      statusEl.dataset.cardName = target.cardName;
      const entry = cardArtLoader.getEntry(target.cardName);
      const fallbackType = target.typeLine ?? entry?.typeLine ?? '';
      if (target.statusLine) {
        statusEl.textContent = target.statusLine;
        statusEl.classList.remove('is-muted');
      } else {
        statusEl.textContent = fallbackType || '\u00a0';
        statusEl.classList.add('is-muted');
      }
    }
  }

  private disposeRenderedFaces(): void {
    for (const h of this.renderedFaceHandles) h.dispose();
    this.renderedFaceHandles = [];
    this.leftZoomFaceHandle?.dispose();
    this.leftZoomFaceHandle = null;
    this.leftZoomHostEl = null;
    this.disposeBoardPlaceholderFaces?.();
    this.disposeBoardPlaceholderFaces = null;
    this.disposeModalPlaceholderFaces?.();
    this.disposeModalPlaceholderFaces = null;
    this.pauseCardViewToggle?.dispose();
    this.pauseCardViewToggle = null;
  }

  private resetTransientSelectionState(): void {
    this.abilityPopoverObjectId = null;
    this.targetRequirementIndex = 0;
    this.selectedTargetsByReq = [];
    this.confirmingEmptyTarget = false;
    this.confirmingLifePayment = false;
    this.clearedAttackers = false;
    this.confirmingSkipAttack = false;
    this.attackReadyAt = 0;
    this.selectedAttackerIds.clear();
    this.selectedBlockerPairs.clear();
    this.activeBlockerForAssign = null;
    this.damageAssignments.clear();
    this.selectedCardIds.clear();
    this.selectedMulliganBottomIds.clear();
    this.selectedModeIndices.clear();
    this.selectedManaPayment = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  }

  private syncDecisionInitialState(): void {
    const dec = this.decision;
    if (!dec) return;

    if (dec.kind === 'choose_targets' && dec.seat === 'player') {
      this.targetRequirementIndex = 0;
      this.selectedTargetsByReq = dec.requirements.map(() => []);
      if (this.pendingDragTargetId && dec.requirements.length > 0) {
        const dragged = this.pendingDragTargetId;
        this.pendingDragTargetId = null;
        const req0 = dec.requirements[0];
        if (dec.canCancel && req0.legalTargetIds.includes(dragged)) {
          this.selectedTargetsByReq[0] = [dragged];
        }
      }
    } else if (!this.canCancelPlay || (dec.kind !== 'choose_x_value' && dec.kind !== 'choose_mode')) {
      this.pendingDragTargetId = null;
    }

    if (dec.kind === 'choose_x_value') {
      this.selectedXValue = Math.max(dec.minX, Math.min(dec.maxX, Math.max(1, dec.minX)));
    }

    if (dec.kind === 'divide_effect') {
      this.damageAssignments = new Map(dec.suggested.map(({targetId, amount}) => [targetId, amount]));
    }

    if (dec.kind === 'assign_combat_damage') {
      this.damageAssignments.clear();
      let remaining = dec.totalDamage;
      for (const blkId of dec.blockerIds) {
        const perm = this.view?.battlefield.find((p) => p.objectId === blkId);
        const lethal =
          perm && perm.toughness !== null ? Math.max(1, perm.toughness - perm.damageMarked) : 1;
        const assign = Math.min(remaining, lethal);
        this.damageAssignments.set(blkId, assign);
        remaining -= assign;
      }
      if (remaining > 0) {
        if (dec.hasTrample) {
          this.damageAssignments.set(dec.defenderSeat, remaining);
        } else if (dec.blockerIds.length > 0) {
          const last = dec.blockerIds[dec.blockerIds.length - 1];
          this.damageAssignments.set(last, (this.damageAssignments.get(last) ?? 0) + remaining);
        }
      }
    }
  }

  async getSnapshot(): Promise<SerializedDuelSnapshot | null> {
    if (!this.port || !this.view || this.needsRetry || this.destroyed) return null;
    return Promise.resolve(this.port.serialize());
  }

  setSpeedMode(mode: DuelSpeedMode): void {
    this.speedMode = mode;
    saveSpeed(mode);
    this.vfx.setSpeedMode(mode);
    this.render();
  }

  // -------------------------------------------------------------------------
  // Engine Action Submission & VFX Pipeline
  // -------------------------------------------------------------------------

  private async submitChoice(choice: PlayerChoice): Promise<void> {
    if (!this.port || this.busy || this.destroyed || this.duelSettled || this.needsRetry) return;
    this.clearScheduledTimers();
    this.busy = true;

    if (choice.kind === 'mulligan' && choice.keep) this.keepState = 'pending';
    const frameBefore = frameBattlefield(this.root);
    const prevPermIds = new Set(this.view?.battlefield.map((p) => p.objectId) ?? []);
    const prevHandSourceId =
      choice.kind === 'priority' && this.decision?.kind === 'priority'
        ? this.decision.legalActions.find((a) => a.actionId === choice.actionId)?.sourceId ?? null
        : null;
    const prevHandRect = prevHandSourceId ? frameBefore.byObjectId.get(prevHandSourceId) ?? null : null;

    try {
      const result: StepResult = await Promise.resolve(this.port.act(choice));
      if (this.destroyed || this.duelSettled) return;

      if (!result.ok) {
        if (this.decision?.seat === 'opponent') {
          this.offerRetry();
          return;
        }
        this.showToast(result.error?.message ?? 'Illegal move', 'warn');
        this.pendingDragTargetId = null;
        this.render();
        return;
      }

      if (choice.kind === 'cancel_interaction' || choice.kind === 'undo_mana') {
        this.pendingDragTargetId = null;
        this.hoveredHandCardId = null;
        this.playSfx('cardDraw');
      }

      if (this.decision?.seat === 'player') this.spellPreview.clear();
      await this.refreshFromEngine(result);
      if (this.destroyed || this.duelSettled) return;

      if (choice.kind === 'undo_mana' && this.view) {
        while (this.battleLog.length && this.battleLog[this.battleLog.length - 1].seq > this.view.lastEventSeq) {
          this.battleLog.pop();
        }
      }

      // Auto-zoom newly cast spells in the Left Column so player sees opponent plays immediately!
      for (const ev of result.events) {
        if (ev.type === 'spell_cast') {
          const entry = cardArtLoader.getEntry(ev.cardName);
          this.activeZoom = {
            objectId: ev.objectId,
            cardName: ev.cardName,
            colors: entry?.colors,
            typeLine: entry?.typeLine,
            manaCost: entry?.manaCost,
            power: entry?.power ?? null,
            toughness: entry?.toughness ?? null,
            statusLine: ev.caster === 'opponent' ? 'Cast by opponent' : 'Cast by you',
          };
        }
      }

      if (this.keepState === 'menu') {
        this.pauseMenuOpen = true;
        this.menuOpenedAt = performance.now();
      }
      this.renderStep(result.events);
      const frameAfter = frameBattlefield(this.root);
      this.triggerEventJuice(result.events, frameBefore, frameAfter);

      // Juicy card flight from hand -> newly entered battlefield slot
      if (this.view) {
        for (const p of this.view.battlefield) {
          if (prevPermIds.has(p.objectId)) continue;
          const toRect = frameAfter.byObjectId.get(p.objectId);
          const fromRect =
            frameBefore.byObjectId.get(p.objectId) ??
            (p.controller === 'player' ? prevHandRect : frameBefore.opponentAvatar);
          if (fromRect && toRect) {
            const el = this.boardShell.querySelector<HTMLElement>(
              `.sh-lane [data-object-id="${p.objectId}"]`,
            );
            this.vfx.playCardFlight(fromRect, toRect, el?.closest<HTMLElement>('.sh-card-slot') ?? el);
          }
        }
      }

      if (this.options.onSaveSnapshot && !this.view?.outcome && !this.duelSettled) {
        const log = this.battleLog.slice(-45);
        void Promise.resolve(this.port.serialize())
          .then((snap) => {
            if (!this.destroyed && !this.needsRetry && !this.duelSettled && !this.view?.outcome) {
              return this.options.onSaveSnapshot?.(snap, log);
            }
          })
          .catch(() => {});
      }

      if (this.view?.outcome && !this.duelSettled) {
        void this.handleOutcomeReached(this.view.outcome);
      }
    } catch {
      this.offerRetry();
    } finally {
      this.keepState = undefined;
      this.busy = false;
      if (!this.destroyed && !this.duelSettled && choice.kind !== 'cancel_interaction' && choice.kind !== 'undo_mana') {
        this.scheduleNextAutomaticStep();
      }
    }
  }

  private renderStep(events: readonly DuelEvent[]): void {
    const dec = this.decision;
    const view = this.view;
    // Keep submitting and recording every pass, but don't repaint the board for
    // each half of a priority exchange. Any stop or choice breaks the sequence.
    const automatic = view && !view.outcome && !view.stack.length && !this.fullControl &&
      !this.automationPaused && !this.spellPreview.active && dec?.kind === 'priority' &&
      (dec.seat === 'opponent' || this.shouldSmartAutoPass(dec));
    if (!automatic || !events.length) return this.render();
    const passesOnly = events.every(e => e.type === 'priority_passed' || e.type === 'phase_changed');
    if (passesOnly && this.advancing) return;
    // Refresh untaps, draws and the active seat immediately, without chasing
    // upkeep and draw across the ribbon on the way to the first real play.
    const opening = view.step === 'upkeep' || view.step === 'draw';
    const startingTurn = opening && events.every(e => e.type === 'priority_passed' ||
      e.type === 'phase_changed' || e.type === 'turn_started' || e.type === 'permanent_tapped' ||
      (e.type === 'zone_changed' && e.from === 'library' && e.to === 'hand'));
    this.render(passesOnly || startingTurn);
  }

  // The engine can exchange priority several times while the same Wait frame
  // is visible. Only expose the decision presented to the player to input.
  private get displayedDecision(): DuelDecision | null {
    return this.advancing ? null : this.decision;
  }

  private cancelPlay(): void {
    if (this.abilityPopoverObjectId) {
      this.abilityPopoverObjectId = null;
      this.render();
      this.scheduleNextAutomaticStep();
    } else if (this.canCancelPlay) {
      void this.submitChoice({ kind: 'cancel_interaction' });
    }
  }

  private async handleOutcomeReached(outcome: DuelOutcome): Promise<void> {
    if (this.destroyed || (this.duelSettled && !this.settlementFailed)) return;
    this.duelSettled = true;
    this.settledOutcome = outcome;
    this.root.querySelector('.sh-duel-toast')?.remove();
    this.abortSignal.aborted = true;
    this.clearScheduledTimers();
    this.mobileZoomModal.hide();
    this.spellPreview.clear();
    this.pauseMenuOpen = false;
    this.pileModalState = null;
    this.settlementFailed = false;
    this.render();
    try {
      this.resolvedLoot = await this.options.resolveLootSummary?.(outcome) ?? {};
    } catch {
      this.settlementFailed = true;
    }
    if (this.destroyed) return;
    if (!this.settlementFailed) {
      if (outcome.winner === 'player') {
        this.playSfx('victoryFanfare');
        this.options.audio?.playVoice?.('victory');
      } else if (outcome.winner === 'opponent') {
        this.playSfx('defeatSting');
      }
    }
    this.render();
  }

  // -------------------------------------------------------------------------
  // Smart Priority Auto-Pass & Opponent AI Pacing
  // -------------------------------------------------------------------------

  private get automationPaused(): boolean {
    return this.pauseMenuOpen || !!this.pileModalState || this.mobileZoomModal.visible ||
      !!this.abilityPopoverObjectId || this.needsRetry;
  }

  private scheduleNextAutomaticStep(): void {
    if (this.busy) return;
    this.clearScheduledTimers();
    if (this.destroyed || this.duelSettled || !this.port || !this.decision || this.view?.outcome) return;
    if (this.automationPaused) return;

    const remaining = this.combatPauseUntil - performance.now();
    if (remaining > 0 && this.speedMode !== 'instant') {
      this.autoPassTimer = window.setTimeout(() => this.scheduleNextAutomaticStep(), Math.ceil(remaining));
      return;
    }
    const dec = this.decision;

    if (dec.seat === 'opponent') {
      void this.runOpponentAiTurn();
      return;
    }

    // Emberturn Auto Mode: auto-confirm unambiguous mana payment without popping a redundant modal
    if (
      dec.kind === 'choose_mana_payment' &&
      !dec.canCancel &&
      !this.fullControl &&
      isUnambiguousManaPayment(dec.remainingCost, dec.availablePool)
    ) {
      const payment = computeAutoManaPayment(dec.remainingCost, dec.availablePool);
      const delay = 25 * DUEL_SPEEDS[this.speedMode].autoScale;
      this.autoPassTimer = window.setTimeout(() => {
        this.autoPassTimer = null;
        if (this.decision === dec && !this.fullControl && !this.destroyed && !this.busy && !this.automationPaused && !this.duelSettled) {
          void this.submitChoice({ kind: 'choose_mana_payment', payment });
        }
      }, delay);
      return;
    }

    if (dec.kind === 'priority' && !this.fullControl && this.shouldSmartAutoPass(dec)) {
      if (this.spellPreview.active) return;
      const passOpt = dec.legalActions.find((a) => a.kind === 'pass');
      if (passOpt) {
        const delay = 35 * DUEL_SPEEDS[this.speedMode].autoScale;
        this.autoPassTimer = window.setTimeout(() => {
          this.autoPassTimer = null;
          if (this.decision === dec && !this.destroyed && !this.busy && !this.automationPaused &&
              !this.duelSettled && !this.fullControl && !this.spellPreview.active && this.shouldSmartAutoPass(dec)) {
            void this.submitChoice({ kind: 'priority', actionId: passOpt.actionId });
          }
        }, delay);
      }
    }
  }

  private shouldSmartAutoPass(dec: Extract<DuelDecision, { kind: 'priority' }>): boolean {
    if (!this.view) return false;
    if (this.atPriorityStop() || dec.canUndoMana) return false;

    const stack = this.view.stack;
    if (stack.some(item => item.controller === 'opponent')) {
      return stack.at(-1)?.kind === 'spell' && dec.legalActions.every(action =>
        action.kind === 'pass' || action.isManaAbility);
    }
    if (stack.length === 1 && stack[0].controller === 'player') return true;
    const config = createSmartPriorityConfig();
    if (!stack.length) {
      if (this.keepCurrentPriority) return false;
      const mode = playOverride(stopKey(this.view), this.phaseStops);
      if (mode === 'auto') return true;
      if (mode === 'play') config.manualStops[dec.step] = true;
      else if (dec.step === 'declare_attackers' && !this.view.battlefield.some(p => p.attackingSeat)) return true;
    }
    return evaluateSmartPriority(dec, this.view, 'player', config).shouldAutoPass;
  }

  private async runOpponentAiTurn(): Promise<void> {
    if (
      !this.port ||
      this.busy ||
      this.destroyed ||
      this.duelSettled ||
      !this.decision ||
      this.decision.seat !== 'opponent'
    ) {
      return;
    }
    this.busy = true;

    const startMs = performance.now();
    const budget = this.options.aiBudgetNodes ?? 240;
    const preset: AiPresetId = this.options.aiPreset ?? 'sorcerer';
    const aiOpts: AiChooseOptions = {
      signal: this.abortSignal,
      timeLimitMs: 350,
    };

    try {
      const choice = await Promise.resolve(this.port.aiChoose(budget, preset, aiOpts));
      if (this.destroyed || this.abortSignal.aborted) return;

      const elapsed = performance.now() - startMs;
      const floor = choice.kind === 'priority' && choice.actionId === 'pass' ? 0 : DUEL_SPEEDS[this.speedMode].aiMs;
      if (this.advancing && floor > 0) this.render();
      if (elapsed < floor) {
        await new Promise<void>((resolve) => {
          this.aiTimer = window.setTimeout(() => {
            this.aiTimer = null;
            resolve();
          }, Math.round(floor - elapsed));
        });
      }
      if (this.destroyed || this.abortSignal.aborted) return;

      this.busy = false;
      if (this.automationPaused || this.duelSettled) return;
      await this.submitChoice(choice);
    } catch {
      this.busy = false;
      this.offerRetry();
    }
  }

  private offerRetry(): void {
    if (this.destroyed || this.duelSettled) return;
    this.pendingDragTargetId = null;
    this.needsRetry = true;
    this.pauseMenuOpen = false;
    this.concedeConfirmPending = false;
    this.render();
    this.showToast('Duel interrupted. Retry to refresh the board.', 'warn');
  }

  private async retryDecision(): Promise<void> {
    if (this.busy || !this.needsRetry) return;
    this.busy = true;
    try {
      await this.refreshFromEngine();
      this.needsRetry = false;
      this.render();
      if (this.view?.outcome) void this.handleOutcomeReached(this.view.outcome);
    } catch {
      if (!this.destroyed) this.renderErrorState('The duel engine could not refresh the board.');
    } finally {
      this.busy = false;
      this.scheduleNextAutomaticStep();
    }
  }

  private clearScheduledTimers(): void {
    if (this.aiTimer !== null) {
      window.clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
    this.clearAutoPass();
  }

  private clearAutoPass(): void {
    if (this.autoPassTimer !== null) {
      window.clearTimeout(this.autoPassTimer);
      this.autoPassTimer = null;
    }
  }

  // -------------------------------------------------------------------------
  // Event Delta -> Subtle VFX & SFX
  // -------------------------------------------------------------------------

  private triggerEventJuice(
    events: readonly DuelEvent[],
    before: ReturnType<typeof frameBattlefield>,
    after: ReturnType<typeof frameBattlefield>,
  ): void {
    const resolveRect = (id: ObjectId | SeatId): LocalRect | null => {
      if (id === 'player') return after.playerAvatar ?? before.playerAvatar;
      if (id === 'opponent') return after.opponentAvatar ?? before.opponentAvatar;
      return after.byObjectId.get(id) ?? before.byObjectId.get(id) ?? null;
    };

    for (const ev of events) {
      switch (ev.type) {
        case 'mana_added': {
          const rect = resolveRect(ev.sourceId);
          if (rect) this.vfx.playAutoTapPulse([rect], ev.color);
          this.playSfx('landTap');
          break;
        }
        case 'mana_burned': {
          const rect = resolveRect(ev.seat);
          if (rect) this.vfx.playFloatingNumber(rect, ev.amount, 'mana_burn');
          this.playSfx('playerHurt');
          break;
        }
        case 'spell_cast': {
          const entry = cardArtLoader.getEntry(ev.cardName);
          const color: ManaSymbol = entry?.colors[0] ?? 'C';
          const from = resolveRect(ev.objectId) ?? resolveRect(ev.caster);
          const to = ev.targets[0]
            ? resolveRect(ev.targets[0])
            : after.stackOrigin ?? resolveRect(ev.caster === 'player' ? 'opponent' : 'player');
          if (from && to) this.vfx.playSpellProjectile(from, to, color);
          this.playSpellSfx(color);
          break;
        }
        case 'stack_resolved': {
          if (ev.countered) {
            const rect = resolveRect(ev.stackObjectId) ?? before.stackOrigin;
            if (rect) this.vfx.playCounterspellShatter(rect);
            this.playSfx('counterspell');
          }
          break;
        }
        case 'damage_dealt': {
          const to = resolveRect(ev.targetId);
          const from = resolveRect(ev.sourceId);
          if (ev.isCombat && from && to) {
            this.vfx.playCombatClash(from, to);
            const atkPerm = this.view?.battlefield.find((p) => p.objectId === ev.sourceId);
            const atkEl = this.boardShell.querySelector<HTMLElement>(
              `.sh-lane [data-object-id="${ev.sourceId}"]`,
            );
            if (atkEl) {
              this.vfx.playCombatLunge(atkEl, atkPerm ? atkPerm.controller === 'player' : true);
            }
            this.playSfx('swordClash');
          } else if (from && to && ev.sourceId !== ev.targetId) {
            const perm = this.view?.battlefield.find((p) => p.objectId === ev.sourceId);
            const col: ManaSymbol = perm?.colors[0] ?? 'R';
            this.vfx.playSpellProjectile(from, to, col);
          }
          if (to) this.vfx.playFloatingNumber(to, ev.amount, 'damage');
          if (ev.targetId === 'player' || ev.targetId === 'opponent') {
            this.playSfx('playerHurt');
          }
          break;
        }
        case 'damage_prevented': {
          const to = resolveRect(ev.targetId);
          if (to) this.vfx.playFloatingNumber(to, ev.preventedAmount, 'prevented');
          break;
        }
        case 'life_changed': {
          if (ev.delta > 0) {
            const rect = resolveRect(ev.seat);
            if (rect) this.vfx.playFloatingNumber(rect, ev.delta, 'heal');
            this.playSfx('heal');
          }
          break;
        }
        case 'zone_changed': {
          if (ev.from === 'library' && ev.to === 'hand') this.playSfx('cardDraw');
          else if (ev.to === 'battlefield' && ev.from === 'hand') this.playSfx('cardPlay');
          break;
        }
        default:
          break;
      }
    }

    if (this.view) {
      this.animateLifeDelta('player', this.view.self.life - this.prevLife.player);
      this.animateLifeDelta('opponent', this.view.opponent.life - this.prevLife.opponent);
      this.prevLife = {
        player: this.view.self.life,
        opponent: this.view.opponent.life,
      };
    }
  }

  private animateLifeDelta(seat: SeatId, delta: number): void {
    if (delta === 0) return;
    this.root.querySelectorAll<HTMLElement>(`[data-life-value="${seat}"]`).forEach((el) => {
      el.classList.remove('is-life-up', 'is-life-down');
      void el.offsetWidth;
      el.classList.add(delta > 0 ? 'is-life-up' : 'is-life-down');
    });
  }

  private playSfx(name: SfxId): void {
    this.options.audio?.playSfx?.(name);
  }

  private playSpellSfx(color: ManaSymbol): void {
    const map: Record<ManaSymbol, SfxId> = {
      W: 'spellWhite',
      U: 'spellBlue',
      B: 'spellBlack',
      R: 'spellRed',
      G: 'spellGreen',
      C: 'cardPlay',
    };
    this.playSfx(map[color] ?? 'cardPlay');
  }

  private stackLabel(item: ObservableStackItem, view: ObservableDuelView): string {
    const position = view.stack.indexOf(item) + 1;
    const caster = item.controller === 'player' ? 'Your' : 'Foe’s';
    const x = item.xValue == null ? '' : ` (X=${item.xValue})`;
    return `#${position} ${caster} ${item.cardName}${x}${item.isCopy ? ' (copy)' : ''}`;
  }

  private describeSpellTargets(item: Pick<ObservableStackItem, 'targets' | 'divisions'>, view: ObservableDuelView): string {
    return item.targets.map(id => {
      const amount = item.divisions?.find(a => a.targetId === id)?.amount;
      const name = this.describeShortTargetName(id, view);
      return amount == null ? name : `${name} (${amount})`;
    }).join(', ');
  }

  private recordSpell(
    seq: number,
    item: Pick<ObservableStackItem, 'controller' | 'cardName' | 'description' | 'targets' | 'divisions'>,
    view: ObservableDuelView,
    resuming = false,
  ): void {
    const { cardName, description } = item;
    const foe = item.controller === 'opponent';
    const targets = this.describeSpellTargets(item, view);
    const text = `${foe ? 'Foe' : 'You'} cast ${description}${targets ? ' targeting ' + targets : ''}`;
    if (!resuming || !this.battleLog.some(line => line.cardName === cardName && line.text === text)) {
      this.battleLog.push({ seq, cardName, text, tone: 'spell' });
    }
    this.root.querySelector('.sh-duel-toast')?.remove();
    if (foe) {
      this.spellPreview.enqueue({ cardName, description, targets, targetIds: item.targets, speed: this.speedMode });
    }
  }

  private recordEvents(events: readonly DuelEvent[], nextView: ObservableDuelView, prior = this.view): void {
    // Removed permanents still have names in the prior view. New spells have their splits on the next stack.
    const names = new Map([...(prior?.battlefield ?? []), ...(prior?.stack ?? []),
      ...nextView.battlefield, ...nextView.stack].map(p => [p.objectId, p.cardName]));
    for (const ev of events) {
      if (ev.type === 'spell_cast') names.set(ev.objectId, ev.cardName);
      if (ev.type === 'stack_resolved' && ev.cardName) names.set(ev.stackObjectId, ev.cardName);
    }
    const triggerSources = new Set(prior?.stack.filter(s => s.kind === 'triggered_ability').map(s => s.sourceId));
    const resolutions = events.filter(e => e.type === 'stack_resolved' && !e.fizzled && !e.countered);
    const resolved = resolutions.length === 1 && resolutions[0]?.type === 'stack_resolved' ? resolutions[0].cardName : null;
    const trigger = resolved && ['Venom', 'Thicket Basilisk', 'Cockatrice'].includes(resolved)
      && events.some(e => e.type === 'regenerated' || (e.type === 'zone_changed' && e.destroyed)) ? resolved : null;
    const combat: string[] = [];
    const losses: string[] = [];
    let pause = 0;
    for (const ev of events) {
      if (ev.type === 'spell_cast') {
        const item = nextView.stack.find(s => s.objectId === ev.objectId);
        this.recordSpell(ev.seq, item ?? {
          controller: ev.caster, cardName: ev.cardName, targets: ev.targets,
          description: ev.cardName + (ev.xValue == null ? '' : ' (X=' + ev.xValue + ')'),
        }, prior ?? nextView);
        continue;
      }
      if (trigger && ev.type === 'stack_resolved' && ev.cardName === trigger) continue;
      if (ev.type === 'ability_triggered') triggerSources.add(ev.sourceId);
      const formatted = formatDuelEventLog(ev, names, trigger, triggerSources);
      if (formatted) {
        this.battleLog.push({ seq: ev.seq, ...formatted });
        if (!this.spellPreview.active && (ev.type === 'stack_resolved' || ev.type === 'regenerated' ||
            (trigger && ev.type === 'zone_changed' && ev.destroyed))) this.showToast(formatted.text, 'info');
        if (ev.type === 'combat_attackers_declared' || ev.type === 'combat_blockers_declared') {
          pause = 850;
        }
        if (ev.type === 'damage_dealt' && ev.isCombat) combat.push(formatted.text);
        if (ev.type === 'zone_changed') losses.push(formatted.text);
      }
    }
    if (events.length && prior) {
      for (const card of nextView.battlefield) {
        const previous = prior.battlefield.find(p => p.objectId === card.objectId);
        if (!previous || previous.controller === card.controller) continue;
        const who = card.controller === 'player' ? 'You' : 'Foe';
        this.battleLog.push({ seq: nextView.lastEventSeq, tone: 'spell', text: `${who} gained control of ${card.cardName}.` });
      }
    }
    if (combat.length) {
      pause = 1050;
      const lines = [...losses, ...combat];
      const summary = lines.length > 2 ? `${lines[0]} · +${lines.length - 1} more in Log` : lines.join(' · ');
      this.showToast(summary, 'info');
    }
    if (pause && this.speedMode !== 'instant') {
      this.combatPauseUntil = performance.now() + pause * DUEL_SPEEDS[this.speedMode].effectScale;
    }
    if (this.battleLog.length > 80) {
      this.battleLog.splice(0, this.battleLog.length - 80);
    }
  }

  // -------------------------------------------------------------------------
  // Lexicographic Auto-Tapper Preview
  // -------------------------------------------------------------------------

  private computeAutoTapPreview(card: ObservableCard): AutoTapPlan | null {
    if (!this.view) return null;
    const manaCost = card.manaCost || cardArtLoader.getEntry(card.cardName)?.manaCost || '';
    const symbols = parseManaSymbols(manaCost);
    if (symbols.length === 0) return null;

    const reqColors: Record<ManaColor, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
    let reqGeneric = 0;
    for (const sym of symbols) {
      if (sym === 'W' || sym === 'U' || sym === 'B' || sym === 'R' || sym === 'G') {
        reqColors[sym] += 1;
      } else if (sym === 'X') {
        reqGeneric += 1;
      } else {
        const n = Number(sym);
        if (!Number.isNaN(n)) reqGeneric += n;
      }
    }

    const pool = { ...this.view.self.manaPool };
    for (const c of ['W', 'U', 'B', 'R', 'G'] as const) {
      const used = Math.min(pool[c], reqColors[c]);
      pool[c] -= used;
      reqColors[c] -= used;
    }
    let floatingTotal = pool.C + pool.W + pool.U + pool.B + pool.R + pool.G;
    const usedGenericFromFloat = Math.min(floatingTotal, reqGeneric);
    reqGeneric -= usedGenericFromFloat;
    floatingTotal -= usedGenericFromFloat;

    const handDoublePipNeeds = new Set<ManaColor>();
    for (const other of this.view.self.hand) {
      if (other.objectId === card.objectId) continue;
      const otherSyms = parseManaSymbols(
        other.manaCost || cardArtLoader.getEntry(other.cardName)?.manaCost || '',
      );
      const counts: Record<ManaColor, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
      for (const s of otherSyms) {
        if (s === 'W' || s === 'U' || s === 'B' || s === 'R' || s === 'G') {
          counts[s] += 1;
          if (counts[s] >= 2) handDoublePipNeeds.add(s);
        }
      }
    }

    interface ManaSource {
      perm: ObservablePermanent;
      produces: ManaSymbol[];
      amount: number;
      selfDamage: number;
      consumable: boolean;
      utility: boolean;
    }

    const sources: ManaSource[] = [];
    for (const p of this.view.battlefield) {
      if (p.controller !== 'player' || p.tapped) continue;
      if (p.power !== null && p.summoningSick) continue;
      const info = classifyManaSource(p);
      if (info) sources.push({ perm: p, ...info });
    }

    const chosenIds = new Set<ObjectId>();
    const pipBySourceId = new Map<ObjectId, ManaSymbol>();
    const warningIds = new Set<ObjectId>();
    let totalSelfDamage = 0;
    let sacrificesConsumable: string | null = null;

    const scoreSource = (s: ManaSource, desiredColor?: ManaColor): number => {
      let penalty = 0;
      const lethal = s.selfDamage > 0 && this.view!.self.life <= s.selfDamage;
      if (lethal) penalty += 1_000_000;
      if (s.consumable) penalty += 100_000;
      if (!desiredColor && s.produces.some((c) => c !== 'C' && handDoublePipNeeds.has(c))) {
        penalty += 10_000;
      }
      if (s.utility) penalty += 2_000;
      if (s.selfDamage > 0) penalty += 500 * s.selfDamage;
      penalty += s.produces.length * 40;
      return penalty;
    };

    const pickSource = (desiredColor?: ManaColor): ManaSource | null => {
      let best: ManaSource | null = null;
      let bestScore = Infinity;
      for (const s of sources) {
        if (chosenIds.has(s.perm.objectId)) continue;
        if (desiredColor && !s.produces.includes(desiredColor)) continue;
        const sc = scoreSource(s, desiredColor);
        if (sc < bestScore) {
          bestScore = sc;
          best = s;
        }
      }
      return best;
    };

    for (const c of ['W', 'U', 'B', 'R', 'G'] as const) {
      while (reqColors[c] > 0) {
        const src = pickSource(c);
        if (!src) break;
        chosenIds.add(src.perm.objectId);
        pipBySourceId.set(src.perm.objectId, c);
        reqColors[c] = Math.max(0, reqColors[c] - src.amount);
        if (src.consumable) {
          sacrificesConsumable = src.perm.cardName;
          warningIds.add(src.perm.objectId);
        }
        if (src.selfDamage > 0) {
          totalSelfDamage += src.selfDamage;
          warningIds.add(src.perm.objectId);
        }
      }
    }

    while (reqGeneric > 0) {
      const src = pickSource(undefined);
      if (!src) break;
      chosenIds.add(src.perm.objectId);
      pipBySourceId.set(src.perm.objectId, src.produces[0] ?? 'C');
      reqGeneric = Math.max(0, reqGeneric - src.amount);
      if (src.consumable) {
        sacrificesConsumable = src.perm.cardName;
        warningIds.add(src.perm.objectId);
      }
      if (src.selfDamage > 0) {
        totalSelfDamage += src.selfDamage;
        warningIds.add(src.perm.objectId);
      }
    }

    if (chosenIds.size === 0) return null;

    let warningLabel: string | null = null;
    if (sacrificesConsumable) warningLabel = `Sacrifices ${sacrificesConsumable}`;
    else if (totalSelfDamage > 0) warningLabel = `-${totalSelfDamage} Life`;

    return { sourceIds: chosenIds, pipBySourceId, warningLabel, warningIds };
  }

  // -------------------------------------------------------------------------
  // Main Render Pipeline (Authentic 1997 Left Stone Column + Right Green Felt)
  // -------------------------------------------------------------------------

  private renderLoadingState(message: string): void {
    this.boardShell.innerHTML = `
      <div class="sh-duel-loading stone-frame">
        <div class="sh-loading-sigil" aria-hidden="true"></div>
        <h2 class="sh-loading-title">${escapeHtml(message)}</h2>
        <p class="sh-loading-sub">Loading Shandalar duel engine...</p>
      </div>
    `;
  }

  private renderErrorState(message: string): void {
    this.clearScheduledTimers();
    this.needsRetry = true;
    this.mobileZoomModal.hide();
    this.svgOverlay.replaceChildren();
    this.view = null;
    this.decision = null;
    this.modalHost.replaceChildren();
    this.boardShell.inert = false;
    this.boardShell.innerHTML = `
      <div class="sh-duel-loading stone-frame is-error">
        <h2 class="sh-loading-title">Duel Interrupted</h2>
        <p class="sh-loading-sub">${escapeHtml(message)}</p>
        <p class="sh-loading-sub">No result recorded. Your previous save is unchanged.</p>
        <div class="sh-modal-actions">
          <button type="button" class="sh-bevel-btn" data-action="close-error">Return</button>
          <button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-action="retry-error">Retry</button>
        </div>
      </div>
    `;
    this.boardShell.querySelector('[data-action="close-error"]')?.addEventListener('click', () => this.options.onReturn?.());
    this.boardShell.querySelector('[data-action="retry-error"]')?.addEventListener('click', () => this.options.onRetry?.());
  }

  render(advancing = false): void {
    if (this.destroyed || !this.view) return;

    const existingHandEl = this.boardShell.querySelector<HTMLElement>('[data-zone="player-hand"]');
    if (existingHandEl) {
      this.savedHandScrollLeft = existingHandEl.scrollLeft;
    }

    const oldGrid = this.modalHost.querySelector('.sh-choice-grid');
    const choiceScroll = oldGrid?.scrollTop;
    const modalScroll = oldGrid?.closest('.sh-modal')?.scrollTop;
    const oldTrack = this.boardShell.querySelector<HTMLElement>('.sh-phase-track');
    const pinnedEnd = oldTrack && oldTrack.scrollWidth > oldTrack.clientWidth &&
      oldTrack.scrollLeft + oldTrack.clientWidth >= oldTrack.scrollWidth - 1;
    const oldScroll = pinnedEnd ? oldTrack.scrollWidth : oldTrack?.scrollLeft ?? 0;
    const oldPhase = oldTrack?.clientWidth ? oldTrack.dataset.livePhase || null : null;
    const nextStep = oldTrack?.querySelector<HTMLElement>(`[data-phase-stop="${stopKey(this.view)}"]`);
    const alreadyVisible = oldTrack?.clientWidth && nextStep && nextStep.offsetLeft >= oldTrack.scrollLeft - 1 &&
      nextStep.offsetLeft + nextStep.offsetWidth <= oldTrack.scrollLeft + oldTrack.clientWidth + 1;
    const wasEditing = oldTrack?.parentElement?.classList.contains('is-editing');
    const offsets = new Map<string, number>();
    for (const rail of this.boardShell.querySelectorAll<HTMLElement>('[data-zone]')) {
      if (rail.scrollLeft && rail !== existingHandEl) offsets.set(rail.dataset.zone!, rail.scrollLeft);
    }
    this.disposeRenderedFaces();

    const view = this.view;
    this.advancing = advancing;
    const dec = this.displayedDecision;
    const highlight = advancing ? (this.root.dataset.turn === view.activeSeat ? oldPhase : null) : phaseId(view);
    // Keep only the neutral step label with the held ribbon highlight. Priority
    // and action cues always come from the newly displayed decision.
    const stepLabel = advancing
      ? (highlight && this.boardShell.querySelector('.sh-turn-step')?.textContent) || ''
      : formatStepName(view.phase, view.step);
    const waitNotice = advancing ? 'Advancing…' : dec?.seat === 'opponent' ? 'Thinking…' : '';
    this.refreshActiveZoomStatus(view);
    const reason = this.priorityReason(dec, view);
    const isPlayerPriority = dec?.kind === 'priority' && dec.seat === 'player';
    const showPriority = isPlayerPriority && !this.observing && view.activeSeat === 'opponent' &&
      (this.fullControl || !this.shouldSmartAutoPass(dec));

    const previewCardId = this.hoveredHandCardId;
    let autoTapPlan: AutoTapPlan | null = null;
    if (isPlayerPriority && previewCardId) {
      const card = view.self.hand.find((c) => c.objectId === previewCardId);
      const isCastable = dec.legalActions.some(
        (a) => a.kind === 'cast_spell' && a.sourceId === previewCardId,
      );
      if (card && isCastable) {
        autoTapPlan = this.computeAutoTapPreview(card);
      }
    }

    const isTargeting = !this.needsRetry && dec?.kind === 'choose_targets' && dec.seat === 'player';
    const stackTop = escapeHtml(view.stack[view.stack.length - 1]?.description ?? '');
    const isDeclaringAttackers = dec?.kind === 'declare_attackers' && dec.seat === 'player';
    const isDeclaringBlockers = dec?.kind === 'declare_blockers' && dec.seat === 'player';
    const activeTargetReq = isTargeting ? dec.requirements[this.targetRequirementIndex] ?? null : null;
    const targetCount = this.selectedTargetsByReq[this.targetRequirementIndex]?.length ?? 0;
    const payment = activeTargetReq?.paymentByCount?.[targetCount];
    if (payment) {
      const sourceIds = new Set(payment.autoTapIds);
      const warningIds = new Set<ObjectId>();
      for (const perm of view.battlefield) {
        if (!sourceIds.has(perm.objectId)) continue;
        const info = classifyManaSource(perm);
        if (info?.consumable || info?.selfDamage) warningIds.add(perm.objectId);
      }
      autoTapPlan = { sourceIds, warningIds, pipBySourceId: new Map(), warningLabel: null };
    }

    this.root.dataset.speed = this.speedMode;
    this.root.dataset.turn = view.activeSeat;
    this.root.classList.toggle('is-full-control', this.fullControl);
    this.root.classList.toggle('is-targeting-mode', isTargeting);
    this.root.classList.toggle('has-stack', view.stack.length > 0);
    this.root.classList.toggle('is-stack-open', this.stackDrawerExpanded);

    const oppName =
      this.options.opponentMeta?.name ??
      this.options.config?.seats.opponent.displayName ??
      'Rival Mage';
    const playerName =
      this.options.playerMeta?.name ??
      this.options.config?.seats.player.displayName ??
      'Planeswalker';

    const oppLegalTarget = Boolean(activeTargetReq?.legalTargetIds.includes('opponent'));
    const oppSelectedTarget = Boolean(
      this.selectedTargetsByReq[this.targetRequirementIndex]?.includes('opponent'),
    );
    const playerLegalTarget = Boolean(activeTargetReq?.legalTargetIds.includes('player'));
    const playerSelectedTarget = Boolean(
      this.selectedTargetsByReq[this.targetRequirementIndex]?.includes('player'),
    );

    const arzakonYears = view.rules.arzakonBanishmentMode
      ? Math.max(0, this.opponentStartingLife - view.opponent.life) * 10
      : null;

    const isArzakon =
      Boolean(view.rules.arzakonBanishmentMode) ||
      oppName.toLowerCase().includes('arzakon') ||
      this.options.arena === 'arzakon';

    const playerPortraitHtml = render1997PortraitHtml(
      playerName,
      this.options.playerMeta?.color ?? 'R',
      false,
      false,
    );
    const oppPortraitHtml = render1997PortraitHtml(
      oppName,
      this.options.opponentMeta?.color ?? 'B',
      true,
      isArzakon,
    );

    const ruleSummary = this.buildPlainRuleSummary(view, arzakonYears);

    const hasPlayerManaPool = (['W', 'U', 'B', 'R', 'G', 'C'] as const).some(
      (k) => view.self.manaPool[k] > 0,
    );
    const hasPhoneExtraButtons =
      view.stack.length > 0 ||
      (isDeclaringAttackers && dec.legalAttackerIds.length > 0) ||
      this.canUndoManaNow();
    const phoneExtraControlsClass =
      hasPlayerManaPool && hasPhoneExtraButtons ? ' has-extra-controls' : '';

    const profile = (seat: SeatId) => {
      const own = seat === 'player';
      const side = own ? view.self : view.opponent;
      const name = escapeHtml(own ? playerName : oppName);
      const legal = own ? playerLegalTarget : oppLegalTarget;
      const selected = own ? playerSelectedTarget : oppSelectedTarget;
      const target = `${legal ? ' is-legal-target' : ''}${selected ? ' is-selected-target' : ''}`;
      const active = seat === view.activeSeat;
      return `<div class="sh-profile-box sh-profile-box--${own ? 'player' : 'opp'} stone-inset${active ? ' is-turn' : ''}">
        <div class="sh-profile-avatar">
          <button type="button" class="sh-portrait-btn${target}" data-seat-target="${seat}"
            aria-label="${name}, ${side.life} life${active ? ', active turn' : ''}">
            ${own ? playerPortraitHtml : oppPortraitHtml}
          </button>
          <span class="sh-life-globe${side.life <= 5 ? ' is-critical' : ''}${target}"
            data-life-value="${seat}" data-seat-target="${seat}">${side.life}</span>
        </div>
        <div class="sh-profile-body">
          <span class="sh-profile-name" title="${name}">${name}</span>
          ${zoneButtons(view, seat)}
          ${renderManaPoolHtml(side.manaPool, view.rules.manaBurn)}
          ${!own && arzakonYears !== null ? `<div class="sh-arzakon-readout">Banishment: +${arzakonYears} yrs</div>` : ''}
        </div>
      </div>`;
    };

    const contextualBtnsHtml = [
      isDeclaringBlockers && this.selectedBlockerPairs.size > 0
        ? '<button type="button" class="sh-bevel-btn" data-action="clear-blocks">Clear Blocks</button>'
        : '',
      this.canUndoManaNow()
        ? '<button type="button" class="sh-bevel-btn" data-action="undo-mana" title="Undo Mana (Z)">Undo <span class="sh-key-hint">[Z]</span></button>'
        : '',
    ]
      .filter(Boolean)
      .join('');

    this.boardShell.innerHTML = `
      <div class="sh-1997-layout">
        <!-- LEFT VERTICAL BEVELED MARBLE COLUMN (Desktop & Fold) -->
        <aside class="sh-stone-column stone-frame" aria-label="Card Zoom and Duel Controls">
          ${profile('opponent')}
          <div class="sh-zoom-dock" data-left-zoom="true">
            <button type="button" class="sh-zoom-frame stone-inset" data-action="open-zoom" aria-label="Inspect card">
              <div class="sh-zoom-face" data-left-zoom-host="true" aria-label="${escapeHtml(this.activeZoom?.cardName ?? 'Card Preview')}"></div>
              <div class="sh-zoom-rules"></div>
            </button>
            <div class="sh-zoom-status stone-inset${this.activeZoom?.statusLine ? '' : ' is-muted'}" data-left-zoom-status>${escapeHtml(this.activeZoom?.statusLine || this.activeZoom?.typeLine || '\u00a0')}</div>
          </div>

          ${profile('player')}
          <div class="sh-controls-dock">
            ${isTargeting ? '' : this.renderPrimaryActionButtonHtml(dec, view, activeTargetReq)}
            ${contextualBtnsHtml ? `<div class="sh-controls-row sh-controls-row--context">${contextualBtnsHtml}</div>` : ''}
          </div>
        </aside>

        <!-- RIGHT MAIN PLAYFIELD: REAL 1997 MICROPROSE PLAYMAT -->
        <section class="sh-tabletop" aria-label="Shandalar Duel Tabletop">
          <!-- Phone-only compact beveled marble top bar (hidden on Desktop/Fold) -->
          <header class="sh-phone-topbar stone-frame">
            ${profile('opponent')}
            ${duelTools(this.battleLogOpen)}
          </header>

          <!-- Subtle classic tabletop turn & rule strip -->
          <div class="sh-felt-status-bar">
            <div class="sh-felt-turn-info">
              <span class="sh-turn-stage">
                <span aria-live="polite" class="sh-turn-who">Turn ${view.turnNumber} · ${view.activeSeat === 'player' ? 'You' : 'Foe'}</span>
                <span class="sh-turn-step" role="status" tabindex="-1">${escapeHtml(stepLabel)}</span>
              </span>
              <div class="sh-turn-notice" role="status">
                ${showPriority ? '<b class="sh-response">Your priority</b>' : ''}
                ${reason && !(showPriority && reason === 'Priority') ? `<b class="sh-stop-status">${reason}</b>` : ''}
                ${this.renderWaitNotice(waitNotice)}
                ${this.fullControl ? '<button type="button" class="sh-hold-badge" data-action="toggle-fc" title="Hold Priority active — click or press Ctrl to return to Auto">Hold</button>' : ''}
                ${this.renderPromptStripHtml(dec)}
              </div>
            </div>
            ${this.renderPhoneAnteInlineHtml(view)}
            ${view.stack.length ? `<button type="button" class="sh-bevel-btn sh-stack-summary"
              data-action="toggle-stack-drawer" aria-expanded="${this.stackDrawerExpanded}"
              aria-label="Spell stack, top card ${stackTop}">${stackTop}</button>` : ''}
            ${ruleSummary ? `<div class="sh-felt-rule-note">${ruleSummary}</div>` : ''}
            ${duelTools(this.battleLogOpen)}
          </div>

          ${phaseRibbon(view, this.editingStopsFor ?? view.activeSeat, this.phaseStops, highlight)}

          <!-- Playmat Battlefield Grid -->
          <div class="sh-felt-arena">
            ${this.battleLogOpen ? this.renderBattleLogHtml() : ''}
            <div class="sh-felt-lanes">
              <!-- Opponent Face-Down Hand Strip (real 1997 MTG Deckmaster cardback.png!) -->
              <div class="sh-opp-hand-strip" data-zone="opp-hand" aria-label="Opponent Hand (${view.opponent.handCount})">
                ${this.renderOpponentHandBacksHtml(view)}
              </div>

              <div class="sh-seat-board" data-zone="opp-board">
                <div class="sh-lane sh-lane--lands sh-lane--opp-lands" data-zone="opp-lands"></div>
                <div class="sh-lane sh-lane--perms sh-lane--opp-perms" data-zone="opp-perms"></div>
              </div>

              <!-- Classic Brass-Stitch Center Divider -->
              <div class="sh-felt-divider" aria-hidden="true"></div>

              <div class="sh-seat-board" data-zone="player-board">
                <div class="sh-lane sh-lane--perms sh-lane--player-perms" data-zone="player-perms"></div>
                <div class="sh-lane sh-lane--lands sh-lane--player-lands" data-zone="player-lands"></div>
              </div>
            </div>

            <!-- Right Tabletop Side Rail: Ante Card Slot & LIFO Stack Cascade -->
            <div class="sh-felt-side">
              ${this.renderAnteSlotHtml(view)}
              ${this.renderStackCascadeHtml(view.stack, view)}
            </div>
          </div>

          <!-- Target summary and choices outside the battlefield -->
          ${isTargeting && activeTargetReq && !pileTargetCards(view, activeTargetReq) ? this.renderDirectTargetBarHtml(dec, activeTargetReq, view) : ''}

          <!-- Phone-only compact beveled marble player bar -->
          <div class="sh-phone-playerbar stone-frame${phoneExtraControlsClass}">
            ${profile('player')}
            <div class="sh-phone-player-actions">
              ${view.stack.length > 0 ? `<button type="button" class="sh-bevel-btn sh-bevel-btn--sm" data-action="toggle-stack-drawer" aria-expanded="${this.stackDrawerExpanded}" aria-label="Stack (${view.stack.length}), top card ${stackTop}">Stack (${view.stack.length})</button>` : ''}
              ${isDeclaringBlockers && (this.selectedBlockerPairs.size || this.activeBlockerForAssign) ? '<button type="button" class="sh-bevel-btn" data-action="clear-blocks">Clear</button>' : ''}
              ${this.canUndoManaNow() ? '<button type="button" class="sh-bevel-btn sh-bevel-btn--sm" data-action="undo-mana">Undo</button>' : ''}
              ${isTargeting ? '' : this.renderPrimaryActionButtonHtml(dec, view, activeTargetReq, true)}
            </div>
          </div>

          <!-- Player Hand Tray (Real 5:7 Classic MTG Cards along bottom of playmat!) -->
          <div class="sh-hand-wrap">
            <button type="button" class="sh-hand-scroll-cue sh-hand-scroll-cue--left" data-action="scroll-hand-left" aria-label="Scroll hand left" title="Scroll hand left" hidden>
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 3.2 L5.2 8 L10.5 12.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <div class="sh-hand-zone" data-zone="player-hand" aria-label="Your Hand"></div>
            <button type="button" class="sh-hand-scroll-cue sh-hand-scroll-cue--right" data-action="scroll-hand-right" aria-label="Scroll hand right" title="Scroll hand right" hidden>
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.2 L10.8 8 L5.5 12.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>
        </section>
      </div>
    `;

    this.modalHost.innerHTML = view.outcome
      ? this.renderOutcomeModalHtml(view.outcome, view, playerName, oppName, playerPortraitHtml, oppPortraitHtml)
      : `
      ${this.renderDecisionModalHtml(dec, view)}
      ${this.pileModalState ? zoneInspector(view, this.pileModalState) : ''}
      ${this.pauseMenuOpen ? this.renderPauseMenuHtml() : ''}
    `;

    // Bind Left-Column permanent full card zoom image cleanly
    if (this.activeZoom) {
      this.setLeftZoom(this.activeZoom);
    }

    const returningLive = wasEditing && !this.editingStopsFor;
    const keepScroll = advancing || (!returningLive && (oldPhase === highlight || alreadyVisible));
    this.layoutPhaseTrack(keepScroll ? oldScroll : null);
    this.populateBattlefieldLanes(view, dec, autoTapPlan, activeTargetReq);
    this.populatePlayerHand(view, dec, autoTapPlan);
    this.spellPreview.attach(this.boardShell.querySelector('.sh-felt-arena')!);
    if (this.spellPreview.active) this.svgOverlay.innerHTML = '';
    this.updateBoardScrollCues();
    for (const rail of this.boardShell.querySelectorAll<HTMLElement>('[data-zone]')) {
      const offset = offsets.get(rail.dataset.zone!);
      if (offset) rail.scrollLeft = offset;
      rail.addEventListener('scroll', () => {
        this.updateScrollLimits(rail);
        this.renderSvgLines();
      }, { passive: true });
      this.updateScrollLimits(rail);
    }
    const grid = this.modalHost.querySelector('.sh-choice-grid');
    const context = grid ? this.pileModalState ??
      (dec?.kind === 'choose_targets' ? dec.requirements[this.targetRequirementIndex] : dec) : null;
    if (context !== this.choiceContext) {
      this.choiceContext = context;
      this.choiceFocus = null;
    } else if (grid) {
      if (choiceScroll) grid.scrollTop = choiceScroll;
      const modal = grid.closest('.sh-modal');
      if (modal && modalScroll) modal.scrollTop = modalScroll;
    }
    this.bindRenderedInteractions();
    this.syncModalInertAndFocus();

    requestAnimationFrame(() => {
      if (!this.destroyed) {
        this.renderSvgLines();
        this.updateHandScrollCue();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Classic 1997 Sub-Renderers
  // -------------------------------------------------------------------------

  private buildPlainRuleSummary(view: ObservableDuelView, arzakonYears: number | null): string {
    const parts: string[] = [];
    if (arzakonYears !== null) {
      parts.push(`Arzakon Banishment: +${arzakonYears} Years`);
    }
    const plaque = this.options.advantagePlaque;
    const mods = this.options.config?.dungeonModifiers;
    const permName = plaque?.permanentName ?? mods?.globalPermanentCardName;
    if (permName) {
      const label =
        plaque?.kind === 'castle'
          ? 'Castle Enchantment'
          : plaque?.kind === 'arzakon'
            ? 'Final Battle'
            : 'Dungeon Rule';
      parts.push(
        `${label}: <button type="button" class="sh-inline-card-link" data-inspect-card="${escapeHtml(permName)}">${escapeHtml(permName)}</button>`,
      );
    }
    if (plaque?.rulesSummary) {
      parts.push(escapeHtml(plaque.rulesSummary));
    } else if (mods?.lifeLossesCarryOver) {
      parts.push('Life losses carry over');
    }
    if (view.rules.manaBurn) parts.push('<b class="sh-turn-rule-text">Mana Burn</b>');
    return parts.map(part => `<span>${part}</span>`).join('');
  }

  private renderOpponentHandBacksHtml(view: ObservableDuelView): string {
    const revealed = view.opponent.revealedHandCards;
    const hiddenCount = Math.max(0, view.opponent.handCount - revealed.length);
    const maxShow = Math.min(hiddenCount, 9);
    const cardBack = getCardBackImageSrc();

    const parts: string[] = [];
    for (const card of revealed) {
      parts.push(
        `<button type="button" class="sh-opp-card-revealed" data-inspect-card="${escapeHtml(card.cardName)}" title="${escapeHtml(card.cardName)}">${renderCardFacePlaceholderHtml({ cardName: card.cardName }, 'tile', 'sh-tcard-face')}</button>`,
      );
    }
    for (let i = 0; i < maxShow; i++) {
      parts.push(
        `<span class="sh-opp-card-back" aria-hidden="true"><img src="${escapeHtml(cardBack)}" alt="" draggable="false" /></span>`,
      );
    }
    if (hiddenCount > maxShow) {
      parts.push(`<span class="sh-opp-hand-extra">+${hiddenCount - maxShow}</span>`);
    }
    return parts.join('');
  }

  private renderPhoneAnteInlineHtml(view: ObservableDuelView): string {
    const playerAnte = view.self.ante[0]?.cardName ?? this.options.ante?.playerCardName;
    const oppAnte = view.opponent.ante[0]?.cardName ?? this.options.ante?.opponentCardName;
    const nemesis = this.options.ante?.isNemesisReclaim;
    const featured = oppAnte ?? playerAnte ?? this.options.ante?.nemesisCardName;
    if (!featured) return '';
    const prefix = nemesis ? 'Nemesis Ante' : oppAnte ? 'Foe Ante' : 'Your Ante';
    return `<div class="sh-phone-ante-readout${nemesis ? ' is-nemesis' : ''}"><span>${prefix}:</span> <button type="button" class="sh-inline-card-link" data-inspect-card="${escapeHtml(featured)}">${escapeHtml(featured)}</button></div>`;
  }

  private renderAnteSlotHtml(view: ObservableDuelView): string {
    const playerAnte = view.self.ante[0]?.cardName ?? this.options.ante?.playerCardName;
    const oppAnte = view.opponent.ante[0]?.cardName ?? this.options.ante?.opponentCardName;
    const nemesis = this.options.ante?.isNemesisReclaim;
    if (!playerAnte && !oppAnte) return '';

    const featured = oppAnte ?? playerAnte!;
    const subPrefix = nemesis
      ? 'Reclaim:'
      : playerAnte && oppAnte
        ? 'Yours:'
        : '';
    const subValue = nemesis
      ? (oppAnte ?? this.options.ante?.nemesisCardName ?? '')
      : playerAnte && oppAnte
        ? playerAnte
        : oppAnte
          ? 'Foe Ante'
          : 'Your Ante';

    return `
      <div class="sh-ante-slot${nemesis ? ' is-nemesis' : ''}">
        <div class="sh-side-heading">${nemesis ? 'NEMESIS ANTE' : oppAnte ? 'FOE ANTE' : 'YOUR ANTE'}</div>
        <button type="button" class="sh-tcard sh-ante-card" data-inspect-card="${escapeHtml(featured)}" title="Ante: ${escapeHtml(featured)}">
          ${renderCardFacePlaceholderHtml({ cardName: featured }, 'tile', 'sh-tcard-face')}
        </button>
        <div class="sh-ante-sub" ${playerAnte && oppAnte ? `data-inspect-card="${escapeHtml(playerAnte)}"` : ''}>
          ${subPrefix ? `<span class="sh-ante-sub-label">${escapeHtml(subPrefix)}</span>` : ''}
          <span class="sh-ante-sub-name">${escapeHtml(subValue)}</span>
        </div>
      </div>
    `;
  }

  private renderStackCascadeHtml(
    stack: readonly ObservableStackItem[],
    view: ObservableDuelView,
  ): string {
    if (stack.length === 0) {
      return `<div class="sh-stack-cascade is-empty" data-stack-rail="true"></div>`;
    }
    const lifo = [...stack].reverse();
    const picked = this.selectedTargetsByReq[this.targetRequirementIndex] ?? [];
    return `
      <div class="sh-stack-cascade is-active stone-frame" data-stack-rail="true" aria-label="Spell Stack">
        <div class="sh-side-heading sh-stack-head-row">
          <span>STACK (${stack.length})</span>
          <button type="button" class="sh-stack-close-mobile sh-bevel-btn sh-bevel-btn--xs" data-action="toggle-stack-drawer">Close</button>
        </div>
        <div class="sh-stack-cards">
          ${lifo
            .map((item, idx) => {
              const targetSummary =
                item.targets.length > 0
                  ? ` -> ${this.describeSpellTargets(item, view)}`
                  : '';
              const xStr = item.xValue != null ? ` (X=${item.xValue})` : '';
              return `
                <button type="button"
                  class="sh-stack-entry${idx === 0 ? ' is-top' : ''}${picked.includes(item.objectId) ? ' is-selected' : ''}"
                  data-object-id="${escapeHtml(item.objectId)}"
                  data-inspect-card="${escapeHtml(item.cardName)}">
                  <div class="sh-stack-thumb">
                    ${renderCardFacePlaceholderHtml({ cardName: item.cardName }, 'tile', 'sh-tcard-face')}
                  </div>
                  <div class="sh-stack-meta">
                    <div class="sh-stack-name">${idx === 0 ? 'Top · ' : ''}#${stack.length - idx} ${escapeHtml(item.cardName)}${xStr}${item.isCopy ? ' [Copy]' : ''}</div>
                    <div class="sh-stack-sub">${item.controller === 'player' ? 'You' : 'Foe'}${escapeHtml(targetSummary)}</div>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  private layoutPhaseTrack(offset: number | null): void {
    const track = this.boardShell.querySelector<HTMLElement>('.sh-phase-track');
    if (!track?.clientWidth) return;
    const hand = this.boardShell.querySelector('.sh-opp-hand-strip')?.getBoundingClientRect();
    const dock = this.boardShell.querySelector('.sh-zoom-dock')?.getBoundingClientRect();
    const region = (hand && hand.height >= 40) || !dock?.width ? hand : dock;
    if (region) {
      this.root.style.setProperty('--sh-toast-top', `${region.y + region.height / 2}px`);
      this.root.style.setProperty('--sh-toast-left', `${region.x + region.width / 2}px`);
      this.root.style.setProperty('--sh-toast-width', `${Math.min(region.width - 6, 560)}px`);
    }
    const arrows = this.boardShell.querySelectorAll<HTMLButtonElement>('[data-phase-scroll]');
    const ribbon = track.parentElement!;
    ribbon.classList.remove('is-paged');
    ribbon.style.removeProperty('--step-width');
    for (const arrow of arrows) arrow.hidden = true;
    if (track.scrollWidth <= track.clientWidth) return;
    if (matchMedia('(pointer: coarse)').matches) {
      // Arrows trade places with whole tiles, including at the ends of the strip.
      const slots = Math.max(1, Math.floor(track.clientWidth / 48));
      ribbon.classList.add('is-paged');
      ribbon.style.setProperty('--step-width', (track.clientWidth / slots) + 'px');
      if (track.scrollWidth <= track.clientWidth) return;
    }
    for (const arrow of arrows) {
      arrow.hidden = false;
      arrow.disabled = false;
    }
    const current = track.querySelector<HTMLElement>('.is-current, [tabindex="0"]');
    if (current) {
      const centered = current.offsetLeft - (track.clientWidth - current.offsetWidth) / 2;
      const edge = arrows[0].offsetWidth;
      track.scrollLeft = offset ?? (centered <= edge ? 0
        : centered + track.clientWidth + edge >= track.scrollWidth ? track.scrollWidth : centered);
    }
    this.syncPhaseArrows(track);
  }

  private syncPhaseArrows(track: HTMLElement): void {
    const [left, right] = this.boardShell.querySelectorAll<HTMLButtonElement>('[data-phase-scroll]');
    if (!left || !right || left.hidden || !track.isConnected) return;
    const atStart = track.scrollLeft <= 1;
    const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1;
    const offset = track.scrollLeft - left.offsetWidth;
    // Keep the content under the same finger when reclaiming an arrow slot.
    if (left.disabled !== atStart || right.disabled !== atEnd) {
      left.disabled = atStart;
      right.disabled = atEnd;
      track.scrollLeft = atEnd ? track.scrollWidth : atStart ? 0 : offset + left.offsetWidth;
    }
  }

  private readonly refitPhaseTrack = (): void => {
    if (!this.destroyed) this.layoutPhaseTrack(null);
  };

  private renderWaitNotice(label: string): string {
    if (!label) {
      this.waitNotice = null;
      return '';
    }

    // The board is rebuilt on every action. A negative CSS delay resumes a
    // continuous wait without restarting the fade or delaying the engine.
    const now = performance.now();
    if (this.waitNotice?.label !== label) this.waitNotice = { label, since: now };
    const delay = 280 - (now - this.waitNotice.since);
    return `<span class="sh-wait-notice" style="animation-delay:${delay}ms">${escapeHtml(label)}</span>`;
  }

  private priorityReason(dec: DuelDecision | null, view: ObservableDuelView): string {
    if (this.observing) return 'View only';
    if (dec?.kind !== 'priority' || dec.seat !== 'player') return '';
    const stopped = this.atPriorityStop();
    if (dec.canUndoMana) return 'Mana tapped';
    if (view.stack.some(item => item.controller === 'opponent')) {
      if (dec.legalActions.some(a => a.kind !== 'pass' && !a.isManaAbility)) {
        return stopped ? 'Stopped · Respond' : 'Respond';
      }
      if (!stopped && !this.fullControl && this.shouldSmartAutoPass(dec)) return 'Auto preview';
    }
    if (stopped) return 'Stopped';
    if (this.fullControl) return 'Held';
    if (this.keepCurrentPriority && !view.stack.length) return 'Pass when ready';
    if (this.shouldSmartAutoPass(dec)) return '';
    return view.stack.length ? 'Priority' : 'Play available';
  }

  private atPriorityStop(): boolean {
    if (!this.view || this.decision?.kind !== 'priority' || this.decision.seat !== 'player') return false;
    if (!hasPriorityStop(this.view, this.phaseStops)) return false;
    // Keep the main phase open after a play. Done on an empty stack releases it.
    return this.phaseProgress === 'pending' || (this.phaseProgress === 'acted' && this.view.activeSeat === 'player' &&
      this.view.phase === 'precombat_main' && !this.view.stack.length);
  }

  private renderPromptStripHtml(dec: DuelDecision | null): string {
    if (!dec || dec.seat !== 'player') return '';
    const isTouchPrompt =
      typeof window !== 'undefined' &&
      (window.innerWidth <= 820 ||
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(pointer: coarse)').matches));
    if (dec.kind === 'declare_attackers') {
      const label = isTouchPrompt
        ? 'Drag or tap attackers'
        : 'Click or drag creatures to attack';
      return `<div class="sh-prompt-bar is-combat">${label} (${this.selectedAttackerIds.size})</div>`;
    }
    if (dec.kind === 'declare_blockers') {
      const msg = this.activeBlockerForAssign
        ? isTouchPrompt
          ? 'Tap an attacker to block'
          : 'Click an attacking creature to block it'
        : isTouchPrompt
          ? 'Tap or drag a blocker'
          : 'Drag or click your blocker, then an attacker';
      return `<div class="sh-prompt-bar is-combat">${msg} (${this.selectedBlockerPairs.size})</div>`;
    }
    return '';
  }

  private renderPrimaryActionButtonHtml(
    dec: DuelDecision | null,
    view: ObservableDuelView,
    activeTargetReq: TargetRequirement | null,
    compact = false,
  ): string {
    const cls = compact
      ? 'sh-bevel-btn sh-bevel-btn--primary sh-phone-primary-btn'
      : 'sh-bevel-btn sh-bevel-btn--primary sh-bevel-btn--done';
    const kbd = (key: string): string => (compact ? '' : ` <span class="sh-key-hint">[${key}]</span>`);

    if (view.outcome) {
      return `<button type="button" class="${cls}" disabled>Duel Ended</button>`;
    }
    if (this.needsRetry) {
      return `<button type="button" class="${cls}" data-action="retry">Retry</button>`;
    }
    if (this.observing) {
      return `<button type="button" class="${cls}" data-action="primary">Done${kbd('Space')}</button>`;
    }
    if (this.advancing) {
      return `<button type="button" class="${cls} is-waiting" disabled>Wait…</button>`;
    }
    if (!dec || dec.seat !== 'player') {
      const waitLabel =
        view.activeSeat === 'player'
          ? compact
            ? 'Wait...'
            : 'Opponent Priority...'
          : compact
            ? 'Foe Turn...'
            : 'Opponent Turn...';
      return `<button type="button" class="${cls} is-waiting" disabled>${waitLabel}</button>`;
    }

    if (dec.kind === 'priority') {
      const automatic = !this.fullControl && this.shouldSmartAutoPass(dec);
      const label = automatic ? 'Auto…' : view.stack.length || view.activeSeat === 'opponent' ? 'Pass' : 'Done';
      return `<button type="button" class="${cls}" data-action="primary">${label}${kbd('Space')}</button>`;
    }

    if (dec.kind === 'declare_attackers') {
      const n = this.selectedAttackerIds.size;
      const confirm = `<button type="button" class="${cls}${n ? ' sh-bevel-btn--combat' : ''}" data-action="primary">${n ? `Attack (${n})` : 'No Attacks'}${kbd('Space')}</button>`;
      if (!dec.legalAttackerIds.length) return confirm;
      const all = `<button type="button" class="${cls} sh-bevel-btn--combat" data-action="attack-all">Attack All${kbd('A')}</button>`;
      const clear = `<button type="button" class="${cls}" data-action="clear-attackers">Clear</button>`;
      const partial = n > 0 && n < dec.legalAttackerIds.length;
      const secondary = partial
        ? `<div class="sh-attack-edit"><button type="button" class="sh-bevel-btn" data-action="attack-all" aria-label="Attack All">All</button>${clear}</div>`
        : n ? clear : confirm;
      return `<div class="sh-attack-actions">${n ? confirm : all}${secondary}</div>`;
    }

    if (dec.kind === 'declare_blockers') {
      if (this.activeBlockerForAssign) {
        return `<button type="button" class="${cls}" data-action="deselect-blocker">Deselect</button>`;
      }
      const n = this.selectedBlockerPairs.size;
      const label = n > 0 ? `Block (${n})` : 'No Blocks';
      return `<button type="button" class="${cls}" data-action="primary">${label}${kbd('B / Space')}</button>`;
    }

    if (dec.kind === 'choose_targets' && activeTargetReq) {
      const picked = this.selectedTargetsByReq[this.targetRequirementIndex]?.length ?? 0;
      const canConfirm = canSubmitTargets(activeTargetReq, picked);
      if (!picked && canConfirm) {
        return '<button type="button" class="sh-bevel-btn" data-action="review-empty-target">Skip targets…</button>';
      }
      const label = this.targetRequirementIndex + 1 < dec.requirements.length ? 'Next' : 'Confirm';
      return `<button type="button" class="${cls}" data-action="primary" ${canConfirm ? '' : 'disabled'}>${label}</button>`;
    }

    return `<button type="button" class="${cls}" disabled>Choose...</button>`;
  }

  private renderDirectTargetBarHtml(
    dec: Extract<DuelDecision, { kind: 'choose_targets' }>,
    req: TargetRequirement,
    view: ObservableDuelView,
  ): string {
    const selected = this.selectedTargetsByReq[this.targetRequirementIndex] ?? [];
    const onBoardIds = new Set<ObjectId | SeatId>([
      'player',
      'opponent',
      ...view.battlefield.map((p) => p.objectId),
    ]);
    // Only render compact target buttons for off-board zones (Stack spells, Graveyard, Exile)
    // On-board creatures, permanents & portraits are tapped directly on the 1997 playmat!
    const stackTargets = [...view.stack].reverse().filter(item => req.legalTargetIds.includes(item.objectId));
    const offBoardTargets = [
      ...stackTargets.map(item => item.objectId),
      ...req.legalTargetIds.filter(id => !onBoardIds.has(id) && !stackTargets.some(item => item.objectId === id)),
    ];
    const names = selected.map((id) => this.describeShortTargetName(id, view)).join(', ');
    const step = dec.requirements.length > 1 ? ` (${this.targetRequirementIndex + 1}/${dec.requirements.length})` : '';
    const payment = req.paymentByCount?.[selected.length];
    const prompt = payment && selected.length
      ? req.prompt.replace(/^Choose target for /, '')
      : req.prompt.includes(dec.sourceName) ? req.prompt : `${dec.sourceName} · ${req.prompt}`;
    const cost = payment
      ? ` · Pay ${renderManaCostHtml(payment.manaCost)}${selected.length ? ` · ${payment.damageEach} damage each${payment.damageEach === 0 ? ' ⚠' : ''}` : ''}`
      : '';
    return `
      <div class="sh-target-bar stone-frame" tabindex="-1" role="region" aria-label="Select Target">
        <div class="sh-target-bar-head">
          <span class="sh-target-bar-prompt" aria-live="polite">
            ${escapeHtml(prompt)}${step} · ${selected.length}/${req.maxTargets}${cost}${payment && req.maxTargets === 1 && req.legalTargetIds.length > 1 ? ' · +1 mana per extra target' : ''}
            ${names ? `<strong>${escapeHtml(names)}</strong>` : ''}
          </span>
          ${this.targetRequirementIndex > 0 ? '<button type="button" class="sh-bevel-btn sh-bevel-btn--sm" data-action="prev-target">Back</button>' : ''}
          ${this.renderPrimaryActionButtonHtml(dec, view, req, true)}
          ${this.canCancelPlay ? '<button type="button" class="sh-bevel-btn sh-bevel-btn--sm sh-target-cancel-btn" data-action="cancel-cast">Cancel</button>' : ''}
        </div>
        ${
          offBoardTargets.length > 0
            ? `<div class="sh-target-bar-chips${stackTargets.length ? ' sh-stack-picker' : ''}">
                ${offBoardTargets
                  .map((tid) => {
                    const item = stackTargets.find(spell => spell.objectId === tid);
                    const label = this.describeTargetLabel(tid, view);
                    const isSel = selected.includes(tid);
                    const details = item?.targets.length ? this.describeSpellTargets(item, view) : '';
                    return `<button type="button" class="sh-bevel-btn sh-target-tray-btn${isSel ? ' is-selected' : ''}" data-pick-target="${escapeHtml(tid)}" aria-pressed="${isSel}">
                      ${item && item === view.stack.at(-1) ? 'Top · ' : ''}${escapeHtml(label)}
                      ${details ? `<small>Targets ${escapeHtml(details)}</small>` : ''}
                    </button>`;
                  })
                  .join('')}
              </div>`
            : ''
        }
      </div>
    `;
  }

  private renderBattleLogHtml(): string {
    const recent = [...this.battleLog].reverse().slice(0, 45);
    return `
      <aside class="sh-battle-log stone-frame" aria-label="Duel Log">
        <div class="sh-battle-log-head">
          <span>Duel Log</span>
          <button type="button" class="sh-bevel-btn sh-bevel-btn--xs" data-action="toggle-log">Close</button>
        </div>
        <div class="sh-battle-log-body stone-inset">
          ${
            recent.length === 0
              ? '<div class="sh-log-empty">Duel started.</div>'
              : recent
                  .map(
                    l => l.cardName
                      ? `<button type="button" class="sh-log-line sh-log--spell" data-inspect-card="${escapeHtml(l.cardName)}">${escapeHtml(l.text)}</button>`
                      : `<div class="sh-log-line sh-log--${l.tone}">${escapeHtml(l.text)}</div>`,
                  )
                  .join('')
          }
        </div>
      </aside>
    `;
  }

  // -------------------------------------------------------------------------
  // Battlefield & Hand DOM Population
  // -------------------------------------------------------------------------

  private populateBattlefieldLanes(
    view: ObservableDuelView,
    dec: DuelDecision | null,
    autoTapPlan: AutoTapPlan | null,
    activeTargetReq: { legalTargetIds: readonly (ObjectId | SeatId)[] } | null,
  ): void {
    const oppLandsEl = this.boardShell.querySelector<HTMLElement>('[data-zone="opp-lands"]');
    const oppPermsEl = this.boardShell.querySelector<HTMLElement>('[data-zone="opp-perms"]');
    const playerPermsEl = this.boardShell.querySelector<HTMLElement>('[data-zone="player-perms"]');
    const playerLandsEl = this.boardShell.querySelector<HTMLElement>('[data-zone="player-lands"]');
    if (!oppLandsEl || !oppPermsEl || !playerPermsEl || !playerLandsEl) return;

    const legalTargets = new Set(activeTargetReq?.legalTargetIds ?? []);
    const selectedTargets = new Set(
      this.selectedTargetsByReq[this.targetRequirementIndex] ?? [],
    );

    const activatableIds = new Set<ObjectId>();
    if (dec?.kind === 'priority' && dec.seat === 'player') {
      for (const act of dec.legalActions) {
        if (act.sourceId && (act.kind === 'activate_ability' || act.kind === 'special_action')) {
          activatableIds.add(act.sourceId);
        }
      }
    }

    const legalAttackers = new Set(
      dec?.kind === 'declare_attackers' && dec.seat === 'player' ? dec.legalAttackerIds : [],
    );
    const legalBlockers = new Set<ObjectId>();
    if (dec?.kind === 'declare_blockers' && dec.seat === 'player') {
      for (const list of Object.values(dec.legalBlockersByAttacker)) {
        for (const bid of list) legalBlockers.add(bid);
      }
    }

    const attackers = view.battlefield.filter((p) => p.attackingSeat).map((p) => p.objectId);
    const { attachments, tucked } = groupAttachments(view.battlefield);
    const withAttachments = (host: ObservablePermanent, slot: HTMLElement) =>
      tuckAttachments(slot, host, attachments.get(host.objectId), (btn, card) => {
        btn.classList.toggle('is-activatable', activatableIds.has(card.objectId));
        btn.classList.toggle('is-legal-target', legalTargets.has(card.objectId));
        btn.classList.toggle('is-selected-target', selectedTargets.has(card.objectId));
        this.attachPermanentEvents(btn, card);
      });

    const renderSeatBoard = (
      seat: SeatId,
      landsContainer: HTMLElement,
      permsContainer: HTMLElement,
    ): void => {
      const seatPerms = view.battlefield.filter((p) => p.controller === seat && !tucked.has(p.objectId));
      const basicStackMap = new Map<string, ObservablePermanent[]>();
      const nonBasicLands: ObservablePermanent[] = [];
      const nonLands: ObservablePermanent[] = [];

      for (const p of seatPerms) {
        const isLand = p.typeLine.toLowerCase().includes('land');
        if (isStackableBasicLand(p) && !attachments.has(p.objectId) && !legalTargets.has(p.objectId)) {
          const stackKey = `${seat}:${p.cardName}:${p.tapped ? 'T' : 'U'}`;
          const arr = basicStackMap.get(stackKey) ?? [];
          arr.push(p);
          basicStackMap.set(stackKey, arr);
        } else if (isLand && p.power === null) {
          nonBasicLands.push(p);
        } else {
          nonLands.push(p);
        }
      }

      const crowded = basicStackMap.size + nonBasicLands.length + nonLands.length > 5;
      permsContainer.parentElement?.classList.toggle('is-crowded', crowded);

      // Render physical offset stacked basic land cards (real 5:7 cards!)
      for (const [key, list] of basicStackMap.entries()) {
        const first = list[0];
        let autoTapCount = 0;
        let autoTapWarning = false;
        let hasLegalTarget = false;
        let hasSelectedTarget = false;
        let hasActivatable = false;

        for (const p of list) {
          if (autoTapPlan?.sourceIds.has(p.objectId)) autoTapCount += 1;
          if (autoTapPlan?.warningIds.has(p.objectId)) autoTapWarning = true;
          if (legalTargets.has(p.objectId)) hasLegalTarget = true;
          if (selectedTargets.has(p.objectId)) hasSelectedTarget = true;
          if (activatableIds.has(p.objectId)) hasActivatable = true;
        }

        const group: LandStackGroup = {
          key,
          cardName: first.cardName,
          tapped: first.tapped,
          permanents: list,
          manaColor: getBasicLandManaSymbol(first.cardName),
          activatable: hasActivatable,
          legalTarget: hasLegalTarget,
          selectedTarget: hasSelectedTarget,
          autoTapCount,
          autoTapWarning,
        };

        const slot = createLandStackElement(group, this.renderedFaceHandles);
        const btn = slot.querySelector<HTMLElement>('.sh-tcard') ?? slot;
        this.attachPermanentEvents(btn, first, list);
        landsContainer.appendChild(slot);
      }

      // Render non-basic / enchanted lands at exact land card dimensions
      for (const p of nonBasicLands) {
        const slot = createPermanentElement(
          p,
          {
            activatable: activatableIds.has(p.objectId),
            legalTarget: legalTargets.has(p.objectId),
            selectedTarget: selectedTargets.has(p.objectId),
            legalAttacker: false,
            selectedAttacker: false,
            legalBlocker: false,
            selectedBlocker: false,
            autoTapPreview: Boolean(autoTapPlan?.sourceIds.has(p.objectId)),
            autoTapPip: autoTapPlan?.pipBySourceId.get(p.objectId) ?? null,
            autoTapWarning: Boolean(autoTapPlan?.warningIds.has(p.objectId)),
            showSummoningSickness: false,
            isLand: true,
          },
          this.renderedFaceHandles,
        );
        const btn = slot.querySelector<HTMLElement>('.sh-tcard') ?? slot;
        this.attachPermanentEvents(btn, p);
        landsContainer.appendChild(withAttachments(p, slot));
      }

      nonLands.sort((a, b) => {
        const ac = a.power !== null ? 0 : 1;
        const bc = b.power !== null ? 0 : 1;
        if (ac !== bc) return ac - bc;
        return a.cardName.localeCompare(b.cardName);
      });

      for (const p of nonLands) {
        const isLegalBlkTarget =
          dec?.kind === 'declare_blockers' &&
          this.activeBlockerForAssign !== null &&
          Boolean(dec.legalBlockersByAttacker[p.objectId]?.includes(this.activeBlockerForAssign));

        const slot = createPermanentElement(
          p,
          {
            activatable: activatableIds.has(p.objectId),
            legalTarget: legalTargets.has(p.objectId) || isLegalBlkTarget,
            selectedTarget: selectedTargets.has(p.objectId),
            legalAttacker: legalAttackers.has(p.objectId),
            selectedAttacker: this.selectedAttackerIds.has(p.objectId),
            legalBlocker: legalBlockers.has(p.objectId),
            selectedBlocker:
              this.selectedBlockerPairs.has(p.objectId) ||
              this.activeBlockerForAssign === p.objectId,
            autoTapPreview: Boolean(autoTapPlan?.sourceIds.has(p.objectId)),
            autoTapPip: autoTapPlan?.pipBySourceId.get(p.objectId) ?? null,
            autoTapWarning: Boolean(autoTapPlan?.warningIds.has(p.objectId)),
            showSummoningSickness: p.controller === view.activeSeat,
          },
          this.renderedFaceHandles,
        );

        const btn = slot.querySelector<HTMLElement>('.sh-tcard') ?? slot;
        this.attachPermanentEvents(btn, p);
        const assignment = this.selectedBlockerPairs.get(p.objectId);
        const opponents = p.attackingSeat ? [p.objectId] : assignment ? [assignment] : p.blockingIds ?? [];
        const groups = opponents.map((id) => attackers.indexOf(id) + 1).filter(Boolean);
        if (groups.length) slot.dataset.combat = groups.map((n) => '#' + n).join(' ');
        const lane = crowded && p.power === null ? landsContainer : permsContainer;
        lane.appendChild(withAttachments(p, slot));
      }
    };

    renderSeatBoard('opponent', oppLandsEl, oppPermsEl);
    renderSeatBoard('player', playerLandsEl, playerPermsEl);
  }

  private populatePlayerHand(
    view: ObservableDuelView,
    dec: DuelDecision | null,
    autoTapPlan: AutoTapPlan | null,
  ): void {
    const handEl = this.boardShell.querySelector<HTMLElement>('[data-zone="player-hand"]');
    if (!handEl) return;

    const actionsBySource = new Map<ObjectId, LegalActionOption[]>();
    if (dec?.kind === 'priority' && dec.seat === 'player') {
      for (const act of dec.legalActions) {
        if (act.sourceId && (act.kind === 'cast_spell' || act.kind === 'play_land')) {
          const list = actionsBySource.get(act.sourceId) ?? [];
          list.push(act);
          actionsBySource.set(act.sourceId, list);
        }
      }
    }

    const orderedHand = this.handOrder.apply(view.self.hand);
    orderedHand.forEach((card, idx) => {
      const actions = actionsBySource.get(card.objectId) ?? [];
      const castAction = actions.find((a) => a.kind === 'cast_spell');
      const landAction = actions.find((a) => a.kind === 'play_land');
      const isPreviewed = this.hoveredHandCardId === card.objectId && Boolean(castAction);

      const el = createHandCardElement(
        card,
        {
          castable: Boolean(castAction),
          playableLand: Boolean(landAction),
          selected: false,
          autoTapWarning: isPreviewed ? autoTapPlan?.warningLabel ?? null : null,
        },
        idx,
        this.renderedFaceHandles,
      );

      this.attachHandCardEvents(el, card, castAction ?? landAction);
      handEl.appendChild(el);
    });

    this.updateHandScrollCue();
    const maxScroll = Math.max(0, handEl.scrollWidth - handEl.clientWidth);
    handEl.scrollLeft = Math.min(this.savedHandScrollLeft, maxScroll);
    this.savedHandScrollLeft = handEl.scrollLeft;

    handEl.addEventListener(
      'scroll',
      () => {
        this.savedHandScrollLeft = handEl.scrollLeft;
        this.updateHandScrollCue();
      },
      { passive: true },
    );
  }

  private updateBoardScrollCues(): void {
    const field = this.boardShell.querySelector<HTMLElement>('.sh-felt-lanes');
    if (!field) return;
    field.querySelectorAll('.sh-board-scroll').forEach((el) => el.remove());
    const rails = field.querySelectorAll<HTMLElement>('.sh-seat-board, .sh-lane');
    for (const rail of rails) {
      rail.classList.remove('has-overflow');
      const overflow = rail.clientWidth > 0 && rail.scrollWidth > rail.clientWidth + 1;
      rail.classList.toggle('has-overflow', overflow);
      if (!overflow) continue;
      for (const direction of [-1, 1]) {
        const button = document.createElement('button');
        const side = direction < 0 ? 'left' : 'right';
        button.type = 'button';
        button.className = 'sh-board-scroll';
        button.setAttribute('aria-label', `Scroll battlefield ${side}`);
        button.textContent = direction < 0 ? '‹' : '›';
        button.dataset.rail = rail.dataset.zone;
        const inset = direction < 0 ? rail.offsetLeft : field.clientWidth - rail.offsetLeft - rail.clientWidth;
        button.style[side] = `${inset - parseFloat(getComputedStyle(rail).marginLeft)}px`;
        button.style.top = `${rail.offsetTop + rail.clientHeight / 2}px`;
        button.addEventListener('click', () => {
          rail.scrollBy({ left: direction * rail.clientWidth * 0.72, behavior: 'smooth' });
        });
        field.append(button);
      }
      this.updateScrollLimits(rail);
    }
  }

  private updateScrollLimits(rail: HTMLElement): void {
    if (!rail.classList.contains('has-overflow')) return;
    for (const button of this.boardShell.querySelectorAll<HTMLButtonElement>(`[data-rail="${rail.dataset.zone}"]`)) {
      button.disabled = button.style.left
        ? rail.scrollLeft <= 1
        : rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1;
    }
  }

  private updateHandScrollCue(): void {
    const handEl = this.boardShell.querySelector<HTMLElement>('[data-zone="player-hand"]');
    if (!handEl) return;
    const leftCue = this.boardShell.querySelector<HTMLElement>('.sh-hand-scroll-cue--left');
    const rightCue = this.boardShell.querySelector<HTMLElement>('.sh-hand-scroll-cue--right');
    const overflow = handEl.scrollWidth > (handEl.parentElement?.clientWidth ?? handEl.clientWidth) + 1;
    if (leftCue) leftCue.hidden = !overflow;
    if (rightCue) rightCue.hidden = !overflow;
    const hasMoreLeft = handEl.scrollLeft > 4;
    const hasMoreRight = handEl.scrollWidth - handEl.clientWidth - handEl.scrollLeft > 6;
    if (leftCue) leftCue.toggleAttribute('disabled', !hasMoreLeft);
    if (rightCue) rightCue.toggleAttribute('disabled', !hasMoreRight);
    handEl.classList.toggle('can-scroll-left', hasMoreLeft);
    handEl.classList.toggle('can-scroll-right', hasMoreRight);
  }

  // -------------------------------------------------------------------------
  // Card Interactions (Instant Left-Column Zoom + Click-to-Cast + Drag-to-Target)
  // -------------------------------------------------------------------------

  private attachHandCardEvents(
    el: HTMLElement,
    card: ObservableCard,
    action: LegalActionOption | undefined,
  ): void {
    el.addEventListener('pointerenter', () => {
      const entry = cardArtLoader.getEntry(card.cardName);
      this.setLeftZoom({
        objectId: card.objectId,
        cardName: card.cardName,
        colors: card.colors,
        typeLine: card.typeLine,
        manaCost: card.manaCost,
        power: entry?.power ?? null,
        toughness: entry?.toughness ?? null,
      });
      if (this.hoveredHandCardId !== card.objectId) {
        this.hoveredHandCardId = card.objectId;
        if (action?.kind === 'cast_spell') {
          this.updateAutoTapPreviewHighlights(card);
        }
      }
    });

    el.addEventListener('pointerleave', () => {
      if (this.hoveredHandCardId === card.objectId) {
        this.hoveredHandCardId = null;
        if (this.decision?.kind === 'priority') this.clearAutoTapPreviewHighlights();
      }
    });

    el.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      this.captureModalReturnFocus(el);
      this.mobileZoomModal.show(card);
    });

    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!el.isConnected || this.gestures.consumeSuppressedClick()) return;

      const entry = cardArtLoader.getEntry(card.cardName);
      this.setLeftZoom({
        objectId: card.objectId,
        cardName: card.cardName,
        colors: card.colors,
        typeLine: card.typeLine,
        manaCost: card.manaCost,
        power: entry?.power ?? null,
        toughness: entry?.toughness ?? null,
      });

      if (this.busy) return;

      if (!action) {
        if (window.innerWidth <= 600) {
          this.mobileZoomModal.show(card);
        }
        return;
      }

      // Single-tap plays Lands, Creatures, and Spells immediately on Desktop, Fold, AND Phone!
      this.activatePriorityAction(action);
    });
  }

  private attachPermanentEvents(
    el: HTMLElement,
    perm: ObservablePermanent,
    stackList?: readonly ObservablePermanent[],
  ): void {
    const updateZoom = (): void => {
      const entry = cardArtLoader.getEntry(perm.cardName);
      const countNote = stackList && stackList.length > 1 ? `Stack of ${stackList.length}` : '';
      const liveNote = formatLivePermanentStatus(perm, entry, this.view?.battlefield);
      const statusLine = [countNote, liveNote].filter(Boolean).join(' · ');
      this.setLeftZoom({
        objectId: perm.objectId,
        cardName: perm.cardName,
        colors: perm.colors,
        typeLine: perm.typeLine,
        manaCost: perm.manaCost,
        power: perm.power,
        toughness: perm.toughness,
        statusLine,
      });
    };

    el.addEventListener('pointerenter', updateZoom);

    el.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      this.captureModalReturnFocus(el);
      this.mobileZoomModal.show(perm);
    });

    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!el.isConnected || this.gestures.consumeSuppressedClick()) return;
      updateZoom();

      if (this.busy) return;

      const dec = this.displayedDecision;
      if (!dec || dec.seat !== 'player') {
        if (window.innerWidth <= 600) this.mobileZoomModal.show(perm);
        return;
      }

      if (dec.kind === 'choose_targets') {
        const req = dec.requirements[this.targetRequirementIndex];
        const targetId =
          stackList?.find((p) => req?.legalTargetIds.includes(p.objectId))?.objectId ??
          perm.objectId;
        if (req?.legalTargetIds.includes(targetId)) {
          this.handlePickTarget(targetId);
          return;
        }
      }

      if (dec.kind === 'declare_attackers') {
        if (dec.legalAttackerIds.includes(perm.objectId)) {
          this.toggleAttacker(perm.objectId);
          return;
        }
      }

      if (dec.kind === 'declare_blockers') {
        if (this.activeBlockerForAssign) {
          const legalForAttacker = dec.legalBlockersByAttacker[perm.objectId];
          if (legalForAttacker?.includes(this.activeBlockerForAssign)) {
            this.selectedBlockerPairs.set(this.activeBlockerForAssign, perm.objectId);
            this.activeBlockerForAssign = null;
            this.playSfx('swordClash');
            this.render();
            return;
          }
        }
        if (perm.attackingSeat && (this.activeBlockerForAssign || !dec.legalBlockersByAttacker[perm.objectId]?.length)) {
          this.explainInvalidBlock(perm, this.activeBlockerForAssign);
          return;
        }
        const legalAttackersForThisBlocker = Object.entries(dec.legalBlockersByAttacker)
          .filter(([, blks]) => blks.includes(perm.objectId))
          .map(([atkId]) => atkId);

        if (legalAttackersForThisBlocker.length > 0) {
          if (this.selectedBlockerPairs.has(perm.objectId)) {
            this.selectedBlockerPairs.delete(perm.objectId);
            this.activeBlockerForAssign = null;
          } else if (legalAttackersForThisBlocker.length === 1) {
            this.selectedBlockerPairs.set(perm.objectId, legalAttackersForThisBlocker[0]);
            this.activeBlockerForAssign = null;
            this.playSfx('swordClash');
          } else {
            this.activeBlockerForAssign =
              this.activeBlockerForAssign === perm.objectId ? null : perm.objectId;
          }
          this.render();
          return;
        }
      }

      if (dec.kind === 'priority') {
        const candidateIds = stackList ? stackList.map((p) => p.objectId) : [perm.objectId];
        for (const cid of candidateIds) {
          const abilities = dec.legalActions.filter(
            (a) =>
              a.sourceId === cid &&
              (a.kind === 'activate_ability' || a.kind === 'special_action'),
          );
          if (abilities.length === 1) {
            this.activatePriorityAction(abilities[0]);
            return;
          }
          if (abilities.length > 1) {
            this.abilityPopoverObjectId = this.abilityPopoverObjectId === cid ? null : cid;
            this.render();
            return;
          }
        }
      }

      if (dec.kind === 'choose_targets') {
        this.showToast('Choose a highlighted card or player.', 'info');
      } else if (window.innerWidth <= 600) {
        this.mobileZoomModal.show(perm);
      }
    });
  }

  private explainInvalidBlock(attacker: ObservablePermanent, blockerId: ObjectId | null): void {
    const blocker = this.view?.battlefield.find((p) => p.objectId === blockerId);
    const walk = attacker.keywords.find((kw) => /walk$/i.test(kw) && this.view?.battlefield.some(
      (p) => p.controller === 'player' && p.typeLine.toLowerCase().includes(kw.slice(0, -4).toLowerCase()),
    ));
    const reason = walk ?? (attacker.keywords.includes('Flying') &&
      !blocker?.keywords.some((kw) => kw === 'Flying' || kw === 'Reach') ? 'Flying' : null);
    const message = blocker ? `${blocker.cardName} cannot block` : 'No available blocker can block';
    this.showToast(`${message} ${attacker.cardName}${reason ? ' (' + reason + ')' : ''}.`, 'warn');
  }

  private activatePriorityAction(action: LegalActionOption): void {
    const dec = this.displayedDecision;
    if (this.busy || dec?.kind !== 'priority' || dec.seat !== 'player' || !dec.legalActions.includes(action)) return;
    void this.submitChoice({ kind: 'priority', actionId: action.actionId });
  }

  private handlePickTarget(targetId: ObjectId | SeatId): void {
    const dec = this.decision;
    if (this.busy || dec?.seat !== 'player' || dec.kind !== 'choose_targets') return;
    this.stackDrawerExpanded = false;
    const req = dec.requirements[this.targetRequirementIndex];
    if (!req || !req.legalTargetIds.includes(targetId)) return;

    const current = this.selectedTargetsByReq[this.targetRequirementIndex] ?? [];
    const existingIdx = current.indexOf(targetId);
    if (existingIdx >= 0) {
      current.splice(existingIdx, 1);
    } else if (current.length < req.maxTargets) {
      current.push(targetId);
    } else if (req.maxTargets === 1) {
      current.splice(0, current.length, targetId);
      this.showToast(req.paymentByCount
        ? 'Target changed. Each extra target costs 1 more mana. Lower X to add one.'
        : 'Target changed.', 'info');
    } else {
      this.showToast(req.paymentByCount
        ? 'Remove a target or cancel and choose a lower X.'
        : 'Tap a selected target to remove it first.', 'info');
      return;
    }
    this.selectedTargetsByReq[this.targetRequirementIndex] = current;

    this.render();
  }

  private toggleAttacker(id: ObjectId): void {
    if (!this.selectedAttackerIds.delete(id)) this.selectedAttackerIds.add(id);
    this.playSfx('cardPlay');
    if (!this.selectedAttackerIds.size) this.clearAttackers();
    else this.render();
  }

  private clearAttackers(): void {
    this.clearedAttackers = true;
    this.selectedAttackerIds.clear();
    this.render();
  }

  private handlePrimaryAction(confirmEmpty = false): void {
    const dec = this.displayedDecision;
    if (this.busy || this.needsRetry) return;
    if (this.observing) {
      this.advanceObservation();
      this.render();
      this.scheduleNextAutomaticStep();
      return;
    }
    if (!dec || dec.seat !== 'player') return;

    if (dec.kind === 'priority') {
      const passAction = dec.legalActions.find((a) => a.kind === 'pass');
      if (passAction) {
        void this.submitChoice({ kind: 'priority', actionId: passAction.actionId });
      }
      return;
    }

    if (dec.kind === 'declare_attackers') {
      if (!this.selectedAttackerIds.size && this.clearedAttackers && !this.confirmingSkipAttack) {
        this.confirmingSkipAttack = true;
        this.render();
        return;
      }
      const defendingSeat: SeatId = dec.defendingSeats[0] ?? 'opponent';
      const attackers: AttackerDeclaration[] = Array.from(this.selectedAttackerIds).map(
        (attackerId) => ({ attackerId, defendingSeat }),
      );
      void this.submitChoice({ kind: 'declare_attackers', attackers });
      return;
    }

    if (dec.kind === 'declare_blockers') {
      if (this.activeBlockerForAssign) {
        this.showToast('Choose an attacker or tap the blocker again to deselect it.', 'warn');
        return;
      }
      const blockers: BlockerDeclaration[] = Array.from(this.selectedBlockerPairs.entries()).map(
        ([blockerId, attackerId]) => ({ blockerId, attackerId }),
      );
      void this.submitChoice({ kind: 'declare_blockers', blockers });
      return;
    }

    if (dec.kind === 'choose_targets') {
      const req = dec.requirements[this.targetRequirementIndex];
      const current = this.selectedTargetsByReq[this.targetRequirementIndex] ?? [];
      if (!current.length && !(confirmEmpty && this.confirmingEmptyTarget)) return;
      if (req && canSubmitTargets(req, current.length)) {
        this.confirmingEmptyTarget = false;
        if (this.targetRequirementIndex + 1 < dec.requirements.length) {
          this.targetRequirementIndex += 1;
          this.render();
        } else {
          void this.submitChoice({
            kind: 'choose_targets',
            confirmedNoTargets: this.selectedTargetsByReq.some((group) => group.length === 0),
            targetsByRequirement: this.selectedTargetsByReq.map((arr) => [...arr]),
          });
        }
      }
    }
  }

  // Auto-Tapper hover preview (glows exact classic land cards that will tap + optional `Tap N` tag)
  private updateAutoTapPreviewHighlights(card: ObservableCard): void {
    this.clearAutoTapPreviewHighlights();
    const plan = this.computeAutoTapPreview(card);
    if (!plan) return;

    const stackedSourceIds = new Set<ObjectId>();

    if (this.view) {
      const stacks = this.boardShell.querySelectorAll<HTMLElement>('[data-land-stack-key]');
      for (const stackEl of stacks) {
        const key = stackEl.dataset.landStackKey ?? '';
        const matchingPerms = this.view.battlefield.filter(
          (p) =>
            p.controller === 'player' && isStackableBasicLand(p) &&
            `player:${p.cardName}:${p.tapped ? 'T' : 'U'}` === key &&
            plan.sourceIds.has(p.objectId),
        );
        if (matchingPerms.length > 0) {
          stackEl.classList.add('is-autotap-preview');
          for (const mp of matchingPerms) {
            stackedSourceIds.add(mp.objectId);
            if (plan.warningIds.has(mp.objectId)) {
              stackEl.classList.add('is-autotap-warning');
            }
          }
          const slotHost = stackEl.closest<HTMLElement>('.sh-card-slot') ?? stackEl;
          if (!slotHost.querySelector('.sh-autotap-corner')) {
            const tag = document.createElement('span');
            tag.className = 'sh-autotap-corner is-dynamic';
            tag.textContent = `Tap ${matchingPerms.length}`;
            slotHost.appendChild(tag);
          }
        }
      }
    }

    for (const id of plan.sourceIds) {
      if (stackedSourceIds.has(id)) continue;
      const el = this.boardShell.querySelector<HTMLElement>(`[data-object-id="${id}"]`);
      if (el) {
        el.classList.add('is-autotap-preview');
        if (plan.warningIds.has(id)) {
          el.classList.add('is-autotap-warning');
        }
      }
    }

    if (plan.warningLabel) {
      const handCardEl = this.boardShell.querySelector<HTMLElement>(
        `.sh-hand-card[data-object-id="${card.objectId}"]`,
      );
      if (handCardEl && !handCardEl.querySelector('.sh-autotap-warn-badge')) {
        const badge = document.createElement('span');
        badge.className = 'sh-autotap-warn-badge is-dynamic';
        badge.textContent = plan.warningLabel;
        handCardEl.prepend(badge);
      }
    }
  }

  private clearAutoTapPreviewHighlights(): void {
    this.boardShell
      .querySelectorAll('.is-autotap-preview, .is-autotap-warning')
      .forEach((el) => el.classList.remove('is-autotap-preview', 'is-autotap-warning'));
    this.boardShell
      .querySelectorAll('.sh-autotap-warn-badge.is-dynamic, .sh-autotap-corner.is-dynamic')
      .forEach((el) => el.remove());
  }

  // -------------------------------------------------------------------------
  // Classic 1997 Decision Modals (Real 5:7 London Mulligan, Mode, X, Cards, etc.)
  // -------------------------------------------------------------------------

  private renderDecisionModalHtml(
    dec: DuelDecision | null,
    view: ObservableDuelView,
  ): string {
    if (!dec || dec.seat !== 'player' || view.outcome || this.needsRetry) return '';

    const cancel = this.canCancelPlay
      ? '<button type="button" class="sh-bevel-btn" data-action="cancel-cast">Cancel</button>'
      : '';
    if (this.confirmingSkipAttack && dec.kind === 'declare_attackers') {
      return `<div class="sh-modal-backdrop">
        <div class="sh-modal stone-frame" role="alertdialog" aria-modal="true" aria-labelledby="skip-attack-title">
          <h2 class="sh-modal-title" id="skip-attack-title">Declare no attackers?</h2>
          <div class="sh-modal-actions">
            <button type="button" class="sh-bevel-btn" data-action="back-to-attackers">Choose attackers</button>
            <button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-action="skip-attack">No Attacks</button>
          </div>
        </div>
      </div>`;
    }
    if (this.confirmingEmptyTarget && dec.kind === 'choose_targets') {
      const cost = dec.requirements[this.targetRequirementIndex]?.paymentByCount?.[0]?.manaCost;
      const message = cost
        ? `You will spend ${renderManaCostHtml(cost)} and use the card. Fireball will deal no damage.`
        : 'No target will be affected by this part of the effect.';
      return `<div class="sh-modal-backdrop">
        <div class="sh-modal stone-frame" role="alertdialog" aria-modal="true" aria-labelledby="skip-title" aria-describedby="skip-warning">
          <h2 class="sh-modal-title" id="skip-title">Skip targets for ${escapeHtml(dec.sourceName)}?</h2>
          <p class="sh-modal-sub" id="skip-warning">${message}</p>
          <div class="sh-modal-actions">
            <button type="button" class="sh-bevel-btn" data-action="back-to-targets">Back</button>
            ${cancel}
            <button type="button" class="sh-bevel-btn sh-bevel-btn--danger" data-action="confirm-empty-target" disabled>${cost ? 'Cast for no damage' : 'Skip targets'}</button>
          </div>
        </div>
      </div>`;
    }
    if (this.abilityPopoverObjectId && dec.kind === 'priority') {
      const abilities = dec.legalActions.filter((a) =>
        a.sourceId === this.abilityPopoverObjectId &&
        (a.kind === 'activate_ability' || a.kind === 'special_action'),
      );
      return `
        <div class="sh-modal-backdrop">
          <div class="sh-modal stone-frame">
            <h2 class="sh-modal-title">Choose an ability</h2>
            <div class="sh-choice-list">
              ${abilities.map((a) => `<button type="button" class="sh-bevel-btn sh-choice-btn" data-ability-action="${escapeHtml(a.actionId)}">${escapeHtml(a.description)}</button>`).join('')}
            </div>
            <div class="sh-modal-actions">
              <button type="button" class="sh-bevel-btn" data-action="cancel-cast">Cancel</button>
            </div>
          </div>
        </div>
      `;
    }

    switch (dec.kind) {
      case 'mulligan': {
        const needBottom = Math.min(dec.mulliganCount, dec.hand.length);
        const pickedCount = this.selectedMulliganBottomIds.size;
        const canKeep = needBottom === 0 || pickedCount === needBottom;
        const canMullAgain = dec.mulliganCount < dec.hand.length;
        const subtitle =
          needBottom > 0
            ? `Select ${needBottom} card${needBottom > 1 ? 's' : ''} to place on the bottom of your library (${pickedCount}/${needBottom}).`
            : 'Keep this opening hand or mulligan for a new 7-card hand?';

        return `
          <div class="sh-modal-backdrop">
            <div class="sh-modal sh-modal--mulligan stone-frame">
              <h2 class="sh-modal-title">Opening Hand${dec.mulliganCount > 0 ? ` — Mulligan ${dec.mulliganCount}` : ''}</h2>
              <p class="sh-modal-sub">${subtitle}</p>
              <div class="sh-mulligan-cards" style="--count:${dec.hand.length}">
                ${dec.hand
                  .map((c) => {
                    const isSel = needBottom > 0 && this.selectedMulliganBottomIds.has(c.objectId);
                    if (needBottom > 0) {
                      return `
                        <button type="button" class="sh-tcard sh-mull-card${isSel ? ' is-bottom-picked' : ''}" aria-pressed="${isSel}" aria-label="Bottom ${escapeHtml(c.cardName)}" data-mulligan-bottom="${escapeHtml(c.objectId)}" data-card-name="${escapeHtml(c.cardName)}">
                          ${renderCardFacePlaceholderHtml({ cardName: c.cardName }, 'hand', 'sh-tcard-face')}
                          ${isSel ? '<span class="sh-bottom-ribbon">BOTTOM</span>' : ''}
                        </button>
                      `;
                    }
                    return `
                      <button type="button" class="sh-tcard sh-mull-card" aria-label="Inspect ${escapeHtml(c.cardName)}" data-inspect-card="${escapeHtml(c.cardName)}" data-object-id="${escapeHtml(c.objectId)}">
                        ${renderCardFacePlaceholderHtml({ cardName: c.cardName }, 'hand', 'sh-tcard-face')}
                      </button>
                    `;
                  })
                  .join('')}
                ${needBottom > 0 ? dec.hand.map(c => `
                  <button type="button" class="sh-mull-inspect" aria-label="Inspect ${escapeHtml(c.cardName)}" data-inspect-card="${escapeHtml(c.cardName)}" data-object-id="${escapeHtml(c.objectId)}">View</button>
                `).join('') : ''}
              </div>
              <div class="sh-modal-actions">
                <button type="button" class="sh-bevel-btn" data-mulligan="mull" ${canMullAgain ? '' : 'disabled'}>Mulligan</button>
                <button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-mulligan="keep" ${canKeep ? '' : 'disabled'}>${needBottom > 0 ? `Keep &amp; Bottom ${needBottom}` : 'Keep Hand'}</button>
              </div>
            </div>
          </div>
        `;
      }

      case 'choose_mode':
        return `
          <div class="sh-modal-backdrop">
            <div class="sh-modal stone-frame">
              <h2 class="sh-modal-title">${escapeHtml(dec.sourceName)}</h2>
              <p class="sh-modal-sub">Choose ${dec.minModes === dec.maxModes ? dec.minModes : `${dec.minModes}-${dec.maxModes}`} mode${dec.maxModes > 1 ? 's' : ''}:</p>
              <div class="sh-choice-list">
                ${dec.modes
                  .map(
                    (m) => `
                  <button type="button" class="sh-bevel-btn sh-choice-btn${this.selectedModeIndices.has(m.modeIndex) ? ' is-active' : ''}" data-mode-index="${m.modeIndex}">
                    ${escapeHtml(m.label)}
                  </button>
                `,
                  )
                  .join('')}
              </div>
              ${
                dec.maxModes > 1
                  ? `<div class="sh-modal-actions">${cancel}<button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-action="confirm-modes" ${this.selectedModeIndices.size >= dec.minModes ? '' : 'disabled'}>Confirm</button></div>`
                  : cancel ? `<div class="sh-modal-actions">${cancel}</div>` : ''
              }
            </div>
          </div>
        `;

      case 'choose_x_value':
        return `
          <div class="sh-modal-backdrop">
            <div class="sh-modal stone-frame">
              <h2 class="sh-modal-title">${escapeHtml(dec.sourceName)}</h2>
              <p class="sh-modal-sub">Choose X (${dec.minX}–${dec.maxX})</p>
              ${dec.costByX ? `<p class="sh-modal-sub" aria-live="polite">One target costs ${renderManaCostHtml(dec.costByX[this.selectedXValue])}. Add ${renderManaCostHtml('{1}')} for each extra target.</p>` : ''}
              <div class="sh-x-picker">
                <button type="button" class="sh-bevel-btn" data-x-delta="-1" ${this.selectedXValue <= dec.minX ? 'disabled' : ''}>-</button>
                <span class="sh-x-display">X = <strong>${this.selectedXValue}</strong></span>
                <button type="button" class="sh-bevel-btn" data-x-delta="1" ${this.selectedXValue >= dec.maxX ? 'disabled' : ''}>+</button>
              </div>
              <div class="sh-modal-actions">
                ${cancel}
                <button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-action="confirm-x">Choose X = ${this.selectedXValue}</button>
              </div>
            </div>
          </div>
        `;

      case 'choose_color':
        return `
          <div class="sh-modal-backdrop">
            <div class="sh-modal stone-frame">
              <h2 class="sh-modal-title">Choose a Color</h2>
              <p class="sh-modal-sub">${escapeHtml(dec.prompt)}</p>
              <div class="sh-color-wheel">
                ${dec.legalColors
                  .map(
                    (c) => `
                  <button type="button" class="sh-bevel-btn sh-color-pick-btn" data-pick-color="${c}">
                    ${createManaSymbolSvg(c, 'md')}
                    <span>${colorFullName(c)}</span>
                  </button>
                `,
                  )
                  .join('')}
              </div>
              ${cancel ? `<div class="sh-modal-actions">${cancel}</div>` : ''}
            </div>
          </div>
        `;

      case 'yes_no':
        if (dec.sylvanPayment) {
          const { cardId, lifeCost } = dec.sylvanPayment;
          const name = escapeHtml(view.self.hand.find(c => c.objectId === cardId)?.cardName || 'this card');
          const after = view.self.life - lifeCost;
          const lethal = after <= 0;
          const confirm = lethal && this.confirmingLifePayment;
          return `<div class="sh-modal-backdrop">
            <div class="sh-modal sh-payment stone-frame" role="alertdialog" aria-modal="true" aria-labelledby="pay-title" aria-describedby="pay-details">
              <h2 class="sh-modal-title" id="pay-title">${confirm ? 'Confirm lethal payment' : 'Sylvan Library'} · ${name}</h2>
              <p class="sh-modal-sub" id="pay-details">
                Pay ${lifeCost} life to keep ${name}, or put it on top of your library for free.
                <strong class="${lethal ? 'is-lethal' : ''}">Life drops from ${view.self.life} to ${after}.${lethal ? ' You will lose the duel.' : ''}</strong>
              </p>
              <div class="sh-modal-actions${confirm ? ' is-confirming' : ''}">
                <button type="button" class="sh-bevel-btn" data-yesno="no">Return to top</button>
                <button type="button" class="sh-bevel-btn sh-bevel-btn--${lethal ? 'danger' : 'primary'}" data-yesno="yes">${confirm ? 'Pay and lose' : 'Pay ' + lifeCost + ' life' + (lethal ? '…' : '')}</button>
              </div>
            </div>
          </div>`;
        }
        return `
          <div class="sh-modal-backdrop">
            <div class="sh-modal stone-frame">
              <h2 class="sh-modal-title">Decision</h2>
              <p class="sh-modal-sub">${escapeHtml(dec.prompt)}</p>
              <div class="sh-modal-actions">
                <button type="button" class="sh-bevel-btn" data-yesno="no">No</button>
                <button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-yesno="yes">Yes</button>
              </div>
            </div>
          </div>
        `;

      case 'choose_targets': {
        const req = dec.requirements[this.targetRequirementIndex];
        if (!req || !pileTargetCards(view, req)) return '';
        const selected = new Set(this.selectedTargetsByReq[this.targetRequirementIndex]);
        return `<div class="sh-modal-backdrop">
          <div class="sh-modal sh-modal--mulligan stone-frame">
            <h2 class="sh-modal-title">${escapeHtml(req.prompt)}</h2>
            <p class="sh-modal-sub">Selected ${selected.size} of ${req.maxTargets}</p>
            ${renderCardChoices(view, req.legalTargetIds, selected, 'target')}
            <div class="sh-modal-actions">
              ${cancel}
              ${this.targetRequirementIndex > 0 ? '<button type="button" class="sh-bevel-btn" data-action="prev-target">Back</button>' : ''}
              ${this.renderPrimaryActionButtonHtml(dec, view, req, true)}
            </div>
          </div>
        </div>`;
      }

      case 'choose_cards': {
        const picked = [...this.selectedCardIds];
        const groups = dec.bandGroups?.filter(group => picked.every(id => group.partners.includes(id)));
        const available = groups && dec.maxCards > 1 ? new Set(groups.flatMap(g => g.partners)) : undefined;
        const canConfirm = picked.length >= dec.minCards && picked.length <= dec.maxCards &&
          (!groups || !picked.length || groups.some(g => !g.required || picked.includes(g.required)));
        const bandHint = groups ? 'Pick banding attackers and up to one other attacker. ' : '';

        return `
          <div class="sh-modal-backdrop">
            <div class="sh-modal sh-modal--mulligan stone-frame">
              <h2 class="sh-modal-title">${escapeHtml(dec.prompt)}</h2>
              <p class="sh-modal-sub">${bandHint}Selected ${this.selectedCardIds.size} of ${dec.minCards === dec.maxCards ? dec.maxCards : `${dec.minCards}-${dec.maxCards}`}</p>
              ${renderCardChoices(view, dec.legalCardIds, this.selectedCardIds, groups ? 'band' : 'card', available)}
              <div class="sh-modal-actions">
                ${cancel}
                <button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-action="confirm-cards" ${canConfirm ? '' : 'disabled'}>${groups ? picked.length ? 'Form band' : 'No band' : dec.canCancel ? 'Sacrifice' : 'Confirm'}</button>
              </div>
            </div>
          </div>
        `;
      }

      case 'divide_effect':
      case 'assign_combat_damage': {
        const division = dec.kind === 'divide_effect';
        const source = division ? dec.sourceName :
          view.battlefield.find((p) => p.objectId === dec.attackerId)?.cardName ?? 'Attacker';
        const targets = division ? dec.suggested.map(a => a.targetId) :
          dec.hasTrample ? [...dec.blockerIds, dec.defenderSeat] : [...dec.blockerIds];
        const total = division ? dec.total : dec.totalDamage;
        const minimum = division ? dec.minEach : 0;
        let assigned = 0;
        for (const t of targets) assigned += this.damageAssignments.get(t) ?? 0;
        const remaining = total - assigned;

        return `
          <div class="sh-modal-backdrop">
            <div class="sh-modal stone-frame">
              <h2 class="sh-modal-title">${division ? escapeHtml(source) : 'Assign Combat Damage'}</h2>
              <p class="sh-modal-sub">${division ? 'Divide' : escapeHtml(source) + ' deals'} <strong>${total}</strong> ${division ? escapeHtml(dec.effect) : 'damage'}${minimum ? ' · at least ' + minimum + ' per target' : ''} (${remaining} remaining)</p>
              <div class="sh-damage-rows">
                ${targets
                  .map((tid) => {
                    const val = this.damageAssignments.get(tid) ?? 0;
                    const label = this.describeTargetLabel(tid, view);
                    return `
                    <div class="sh-damage-row stone-inset">
                      <span>${escapeHtml(label)}</span>
                      <div class="sh-stepper">
                        <button type="button" class="sh-bevel-btn sh-bevel-btn--xs" aria-label="Decrease for ${escapeHtml(label)}" data-dmg-target="${escapeHtml(tid)}" data-dmg-delta="-1" ${val <= minimum ? 'disabled' : ''}>-</button>
                        <strong>${val}</strong>
                        <button type="button" class="sh-bevel-btn sh-bevel-btn--xs" aria-label="Increase for ${escapeHtml(label)}" data-dmg-target="${escapeHtml(tid)}" data-dmg-delta="1" ${remaining <= 0 ? 'disabled' : ''}>+</button>
                      </div>
                    </div>
                  `;
                  })
                  .join('')}
              </div>
              <div class="sh-modal-actions">
                <button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-action="confirm-damage" ${remaining === 0 ? '' : 'disabled'}>${division ? 'Confirm split' : 'Confirm Damage'}</button>
              </div>
            </div>
          </div>
        `;
      }

      case 'choose_mana_payment':
        return `
          <div class="sh-modal-backdrop">
            <div class="sh-modal stone-frame">
              <h2 class="sh-modal-title">Pay Mana Cost</h2>
              <p class="sh-modal-sub">Remaining cost: ${renderManaCostHtml(dec.remainingCost, 'md') || escapeHtml(dec.remainingCost)}</p>
              <div class="sh-mana-pay-grid">
                ${(['W', 'U', 'B', 'R', 'G', 'C'] as const)
                  .filter((c) => dec.availablePool[c] > 0)
                  .map(
                    (c) => `
                  <div class="sh-mana-pay-row stone-inset">
                    <span>${createManaSymbolSvg(c, 'sm')} Pool: ${dec.availablePool[c]}</span>
                    <div class="sh-stepper">
                      <button type="button" class="sh-bevel-btn sh-bevel-btn--xs" data-pay-color="${c}" data-pay-delta="-1" ${this.selectedManaPayment[c] <= 0 ? 'disabled' : ''}>-</button>
                      <strong>${this.selectedManaPayment[c]}</strong>
                      <button type="button" class="sh-bevel-btn sh-bevel-btn--xs" data-pay-color="${c}" data-pay-delta="1" ${this.selectedManaPayment[c] >= dec.availablePool[c] ? 'disabled' : ''}>+</button>
                    </div>
                  </div>
                `,
                  )
                  .join('')}
              </div>
              <div class="sh-modal-actions">
                ${cancel}
                <button type="button" class="sh-bevel-btn" data-action="auto-pay-mana">Auto Pay</button>
                <button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-action="confirm-mana-pay">Pay Selected</button>
              </div>
            </div>
          </div>
        `;

      default:
        return '';
    }
  }

  private renderPauseMenuHtml(): string {
    return `
      <div class="sh-modal-backdrop" data-action="close-menu-backdrop">
        <div class="sh-modal sh-modal--narrow stone-frame" role="dialog" aria-modal="true" aria-labelledby="duel-menu-title">
          <h2 id="duel-menu-title" class="sh-modal-title">Duel Options</h2>
          <label class="sh-bevel-btn sh-game-speed">Game Speed
            <select data-duel-speed>
              ${Object.entries(DUEL_SPEEDS).map(([mode, { label }]) => `<option value="${mode}" ${mode === this.speedMode ? 'selected' : ''}>${label}</option>`).join('')}
            </select>
          </label>
          <p class="sh-modal-sub sh-pause-hint">Drag hand cards horizontally to sort (brief hold on touch), or up to play. Hold any card to zoom.</p>
          <p class="sh-modal-sub">Tap a phase icon to toggle a stop. Use ⇄ to edit either side’s stops. A diamond waits for a play. A gold question mark waits for attackers.</p>
          <div class="sh-pause-cardview-slot" data-pause-cardview-slot="true"></div>
          <div class="sh-pause-actions">
            <button type="button" class="sh-bevel-btn sh-bevel-btn--primary" data-action="resume-duel">Resume Duel</button>
            <button type="button" class="sh-bevel-btn${this.fullControl ? ' is-active' : ''}" data-action="toggle-fc">Hold Priority (Expert): ${this.fullControl ? 'ON' : 'OFF'}</button>
            ${phaseSettings(this.phaseStops)}
            <button type="button" class="sh-bevel-btn" data-action="restore-stops">Restore default pauses · Keep extra stops</button>
            <button type="button" class="sh-bevel-btn${this.battleLogOpen ? ' is-active' : ''}" data-action="toggle-log-from-menu">Duel Log</button>
            ${this.options.onPauseSave ? '<button type="button" class="sh-bevel-btn" data-action="pause-save">Save &amp; Suspend Duel</button>' : ''}
            ${
              this.concedeConfirmPending
                ? `<div class="sh-concede-confirm stone-inset">
                    <span>Concede this duel?</span>
                    <div class="sh-modal-actions">
                      <button type="button" class="sh-bevel-btn" data-action="cancel-concede">Cancel</button>
                      <button type="button" class="sh-bevel-btn sh-bevel-btn--danger" data-action="confirm-concede">Concede</button>
                    </div>
                  </div>`
                : `<button type="button" class="sh-bevel-btn sh-bevel-btn--danger" data-action="ask-concede">Concede Duel</button>`
            }
          </div>
        </div>
      </div>
    `;
  }

  private renderOutcomeModalHtml(
    outcome: DuelOutcome, view: ObservableDuelView,
    playerName: string, opponentName: string, playerPortrait: string, opponentPortrait: string,
  ): string {
    const loot = this.resolvedLoot;
    const banished = view.rules.arzakonBanishmentMode;
    const won = outcome.winner === 'player';
    const draw = outcome.winner === 'draw';
    const title = banished ? 'Arzakon Banished' : won ? 'Victory' : draw ? 'Duel Drawn' : 'Defeat';
    const result = banished || won ? 'victory' : draw ? 'draw' : 'defeat';
    const scene = duelScenes[result];
    const cause = describeOutcome(outcome.reason, opponentName);
    const portrait = (seat: SeatId, name: string, html: string) => `
      <div class="sh-final-mage${seat === outcome.winner ? ' is-winner' : ''}">
        <div class="sh-final-portrait">${html}</div>
        <strong>${escapeHtml(name)}</strong>
        <span>${outcome.finalLife[seat]} life</span>
      </div>`;
    const prizes: string[] = [];
    if (banished && loot) {
      const years = (outcome.opponentLifeLost ?? Math.max(0, this.opponentStartingLife - outcome.finalLife.opponent)) * 10;
      prizes.push(`Shandalar protected for ${loot.arzakonTotalYears ?? years} years (+${years} from this duel)`);
    }
    if (loot?.campaignLife) {
      const { before, after } = loot.campaignLife;
      prizes.push(`Campaign life fell from ${before} to ${after}.${after === 0 ? ' You were slain.' : ''}`);
    }
    if (loot?.goldDelta) prizes.push(`${loot.goldDelta > 0 ? '+' : ''}${loot.goldDelta} Gold`);
    if (loot?.amuletWon) prizes.push(`${createManaSymbolSvg(loot.amuletWon, 'sm')} ${colorFullName(loot.amuletWon)} Amulet`);
    const cardPrize = (name: string, label: string) => `
      <button type="button" class="sh-prize-card" data-inspect-card="${escapeHtml(name)}">
        <span class="sh-prize-face">${renderCardFacePlaceholderHtml({ cardName: name }, 'tile')}</span>
        <span><small>${label}</small>${escapeHtml(name)}</span>
      </button>`;
    const cards: string[] = [];
    for (const name of loot?.cardsWon ?? []) {
      const label = loot?.reclaimedCards?.includes(name) || loot?.nemesisReclaimed === name ? 'Reclaimed'
        : this.options.ante?.opponentCardName === name ? 'Ante won' : 'Card won';
      cards.push(cardPrize(name, label));
    }
    for (const name of loot?.cardsLost ?? []) cards.push(cardPrize(name, 'Ante lost'));
    if (draw && this.options.ante?.playerCardName && !banished) prizes.push('Both players keep their ante.');
    const action = this.settlementFailed ? 'retry-settlement' : 'complete-duel';
    const next = this.settlementFailed ? 'Retry Save' : !loot ? 'Recording result…'
      : loot.campaignLife?.after === 0 ? 'View Game Over' : this.options.continueLabel ?? 'Continue';
    return `
      <div class="sh-modal-backdrop sh-outcome-backdrop">
        <div class="sh-modal sh-outcome-frame is-${result}" role="dialog" aria-modal="true" aria-labelledby="sh-result">
          <div class="sh-finale" style="--scene:url('${scene}')">
            ${portrait('player', playerName, playerPortrait)}
            <div class="sh-verdict">
              <h2 id="sh-result">${title}</h2>
            </div>
            ${portrait('opponent', opponentName, opponentPortrait)}
          </div>
          <div class="sh-outcome-details">
            <p><span class="sh-turn-count">Turn ${outcome.turnsPlayed}</span> ${escapeHtml(cause)}</p>
            ${prizes.length ? `<div class="sh-prizes">${prizes.map(p => `<span>${p}</span>`).join('')}</div>` : ''}
            ${cards.length ? `<div class="sh-prize-cards">${cards.join('')}</div>` : ''}
            ${this.settlementFailed ? '<p role="alert">Could not save this result. Retry before leaving.</p>' : ''}
          </div>
          <button type="button" class="sh-bevel-btn sh-bevel-btn--primary sh-outcome-next" data-action="${action}"
            ${!loot && !this.settlementFailed ? 'disabled' : ''}>${escapeHtml(next)}</button>
        </div>
      </div>`;
  }

  // -------------------------------------------------------------------------
  // Event Binding for Rendered Controls
  // -------------------------------------------------------------------------

  private queryRendered<T extends Element = HTMLElement>(selector: string): T[] {
    return [
      ...Array.from(this.boardShell.querySelectorAll<T>(selector)),
      ...Array.from(this.modalHost.querySelectorAll<T>(selector)),
    ];
  }

  private getTopOpenModal(): HTMLElement | null {
    if (this.mobileZoomModal.visible) {
      return this.mobileZoomModal.element;
    }
    const modals = this.modalHost.querySelectorAll<HTMLElement>('.sh-modal-backdrop');
    if (modals.length === 0) return null;
    return modals[modals.length - 1];
  }

  private getModalFocusables(modalEl: HTMLElement): HTMLElement[] {
    const selector =
      'button:not([disabled]), summary, [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(modalEl.querySelectorAll<HTMLElement>(selector)).filter(
      (el) => !el.hidden && !el.closest('[hidden]') && el.offsetParent !== null && el.tabIndex >= 0,
    );
  }

  private isElementFocusVisibleInViewport(el: HTMLElement): boolean {
    if (!el.isConnected || el.hidden || el.closest('[hidden]') || el.offsetParent === null) {
      return false;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cx = (r.left + r.right) * 0.5;
    const cy = (r.top + r.bottom) * 0.5;
    if (cx < 4 || cx > window.innerWidth - 4 || cy < 4 || cy > window.innerHeight - 4) {
      return false;
    }
    const handRail = el.closest<HTMLElement>('.sh-hand-zone');
    if (handRail) {
      const rr = handRail.getBoundingClientRect();
      if (cx < rr.left + 4 || cx > rr.right - 4) {
        return false;
      }
    }
    return true;
  }

  private findNearestVisibleHandCard(preferredX?: number): HTMLElement | null {
    const handRail = this.boardShell.querySelector<HTMLElement>('.sh-hand-zone');
    if (!handRail) return null;
    const rr = handRail.getBoundingClientRect();
    if (rr.width <= 0 || rr.height <= 0) return null;
    const refX = preferredX ?? (rr.left + rr.right) * 0.5;
    let best: HTMLElement | null = null;
    let bestDist = Infinity;
    for (const card of handRail.querySelectorAll<HTMLElement>('.sh-hand-card')) {
      if (!this.isElementFocusVisibleInViewport(card)) continue;
      const cr = card.getBoundingClientRect();
      const dist = Math.abs((cr.left + cr.right) * 0.5 - refX);
      if (dist < bestDist) {
        bestDist = dist;
        best = card;
      }
    }
    return best;
  }

  private findVisibleInBoard(selector: string): HTMLElement | null {
    const matches = this.boardShell.querySelectorAll<HTMLElement>(selector);
    for (const el of matches) {
      if (this.isElementFocusVisibleInViewport(el)) {
        return el;
      }
    }
    return null;
  }

  private captureModalReturnFocus(trigger?: HTMLElement | null): void {
    if (this.hadActiveModal) return;
    if (!trigger && this.modalReturnFocusCaptured) return;
    const active = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    if (!active || !this.boardShell.contains(active)) return;
    this.modalReturnFocusCaptured = true;
    this.modalReturnFocusEl = active;
    if (active.dataset.openPile) {
      this.modalReturnFocusSelector = `[data-open-pile="${active.dataset.openPile}"]`;
    } else if (active.dataset.action) {
      this.modalReturnFocusSelector = `[data-action="${active.dataset.action}"]`;
    } else if (active.dataset.objectId) {
      this.modalReturnFocusSelector = `[data-object-id="${active.dataset.objectId}"]`;
    } else {
      this.modalReturnFocusSelector = null;
    }
  }

  private syncModalInertAndFocus(): void {
    if (this.destroyed) return;
    const topModal = this.getTopOpenModal();
    const hasModal = Boolean(topModal);
    this.spellPreview.setPaused(hasModal);

    if (hasModal && !this.hadActiveModal) {
      this.captureModalReturnFocus();
    }

    this.boardShell.inert = hasModal;
    this.modalHost.inert = this.mobileZoomModal.visible;

    if (topModal) {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!active || !topModal.contains(active)) {
        const choice = this.choiceFocus && topModal.querySelector<HTMLButtonElement>(
          `[data-choice-key="${CSS.escape(this.choiceFocus.key)}"]:enabled`,
        );
        const preferred = choice ??
          topModal.querySelector<HTMLElement>(
            '[data-action="confirm-x"], [data-close-zoom], [data-close-pile="btn"], [data-action="resume-duel"], [data-action="complete-duel"]:enabled, [data-action="retry-settlement"]',
          ) ?? this.getModalFocusables(topModal)[0];
        if (preferred) {
          preferred.focus({ preventScroll: true });
        } else {
          topModal.tabIndex = -1;
          topModal.focus({ preventScroll: true });
        }
      }
    } else if (this.hadActiveModal) {
      const saved =
        this.modalReturnFocusEl && this.isElementFocusVisibleInViewport(this.modalReturnFocusEl)
          ? this.modalReturnFocusEl
          : null;
      const savedWasHandCard = Boolean(
        this.modalReturnFocusEl?.classList.contains('sh-hand-card') ||
          this.modalReturnFocusEl?.closest('.sh-hand-zone'),
      );
      const savedRect =
        savedWasHandCard && this.modalReturnFocusEl?.isConnected
          ? this.modalReturnFocusEl.getBoundingClientRect()
          : null;
      const target =
        this.findVisibleInBoard('.sh-target-bar') ??
        saved ??
        (this.modalReturnFocusSelector ? this.findVisibleInBoard(this.modalReturnFocusSelector) : null) ??
        (savedWasHandCard
          ? this.findNearestVisibleHandCard(
              savedRect ? (savedRect.left + savedRect.right) * 0.5 : undefined,
            )
          : null) ??
        this.findVisibleInBoard('[data-action="primary"]:not(:disabled)') ??
        this.findVisibleInBoard('.sh-turn-step');
      this.modalReturnFocusEl = null;
      this.modalReturnFocusSelector = null;
      this.modalReturnFocusCaptured = false;
      if (target) {
        // Keep Space bound to the current decision after browsing.
        if (target instanceof HTMLButtonElement && (target.dataset.action === 'toggle-menu' || target.dataset.openPile)) {
          this.pointerButton = target;
        }
        target.focus({ preventScroll: true });
      }
    }

    this.hadActiveModal = hasModal;
  }

  private bindRenderedInteractions(): void {
    // Mount shared `src/cards` face hosts on all template cards (Mulligan, Ante, Stack, Pile, Revealed)
    this.disposeBoardPlaceholderFaces = bindCardFacePlaceholders(this.boardShell);
    this.disposeModalPlaceholderFaces = bindCardFacePlaceholders(this.modalHost, undefined, { lazyObserve: true });

    // Mount live Card View radio toggle inside Duel Pause Menu (Classic Full Card <-> Vector Frame)
    const speed = this.modalHost.querySelector<HTMLSelectElement>('[data-duel-speed]');
    speed?.addEventListener('change', () => {
      this.setSpeedMode(speed.value as DuelSpeedMode);
      this.modalHost.querySelector<HTMLSelectElement>('[data-duel-speed]')?.focus();
    });
    const settings = this.modalHost.querySelector<HTMLDetailsElement>('.sh-stop-settings');
    settings?.addEventListener('toggle', () => {
      if (settings.open) settings.scrollIntoView({ block: 'start' });
    });
    this.modalHost.querySelectorAll<HTMLSelectElement>('[data-stop-mode]').forEach(select => {
      select.addEventListener('change', () => {
        // Editing future pauses must not submit an already offered decision.
        const dec = this.decision;
        const key = select.dataset.stopMode!;
        const offered = this.view && key === stopKey(this.view) && !this.view.stack.length &&
          dec?.kind === 'priority' && dec.seat === 'player' && (this.fullControl || !this.shouldSmartAutoPass(dec));
        changeStopMode(key, select.value, this.phaseStops);
        if (offered && dec?.kind === 'priority' && this.shouldSmartAutoPass(dec)) this.keepCurrentPriority = true;
      });
    });
    const pauseToggleSlot = this.modalHost.querySelector<HTMLElement>('[data-pause-cardview-slot]');
    if (pauseToggleSlot) {
      this.pauseCardViewToggle = createCardViewToggleControl({
        idPrefix: 'duel-pause-cv',
        compact: true,
        onChange: (mode) => {
          if (mode === 'vector') {
            void cardArtLoader.ensureDisplayRulesLoaded();
          }
        },
      });
      pauseToggleSlot.replaceChildren(this.pauseCardViewToggle.element, createMusicControl(this.options.audio?.music));
    }

    // Portrait error fallback
    this.queryRendered<HTMLImageElement>('img[data-fallback-src]').forEach((img) => {
      img.addEventListener('error', () => {
        const fb = img.dataset.fallbackSrc;
        if (fb && img.src !== fb) img.src = fb;
      });
    });

    // Avatar target clicking
    this.boardShell.querySelectorAll<HTMLElement>('[data-seat-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seat = btn.dataset.seatTarget as SeatId;
        if (this.busy) return;
        if (this.decision?.kind === 'choose_targets') {
          this.handlePickTarget(seat);
        }
      });
    });

    // Picker buttons are replaced on every selection. Track the object and
    // action separately from the printed name, including when Inspect opens.
    this.modalHost.querySelectorAll<HTMLButtonElement>('[data-choice-key]').forEach(btn => {
      const key = btn.dataset.choiceKey!;
      btn.addEventListener('focus', () => {
        if (this.choiceFocus?.key !== key) this.choiceFocus = { key, pointer: this.pointerButton === btn };
      });
      btn.addEventListener('click', ev => {
        this.choiceFocus = { key, pointer: ev.detail > 0 };
      });
    });

    // Mobile target tray
    this.queryRendered<HTMLElement>('[data-pick-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.dataset.pickTarget;
        if (tid) this.handlePickTarget(tid);
      });
    });

    const track = this.boardShell.querySelector<HTMLElement>('.sh-phase-track');
    track?.addEventListener('scroll', () => this.syncPhaseArrows(track), { passive: true });
    this.boardShell.querySelectorAll<HTMLButtonElement>('[data-phase-scroll]').forEach(arrow => {
      arrow.addEventListener('click', () => {
        if (track) track.scrollLeft += Number(arrow.dataset.phaseScroll) * Math.max(50, track.clientWidth - 60);
      });
    });
    const switchSeat = this.boardShell.querySelector<HTMLButtonElement>('[data-stop-seat]');
    switchSeat?.addEventListener('click', ev => {
      if (!switchSeat.isConnected || !this.view) return;
      this.editingStopsFor = this.editingStopsFor ? null : this.view.activeSeat === 'player' ? 'opponent' : 'player';
      this.render();
      if (!ev.detail) this.boardShell.querySelector<HTMLElement>('[data-stop-seat]')?.focus();
    });
    const steps = [...this.boardShell.querySelectorAll<HTMLButtonElement>('[data-phase-stop]')];
    steps.forEach((btn, index) => {
      btn.addEventListener('focus', () => {
        for (const step of steps) step.tabIndex = step === btn ? 0 : -1;
      });
      btn.addEventListener('keydown', ev => {
        if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight' || ev.key === 'Home' || ev.key === 'End') {
          ev.preventDefault();
          const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? steps.length - 1
            : index + (ev.key === 'ArrowLeft' ? -1 : 1);
          steps[next]?.focus();
        }
      });
      btn.addEventListener('click', ev => {
        if (!btn.isConnected) return;
        const key = btn.dataset.phaseStop!;
        const current = this.view && stopKey(this.view) === key;
        const removingPause = current && (this.observing !== null || this.atPriorityStop());
        toggleStop(key, this.phaseStops);
        if (removingPause && this.observing) this.advanceObservation();
        this.render();
        if (!ev.detail) this.boardShell.querySelector<HTMLElement>(`[data-phase-stop="${key}"]`)?.focus();
        if (removingPause) this.scheduleNextAutomaticStep();
        else if (this.atPriorityStop()) this.clearAutoPass();
      });
    });

    // Pile inspectors
    this.boardShell.querySelectorAll<HTMLElement>('[data-open-pile]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.dataset.openPile ?? '';
        const [seat, zone] = raw.split(':') as [SeatId, ZonePanel['zone']];
        if (seat && zone) {
          this.captureModalReturnFocus(btn);
          this.clearAutoPass();
          this.pileModalState = { seat, zone };
          this.render();
        }
      });
    });

    this.queryRendered<HTMLElement>('[data-close-pile]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        if (el.dataset.closePile === 'backdrop' && ev.target !== el) return;
        this.pileModalState = null;
        this.render();
        this.scheduleNextAutomaticStep();
      });
    });

    // Inspect / hover-zoom chips (ante, stack, pile, rule card, mulligan)
    this.queryRendered<HTMLElement>('[data-inspect-card]').forEach((el) => {
      const name = el.dataset.inspectCard;
      if (!name) return;
      el.addEventListener('pointerenter', () => {
        const entry = cardArtLoader.getEntry(name);
        this.setLeftZoom({
          objectId: el.dataset.objectId,
          cardName: name,
          colors: entry?.colors,
          typeLine: entry?.typeLine,
          manaCost: entry?.manaCost,
          power: entry?.power ?? null,
          toughness: entry?.toughness ?? null,
        });
      });
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = el.dataset.objectId;
        if (id && this.decision?.kind === 'choose_targets' &&
            this.decision.requirements[this.targetRequirementIndex]?.legalTargetIds.includes(id)) {
          this.handlePickTarget(id);
          return;
        }
        const entry = cardArtLoader.getEntry(name);
        this.setLeftZoom({
          objectId: el.dataset.objectId,
          cardName: name,
          colors: entry?.colors,
          typeLine: entry?.typeLine,
          manaCost: entry?.manaCost,
          power: entry?.power ?? null,
          toughness: entry?.toughness ?? null,
        });
        if (window.innerWidth <= 600 || el.closest('.sh-modal, .sh-battle-log')) {
          this.mobileZoomModal.show({
            cardName: name,
            manaCost: entry?.manaCost,
            typeLine: entry?.typeLine,
            colors: entry?.colors,
          });
        }
      });
    });

    // Keep repeated taps from acting on a new decision in the same slot.
    // Re-rendering or rotating must not restart the waiting period.
    const armAt = (button: HTMLButtonElement, readyAt: () => number) => {
      const delay = readyAt() - performance.now();
      button.disabled = delay > 0;
      if (delay > 0) window.setTimeout(() => {
        if (button.isConnected) armAt(button, readyAt);
      }, Math.ceil(delay));
    };
    this.queryRendered<HTMLButtonElement>('.sh-attack-actions [data-action="primary"]')
      .forEach(btn => {
        // A disabled button gets pointerdown but no click. Wait for a quiet
        // interval after the last tap in the burst, including rejected taps.
        btn.addEventListener('pointerdown', ev => {
          if (ev.button === 0 && btn.disabled && this.selectedAttackerIds.size) {
            this.attackReadyAt = performance.now() + ATTACK_TAP_GAP_MS;
          }
        });
        armAt(btn, () => this.attackReadyAt);
      });
    const payment = this.modalHost.querySelector<HTMLButtonElement>('.sh-payment [data-yesno="yes"]');
    if (payment) armAt(payment, () => this.paymentReadyAt);

    // Never let the second tap of a double-tap spend the card.
    const spend = this.modalHost.querySelector<HTMLButtonElement>('[data-action="confirm-empty-target"]');
    if (spend) window.setTimeout(() => {
      if (spend.isConnected) spend.disabled = false;
    }, 550);

    // Named action buttons (both tabletop & modal host)
    this.queryRendered<HTMLElement>('[data-action]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        if (!el.isConnected) return;
        const act = el.dataset.action;
        if (ev.detail && (act === 'attack-all' || act === 'clear-attackers')) {
          this.attackReadyAt = performance.now() + ATTACK_TAP_GAP_MS;
        }
        if (act === 'close-menu-backdrop') {
          if (ev.target !== el) return;
          if (performance.now() - this.menuOpenedAt < 700 && this.menuAt(ev)) return;
        }
        ev.stopPropagation();
        if (act === 'toggle-menu' && !this.pauseMenuOpen) {
          this.captureModalReturnFocus(el);
        }
        this.handleNamedAction(act ?? '');
        if (!ev.detail && (act === 'attack-all' || act === 'clear-attackers')) {
          this.findVisibleInBoard('.sh-attack-actions button:first-child')?.focus();
        }
      });
    });

    // London Mulligan bottom-card picker
    this.queryRendered<HTMLElement>('[data-mulligan-bottom]').forEach((btn) => {
      btn.addEventListener('pointerenter', () => {
        const name = btn.dataset.cardName;
        if (!name) return;
        const entry = cardArtLoader.getEntry(name);
        this.setLeftZoom({
          objectId: btn.dataset.mulliganBottom,
          cardName: name,
          colors: entry?.colors,
          typeLine: entry?.typeLine,
          manaCost: entry?.manaCost,
          power: entry?.power ?? null,
          toughness: entry?.toughness ?? null,
        });
      });
      btn.addEventListener('click', () => {
        const dec = this.decision;
        if (!dec || dec.kind !== 'mulligan') return;
        const needBottom = Math.min(dec.mulliganCount, dec.hand.length);
        const id = btn.dataset.mulliganBottom;
        if (!id || needBottom <= 0) return;
        if (this.selectedMulliganBottomIds.has(id)) {
          this.selectedMulliganBottomIds.delete(id);
        } else if (this.selectedMulliganBottomIds.size < needBottom) {
          this.selectedMulliganBottomIds.add(id);
        } else if (needBottom === 1) {
          this.selectedMulliganBottomIds.clear();
          this.selectedMulliganBottomIds.add(id);
        }
        this.render();
      });
      btn.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        const name = btn.dataset.cardName;
        if (!name) return;
        const entry = cardArtLoader.getEntry(name);
        this.mobileZoomModal.show({
          cardName: name,
          manaCost: entry?.manaCost,
          typeLine: entry?.typeLine,
          colors: entry?.colors,
        });
      });
    });

    // Mulligan buttons
    this.queryRendered<HTMLElement>('[data-mulligan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dec = this.decision;
        const keep = btn.dataset.mulligan === 'keep';
        if (keep && dec?.kind === 'mulligan' && dec.mulliganCount > 0) {
          const needBottom = Math.min(dec.mulliganCount, dec.hand.length);
          if (this.selectedMulliganBottomIds.size !== needBottom) return;
          void this.submitChoice({
            kind: 'mulligan',
            keep: true,
            bottomCardIds: Array.from(this.selectedMulliganBottomIds),
          });
          return;
        }
        void this.submitChoice({ kind: 'mulligan', keep });
      });
    });

    this.queryRendered<HTMLElement>('[data-ability-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dec = this.displayedDecision;
        if (dec?.kind !== 'priority' || this.busy) return;
        const chosen = dec.legalActions.find((a) => a.actionId === btn.dataset.abilityAction);
        if (!chosen) return;
        this.abilityPopoverObjectId = null;
        this.activatePriorityAction(chosen);
      });
    });

    // Choose mode
    this.queryRendered<HTMLElement>('[data-mode-index]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dec = this.decision;
        if (!dec || dec.kind !== 'choose_mode') return;
        const idx = Number(btn.dataset.modeIndex);
        if (dec.minModes === 1 && dec.maxModes === 1) {
          void this.submitChoice({ kind: 'choose_mode', modeIndices: [idx] });
          return;
        }
        if (this.selectedModeIndices.has(idx)) this.selectedModeIndices.delete(idx);
        else if (this.selectedModeIndices.size < dec.maxModes) this.selectedModeIndices.add(idx);
        this.render();
      });
    });

    // Choose X stepper
    this.queryRendered<HTMLElement>('[data-x-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dec = this.decision;
        if (!dec || dec.kind !== 'choose_x_value') return;
        const delta = Number(btn.dataset.xDelta);
        for (let x = this.selectedXValue + delta; x >= dec.minX && x <= dec.maxX; x += delta) {
          if (dec.costByX && dec.costByX[x] === undefined) continue;
          this.selectedXValue = x;
          break;
        }
        this.render();
      });
    });

    // Choose color
    this.queryRendered<HTMLElement>('[data-pick-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const color = btn.dataset.pickColor as ManaColor;
        void this.submitChoice({ kind: 'choose_color', color });
      });
    });

    // Yes / No
    this.queryRendered<HTMLElement>('[data-yesno]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dec = this.decision;
        if (this.busy || !btn.isConnected || dec?.kind !== 'yes_no') return;
        const answer = btn.dataset.yesno === 'yes';
        if (answer && dec.sylvanPayment && !this.confirmingLifePayment &&
            this.view && dec.sylvanPayment.lifeCost >= this.view.self.life) {
          this.confirmingLifePayment = true;
          this.paymentReadyAt = performance.now() + 450;
          this.render();
          return;
        }
        void this.submitChoice({ kind: 'yes_no', answer });
      });
    });

    this.queryRendered<HTMLElement>('[data-pick-card]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dec = this.decision;
        if (this.busy || !btn.isConnected || dec?.kind !== 'choose_cards') return;
        const id = btn.dataset.pickCard!;
        if (this.selectedCardIds.has(id)) {
          this.selectedCardIds.delete(id);
        } else if (this.selectedCardIds.size < dec.maxCards) {
          this.selectedCardIds.add(id);
        } else if (dec.maxCards === 1) {
          this.selectedCardIds.clear();
          this.selectedCardIds.add(id);
        }
        this.render();
      });
    });

    // Combat damage assignment
    this.queryRendered<HTMLElement>('[data-dmg-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.dataset.dmgTarget as ObjectId | SeatId;
        const delta = Number(btn.dataset.dmgDelta);
        const cur = this.damageAssignments.get(tid) ?? 0;
        this.damageAssignments.set(tid, Math.max(0, cur + delta));
        this.render();
      });
    });

    // Mana payment stepper
    this.queryRendered<HTMLElement>('[data-pay-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = btn.dataset.payColor as ManaSymbol;
        const delta = Number(btn.dataset.payDelta);
        this.selectedManaPayment[c] = Math.max(0, this.selectedManaPayment[c] + delta);
        this.render();
      });
    });
  }

  private handleNamedAction(act: string): void {
    switch (act) {
      case 'retry':
        void this.retryDecision();
        break;
      case 'primary':
        this.handlePrimaryAction();
        break;
      case 'undo-mana':
        if (this.canUndoManaNow()) void this.submitChoice({ kind: 'undo_mana' });
        break;
      case 'review-empty-target':
        this.confirmingEmptyTarget = true;
        this.render();
        break;
      case 'back-to-targets':
        this.confirmingEmptyTarget = false;
        this.render();
        break;
      case 'confirm-empty-target':
        this.handlePrimaryAction(true);
        break;
      case 'prev-target':
        this.targetRequirementIndex = Math.max(0, this.targetRequirementIndex - 1);
        this.render();
        break;
      case 'cancel-cast':
        this.cancelPlay();
        break;
      case 'toggle-fc':
        this.fullControl = !this.fullControl;
        this.render();
        this.scheduleNextAutomaticStep();
        break;
      case 'skip-attack':
        if (this.confirmingSkipAttack) this.handlePrimaryAction();
        break;
      case 'back-to-attackers':
        this.confirmingSkipAttack = false;
        this.render();
        break;
      case 'clear-attackers':
        this.clearAttackers();
        break;
      case 'attack-all':
        if (this.decision?.kind === 'declare_attackers' && this.decision.legalAttackerIds.length) {
          if (this.selectedAttackerIds.size === this.decision.legalAttackerIds.length) {
            this.clearAttackers();
          } else {
            this.selectedAttackerIds = new Set(this.decision.legalAttackerIds);
            this.render();
          }
        }
        break;
      case 'deselect-blocker':
        this.activeBlockerForAssign = null;
        this.render();
        break;
      case 'clear-blocks':
        this.selectedBlockerPairs.clear();
        this.activeBlockerForAssign = null;
        this.render();
        break;
      case 'restore-stops':
        restoreDefaultStops(this.phaseStops);
        saveStops(this.phaseStops);
        this.editingStopsFor = null;
        this.render();
        this.showToast('Default stops restored. Other stops kept.', 'info');
        break;
      case 'toggle-log':
        this.battleLogOpen = !this.battleLogOpen;
        this.render();
        break;
      case 'toggle-log-from-menu':
        this.battleLogOpen = true;
        this.handleNamedAction('resume-duel');
        break;
      case 'toggle-stack-drawer':
        this.stackDrawerExpanded = !this.stackDrawerExpanded;
        this.render();
        break;
      case 'scroll-hand-left': {
        const handEl = this.boardShell.querySelector<HTMLElement>('[data-zone="player-hand"]');
        if (handEl) {
          handEl.scrollBy({ left: -Math.max(160, Math.round(handEl.clientWidth * 0.65)), behavior: 'smooth' });
        }
        break;
      }
      case 'scroll-hand-right': {
        const handEl = this.boardShell.querySelector<HTMLElement>('[data-zone="player-hand"]');
        if (handEl) {
          handEl.scrollBy({ left: Math.max(160, Math.round(handEl.clientWidth * 0.65)), behavior: 'smooth' });
        }
        break;
      }
      case 'open-zoom': {
        this.ensureDefaultZoomCard();
        const z = this.activeZoom;
        if (z) {
          const livePerm =
            z.objectId && this.view
              ? this.view.battlefield.find((p) => p.objectId === z.objectId)
              : null;
          if (livePerm) {
            this.mobileZoomModal.show(livePerm);
          } else {
            this.mobileZoomModal.show({
              cardName: z.cardName,
              manaCost: z.manaCost,
              typeLine: z.typeLine,
              colors: z.colors,
            });
          }
        }
        break;
      }
      case 'toggle-menu':
        if (this.needsRetry) { this.renderErrorState('The duel was interrupted.'); return; }
        this.pauseMenuOpen = !this.pauseMenuOpen;
        if (this.pauseMenuOpen) this.menuOpenedAt = performance.now();
        this.concedeConfirmPending = false;
        this.render();
        if (!this.pauseMenuOpen) this.scheduleNextAutomaticStep();
        break;
      case 'resume-duel':
      case 'close-menu-backdrop':
        this.pauseMenuOpen = false;
        this.concedeConfirmPending = false;
        if (this.observing && this.view && !this.phaseStops.has(stopKey(this.view))) this.advanceObservation();
        this.render();
        this.scheduleNextAutomaticStep();
        break;
      case 'pause-save':
        void this.handlePauseSave();
        break;
      case 'ask-concede':
        this.concedeConfirmPending = true;
        this.render();
        break;
      case 'cancel-concede':
        this.concedeConfirmPending = false;
        this.render();
        break;
      case 'confirm-concede': {
        this.pauseMenuOpen = false;
        this.concedeConfirmPending = false;
        if (!this.view || this.duelSettled || this.view.outcome) return;
        const outcome: DuelOutcome = {
          winner: 'opponent',
          reason: 'Player conceded the duel.',
          finalLife: {
            player: this.view?.self.life ?? 0,
            opponent: this.view?.opponent.life ?? 20,
          },
          turnsPlayed: this.view?.turnNumber ?? 1,
        };
        this.view = { ...this.view, outcome };
        this.decision = null;
        void this.handleOutcomeReached(outcome);
        break;
      }
      case 'confirm-modes':
        void this.submitChoice({
          kind: 'choose_mode',
          modeIndices: Array.from(this.selectedModeIndices),
        });
        break;
      case 'confirm-x':
        void this.submitChoice({ kind: 'choose_x_value', x: this.selectedXValue });
        break;
      case 'confirm-cards':
        void this.submitChoice({
          kind: 'choose_cards',
          cardIds: Array.from(this.selectedCardIds),
        });
        break;
      case 'confirm-damage': {
        const division = this.decision?.kind === 'divide_effect';
        const assignments: DamageAssignment[] = Array.from(this.damageAssignments.entries())
          .filter(([, amt]) => division || amt > 0)
          .map(([targetId, amount]) => ({ targetId, amount }));
        void this.submitChoice({ kind: division ? 'divide_effect' : 'assign_combat_damage', assignments });
        break;
      }
      case 'confirm-mana-pay':
        void this.submitChoice({
          kind: 'choose_mana_payment',
          payment: { ...this.selectedManaPayment },
        });
        break;
      case 'auto-pay-mana':
        if (this.decision?.kind === 'choose_mana_payment') {
          void this.submitChoice({
            kind: 'choose_mana_payment',
            payment: computeAutoManaPayment(
              this.decision.remainingCost,
              this.decision.availablePool,
            ),
          });
        }
        break;
      case 'retry-settlement':
        if (this.settlementFailed && this.settledOutcome) void this.handleOutcomeReached(this.settledOutcome);
        break;
      case 'complete-duel':
        if (!this.settledOutcome || !this.resolvedLoot || this.completionFired || this.destroyed) return;
        this.completionFired = true;
        this.options.onComplete?.(this.settledOutcome);
        break;
      default:
        break;
    }
  }

  private async handlePauseSave(): Promise<void> {
    if (!this.port || this.duelSettled || this.view?.outcome || this.needsRetry) return;
    try {
      const snap = await Promise.resolve(this.port.serialize());
      if (this.destroyed || this.duelSettled || this.view?.outcome) return;
      if (this.options.onPauseSave) {
        await Promise.resolve(this.options.onPauseSave(snap, this.battleLog.slice(-45)));
      } else {
        await this.options.onSaveSnapshot?.(snap, this.battleLog.slice(-45));
        this.showToast('Duel state saved.', 'info');
        this.pauseMenuOpen = false;
        this.render();
      }
    } catch {
      this.showToast('Could not save duel snapshot.', 'warn');
    }
  }

  // -------------------------------------------------------------------------
  // Crisp SVG Combat / Stack / Target Arrows (Never covering Left Column or Portraits!)
  // -------------------------------------------------------------------------

  private renderSvgLines(): void {
    if (!this.view || this.destroyed) return;
    if (this.needsRetry || this.view.outcome || this.pauseMenuOpen || this.pileModalState || this.spellPreview.active) {
      this.svgOverlay.innerHTML = '';
      return;
    }
    const frame = frameBattlefield(this.root);
    const w = Math.max(1, Math.round(frame.rootRect.width));
    const h = Math.max(1, Math.round(frame.rootRect.height));
    this.svgOverlay.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const tabletopEl = this.boardShell.querySelector<HTMLElement>('.sh-tabletop');
    const feltRect = tabletopEl?.getBoundingClientRect();
    const feltLeft = feltRect ? feltRect.left - frame.rootRect.left : 0;
    const arena = this.boardShell.querySelector('.sh-felt-arena')?.getBoundingClientRect();
    const feltTop = arena ? arena.top - frame.rootRect.top : 0;
    const feltBottom = arena ? arena.bottom - frame.rootRect.top : h;
    const feltCx = feltRect ? feltLeft + feltRect.width * 0.5 : w * 0.5;

    const paths: string[] = [
      `<defs>
        <marker id="sh-arrow-atk" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 1 L10 5 L0 9 Z" fill="#e04632"/>
        </marker>
        <marker id="sh-arrow-blk" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 1 L10 5 L0 9 Z" fill="#52b8f5"/>
        </marker>
        <marker id="sh-arrow-tgt" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 1 L10 5 L0 9 Z" fill="#e8c266"/>
        </marker>
      </defs>`,
    ];

    const resolveRect = (id: ObjectId | SeatId): LocalRect | null => {
      if (id === 'player') return frame.playerAvatar;
      if (id === 'opponent') return frame.opponentAvatar;
      return frame.byObjectId.get(id) ?? null;
    };

    // Aim seat arrows cleanly onto the tabletop edge (top/bottom of felt or right edge of left column)
    // so arrows NEVER slice across the left stone column, portraits, or life digits!
    const resolveTargetPoint = (id: ObjectId | SeatId): { x: number; y: number } | null => {
      const r = resolveRect(id);
      if (id === 'opponent') {
        if (window.innerWidth > 600 && r) {
          return { x: Math.max(feltLeft + 8, r.x + r.width + 6), y: r.cy };
        }
        return { x: feltCx, y: feltTop + 5 };
      }
      if (id === 'player') {
        if (window.innerWidth > 600 && r) {
          return { x: Math.max(feltLeft + 8, r.x + r.width + 6), y: r.cy };
        }
        return { x: feltCx, y: feltBottom - 5 };
      }
      return r ? { x: r.cx, y: r.cy } : null;
    };

    const topClearance = new Map<ObjectId, number>();
    for (const card of this.view.battlefield) {
      if (!card.attachedToId) continue;
      const host = resolveRect(card.attachedToId);
      const edge = resolveRect(card.objectId);
      if (host && edge) topClearance.set(card.attachedToId, host.y - edge.y + 3);
    }

    const edgePoint = (
      from: LocalRect,
      toX: number,
      toY: number,
      preferSide?: 'left' | 'top' | 'bottom',
      topClearance = 2,
    ): { x: number; y: number } => {
      if (preferSide === 'left') return { x: from.x - 3, y: from.cy };
      if (preferSide === 'top') return { x: from.cx, y: from.y - topClearance };
      if (preferSide === 'bottom') return { x: from.cx, y: from.y + from.height + 20 };
      const dy = toY - from.cy;
      const dx = toX - from.cx;
      if (Math.abs(dy) >= Math.abs(dx) * 0.65) {
        return { x: from.cx, y: dy > 0 ? from.y + from.height + 2 : from.y - topClearance };
      }
      return { x: dx > 0 ? from.x + from.width + 2 : from.x - 3, y: from.cy };
    };

    const pushCurve = (
      ax: number,
      ay: number,
      bx: number,
      by: number,
      cls: string,
      marker: string,
      bend = 0.14,
    ): void => {
      const dx = bx - ax;
      const dy = by - ay;
      const cx = (ax + bx) * 0.5 - dy * bend;
      const cy = (ay + by) * 0.5 + dx * bend;
      paths.push(
        `<path class="sh-svg-line ${cls}" d="M ${ax.toFixed(1)} ${ay.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}" marker-end="url(#${marker})"/>`,
      );
    };

    const blocked = new Set(this.selectedBlockerPairs.values());
    const divider = this.boardShell.querySelector('.sh-felt-divider')?.getBoundingClientRect();
    const midline = divider ? divider.top - frame.rootRect.top : h / 2;

    for (const p of this.view.battlefield) {
      const tentative = this.selectedAttackerIds.has(p.objectId);
      const from = resolveRect(p.objectId);
      if (from && (p.attackingSeat || tentative) && !blocked.has(p.objectId) && !p.blockedByIds?.length) {
        const down = p.attackingSeat === 'player';
        const startY = down ? from.y + from.height + 19 : from.y - (topClearance.get(p.objectId) ?? 3);
        const endY = down ? Math.max(midline, startY + 9) : Math.min(midline, startY - 9);
        pushCurve(from.cx, startY, from.cx, endY, tentative ? 'is-attack is-tentative' : 'is-attack', 'sh-arrow-atk', 0);
      }
      if (p.blockingIds) {
        const topPad = topClearance.get(p.objectId) ?? 2;
        for (const atkId of p.blockingIds) {
          const to = resolveRect(atkId);
          if (from && to) {
            const above = from.cy < to.cy;
            const start = edgePoint(from, to.cx, to.cy, above ? 'bottom' : 'top', topPad);
            const end = edgePoint(to, from.cx, from.cy, above ? 'top' : 'bottom', topClearance.get(atkId));
            pushCurve(start.x, start.y, end.x, end.y, 'is-block', 'sh-arrow-blk', -0.14);
          }
        }
      }
    }

    if (this.decision?.kind === 'declare_blockers') {
      for (const [blkId, atkId] of this.selectedBlockerPairs.entries()) {
        const from = resolveRect(blkId);
        const to = resolveRect(atkId);
        if (from && to) {
          const topPad = topClearance.get(blkId) ?? 2;
          const start = edgePoint(from, to.cx, to.cy, 'top', topPad);
          const end = edgePoint(to, from.cx, from.cy, 'bottom');
          pushCurve(start.x, start.y, end.x, end.y, 'is-block is-tentative', 'sh-arrow-blk', -0.14);
        }
      }
    }

    const onStack = new Set(this.view.stack.map(item => item.objectId));
    for (const item of this.view.stack) {
      const from = resolveRect(item.objectId) ?? frame.stackOrigin;
      if (!from) continue;
      for (const tid of item.targets) {
        if (onStack.has(tid)) continue;
        const to = resolveTargetPoint(tid);
        if (to) {
          const start = edgePoint(from, to.x, to.y, 'left');
          pushCurve(start.x, start.y, to.x, to.y, 'is-stack-ribbon', 'sh-arrow-tgt', 0.12);
        }
      }
    }

    if (this.decision?.kind === 'choose_targets' && this.decision.seat === 'player') {
      const from = resolveRect(this.decision.sourceId) ?? frame.playerAvatar;
      if (from) {
        for (const group of this.selectedTargetsByReq) {
          for (const tid of group) {
            if (onStack.has(tid)) continue;
            const to = resolveTargetPoint(tid);
            if (to) {
              const start = edgePoint(from, to.x, to.y);
              pushCurve(start.x, start.y, to.x, to.y, 'is-target-line', 'sh-arrow-tgt', 0.12);
            }
          }
        }
      }
    }

    this.svgOverlay.innerHTML = paths.join('');
  }

  // -------------------------------------------------------------------------
  // Tactile Gesture Handlers (Hand Reorder, Drag-to-Play/Target/Attack/Block)
  // -------------------------------------------------------------------------

  private classifyCardDrag(objectId: ObjectId, upward: boolean): CardDragIntent | null {
    const dec = this.displayedDecision;
    const view = this.view;
    if (!dec || !view || dec.seat !== 'player') return null;

    if (dec.kind === 'declare_attackers') {
      if (upward && dec.legalAttackerIds.includes(objectId)) {
        return { kind: 'attack', objectId };
      }
      return null;
    }

    if (dec.kind === 'declare_blockers') {
      const canBlockAny = Object.values(dec.legalBlockersByAttacker).some((blks) =>
        blks.includes(objectId),
      );
      if (canBlockAny) {
        return { kind: 'block', objectId };
      }
      return null;
    }

    if (dec.kind === 'priority') {
      const handCard = view.self.hand.find((c) => c.objectId === objectId);
      if (handCard && upward) {
        const playLand = dec.legalActions.find(
          (a) => a.sourceId === objectId && a.kind === 'play_land',
        );
        if (playLand) {
          return { kind: 'play', objectId, cardName: handCard.cardName };
        }
        const castSpell = dec.legalActions.find(
          (a) => a.sourceId === objectId && a.kind === 'cast_spell',
        );
        if (castSpell) {
          const needsTarget = this.cardLikelyTargets(handCard.cardName, handCard.typeLine);
          return {
            kind: needsTarget ? 'target' : 'play',
            objectId,
            cardName: handCard.cardName,
          };
        }
      }

      // Battlefield permanent with a targeted non-mana activated ability
      const perm = view.battlefield.find((p) => p.objectId === objectId);
      if (perm) {
        const ab = dec.legalActions.find(
          (a) =>
            a.sourceId === objectId &&
            !a.isManaAbility &&
            (a.kind === 'activate_ability' || a.kind === 'special_action'),
        );
        if (ab && this.cardLikelyTargets(perm.cardName, perm.typeLine)) {
          return { kind: 'target', objectId, cardName: perm.cardName };
        }
      }
    }

    return null;
  }

  private cardLikelyTargets(cardName: string, typeLine: string): boolean {
    const tl = typeLine.toLowerCase();
    if (tl.includes('aura') || tl.includes('enchant creature') || tl.includes('enchant land')) {
      return true;
    }
    const oracle = (cardArtLoader.getOracleText(cardName) ?? '').toLowerCase();
    return /\btarget\b/.test(oracle) || /^enchant\b/m.test(oracle);
  }

  private isValidDragDropTarget(
    intent: CardDragIntent,
    targetId: ObjectId | SeatId,
  ): boolean {
    const dec = this.displayedDecision;
    if (!dec || dec.seat !== 'player') return false;

    if (intent.kind === 'block' && dec.kind === 'declare_blockers') {
      return Boolean(dec.legalBlockersByAttacker[targetId]?.includes(intent.objectId));
    }
    if (intent.kind === 'attack' && dec.kind === 'declare_attackers') {
      return targetId === 'opponent';
    }
    if (intent.kind === 'target') {
      // Allow locking onto any opponent/player portrait, battlefield permanent, or stack item
      return targetId !== intent.objectId;
    }
    return false;
  }

  private handleArrangeHand(draggedId: ObjectId, release: HandLiftRelease): void {
    const moved = this.handOrder.move(draggedId, release.anchorId);
    if (!moved) return;
    this.render();
    const settledEl = this.boardShell.querySelector<HTMLElement>(
      `.sh-hand-card[data-object-id="${draggedId}"]`,
    );
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    settleCardIntoHand(release.box, settledEl, reduced);
  }

  private handleDropPlayOnTable(objectId: ObjectId): void {
    const dec = this.displayedDecision;
    if (!dec || dec.kind !== 'priority' || dec.seat !== 'player') return;
    const action = dec.legalActions.find(
      (a) => a.sourceId === objectId && (a.kind === 'play_land' || a.kind === 'cast_spell'),
    );
    if (action) {
      this.activatePriorityAction(action);
    }
  }

  private handleDropTargetGesture(
    intent: CardDragIntent,
    targetId: ObjectId | SeatId | null,
    aboveHand: boolean,
  ): void {
    const dec = this.displayedDecision;
    if (!dec || dec.seat !== 'player') return;

    if (intent.kind === 'attack' && dec.kind === 'declare_attackers') {
      if (dec.legalAttackerIds.includes(intent.objectId)) {
        this.toggleAttacker(intent.objectId);
      }
      return;
    }

    if (intent.kind === 'block' && dec.kind === 'declare_blockers') {
      if (targetId && dec.legalBlockersByAttacker[targetId]?.includes(intent.objectId)) {
        this.selectedBlockerPairs.set(intent.objectId, targetId);
        this.activeBlockerForAssign = null;
        this.playSfx('swordClash');
        this.render();
      } else {
        const attacker = this.view?.battlefield.find((p) => p.objectId === targetId && p.attackingSeat);
        if (attacker) this.explainInvalidBlock(attacker, intent.objectId);
      }
      return;
    }

    if (intent.kind === 'target' && dec.kind === 'priority') {
      if (!targetId && !aboveHand) return;
      const action = dec.legalActions.find(
        (a) =>
          a.sourceId === intent.objectId &&
          !a.isManaAbility && (a.kind === 'cast_spell' || a.kind === 'activate_ability' || a.kind === 'special_action'),
      );
      if (!action || this.busy) return;
      this.pendingDragTargetId = targetId;
      this.activatePriorityAction(action);
    }
  }

  private inspectObjectInModal(objectId: ObjectId): void {
    if (!this.view) return;
    const triggerEl = this.findVisibleInBoard(`[data-object-id="${objectId}"]`);
    if (triggerEl) {
      this.captureModalReturnFocus(triggerEl);
    }
    const handCard = this.view.self.hand.find((c) => c.objectId === objectId);
    if (handCard) {
      this.mobileZoomModal.show(handCard);
      return;
    }
    const perm = this.view.battlefield.find((p) => p.objectId === objectId);
    if (perm) {
      this.mobileZoomModal.show(perm);
      return;
    }
    const spell = this.view.stack.find((item) => item.objectId === objectId);
    if (spell) this.mobileZoomModal.show({ cardName: spell.cardName });
  }

  // -------------------------------------------------------------------------
  // Global Keyboard Hotkeys & ResizeObserver
  // -------------------------------------------------------------------------

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (this.destroyed || !this.view) return;
    if (ev.key === 'Tab' || ev.key.startsWith('Arrow')) this.pointerButton = null;
    if (ev.target instanceof HTMLSelectElement && ev.key !== 'Tab' && ev.key !== 'Escape') return;
    if ((ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement ||
        (ev.target instanceof HTMLElement && ev.target.isContentEditable)) &&
        ev.key !== 'Escape' && ev.key !== 'Tab') return;

    const topModal = this.getTopOpenModal();

    if (topModal && this.choiceFocus?.pointer && ev.target instanceof HTMLButtonElement &&
        ev.target.dataset.choiceKey === this.choiceFocus.key && ev.key === ' ') {
      ev.preventDefault();
      return;
    }

    if (ev.key === 'Tab' && topModal) {
      if (this.choiceFocus && ev.target instanceof HTMLButtonElement &&
          ev.target.dataset.choiceKey === this.choiceFocus.key) this.choiceFocus = null;
      ev.preventDefault();
      const focusables = this.getModalFocusables(topModal);
      if (focusables.length === 0) {
        topModal.tabIndex = -1;
        topModal.focus({ preventScroll: true });
        return;
      }
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const idx = active ? focusables.indexOf(active) : -1;
      const next = ev.shiftKey
        ? focusables[idx <= 0 ? focusables.length - 1 : idx - 1]
        : focusables[idx < 0 || idx >= focusables.length - 1 ? 0 : idx + 1];
      next.focus();
      return;
    }

    if (ev.repeat && ['Escape', ' ', 'Enter', 'A', 'a', 'B', 'b', 'Z', 'z'].includes(ev.key)) {
      ev.preventDefault();
      return;
    }

    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (this.mobileZoomModal.visible) {
        this.mobileZoomModal.hide();
        return;
      }
      if (this.pileModalState) {
        this.pileModalState = null;
        this.render();
        this.scheduleNextAutomaticStep();
        return;
      }
      if (this.pauseMenuOpen) {
        this.handleNamedAction('resume-duel');
        return;
      }
      if ((this.stackDrawerExpanded && window.innerWidth <= 600) || this.battleLogOpen) {
        this.stackDrawerExpanded = false;
        this.battleLogOpen = false;
        this.render();
        return;
      }
      if (this.confirmingEmptyTarget && !this.canCancelPlay) {
        this.handleNamedAction('back-to-targets');
        return;
      }
      if (this.canCancelPlay || this.abilityPopoverObjectId) {
        this.cancelPlay();
        return;
      }
      if (this.confirmingSkipAttack) {
        this.handleNamedAction('back-to-attackers');
        return;
      }
      if (this.confirmingLifePayment) {
        this.confirmingLifePayment = false;
        this.paymentReadyAt = performance.now() + 450;
        this.render();
        return;
      }
      if (!topModal && this.decision?.kind === 'declare_attackers' && this.selectedAttackerIds.size) {
        this.clearAttackers();
        return;
      }
      if (this.activeBlockerForAssign || this.selectedBlockerPairs.size) {
        this.activeBlockerForAssign = null;
        this.selectedBlockerPairs.clear();
        this.render();
        return;
      }
      if (this.view.outcome) return;
      this.captureModalReturnFocus();
      this.handleNamedAction('toggle-menu');
      return;
    }

    if (
      topModal ||
      this.mobileZoomModal.visible ||
      this.pileModalState !== null ||
      this.pauseMenuOpen ||
      this.view.outcome
    ) {
      return;
    }

    if (ev.key === 'Control' && !ev.repeat) {
      this.handleNamedAction('toggle-fc');
      return;
    }

    if (ev.defaultPrevented) return;
    if (ev.code === 'Space' || (ev.key === 'Enter' && ev.target instanceof HTMLButtonElement &&
        ev.target.dataset.action === 'primary')) {
      // Chromium can switch a clicked card to :focus-visible on this very keydown.
      if (ev.target instanceof HTMLButtonElement && ev.target !== this.pointerButton &&
          ev.target.dataset.action !== 'primary') return;
      ev.preventDefault();
      this.handlePrimaryAction();
      return;
    }

    if ((ev.key === 'a' || ev.key === 'A') && this.decision?.kind === 'declare_attackers') {
      ev.preventDefault();
      this.handleNamedAction('attack-all');
      return;
    }

    if ((ev.key === 'b' || ev.key === 'B') && this.decision?.kind === 'declare_blockers') {
      ev.preventDefault();
      this.handlePrimaryAction();
      return;
    }

    if ((ev.key === 'z' || ev.key === 'Z') && this.canUndoManaNow()) {
      ev.preventDefault();
      void this.submitChoice({ kind: 'undo_mana' });
    }
  };

  private menuAt(ev: MouseEvent): HTMLElement | null {
    const menu = this.findVisibleInBoard('[data-action="toggle-menu"]');
    const box = menu?.getBoundingClientRect();
    return box && ev.clientX >= box.left && ev.clientX <= box.right &&
      ev.clientY >= box.top && ev.clientY <= box.bottom ? menu : null;
  }

  private bindGlobalEvents(): void {
    // The board (including Menu) can be replaced between down and up after Keep.
    this.root.addEventListener('pointerdown', ev => {
      this.pointerButton = ev.target instanceof Element ? ev.target.closest('button') : null;
      if (!ev.isPrimary || ev.button !== 0 || this.pauseMenuOpen) return;
      if (!this.keepState && !(ev.target instanceof Element && ev.target.closest('[data-action="toggle-menu"]'))) return;
      if (this.menuAt(ev)) this.root.setPointerCapture(ev.pointerId);
    }, true);
    this.root.addEventListener('pointerup', ev => {
      if (!this.root.hasPointerCapture(ev.pointerId) || this.pauseMenuOpen) return;
      const menu = this.menuAt(ev);
      const modal = this.getTopOpenModal();
      if (!menu || (modal && !this.keepState)) return;
      this.captureModalReturnFocus(menu);
      if (modal) {
        this.keepState = 'menu';
        return;
      }
      this.handleNamedAction('toggle-menu');
    });
    window.addEventListener('keydown', this.onKeyDown);
    document.fonts.addEventListener('loadingdone', this.refitPhaseTrack);

    this.resizeObserver = new ResizeObserver(() => {
      if (!this.destroyed) {
        this.layoutPhaseTrack(null);
        this.updateBoardScrollCues();
        this.spellPreview.revealTargets();
        this.renderSvgLines();
        this.updateHandScrollCue();
      }
    });
    this.resizeObserver.observe(this.root);
  }

  private canUndoManaNow(): boolean {
    const dec = this.displayedDecision;
    return dec?.kind === 'priority' && dec.seat === 'player' && dec.canUndoMana;
  }

  private describeShortTargetName(tid: ObjectId | SeatId, view: ObservableDuelView): string {
    if (tid === 'player') return this.options.playerMeta?.name ?? 'You';
    if (tid === 'opponent') return this.options.opponentMeta?.name ?? 'Opponent';
    const perm = view.battlefield.find((p) => p.objectId === tid);
    if (perm) return perm.cardName;
    const stackItem = view.stack.find((s) => s.objectId === tid);
    if (stackItem) return this.stackLabel(stackItem, view);
    return this.describeTargetLabel(tid, view);
  }

  private describeTargetLabel(tid: ObjectId | SeatId, view: ObservableDuelView): string {
    if (tid === 'player') {
      return `${this.options.playerMeta?.name ?? 'You'} (${view.self.life} Life)`;
    }
    if (tid === 'opponent') {
      return `${this.options.opponentMeta?.name ?? 'Opponent'} (${view.opponent.life} Life)`;
    }
    const perm = view.battlefield.find((p) => p.objectId === tid);
    if (perm) {
      const side = perm.controller === 'player' ? 'Your' : "Foe's";
      const pt =
        perm.power !== null && perm.toughness !== null ? ` ${perm.power}/${perm.toughness}` : '';
      return `${side} ${perm.cardName}${pt}`;
    }
    const stackItem = view.stack.find((s) => s.objectId === tid);
    if (stackItem) return this.stackLabel(stackItem, view);
    for (const seat of [view.self, view.opponent]) {
      for (const zone of ['graveyard', 'exile'] as const) {
        const card = seat[zone].find((c) => c.objectId === tid);
        if (card) return `${card.cardName} · ${seat === view.self ? 'your' : "foe’s"} ${zone}`;
      }
    }
    const formerName = this.stackTargetNames.get(tid);
    return view.self.hand.find((c) => c.objectId === tid)?.cardName ??
      (formerName ? `${formerName} (gone)` : 'Target left play');
  }

  private showToast(text: string, tone: 'info' | 'warn'): void {
    if (this.duelSettled || this.view?.outcome) return;
    this.root.querySelector('.sh-duel-toast')?.remove();
    const toast = document.createElement('div');
    toast.setAttribute('role', 'status');
    toast.className = `sh-duel-toast stone-frame is-${tone}`;
    toast.textContent = text;
    this.root.appendChild(toast);
    window.setTimeout(() => toast.remove(), 2400);
  }

  destroy(): void {
    this.destroyed = true;
    this.abortSignal.aborted = true;
    this.clearScheduledTimers();
    this.unsubscribeCardView?.();
    this.unsubscribeCardView = null;
    this.disposeRenderedFaces();
    this.gestures.destroy();
    window.removeEventListener('keydown', this.onKeyDown);
    document.fonts.removeEventListener('loadingdone', this.refitPhaseTrack);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.spellPreview.clear();
    this.vfx.destroy();
    this.mobileZoomModal.destroy();
    this.root.remove();
  }
}

// ---------------------------------------------------------------------------
// Pure Helpers
// ---------------------------------------------------------------------------

function describeOutcome(reason: string, opponent: string): string {
  switch (reason) {
    case 'Player reduced to 0 life': return 'Your life fell to zero.';
    case 'Opponent reduced to 0 life': return `${opponent} fell to zero life.`;
    case 'Player received ten poison counters': return 'You received ten poison counters.';
    case 'Opponent received ten poison counters': return `${opponent} received ten poison counters.`;
    case 'Player conceded the duel.': return 'You conceded the duel.';
    case 'Simultaneous game loss': return 'Both players lost at the same time.';
    case 'Player decked out': return 'You drew from an empty library.';
    case 'Opponent decked out': return `${opponent} drew from an empty library.`;
    default: return reason;
  }
}

function canSubmitTargets(req: TargetRequirement, count: number): boolean {
  return count >= req.minTargets && count <= req.maxTargets && (!req.paymentByCount || !!req.paymentByCount[count]);
}

function formatStepName(phase: ObservableDuelView['phase'], step: StepId): string {
  switch (step) {
    case 'untap':
      return 'Untap';
    case 'upkeep':
      return 'Upkeep';
    case 'draw':
      return 'Draw';
    case 'main':
      return phase === 'postcombat_main' ? 'Main 2' : 'Main 1';
    case 'beginning_of_combat':
      return 'Begin Combat';
    case 'declare_attackers':
      return 'Attack';
    case 'declare_blockers':
      return 'Block';
    case 'first_strike_damage':
      return 'First Strike';
    case 'combat_damage':
      return 'Damage';
    case 'end_of_combat':
      return 'End Combat';
    case 'end':
      return 'End Step';
    case 'cleanup':
      return 'Cleanup';
  }
}

function renderManaPoolHtml(pool: ManaPool, manaBurn: boolean): string {
  const entries = (['W', 'U', 'B', 'R', 'G', 'C'] as const).filter((k) => pool[k] > 0);
  if (entries.length === 0) return '';
  return `<div class="sh-mana-pool${manaBurn ? ' is-burn-risk' : ''}" title="${manaBurn ? 'Floating mana — Mana Burn active' : 'Mana Pool'}">
    ${entries
      .map(
        (k) => `<span class="sh-pool-gem">${createManaSymbolSvg(k, 'xs')}<strong>${pool[k]}</strong></span>`,
      )
      .join('')}
  </div>`;
}

function colorFullName(c: ManaColor): string {
  switch (c) {
    case 'W':
      return 'White';
    case 'U':
      return 'Blue';
    case 'B':
      return 'Black';
    case 'R':
      return 'Red';
    case 'G':
      return 'Green';
  }
}

function classifyManaSource(
  perm: ObservablePermanent,
): { produces: ManaSymbol[]; amount: number; selfDamage: number; consumable: boolean; utility: boolean } | null {
  const name = perm.cardName.toLowerCase();
  const tl = perm.typeLine.toLowerCase();

  if (name === 'black lotus') {
    return { produces: ['W', 'U', 'B', 'R', 'G'], amount: 3, selfDamage: 0, consumable: true, utility: false };
  }
  if (name === 'city of brass') {
    return { produces: ['W', 'U', 'B', 'R', 'G'], amount: 1, selfDamage: 1, consumable: false, utility: false };
  }
  if (name === 'sol ring') return { produces: ['C'], amount: 2, selfDamage: 0, consumable: false, utility: false };
  if (name === 'mana vault') return { produces: ['C'], amount: 3, selfDamage: 0, consumable: false, utility: true };
  if (name === 'mana crypt') return { produces: ['C'], amount: 2, selfDamage: 0, consumable: false, utility: false };
  if (name === 'mox pearl') return { produces: ['W'], amount: 1, selfDamage: 0, consumable: false, utility: false };
  if (name === 'mox sapphire') return { produces: ['U'], amount: 1, selfDamage: 0, consumable: false, utility: false };
  if (name === 'mox jet') return { produces: ['B'], amount: 1, selfDamage: 0, consumable: false, utility: false };
  if (name === 'mox ruby') return { produces: ['R'], amount: 1, selfDamage: 0, consumable: false, utility: false };
  if (name === 'mox emerald') return { produces: ['G'], amount: 1, selfDamage: 0, consumable: false, utility: false };
  if (name === 'birds of paradise') {
    return { produces: ['W', 'U', 'B', 'R', 'G'], amount: 1, selfDamage: 0, consumable: false, utility: true };
  }
  if (name === 'llanowar elves' || name === 'elvish mystic') {
    return { produces: ['G'], amount: 1, selfDamage: 0, consumable: false, utility: true };
  }

  const produces: ManaSymbol[] = [];
  if (tl.includes('plains') || name === 'plains') produces.push('W');
  if (tl.includes('island') || name === 'island') produces.push('U');
  if (tl.includes('swamp') || name === 'swamp') produces.push('B');
  if (tl.includes('mountain') || name === 'mountain') produces.push('R');
  if (tl.includes('forest') || name === 'forest') produces.push('G');

  if (produces.length > 0) {
    return { produces, amount: 1, selfDamage: 0, consumable: false, utility: false };
  }

  if (tl.includes('land')) {
    const isUtility =
      name.includes('strip mine') ||
      name.includes('maze') ||
      name.includes('library') ||
      name.includes('factory') ||
      name.includes('workshop');
    return { produces: ['C'], amount: 1, selfDamage: 0, consumable: false, utility: isUtility };
  }

  return null;
}

function isUnambiguousManaPayment(remainingCost: string, pool: ManaPool): boolean {
  const symbols = parseManaSymbols(remainingCost);
  const avail = { ...pool };
  let generic = 0;

  for (const s of symbols) {
    if (s === 'W' || s === 'U' || s === 'B' || s === 'R' || s === 'G' || s === 'C') {
      if (avail[s] <= 0) return false;
      avail[s] -= 1;
    } else {
      const n = Number(s);
      if (!Number.isNaN(n)) generic += n;
    }
  }

  const remainingTotal = avail.W + avail.U + avail.B + avail.R + avail.G + avail.C;
  if (remainingTotal < generic) return false;
  if (generic === 0 || remainingTotal === generic) return true;
  // Unambiguous if only one mana color remains in pool to pay the generic portion
  const nonZeroColors = (['W', 'U', 'B', 'R', 'G', 'C'] as const).filter((k) => avail[k] > 0);
  return nonZeroColors.length <= 1;
}

function computeAutoManaPayment(remainingCost: string, pool: ManaPool): Partial<ManaPool> {
  const symbols = parseManaSymbols(remainingCost);
  const payment: Record<ManaSymbol, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  const avail = { ...pool };
  let generic = 0;

  for (const s of symbols) {
    if (s === 'W' || s === 'U' || s === 'B' || s === 'R' || s === 'G' || s === 'C') {
      if (avail[s] > 0) {
        avail[s] -= 1;
        payment[s] += 1;
      }
    } else {
      const n = Number(s);
      if (!Number.isNaN(n)) generic += n;
    }
  }

  for (const k of ['C', 'W', 'U', 'B', 'R', 'G'] as const) {
    while (generic > 0 && avail[k] > 0) {
      avail[k] -= 1;
      payment[k] += 1;
      generic -= 1;
    }
  }
  return payment;
}

function formatDuelEventLog(
  ev: DuelEvent, names: ReadonlyMap<ObjectId, string>, trigger: string | null, triggerSources: ReadonlySet<ObjectId>,
): { text: string; tone: LogEntry['tone'] } | null {
  switch (ev.type) {
    case 'turn_started':
      return {
        text: `Turn ${ev.turnNumber}: ${ev.activeSeat === 'player' ? 'Your Turn' : 'Opponent Turn'}${ev.isExtraTurn ? ' (Extra Turn)' : ''}`,
        tone: 'turn',
      };
    case 'ability_activated': {
      const source = names.get(ev.sourceId);
      const abilities = source ? cardArtLoader.getOracleText(source)?.split('\n').filter(line => line.includes(':')) : [];
      const detail = abilities?.length === 1 ? ' · ' + abilities[0] : '';
      return { text: `${ev.controller === 'player' ? 'You' : 'Foe'} activated ${source ?? ev.description}${detail}`, tone: 'spell' };
    }
    case 'stack_resolved':
      return {
        text: `${ev.cardName ?? 'Spell'}${triggerSources.has(ev.stackObjectId) ? ' trigger' : ''} ${ev.fizzled ? 'had no legal targets left' : ev.countered ? 'was countered' : 'resolved'}.`,
        tone: 'spell',
      };
    case 'regenerated':
      return { text: `${ev.cardName} regenerated${trigger ? ' against ' + trigger : ''}.`, tone: 'spell' };
    case 'zone_changed': {
      if (!ev.cardName) return null;
      const owner = ev.owner === 'player' ? 'your' : 'the foe’s';
      if (ev.isToken && ev.to === 'battlefield') return { text: `${ev.cardName} entered the battlefield.`, tone: 'spell' };
      if (ev.destroyed && trigger) {
        const result = ev.isToken ? 'It ceased to exist.' : `It went to ${owner} graveyard.`;
        return { text: `${trigger} destroyed ${ev.cardName}. ${result}`, tone: 'damage' };
      }
      if (ev.isToken && ev.from === 'battlefield') return { text: `${ev.cardName} left the battlefield and ceased to exist.`, tone: 'damage' };
      if (ev.from === 'battlefield' && ev.to === 'graveyard') {
        return { text: `${ev.cardName} ${ev.destroyed ? 'was destroyed and ' : ''}went to ${owner} graveyard.`, tone: 'damage' };
      }
      if (ev.to === 'exile') return { text: `${ev.cardName} was exiled.`, tone: 'spell' };
      if (ev.to === 'hand' && ['battlefield', 'graveyard', 'exile'].includes(ev.from)) {
        return { text: `${ev.cardName} returned from ${ev.from === 'exile' ? '' : 'the '}${ev.from} to ${owner} hand.`, tone: 'spell' };
      }
      if (ev.to === 'battlefield' && (ev.from === 'graveyard' || ev.from === 'exile')) {
        const controller = ev.controller === 'player' ? 'your' : 'the foe’s';
        return { text: `${ev.cardName} returned from ${ev.from === 'exile' ? 'exile' : owner + ' graveyard'} under ${controller} control.`, tone: 'spell' };
      }
      return null;
    }
    case 'damage_dealt': {
      const target = ev.targetId === 'player' ? 'you' : ev.targetId === 'opponent' ? 'opponent'
        : names.get(ev.targetId) ?? 'a permanent';
      const source = names.get(ev.sourceId);
      return {
        text: `${source ? source + ' dealt ' : ''}${ev.amount} ${ev.isCombat ? 'combat ' : ''}damage to ${target}`,
        tone: 'damage',
      };
    }
    case 'mana_burned':
      return {
        text: `${ev.seat === 'player' ? 'You' : 'Foe'} took ${ev.amount} Mana Burn (${ev.newLife} Life)`,
        tone: 'mana',
      };
    case 'combat_attackers_declared':
      return ev.attackers.length > 0
        ? { text: `${ev.attackers.length} attacker${ev.attackers.length > 1 ? 's' : ''} declared`, tone: 'combat' }
        : null;
    case 'combat_blockers_declared':
      return ev.blockers.length > 0
        ? { text: ev.blockers.map((b) =>
            `${names.get(b.blockerId) ?? 'Creature'} blocked ${names.get(b.attackerId) ?? 'an attacker'}`
          ).join(', '), tone: 'combat' }
        : null;
    case 'card_discarded':
      return {
        text: `${ev.seat === 'player' ? 'You' : 'Foe'} discarded ${ev.cardName}`,
        tone: 'neutral',
      };
    case 'game_ended':
      return { text: `Duel ended: ${ev.outcome.reason}`, tone: 'turn' };
    default:
      return null;
  }
}

function normalizeSeatManaColor(
  color: ManaColor | 'multicolor' | undefined,
  fallback: ManaColor,
): ManaColor {
  if (!color || color === 'multicolor') return fallback;
  return color;
}

function resolvePlaymatColor(
  arena: DuelArenaBiome | undefined,
  oppColor: ManaColor | 'multicolor' | undefined,
  playerColor: ManaColor | 'multicolor' | undefined,
): ManaColor | 'arzakon' {
  if (arena === 'arzakon') return 'arzakon';
  if (arena === 'white') return 'W';
  if (arena === 'blue') return 'U';
  if (arena === 'black') return 'B';
  if (arena === 'red') return 'R';
  if (arena === 'green') return 'G';
  if (oppColor && oppColor !== 'multicolor') return oppColor;
  if (playerColor && playerColor !== 'multicolor') return playerColor;
  return 'G';
}

function resolve1997FaceIndex(
  name: string,
  color: ManaColor | 'multicolor',
  isEnemy: boolean,
): number {
  const n = name.toLowerCase();
  if (!isEnemy) {
    if (color === 'R') return 0;
    if (color === 'U') return 3;
    if (color === 'W') return 5;
    if (color === 'G') return 10;
    if (color === 'B') return 12;
    return 2;
  }
  if (n.includes('undead') || n.includes('black knight') || n.includes('skeletal')) return 1;
  if (n.includes('lich') || n.includes('necromancer') || n.includes('vampire') || n.includes('skavius')) return 12;
  if (n.includes('witch') || n.includes('warlock') || n.includes('enchantress')) return 2;
  if (n.includes('serra') || n.includes('paladin') || n.includes('white knight') || n.includes('alsadim')) return 6;
  if (n.includes('samite') || n.includes('healer') || n.includes('cleric')) return 5;
  if (n.includes('mind') || n.includes('illusion') || n.includes('conjurer') || n.includes('starcryst')) return 7;
  if (n.includes('sea') || n.includes('djinn') || n.includes('merfolk')) return 8;
  if (n.includes('dragon') || n.includes('sedge')) return 4;
  if (n.includes('goblin') || n.includes('orc') || n.includes('nomad') || n.includes('kzzyn')) return 9;
  if (n.includes('druid') || n.includes('morgane')) return 10;
  if (n.includes('archer') || n.includes('elf') || n.includes('beast')) return 13;
  if (n.includes('automaton') || n.includes('construct')) return 11;

  if (color === 'W') return 6;
  if (color === 'U') return 7;
  if (color === 'B') return 1;
  if (color === 'R') return 9;
  if (color === 'G') return 13;
  return 2;
}

function render1997PortraitHtml(
  name: string,
  color: ManaColor | 'multicolor',
  isEnemy: boolean,
  isArzakon: boolean,
): string {
  if (isArzakon) {
    return `<img class="sh-portrait-img sh-portrait-img--arzakon" style="image-rendering:auto" src="${escapeHtml(castUrl('5thwiz'))}" alt="${escapeHtml(name)}" draggable="false" />`;
  }
  const portrait = isEnemy ? namedOpponents.get(name)?.portrait : undefined;
  if (typeof portrait === 'string') {
    return `<span class="sh-portrait-crop"><img class="sh-portrait-img" style="image-rendering:auto" src="${escapeHtml(castUrl(portrait))}" alt="${escapeHtml(name)}" draggable="false" /></span>`;
  }
  const idx = portrait ?? resolve1997FaceIndex(name, color, isEnemy);
  const col = idx % 7;
  const row = Math.floor(idx / 7);
  const tx = ((-col / 7) * 100).toFixed(4);
  const ty = ((-row / 2) * 100).toFixed(4);
  return `<span class="sh-portrait-crop"><img class="sh-portrait-sheet" src="${escapeHtml(castUrl('16faces'))}" alt="${escapeHtml(name)}" style="image-rendering:auto;transform:translate(${tx}%, ${ty}%);" draggable="false" /></span>`;
}
