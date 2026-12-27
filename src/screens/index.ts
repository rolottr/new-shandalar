/**
 * New Shandalar — Campaign Screens Barrel Export (`src/screens/index.ts`).
 *
 * NOTE: Runtime code should import individual screen modules directly via dynamic
 * `import()` to keep route chunks cleanly split. This barrel remains intact for
 * type compatibility and tooling callers.
 */

import './screens.css';

export {
  mountTitleScreen,
  type TitleScreenProps,
} from './title-screen.ts';

export {
  mountWizardScreen,
  type WizardScreenHandle,
  type WizardScreenProps,
} from './wizard-screen.ts';

export {
  mountTownScreen,
  type SellExcessItem,
  type TownScreenProps,
  type TownTabId,
} from './town-screen.ts';

export {
  mountDungeonScreen,
  type DungeonScreenProps,
} from './dungeon-screen.ts';

export {
  computeAutoBalancedLands,
  evaluateDeckLegality,
  mountDeckBuilderScreen,
  type DeckBuilderScreenProps,
} from './deckbuilder-screen.ts';

export {
  computeCanonicalBanishmentSummary,
  mountGameOverScreen,
  mountVictoryScreen,
  type GameOverScreenProps,
  type VictoryScreenProps,
} from './endgame-screen.ts';

export {
  openCardInspector,
  type ScreenHandle,
} from './ui-helpers.ts';
