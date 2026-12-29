import { cardArtLoader, mountCardFace, type CardFaceHandle } from '../cards';
import type { DuelSpeedMode } from './duel-screen';
import { escapeHtml, renderOracleTextHtml } from './card-view';

interface SpellNotice {
  cardName: string;
  description: string;
  targets: string;
  targetIds: readonly string[];
  speed: DuelSpeedMode;
}

const readingTime = { '1x': 2600, '2x': 1550, instant: 900 };

export class SpellPreview {
  private queue: SpellNotice[] = [];
  private face?: CardFaceHandle;
  private timer?: number;
  private expiresAt = 0;
  private remainingMs = 0;
  private readonly element = document.createElement('button');

  constructor(
    private readonly inspect: (name: string) => void,
    private readonly onFinished: () => void,
  ) {
    this.element.type = 'button';
    this.element.className = 'sh-spell-preview stone-frame';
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

  attach(arena: HTMLElement): void {
    if (!this.active) return;
    arena.prepend(this.element);
    if (!this.face) this.showNext();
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
    const { cardName, description, targets, speed } = current;
    const oracle = cardArtLoader.getOracleText(cardName);
    const type = cardArtLoader.getEntry(cardName)?.typeLine;
    this.element.innerHTML = `
      <span class="sh-preview-face"></span>
      <span class="sh-preview-copy">
        <small>Opponent casts${type ? ' / ' + escapeHtml(type) : ''}</small>
        <strong>${escapeHtml(description)}</strong>
        ${targets ? `<b>Targets ${escapeHtml(targets)}</b>` : ''}
        ${oracle ? `<span class="sh-preview-rules">${renderOracleTextHtml(oracle)}</span>` : ''}
        <small>Inspect card</small>
      </span>`;
    this.face = mountCardFace(this.element.querySelector('.sh-preview-face')!, { cardName }, 'inspect');
    // Let the scroll cues reserve space before measuring the target's lane.
    requestAnimationFrame(() => {
      if (this.queue[0] === current) this.revealTargets();
    });
    this.remainingMs = readingTime[speed];
    this.setPaused(false);
  }

  revealTargets(): void {
    const arena = this.element.parentElement;
    if (!arena || !this.active) return;
    for (const target of arena.querySelectorAll('.sh-seat-board .sh-preview-target')) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  setPaused(paused: boolean): void {
    if (!this.face) return;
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
      this.face?.dispose();
      this.face = undefined;
      this.queue.shift();
      this.showNext();
    }, this.remainingMs);
  }

  clear(): void {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.face?.dispose();
    this.face = undefined;
    this.queue = [];
    this.markTargets();
    this.element.remove();
  }
}
