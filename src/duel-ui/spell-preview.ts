import { DUEL_SPEEDS, type DuelSpeedMode } from './pacing';

interface SpellNotice {
  cardName: string;
  description: string;
  targets: string;
  targetIds: readonly string[];
  speed: DuelSpeedMode;
}

export class SpellPreview {
  private queue: SpellNotice[] = [];
  private showing = false;
  private timer?: number;
  private expiresAt = 0;
  private remainingMs = 0;
  private readonly element = document.createElement('button');

  constructor(
    private readonly inspect: (name: string) => void,
    private readonly onFinished: () => void,
  ) {
    this.element.type = 'button';
    this.element.className = 'sh-spell-preview sh-bevel-btn';
    this.element.setAttribute('aria-live', 'polite');
    this.element.addEventListener('click', () => {
      if (this.queue[0]) this.inspect(this.queue[0].cardName);
    });
  }

  get active(): boolean {
    return this.queue.length > 0;
  }

  enqueue(notice: SpellNotice): void {
    this.queue.push(notice);
  }

  attach(status: HTMLElement): void {
    if (!this.active) return;
    status.append(this.element);
    if (!this.showing) this.showNext();
    else this.markTargets();
  }

  private markTargets(): void {
    const table = this.element.closest('.sh-1997-layout');
    if (!table) return;
    const ids = this.queue[0]?.targetIds ?? [];
    for (const el of table.querySelectorAll<HTMLElement>('[data-object-id], [data-seat-target]')) {
      const id = el.dataset.objectId ?? el.dataset.seatTarget;
      el.classList.toggle('sh-preview-target', !!id && ids.includes(id));
    }
  }

  private showNext(): void {
    this.markTargets();
    const current = this.queue[0];
    if (!current) {
      this.element.remove();
      this.onFinished();
      return;
    }
    const { description, targets, speed } = current;
    this.showing = true;
    this.element.textContent = description + (targets ? ' → ' + targets : '');
    // Let the scroll cues reserve space before measuring the target's lane.
    requestAnimationFrame(() => {
      if (this.queue[0] === current) this.revealTargets();
    });
    this.remainingMs = DUEL_SPEEDS[speed].previewMs;
    this.setPaused(false);
  }

  revealTargets(): void {
    const arena = this.element.closest('.sh-1997-layout');
    if (!arena || !this.active) return;
    for (const target of arena.querySelectorAll('.sh-seat-board .sh-preview-target')) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  setPaused(paused: boolean): void {
    if (!this.showing) return;
    if (paused) {
      if (this.timer !== undefined) {
        window.clearTimeout(this.timer);
        this.timer = undefined;
        this.remainingMs = Math.max(0, this.expiresAt - performance.now());
      }
      return;
    }
    if (this.timer !== undefined) return;
    this.expiresAt = performance.now() + this.remainingMs;
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      this.showing = false;
      this.queue.shift();
      this.showNext();
    }, this.remainingMs);
  }

  clear(): void {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.showing = false;
    this.queue = [];
    this.markTargets();
    this.element.remove();
  }
}
