// Recover up to 125 ms of slow frames. Discard suspension gaps and never bank time.
export function advanceTravel(seconds: number, speed: number, step: (dt: number) => boolean): void {
  if (seconds <= 0 || seconds > 0.25) return;
  const elapsed = Math.min(seconds, 0.125);
  // At most 1/30 game second keeps even a Quickened road step below the 15 px collision radius.
  const count = Math.ceil(elapsed * Math.max(1, speed) * 30);
  for (let i = 0; i < count; i++) {
    if (!step(elapsed / count)) break;
  }
}
