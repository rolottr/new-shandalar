export const DUEL_SPEEDS = {
  '0.5x': { label: '0.5× Slow', aiMs: 440, previewMs: 5200, autoScale: 2, effectScale: 2 },
  '1x': { label: '1× Standard', aiMs: 220, previewMs: 3400, autoScale: 1, effectScale: 1 },
  '2x': { label: '2× Snappy', aiMs: 80, previewMs: 2300, autoScale: 1, effectScale: 0.5 },
  instant: { label: 'Fast (Instant)', aiMs: 0, previewMs: 1800, autoScale: 0, effectScale: 0 },
};

export type DuelSpeedMode = keyof typeof DUEL_SPEEDS;
const SPEED_KEY = 'new-shandalar:duel-speed';

export function savedSpeed(): DuelSpeedMode {
  try {
    const mode = localStorage.getItem(SPEED_KEY);
    if (mode && Object.hasOwn(DUEL_SPEEDS, mode)) return mode as DuelSpeedMode;
  } catch { /* Storage may be disabled. */ }
  return '1x';
}

export function saveSpeed(mode: DuelSpeedMode): void {
  try { localStorage.setItem(SPEED_KEY, mode); } catch { /* Session only. */ }
}
