/**
 * New Shandalar — Shared Card Core Barrel.
 *
 * Intentionally does NOT statically re-export `./vector-face.ts` or `./vector-face.css`
 * so the 1997 Vector Frame remains 100% lazy-chunked and zero-byte in Classic mode.
 */

export {
  CARD_VIEW_STORAGE_KEY,
  DEFAULT_CARD_VIEW_MODE,
  createCardViewToggleControl,
  getCardViewMode,
  setCardViewMode,
  subscribeCardViewMode,
  type CardViewMode,
  type CardViewToggleHandle,
  type CardViewToggleOptions,
} from './preferences.ts';

export {
  CardArtLoader,
  cardArtLoader,
  buildScryfallUrl,
  classifyCardTone,
  CLASSIC_FRAME_COLORS,
  EXPECTED_ARENA_ASSETS,
  EXPECTED_ARENA_KEYS,
  EXPECTED_FALLBACK_ASSETS,
  EXPECTED_FALLBACK_KEYS,
  getClassicCardBackFallbackSvg,
  getClassicCardBackSvg,
  getFallbackAssetPath,
  getInstantSvgPlaceholder,
  isAllowedArtUrlForMode,
  variantForMode,
  type AcquiredCardArt,
  type AllowedArtVariant,
  type ArtLoadPriority,
  type CardArtLookupHint,
  type CardArtVariant,
  type CardFrameTone,
  type CardManifestEntry,
  type DataUrlResolvers,
  type PlannedCardArt,
} from './art-loader.ts';

export {
  createManaPipElement,
  createRulesTextFragment,
  manaSymbolAriaLabel,
  normalizeManaToken,
  parseManaTokens,
  renderManaCostPipsHtml,
  renderManaPipHtml,
  renderRulesTextWithManaHtml,
  type ManaPipSize,
} from './mana-svg.ts';

export {
  bindCardFacePlaceholders,
  mountCardFace,
  renderCardFacePlaceholderHtml,
  type CardFaceDensity,
  type CardFaceHandle,
  type CardFaceModel,
} from './card-face.ts';
