/**
 * New Shandalar — Victory & Game Over
 */

import {
  DIFFICULTY_CONFIGS,
  type AudioManagerPort,
  type CampaignState,
  type GameOverReason,
  type VictorySummary,
} from '../contracts/index.ts';
import celebration from './places/jubilee.webp';
import { defeatScenes, duelScenes } from './places/results.ts';
import {
  WIZARD_FACE_INDEX_BY_COLOR,
  bindImageFallbacks,
  escapeHtml,
  render1997Portrait,
  showScreenToast,
  type ScreenHandle,
} from './ui-helpers.ts';

export interface VictoryScreenProps {
  readonly container: HTMLElement;
  readonly state: CampaignState;
  readonly summary?: VictorySummary | null;
  readonly audio: AudioManagerPort;
  onExportSave?: () => string;
  onReturnToTitle(): void;
  onStartNewCampaign(): void;
}

export interface GameOverScreenProps {
  readonly container: HTMLElement;
  readonly state: CampaignState;
  readonly reason: GameOverReason;
  readonly audio: AudioManagerPort;
  readonly hasAutosave?: boolean;
  onLoadAutosave?: () => void | Promise<void>;
  onStartNewCampaign(): void;
  onReturnToTitle(): void;
}

export function computeCanonicalBanishmentSummary(state: CampaignState): VictorySummary {
  const existing = state.victoryData;
  if (existing) return existing;

  const baseYears =
    state.stats.baseBanishmentYears > 0
      ? state.stats.baseBanishmentYears
      : Math.max(
          100,
          state.stats.duelsWon * 25 +
            state.stats.castlesCleared * 120 +
            state.stats.dungeonsCleared * 60 +
            state.stats.questsCompleted * 35,
        );
  const arzakonLifeLost = Math.max(0, state.stats.arzakonLifeLost);
  const arzakonMax = DIFFICULTY_CONFIGS[state.difficulty].arzakonStartingLife;

  return {
    baseYears,
    arzakonLifeLost,
    totalBanishmentYears: baseYears + 10 * arzakonLifeLost,
    arzakonDefeated: arzakonLifeLost >= arzakonMax,
    difficulty: state.difficulty,
    daysTaken: Math.max(1, Math.floor(state.day)),
  };
}

function renderChronicleLedger(state: CampaignState): string {
  const s = state.stats;
  return `
    <div class="s97-chronicle-ledger tabular-nums">
      <div class="s97-ledger-line"><span>Days Survived</span><strong>${Math.max(1, Math.floor(state.day))}</strong></div>
      <div class="s97-ledger-line"><span>Duels Won / Played</span><strong>${s.duelsWon} / ${s.duelsPlayed}</strong></div>
      <div class="s97-ledger-line"><span>Castles Freed</span><strong>${s.castlesCleared} / 5</strong></div>
      <div class="s97-ledger-line"><span>Dungeons Cleared</span><strong>${s.dungeonsCleared}</strong></div>
      <div class="s97-ledger-line"><span>Cards Collected</span><strong>${s.cardsCollected}</strong></div>
      <div class="s97-ledger-line"><span>Nemesis Reclaimed</span><strong>${s.nemesisReclaimed}</strong></div>
      <div class="s97-ledger-line"><span>Power Nine Found</span><strong>${s.powerNineFound}</strong></div>
      <div class="s97-ledger-line"><span>Quests Completed</span><strong>${s.questsCompleted}</strong></div>
    </div>
  `;
}

