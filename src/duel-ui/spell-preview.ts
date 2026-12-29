import { cardArtLoader, mountCardFace, type CardFaceHandle } from '../cards';
import type { DuelSpeedMode } from './duel-screen';
import { escapeHtml, renderOracleTextHtml } from './card-view';

interface SpellNotice {
  cardName: string;
  description: string;
  targets: string;
  speed: DuelSpeedMode;
}

const readingTime = { '1x': 2600, '2x': 1550, instant: 900 };

export class SpellPreview {
  private queue: SpellNotice[] = [];
  private face?: CardFaceHandle;
  private timer?: number;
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

  attach(lanes: HTMLElement): void {
    if (!this.active) return;
    lanes.appendChild(this.element);
    if (!this.face) this.showNext();
  }

  private showNext(): void {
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
    this.timer = window.setTimeout(() => {
      this.face?.dispose();
      this.face = undefined;
      this.queue.shift();
      this.showNext();
    }, readingTime[speed]);
  }

  clear(): void {
    window.clearTimeout(this.timer);
    this.face?.dispose();
    this.face = undefined;
    this.queue = [];
    this.element.remove();
  }
}
