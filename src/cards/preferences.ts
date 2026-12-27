/**
 * New Shandalar — Card View Preference Store & 1997 Engraved Slate Toggle Control.
 *
 * Single source of truth for Classic Full Card (default) vs Vector Frame (Cut Art).
 * Persists safely in `localStorage` under `new-shandalar:card-view:v1` and syncs across tabs.
 * Never loads `vector-face.ts` or `vector-face.css` while in `'classic'` mode.
 */

export type CardViewMode = 'classic' | 'vector';

export const CARD_VIEW_STORAGE_KEY = 'new-shandalar:card-view:v1';
export const DEFAULT_CARD_VIEW_MODE: CardViewMode = 'classic';

type CardViewListener = (mode: CardViewMode) => void;

const listeners = new Set<CardViewListener>();
let currentMode: CardViewMode = readInitialMode();
let storageListenerAttached = false;
let toggleStyleInjected = false;
let toggleInstanceCounter = 0;

function normalizeCardViewMode(raw: unknown): CardViewMode {
  return raw === 'vector' ? 'vector' : 'classic';
}

function readInitialMode(): CardViewMode {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(CARD_VIEW_STORAGE_KEY);
      if (saved === 'vector' || saved === 'classic') {
        return saved;
      }
    }
  } catch {
    // Storage unavailable (private mode / sandboxed frame): keep in-memory default.
  }
  return DEFAULT_CARD_VIEW_MODE;
}

function writeModeToStorage(mode: CardViewMode): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(CARD_VIEW_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage quota or denial errors; in-memory preference remains active.
  }
}

function notifyListeners(mode: CardViewMode): void {
  for (const fn of Array.from(listeners)) {
    try {
      fn(mode);
    } catch {
      // Never allow one subscriber failure to break other mounted card faces.
    }
  }
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === 'undefined') return;
  storageListenerAttached = true;
  window.addEventListener('storage', (ev) => {
    if (ev.key !== CARD_VIEW_STORAGE_KEY) return;
    const next = normalizeCardViewMode(ev.newValue);
    if (next === currentMode) return;
    currentMode = next;
    notifyListeners(currentMode);
  });
}

ensureStorageListener();

export function getCardViewMode(): CardViewMode {
  return currentMode;
}

export function setCardViewMode(mode: CardViewMode): CardViewMode {
  const next = normalizeCardViewMode(mode);
  writeModeToStorage(next);
  if (next === currentMode) return currentMode;
  currentMode = next;
  notifyListeners(currentMode);
  return currentMode;
}

export function subscribeCardViewMode(listener: CardViewListener): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function ensureToggleStyles(): void {
  if (toggleStyleInjected || typeof document === 'undefined') return;
  if (document.getElementById('sh-card-view-toggle-styles')) {
    toggleStyleInjected = true;
    return;
  }
  toggleStyleInjected = true;
  const style = document.createElement('style');
  style.id = 'sh-card-view-toggle-styles';
  style.textContent = `
.sh-cv-control {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-family: var(--font-ui, 'Atkinson Hyperlegible', system-ui, sans-serif);
}
.sh-cv-control.is-compact {
  flex-direction: row;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.sh-cv-label {
  font-family: var(--font-display, 'Goudy Medieval', Georgia, serif);
  font-size: 13px;
  letter-spacing: 0.04em;
  color: #e4c472;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85);
}
.sh-cv-control.is-compact .sh-cv-label {
  font-size: 12px;
  white-space: nowrap;
}
.sh-cv-radiogroup {
  display: inline-flex;
  align-items: stretch;
  padding: 2px;
  gap: 2px;
  background: linear-gradient(180deg, #120f0d 0%, #1c1814 100%);
  border: 1px solid rgba(191, 160, 84, 0.45);
  box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.8), 0 1px 0 rgba(255, 232, 180, 0.08);
  border-radius: 3px;
}
.sh-cv-option {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: 2px;
  background: transparent;
  color: #c8bda6;
  font-family: var(--font-ui, 'Atkinson Hyperlegible', system-ui, sans-serif);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
.sh-cv-control.is-compact .sh-cv-option {
  min-height: 28px;
  padding: 3px 8px;
  font-size: 12px;
}
.sh-cv-option:hover {
  color: #f3e8cc;
  background: rgba(191, 160, 84, 0.12);
}
.sh-cv-option:focus-visible {
  outline: 2px solid #e4c472;
  outline-offset: 1px;
}
.sh-cv-option[aria-checked='true'] {
  color: #fff6dc;
  background: linear-gradient(180deg, #3c3123 0%, #241d15 100%);
  border-color: rgba(228, 196, 114, 0.7);
  box-shadow: inset 0 1px 0 rgba(255, 240, 200, 0.18), 0 1px 2px rgba(0, 0, 0, 0.55);
}
.sh-cv-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  border: 1px solid rgba(228, 196, 114, 0.7);
  background: transparent;
  flex-shrink: 0;
}
.sh-cv-option[aria-checked='true'] .sh-cv-dot {
  background: #e4c472;
  box-shadow: 0 0 4px rgba(228, 196, 114, 0.65);
}
`;
  document.head.appendChild(style);
}