export function mountVictoryScreen(props: VictoryScreenProps): ScreenHandle {
  let destroyed = false;

  props.audio.playSfx('victoryFanfare');
  // Victory voice is owned by `main.ts:showVictory()` (single voice owner).

  const render = () => {
    if (destroyed) return;
    const summary = props.summary ?? computeCanonicalBanishmentSummary(props.state);
    const diffLabel = DIFFICULTY_CONFIGS[summary.difficulty].label;
    const headline = summary.arzakonDefeated
      ? 'ARZAKON VANQUISHED — SHANDALAR IS FREE'
      : 'ARZAKON BANISHED BEYOND THE GREAT BARRIER';
    const subtitle = summary.arzakonDefeated
      ? `${props.state.wizardName} defeated the Planeswalker Arzakon in the Final Battle and sealed the Great Barrier.`
      : `Though Arzakon prevailed in the Final Battle, ${props.state.wizardName}'s triumph over all five Elemental Guildlords still drove him from Shandalar.`;
    const faceIdx = WIZARD_FACE_INDEX_BY_COLOR[props.state.wizardColor];

    props.container.innerHTML = `
      <main class="s97-screen s97-endgame-screen s97-endgame-screen--victory" data-screen="victory" style="--horizon:url('${duelScenes.victory}')">
        <div class="s97-stone-window s97-endgame-frame">
          <div class="s97-endgame-banner-pair">
            <img
              class="s97-endgame-banner-img s97-endgame-banner-img--celeb"
              src="${celebration}"
              alt="Shandalar Victory Celebration"
              decoding="sync"
            />
            <img
              class="s97-endgame-banner-img s97-endgame-banner-img--horizon"
              src="${duelScenes.victory}"
              alt="Shandalar Freed"
              decoding="sync"
            />
          </div>
          <section class="s97-parchment s97-endgame-scroll">
            <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;justify-content:center">
              ${render1997Portrait(faceIdx, 68, 84, props.state.wizardName)}
              <div style="text-align:left;max-width:480px">
                <div style="font-size:0.78rem;text-transform:uppercase;letter-spacing:0.12em;color:var(--s97-parchment-muted)">
                  ${escapeHtml(diffLabel)} Campaign Victory
                </div>
                <h1 style="font-size:clamp(1.25rem,3vw,1.75rem);margin-top:2px">${escapeHtml(headline)}</h1>
                <p style="margin:6px 0 0;font-size:0.9rem">${escapeHtml(subtitle)}</p>
              </div>
            </div>

            <div class="s97-endgame-score s97-endgame-score--sanctum">
              <div style="font-size:0.76rem;text-transform:uppercase;letter-spacing:0.12em;color:#d6bc84">
                Arzakon Banishment Score
              </div>
              <div class="s97-endgame-years tabular-nums">
                ${summary.totalBanishmentYears.toLocaleString()} Years of Peace
              </div>
              <div class="tabular-nums" style="font-size:0.82rem;color:#c9b898">
                Base Banishment (${summary.baseYears.toLocaleString()} yrs) + 10 x Arzakon Life Lost (${summary.arzakonLifeLost})
              </div>
            </div>

            ${renderChronicleLedger(props.state)}

            <div class="s97-endgame-actions">
              ${
                props.onExportSave
                  ? '<button type="button" class="s97-btn" id="victory-export-btn">Export Save JSON</button>'
                  : ''
              }
              <button type="button" class="s97-btn s97-btn--primary" id="victory-new-btn">
                New Game
              </button>
              <button type="button" class="s97-btn" id="victory-title-btn">
                Main Menu
              </button>
            </div>
          </section>
        </div>
      </main>
    `;

    bindImageFallbacks(props.container);

    props.container.querySelector('#victory-export-btn')?.addEventListener('click', () => {
      if (!props.onExportSave) return;
      try {
        const json = props.onExportSave();
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `shandalar-${props.state.wizardName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-victory.json`;
        a.click();
        URL.revokeObjectURL(url);
        showScreenToast(props.container, 'Save exported.', 'success');
      } catch {
        showScreenToast(props.container, 'Unable to export save JSON.', 'error');
      }
    });

    props.container.querySelector('#victory-new-btn')?.addEventListener('click', () => {
      props.onStartNewCampaign();
    });

    props.container.querySelector('#victory-title-btn')?.addEventListener('click', () => {
      props.onReturnToTitle();
    });
  };

  render();

  return {
    refresh: render,
    destroy() {
      destroyed = true;
    },
  };
}

const GAME_OVER_COPY: Readonly<Record<GameOverReason, { title: string; epilogue: string }>> = {
  slain: {
    title: 'SLAIN IN COMBAT',
    epilogue:
      'Your life force faded upon the battlefield. Without a champion to oppose them, the five Elemental Guildlords hold Shandalar in chains.',
  },
  starved: {
    title: 'STARVED ON THE ROAD',
    epilogue:
      'Your provisions ran dry in the wilderness before shelter could be reached.',
  },
  dominion: {
    title: 'THE SPELL OF DOMINION IS COMPLETE',
    epilogue:
      'An Elemental Guildlord tapped enough Major Cities to unleash the Spell of Dominion, shattering the Great Barrier and delivering Shandalar to Arzakon.',
  },
};

export function mountGameOverScreen(props: GameOverScreenProps): ScreenHandle {
  let destroyed = false;

  props.audio.playSfx('defeatSting');

  const render = () => {
    if (destroyed) return;
    const copy = GAME_OVER_COPY[props.reason];
    const scene = defeatScenes[props.reason];
    const faceIdx = WIZARD_FACE_INDEX_BY_COLOR[props.state.wizardColor];

    props.container.innerHTML = `
      <main class="s97-screen s97-endgame-screen s97-endgame-screen--defeat" data-screen="gameover" data-reason="${props.reason}" style="--horizon:url('${scene}')">
        <div class="s97-stone-window s97-endgame-frame">
          <img
            class="s97-endgame-banner-img"
            src="${scene}"
            alt="Defeat"
            decoding="sync"
          />
          <section class="s97-parchment s97-endgame-scroll">
            <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;justify-content:center">
              ${render1997Portrait(faceIdx, 68, 84, props.state.wizardName)}
              <div style="text-align:left;max-width:480px">
                <div style="font-size:0.78rem;text-transform:uppercase;letter-spacing:0.12em;color:#6e2217;font-weight:700">
                  Defeat
                </div>
                <h1 style="font-size:clamp(1.25rem,3vw,1.75rem);margin-top:2px;color:#541910">
                  ${escapeHtml(copy.title)}
                </h1>
                <p style="margin:6px 0 0;font-size:0.9rem">${escapeHtml(copy.epilogue)}</p>
              </div>
            </div>

            ${renderChronicleLedger(props.state)}

            <div class="s97-endgame-actions">
              ${
                props.hasAutosave && props.onLoadAutosave
                  ? '<button type="button" class="s97-btn s97-btn--primary" id="gameover-load-btn">Load Last Autosave</button>'
                  : ''
              }
              <button type="button" class="s97-btn" id="gameover-new-btn">
                New Game
              </button>
              <button type="button" class="s97-btn" id="gameover-title-btn">
                Main Menu
              </button>
            </div>
          </section>
        </div>
      </main>
    `;

    bindImageFallbacks(props.container);

    props.container.querySelector('#gameover-load-btn')?.addEventListener('click', () => {
      void props.onLoadAutosave?.();
    });
    props.container.querySelector('#gameover-new-btn')?.addEventListener('click', () => {
      props.onStartNewCampaign();
    });
    props.container.querySelector('#gameover-title-btn')?.addEventListener('click', () => {
      props.onReturnToTitle();
    });
  };

  render();

  return {
    refresh: render,
    destroy() {
      destroyed = true;
    },
  };
}
