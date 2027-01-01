/**
 * New Shandalar — Authentic 1997 MicroProse Main Menu (`title-screen.ts`).
 *
 * Renders the responsive title painting and plaque, lazy-loads
 * `wizard-screen.ts` on `Play Shandalar`, hosts live **Card View** Settings
 * alongside Sound, and never fetches `pack0.manifest.json`, PixiJS, WASM, or BGM.
 */

import './screens.css';
import './places/places.css';

import {
  DIFFICULTY_CONFIGS,
  type AudioManagerPort,
  type ManaColor,
  type NewCampaignOptions,
  type SaveSlotSummary,
  type StarterDeckTemplate,
} from '../contracts/index.ts';
import {
  createCardViewToggleControl,
  type CardViewToggleHandle,
} from '../cards/preferences.ts';
import { gameVersionLabel } from './game-version.ts';
import type { ScreenHandle } from './ui-helpers.ts';
import type { WizardScreenHandle } from './wizard-screen.ts';
import './interface/campaign.css';

export interface TitleScreenProps {
  readonly container: HTMLElement;
  readonly audio: AudioManagerPort;
  readonly saves: readonly SaveSlotSummary[];
  readonly starterTemplates?: readonly StarterDeckTemplate[];
  readonly totalManifestCards?: number;
  onContinueSave(saveId: string): void | Promise<void>;
  onStartNewCampaign(options: NewCampaignOptions): void | Promise<void>;
  onImportSave(rawJson: string): void | Promise<void>;
  onQuickDuel(color?: ManaColor): void | Promise<void>;
  onOpenDeckBuilder?(): void | Promise<void>;
}

