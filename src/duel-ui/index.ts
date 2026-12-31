/**
 * New Shandalar — Duel UI Public Barrel Exports (1997 MicroProse Shandalar).
 */

import './duel.css';
import '../screens/interface/duel.css';
import './duel-panels.css';

export {
  CardArtLoader,
  cardArtLoader,
  buildScryfallUrl,
  getClassicCardBackSvg,
  getFallbackAssetPath,
  getInstantSvgPlaceholder,
  EXPECTED_ARENA_ASSETS,
  EXPECTED_ARENA_KEYS,
  EXPECTED_FALLBACK_ASSETS,
  EXPECTED_FALLBACK_KEYS,
  type CardArtLookupHint,
  type CardArtVariant,
  type CardManifestEntry,
} from './card-art-loader';

export {
  CardInspectorPopover,
  createHandCardElement,
  createLandStackElement,
  createManaSymbolSvg,
  createPermanentElement,
  formatLivePermanentStatus,
  getBasicLandManaSymbol,
  getCardBackImageSrc,
  getFrameTone,
  isStackableBasicLand,
  parseManaSymbols,
  renderKeywordChipsHtml,
  renderManaCostHtml,
  renderOracleTextHtml,
  resolveKeywordVisual,
  type FrameTone,
  type HandCardRenderState,
  type LandStackGroup,
  type PermanentRenderState,
} from './card-view';

export {
  DuelVfxLayer,
  frameBattlefield,
  type BattlefieldFrameSnapshot,
  type LocalRect,
} from './duel-vfx';

export {
  HandOrderTracker,
  liftHandCard,
  settleCardIntoHand,
  type ActiveHandLift,
  type HandLiftRelease,
} from './hand-order';

export {
  DuelGestureController,
  type CardDragIntent,
  type DuelGestureCallbacks,
} from './duel-gestures';

export {
  DuelScreen,
  type AnyDuelPort,
  type DuelAdvantagePlaque,
  type DuelAnteInfo,
  type DuelArenaBiome,
  type DuelAudioHooks,
  type DuelLootSummary,
  type DuelParticipantMeta,
  type DuelScreenOptions,
  type DuelSpeedMode,
} from './duel-screen';
