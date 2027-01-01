// Visibility changes reset the clock. Cap each foreground frame without banking excess time.
export function advanceTravel(seconds: number, speed: number, step: (dt: number) => boolean): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  const elapsed = Math.min(seconds, 0.125);
  // At most 1/30 game second keeps even a Quickened road step below the 15 px collision radius.
  const count = Math.ceil(elapsed * Math.max(1, speed) * 30);
  for (let i = 0; i < count; i++) {
    if (!step(elapsed / count)) break;
  }
}