const COLOR_LABELS: Readonly<Record<ManaColor, string>> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderColorPip(color: ManaColor): string {
  return `<span class="s97-mana-pip s97-mana-pip--${color} s97-mana-pip--sm" aria-label="${COLOR_LABELS[color]} mana">${color}</span>`;
}

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function showTitleToast(
  container: HTMLElement,
  message: string,
  tone: 'info' | 'success' | 'error' = 'info',
): void {
  const existing = container.querySelector('.s97-toast');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.className = `s97-toast s97-toast--${tone}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  container.appendChild(el);
  window.setTimeout(() => {
    if (el.isConnected) el.remove();
  }, 2600);
}

type TitleViewMode = 'menu' | 'new-wizard' | 'load' | 'settings';

export function mountTitleScreen(props: TitleScreenProps): ScreenHandle {
  let mode: TitleViewMode = 'menu';
  let selectedColor: ManaColor = 'R';
  let destroyed = false;
  let wizardGen = 0;
  let activeWizardHandle: WizardScreenHandle | null = null;
  let settingsToggleHandle: CardViewToggleHandle | null = null;

  const disposeSubHandles = () => {
    if (activeWizardHandle) {
      activeWizardHandle.destroy();
      activeWizardHandle = null;
    }
    if (settingsToggleHandle) {
      settingsToggleHandle.dispose();
      settingsToggleHandle = null;
    }
  };

  const renderMainMenu = (): string => {
    const latestSave = props.saves[0] ?? null;
    const latestDay = latestSave ? Math.max(1, Math.floor(latestSave.day)) : 1;
    const hasContinue = Boolean(latestSave);

    return `
      <div class="s97-title-plaque-wrap ${hasContinue ? 'has-continue' : ''}">
        <div class="s97-title-plaque">
          <h1 class="s97-title-plaque-text">SHANDALAR</h1>
        </div>

        <nav class="s97-title-menu" aria-label="Main Menu">
          <button type="button" class="s97-btn s97-btn--primary s97-title-menu-btn" id="title-new-btn">
            <span>Play Shandalar</span>
          </button>

          ${
            latestSave
              ? `<button type="button" class="s97-btn s97-title-menu-btn" id="title-continue-btn">
                  <span>Continue Game</span>
                  <span class="s97-title-menu-sub tabular-nums">
                    ${escapeHtml(latestSave.wizardName)} — Day ${latestDay}${latestSave.hasActiveDuel ? ' (Active Duel)' : ''}
                  </span>
                </button>`
              : ''
          }

          <button type="button" class="s97-btn s97-title-menu-btn" id="title-quick-duel-btn">
            <span>Play a Duel</span>
          </button>

          ${
            props.onOpenDeckBuilder
              ? `<button type="button" class="s97-btn s97-title-menu-btn" id="title-deckbuilder-btn">
                  <span>Deck Builder</span>
                </button>`
              : ''
          }

          <button type="button" class="s97-btn s97-title-menu-btn" id="title-load-btn">
            <span>Load Game</span>
          </button>
        </nav>
      </div>
    `;
  };

  const renderLoadDialog = (): string => {
    const saveRows =
      props.saves.length === 0
        ? '<p style="margin:0;color:var(--s97-ink-dim)">No saved campaigns found in browser storage.</p>'
        : props.saves
            .map(
              (s) => `
                <div class="s97-stone-inset s97-save-row">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0">
                    ${renderColorPip(s.wizardColor)}
                    <div style="min-width:0">
                      <div class="font-display" style="color:var(--s97-gold);font-size:0.9rem">
                        ${escapeHtml(s.wizardName)}${s.hasActiveDuel ? ' (Active Duel)' : ''}
                      </div>
                      <div class="tabular-nums" style="font-size:0.78rem;color:var(--s97-ink-dim)">
                        ${escapeHtml(DIFFICULTY_CONFIGS[s.difficulty].label)} | Day ${Math.max(1, Math.floor(s.day))} | Life ${Math.round(s.life)} | Gold ${Math.floor(s.gold)} | Castles ${s.castlesCleared}/5 | ${escapeHtml(formatShortDate(s.updatedAt))}
                      </div>
                    </div>
                  </div>
                  <button type="button" class="s97-btn s97-btn--primary s97-btn--sm" data-load-save-id="${escapeHtml(s.id)}">
                    Load
                  </button>
                </div>
              `,
            )
            .join('');

    return `
      <section class="s97-stone-window s97-creator-window" data-testid="load-game-panel">
        <div class="s97-window-bar">
          <span>Load Game</span>
          <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="load-back-btn">Close</button>
        </div>
        <div class="s97-creator-body">
          <div style="display:flex;flex-direction:column;gap:8px;max-height:320px;overflow-y:auto">
            ${saveRows}
          </div>
          <div class="s97-dialog-footer" style="justify-content:space-between;flex-wrap:wrap">
            <button type="button" class="s97-btn" id="title-import-btn">
              Import Save JSON
            </button>
            <button type="button" class="s97-btn s97-btn--quiet" id="load-cancel-btn">Back</button>
          </div>
          <input type="file" id="title-import-file" accept=".json,application/json" style="display:none" />
        </div>
      </section>
    `;
  };

  const renderSettingsDialog = (): string => {
    const muted = props.audio.isMuted();
    return `
      <section class="s97-stone-window s97-settings-window" data-testid="title-settings-panel" role="dialog" aria-label="Settings">
        <div class="s97-window-bar">
          <span>Settings</span>
          ${gameVersionLabel}
          <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="settings-close-btn">Close</button>
        </div>
        <div class="s97-settings-body">
          <div id="title-card-view-host"></div>
          <div class="s97-dialog-footer" style="justify-content:space-between">
            <button type="button" class="s97-btn s97-btn--sm" id="settings-sound-btn" aria-pressed="${muted}">
              ${muted ? 'Sound: Off' : 'Sound: On'}
            </button>
            <button type="button" class="s97-btn s97-btn--primary s97-btn--sm" id="settings-done-btn">Done</button>
          </div>
        </div>
      </section>
    `;
  };

  const mountLazyWizard = async (stageEl: HTMLElement, myGen: number): Promise<void> => {
    try {
      const { mountWizardScreen } = await import('./wizard-screen.ts');
      if (destroyed || mode !== 'new-wizard' || wizardGen !== myGen) return;
      activeWizardHandle = mountWizardScreen({
        container: stageEl,
        audio: props.audio,
        initialColor: selectedColor,
        starterTemplates: props.starterTemplates,
        onColorChange: (c) => {
          selectedColor = c;
        },
        onCancel: () => {
          mode = 'menu';
          render();
        },
        onBegin: (options) => props.onStartNewCampaign(options),
      });
    } catch {
      if (destroyed || mode !== 'new-wizard' || wizardGen !== myGen) return;
      showTitleToast(props.container, 'Failed to load New Wizard dialog. Please try again.', 'error');
      mode = 'menu';
      render();
    }
  };

  const render = () => {
    if (destroyed) return;
    disposeSubHandles();
    const muted = props.audio.isMuted();

    let bodyHtml = '';
    if (mode === 'new-wizard') {
      bodyHtml = `
        <section class="s97-stone-window s97-creator-window">
          <div class="s97-window-bar"><span>New Wizard</span></div>
          <div class="s97-creator-body" style="text-align:center;color:var(--s97-ink-dim)">Preparing Wizard Creator…</div>
        </section>
      `;
    } else if (mode === 'load') {
      bodyHtml = renderLoadDialog();
    } else if (mode === 'settings') {
      bodyHtml = renderSettingsDialog();
    } else {
      bodyHtml = renderMainMenu();
    }

    props.container.innerHTML = `
      <main class="s97-screen s97-title-screen" data-screen="title">
        <div class="s97-title-top-actions">
          <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="title-settings-btn" aria-pressed="${mode === 'settings'}">
            Settings
          </button>
          <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet s97-title-sound-btn" id="title-audio-toggle" aria-pressed="${muted}">
            ${muted ? 'Sound: Off' : 'Sound: On'}
          </button>
        </div>

        <div class="s97-title-stage" id="title-stage-host">
          ${bodyHtml}
        </div>
      </main>
    `;

    wireEvents();

    if (mode === 'new-wizard') {
      const stageEl = props.container.querySelector<HTMLElement>('#title-stage-host');
      if (stageEl) {
        const myGen = ++wizardGen;
        void mountLazyWizard(stageEl, myGen);
      }
    } else if (mode === 'settings') {
      const toggleHost = props.container.querySelector<HTMLElement>('#title-card-view-host');
      if (toggleHost) {
        settingsToggleHandle = createCardViewToggleControl();
        toggleHost.appendChild(settingsToggleHandle.element);
      }
    }
  };

  const wireEvents = () => {
    props.container.querySelector('#title-audio-toggle')?.addEventListener('click', () => {
      props.audio.unlockFromGesture?.();
      props.audio.setMuted(!props.audio.isMuted());
      render();
    });

    props.container.querySelector('#title-settings-btn')?.addEventListener('click', () => {
      props.audio.unlockFromGesture?.();
      mode = mode === 'settings' ? 'menu' : 'settings';
      render();
    });

    props.container.querySelector('#title-new-btn')?.addEventListener('click', () => {
      props.audio.unlockFromGesture?.();
      mode = 'new-wizard';
      render();
    });

    props.container.querySelector('#title-continue-btn')?.addEventListener('click', () => {
      props.audio.unlockFromGesture?.();
      const firstId = props.saves[0]?.id;
      if (firstId) void props.onContinueSave(firstId);
    });

    props.container.querySelector('#title-quick-duel-btn')?.addEventListener('click', () => {
      props.audio.unlockFromGesture?.();
      void props.onQuickDuel(selectedColor);
    });

    props.container.querySelector('#title-deckbuilder-btn')?.addEventListener('click', () => {
      props.audio.unlockFromGesture?.();
      void props.onOpenDeckBuilder?.();
    });

    props.container.querySelector('#title-load-btn')?.addEventListener('click', () => {
      props.audio.unlockFromGesture?.();
      mode = 'load';
      render();
    });

    const backToMenu = () => {
      mode = 'menu';
      render();
    };
    props.container.querySelector('#load-back-btn')?.addEventListener('click', backToMenu);
    props.container.querySelector('#load-cancel-btn')?.addEventListener('click', backToMenu);
    props.container.querySelector('#settings-close-btn')?.addEventListener('click', backToMenu);
    props.container.querySelector('#settings-done-btn')?.addEventListener('click', backToMenu);

    props.container.querySelector('#settings-sound-btn')?.addEventListener('click', () => {
      props.audio.unlockFromGesture?.();
      props.audio.setMuted(!props.audio.isMuted());
      render();
    });

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-load-save-id]')) {
      btn.addEventListener('click', () => {
        props.audio.unlockFromGesture?.();
        const id = btn.dataset.loadSaveId;
        if (id) void props.onContinueSave(id);
      });
    }

    const importFileInput = props.container.querySelector<HTMLInputElement>('#title-import-file');
    props.container.querySelector('#title-import-btn')?.addEventListener('click', () => {
      importFileInput?.click();
    });

    importFileInput?.addEventListener('change', async () => {
      const file = importFileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        await props.onImportSave(text);
        showTitleToast(props.container, 'Save file loaded.', 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid save JSON file.';
        showTitleToast(props.container, msg, 'error');
      }
      importFileInput.value = '';
    });
  };

  render();

  return {
    refresh: render,
    destroy() {
      destroyed = true;
      disposeSubHandles();
    },
  };
}
