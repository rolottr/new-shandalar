/**
 * New Shandalar — Lazy-Loaded New Wizard Creator (`src/screens/wizard-screen.ts`).
 *
 * Split out of `title-screen.ts` so idle Title never pulls `16faces.png` or creator markup.
 * Uses tiny local color/title summaries so opening New Wizard never fetches `pack0.manifest.json`
 * or imports `src/content/*`.
 */

import {
  DIFFICULTY_CONFIGS,
  shandalar1997SpriteUrl,
  type AudioManagerPort,
  type DifficultyId,
  type ManaColor,
  type NewCampaignOptions,
  type StakesMode,
  type StarterDeckTemplate,
} from '../contracts/index.ts';

export interface WizardScreenProps {
  readonly container: HTMLElement;
  readonly audio: AudioManagerPort;
  readonly initialColor?: ManaColor;
  readonly starterTemplates?: readonly StarterDeckTemplate[];
  onColorChange?(color: ManaColor): void;
  onCancel(): void;
  onBegin(options: NewCampaignOptions): void | Promise<void>;
}

export interface WizardScreenHandle {
  destroy(): void;
}

const ALL_MANA_COLORS: readonly ManaColor[] = ['W', 'U', 'B', 'R', 'G'];

const COLOR_LABELS: Readonly<Record<ManaColor, string>> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
};

const DEFAULT_COLOR_TITLES: Readonly<Record<ManaColor, string>> = {
  W: 'White Starter',
  U: 'Blue Starter',
  B: 'Black Starter',
  R: 'Red Starter',
  G: 'Green Starter',
};

const WIZARD_FACE_INDEX_BY_COLOR: Readonly<Record<ManaColor, number>> = {
  W: 6,
  U: 3,
  B: 2,
  R: 0,
  G: 9,
};

const STAKES_OPTIONS: readonly { id: StakesMode; label: string; note: string }[] = [
  {
    id: 'classic',
    label: 'Classic',
    note: '1997 permanent ante: losing a duel forfeits your ante card.',
  },
  {
    id: 'nemesis',
    label: 'Nemesis',
    note: 'Lost ante cards are carried by the victor until you reclaim them.',
  },
  {
    id: 'freeplay',
    label: 'Off',
    note: 'No ante cards wagered in duels.',
  },
];

const DIFFICULTY_ORDER: readonly DifficultyId[] = [
  'apprentice',
  'magician',
  'sorcerer',
  'wizard',
];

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

function render1997Portrait(faceIndex: number, widthPx: number, heightPx: number, alt: string): string {
  const safe = Math.max(0, Math.min(13, Math.floor(faceIndex)));
  const col = safe % 7;
  const row = Math.floor(safe / 7);
  const scaleX = widthPx / 137;
  const scaleY = heightPx / 169;
  const bgW = Math.round(959 * scaleX);
  const bgH = Math.round(338 * scaleY);
  const posX = -Math.round(col * 137 * scaleX);
  const posY = -Math.round(row * 169 * scaleY);
  const url = shandalar1997SpriteUrl('16faces');
  return `<span
    class="s97-pixel-portrait"
    role="img"
    aria-label="${escapeHtml(alt)}"
    style="display:inline-block;width:${widthPx}px;height:${heightPx}px;background-image:url('${url}');background-size:${bgW}px ${bgH}px;background-position:${posX}px ${posY}px;background-repeat:no-repeat;image-rendering:pixelated;flex-shrink:0;"
  ></span>`;
}

