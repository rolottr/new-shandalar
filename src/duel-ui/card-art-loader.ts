/**
 * Backward-compatible re-export of the single shared Card Art Loader (`src/cards/art-loader.ts`).
 * Keeps existing `src/duel-ui/*` imports working cleanly without duplicating cache or queue state.
 */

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
} from '../cards/art-loader.ts';