export interface CardViewToggleOptions {
  readonly compact?: boolean;
  readonly idPrefix?: string;
  readonly label?: string;
  readonly onChange?: (mode: CardViewMode) => void;
}

export interface CardViewToggleHandle {
  readonly element: HTMLElement;
  readonly dispose: () => void;
}

/**
 * Creates a sleek 1997 engraved-slate labeled two-option radio group (`Card View`)
 * switching live between `Classic Full Card` and `Vector Frame (Cut Art)`.
 */
export function createCardViewToggleControl(
  options: CardViewToggleOptions = {},
): CardViewToggleHandle {
  ensureToggleStyles();

  const instanceId = options.idPrefix || `sh-cv-${++toggleInstanceCounter}`;
  const labelId = `${instanceId}-label`;

  const container = document.createElement('div');
  container.className = options.compact ? 'sh-cv-control is-compact' : 'sh-cv-control';
  container.dataset.cardViewControl = 'true';

  const labelEl = document.createElement('span');
  labelEl.id = labelId;
  labelEl.className = 'sh-cv-label';
  labelEl.textContent = options.label ?? 'Card View';

  const group = document.createElement('div');
  group.className = 'sh-cv-radiogroup';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-labelledby', labelId);

  const classicBtn = document.createElement('button');
  classicBtn.type = 'button';
  classicBtn.className = 'sh-cv-option';
  classicBtn.setAttribute('role', 'radio');
  classicBtn.dataset.cardViewOption = 'classic';
  classicBtn.innerHTML = `<span class="sh-cv-dot" aria-hidden="true"></span><span>${
    options.compact ? 'Classic' : 'Classic Full Card'
  }</span>`;

  const vectorBtn = document.createElement('button');
  vectorBtn.type = 'button';
  vectorBtn.className = 'sh-cv-option';
  vectorBtn.setAttribute('role', 'radio');
  vectorBtn.dataset.cardViewOption = 'vector';
  vectorBtn.innerHTML = `<span class="sh-cv-dot" aria-hidden="true"></span><span>${
    options.compact ? 'Vector (Cut Art)' : 'Vector Frame (Cut Art)'
  }</span>`;

  const syncUi = (mode: CardViewMode): void => {
    const isClassic = mode === 'classic';
    classicBtn.setAttribute('aria-checked', isClassic ? 'true' : 'false');
    classicBtn.tabIndex = isClassic ? 0 : -1;
    vectorBtn.setAttribute('aria-checked', isClassic ? 'false' : 'true');
    vectorBtn.tabIndex = isClassic ? -1 : 0;
  };

  const select = (mode: CardViewMode, moveFocus = false): void => {
    const prev = getCardViewMode();
    const next = setCardViewMode(mode);
    syncUi(next);
    if (moveFocus) {
      (next === 'classic' ? classicBtn : vectorBtn).focus();
    }
    if (next !== prev) {
      options.onChange?.(next);
    }
  };

  const onClassicClick = (): void => select('classic');
  const onVectorClick = (): void => select('vector');
  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      select('classic', true);
    } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      select('vector', true);
    } else if (ev.key === ' ' || ev.key === 'Enter') {
      const target = ev.target as HTMLElement | null;
      const opt = target?.closest<HTMLElement>('[data-card-view-option]')?.dataset.cardViewOption;
      if (opt === 'classic' || opt === 'vector') {
        ev.preventDefault();
        select(opt, true);
      }
    }
  };

  classicBtn.addEventListener('click', onClassicClick);
  vectorBtn.addEventListener('click', onVectorClick);
  group.addEventListener('keydown', onKeyDown);

  group.append(classicBtn, vectorBtn);
  container.append(labelEl, group);

  syncUi(getCardViewMode());
  const unsubscribe = subscribeCardViewMode(syncUi);

  return {
    element: container,
    dispose: () => {
      unsubscribe();
      classicBtn.removeEventListener('click', onClassicClick);
      vectorBtn.removeEventListener('click', onVectorClick);
      group.removeEventListener('keydown', onKeyDown);
    },
  };
}