export function mountWizardScreen(props: WizardScreenProps): WizardScreenHandle {
  let wizardName = 'Archmage';
  let selectedColor: ManaColor = props.initialColor ?? 'R';
  let selectedDifficulty: DifficultyId = 'magician';
  let selectedStakes: StakesMode = 'nemesis';
  let manaBurn = false;
  let busy = false;
  let destroyed = false;

  const templateByColor = new Map<ManaColor, StarterDeckTemplate>();
  if (props.starterTemplates) {
    for (const tpl of props.starterTemplates) {
      templateByColor.set(tpl.color, tpl);
    }
  }

  const render = () => {
    if (destroyed) return;
    const cfg = DIFFICULTY_CONFIGS[selectedDifficulty];
    const tpl = templateByColor.get(selectedColor);
    const faceIdx = WIZARD_FACE_INDEX_BY_COLOR[selectedColor];
    const stakesInfo = STAKES_OPTIONS.find((s) => s.id === selectedStakes) ?? STAKES_OPTIONS[1]!;

    props.container.innerHTML = `
      <section class="s97-stone-window s97-creator-window" data-testid="new-wizard-panel">
        <div class="s97-window-bar">
          <span>New Wizard</span>
          <button type="button" class="s97-btn s97-btn--sm s97-btn--quiet" id="creator-back-btn">Cancel</button>
        </div>

        <div class="s97-creator-body">
          <div class="s97-creator-top">
            <div class="s97-stone-inset s97-creator-portrait-frame">
              ${render1997Portrait(faceIdx, 96, 118, `${COLOR_LABELS[selectedColor]} Wizard`)}
              <span style="font-size:0.74rem;color:var(--s97-gold);text-align:center">
                ${escapeHtml(tpl?.title ?? DEFAULT_COLOR_TITLES[selectedColor])}
              </span>
            </div>

            <div style="display:flex;flex-direction:column;gap:10px;width:100%">
              <div>
                <div class="s97-field-label">Wizard Name</div>
                <input
                  type="text"
                  id="creator-wizard-name"
                  class="s97-input"
                  maxlength="28"
                  value="${escapeHtml(wizardName)}"
                  aria-label="Wizard Name"
                />
              </div>

              <div>
                <div class="s97-field-label">Starting Color</div>
                <div class="s97-btn-strip">
                  ${ALL_MANA_COLORS.map(
                    (c) => `
                      <button
                        type="button"
                        class="s97-btn ${selectedColor === c ? 's97-btn--active' : ''}"
                        data-wizard-color="${c}"
                        aria-pressed="${selectedColor === c}"
                      >
                        ${renderColorPip(c)} ${COLOR_LABELS[c]}
                      </button>
                    `,
                  ).join('')}
                </div>
              </div>
            </div>
          </div>

          <div>
            <div class="s97-field-label">Difficulty</div>
            <div class="s97-btn-strip">
              ${DIFFICULTY_ORDER.map((diffId) => {
                const d = DIFFICULTY_CONFIGS[diffId];
                return `
                  <button
                    type="button"
                    class="s97-btn ${selectedDifficulty === diffId ? 's97-btn--active' : ''}"
                    data-difficulty="${diffId}"
                    aria-pressed="${selectedDifficulty === diffId}"
                  >
                    ${escapeHtml(d.label)}
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          <div class="s97-parchment s97-creator-summary tabular-nums">
            <span>Starting Life: <strong>${cfg.startingLife}</strong></span>
            <span>Gold: <strong>${cfg.startingGold}</strong></span>
            <span>Food: <strong>${cfg.startingFood} days</strong></span>
            <span>Arzakon Life: <strong>${cfg.arzakonStartingLife}</strong></span>
          </div>

          <div>
            <div class="s97-field-label">Ante Rules</div>
            <div class="s97-btn-strip">
              ${STAKES_OPTIONS.map(
                (st) => `
                  <button
                    type="button"
                    class="s97-btn ${selectedStakes === st.id ? 's97-btn--active' : ''}"
                    data-stakes="${st.id}"
                    aria-pressed="${selectedStakes === st.id}"
                  >
                    ${escapeHtml(st.label)}
                  </button>
                `,
              ).join('')}
            </div>
            <div style="font-size:0.82rem;color:var(--s97-ink-dim);margin-top:4px">
              ${escapeHtml(stakesInfo.note)}
            </div>
          </div>

          <label class="s97-checkbox-row">
            <input type="checkbox" id="creator-mana-burn" ${manaBurn ? 'checked' : ''} />
            <span>1997 Mana Burn (unspent mana deals 1 damage per mana at end of phase)</span>
          </label>

          <div class="s97-dialog-footer">
            <button type="button" class="s97-btn s97-btn--quiet" id="creator-cancel-btn" ${busy ? 'disabled' : ''}>Cancel</button>
            <button type="button" class="s97-btn s97-btn--primary" id="creator-begin-btn" ${busy ? 'disabled' : ''}>
              ${busy ? 'Starting…' : 'Begin'}
            </button>
          </div>
        </div>
      </section>
    `;

    wireEvents();
  };

  const wireEvents = () => {
    const cancel = () => {
      if (busy) return;
      props.onCancel();
    };
    props.container.querySelector('#creator-back-btn')?.addEventListener('click', cancel);
    props.container.querySelector('#creator-cancel-btn')?.addEventListener('click', cancel);

    const nameInput = props.container.querySelector<HTMLInputElement>('#creator-wizard-name');
    nameInput?.addEventListener('input', () => {
      wizardName = nameInput.value;
    });

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-wizard-color]')) {
      btn.addEventListener('click', () => {
        const c = btn.dataset.wizardColor as ManaColor | undefined;
        if (c) {
          selectedColor = c;
          props.onColorChange?.(c);
          render();
        }
      });
    }

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-difficulty]')) {
      btn.addEventListener('click', () => {
        const d = btn.dataset.difficulty as DifficultyId | undefined;
        if (d) {
          selectedDifficulty = d;
          render();
        }
      });
    }

    for (const btn of props.container.querySelectorAll<HTMLButtonElement>('[data-stakes]')) {
      btn.addEventListener('click', () => {
        const s = btn.dataset.stakes as StakesMode | undefined;
        if (s) {
          selectedStakes = s;
          render();
        }
      });
    }

    const burnBox = props.container.querySelector<HTMLInputElement>('#creator-mana-burn');
    burnBox?.addEventListener('change', () => {
      manaBurn = burnBox.checked;
    });

    props.container.querySelector('#creator-begin-btn')?.addEventListener('click', () => {
      if (busy) return;
      busy = true;
      props.audio.unlockFromGesture?.();
      render();
      const tpl = templateByColor.get(selectedColor);
      const options: NewCampaignOptions = {
        wizardName: wizardName.trim() || 'Archmage',
        wizardColor: selectedColor,
        difficulty: selectedDifficulty,
        stakes: selectedStakes,
        manaBurn,
        starterDeck: tpl?.deck,
        bonusCollection: tpl?.bonusCollection,
        startingAmulets: tpl?.startingAmulets,
      };
      Promise.resolve(props.onBegin(options)).catch(() => {
        if (!destroyed) {
          busy = false;
          render();
        }
      });
    });
  };

  render();

  return {
    destroy() {
      destroyed = true;
    },
  };
}
