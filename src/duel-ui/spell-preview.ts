import { cardArtLoader, mountCardFace, type CardFaceHandle } from '../cards';
import { DUEL_SPEEDS, type DuelSpeedMode } from './pacing';
import type { LocalRect } from './duel-vfx';

interface SpellNotice {
  cardName: string;
  description: string;
  targets: readonly { id: string; label: string }[];
  speed: DuelSpeedMode;
}

export class SpellPreview {
  private queue: SpellNotice[] = [];
  private face?: CardFaceHandle;
  private timer?: number;
  private expiresAt = 0;
  private remainingMs = 0;
  private readonly element = document.createElement('button');
  private readonly art = document.createElement('span');
  private readonly heading = document.createElement('strong');
  private readonly caption = document.createElement('span');
  private readonly rules = document.createElement('span');

  constructor(
    private readonly inspect: (name: string) => void,
    private readonly onFinished: () => void,
    private readonly redraw: () => void,
  ) {
    this.element.type = 'button';
    this.element.className = 'sh-spell-preview';
    this.art.className = 'sh-preview-art';
    this.caption.className = 'sh-preview-caption';
    this.rules.className = 'sh-preview-rules';
    this.element.append(this.heading, this.art, this.caption, this.rules);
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
    arena.append(this.element);
    if (!this.face) this.showNext();
  }

  origin(root: DOMRect): LocalRect | null {
    if (!this.face) return null;
    const r = this.art.getBoundingClientRect();
    const x = r.left - root.left;
    const y = r.top - root.top;
    return { x, y, width: r.width, height: r.height, cx: x + r.width / 2, cy: y + r.height / 2 };
  }

  private showNext(): void {
    this.face?.dispose();
    this.face = undefined;
    this.clearTargets();
    const current = this.queue[0];
    if (!current) {
      this.element.remove();
      this.onFinished();
      return;
    }
    const { cardName, description, targets, speed } = current;
    const entry = cardArtLoader.getEntry(cardName);
    this.heading.textContent = 'Foe casts ' + description;
    this.caption.textContent = targets.map(target => target.label).join(', ');
    this.rules.textContent = cardArtLoader.getOracleText(cardName) ?? '';
    this.element.dataset.cardName = cardName;
    this.face = mountCardFace(this.art, {
      cardName, typeLine: entry?.typeLine, manaCost: entry?.manaCost, colors: entry?.colors,
      oracleText: cardArtLoader.getOracleText(cardName), power: entry?.power, toughness: entry?.toughness,
    }, 'inspect');
    requestAnimationFrame(() => {
      if (this.queue[0] !== current) return;
      this.revealTargets();
      this.redraw();
    });
    this.remainingMs = DUEL_SPEEDS[speed].previewMs;
    this.setPaused(false);
  }

  private targetElement(id: string): HTMLElement | null {
    const table = this.element.closest('.sh-1997-layout');
    if (!table) return null;
    const key = CSS.escape(id);
    const nodes = table.querySelectorAll<HTMLElement>(
      `.sh-portrait-btn[data-seat-target="${key}"], [data-object-id="${key}"]`);
    for (const node of nodes) {
      if (node.offsetWidth) return node;
      const pile = node.closest('.sh-land-pile, .sh-enchanted');
      const trigger = pile?.querySelector<HTMLElement>('.sh-land-card, .sh-aura-more');
      if (trigger?.offsetWidth) return trigger;
    }
    return null;
  }

  revealTargets(): void {
    for (const { id } of this.queue[0]?.targets ?? []) {
      const node = this.targetElement(id);
      if (node?.closest('.sh-seat-board, .sh-stack-cascade')) {
        node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }

  private clearTargets(): void {
    const table = this.element.closest('.sh-1997-layout');
    table?.querySelectorAll('.sh-preview-target').forEach(el => el.classList.remove('sh-preview-target'));
    table?.querySelectorAll('.sh-preview-ref').forEach(el => el.remove());
  }

  arrows(root: DOMRect): string {
    const strip = this.element.parentElement?.querySelector('.sh-opp-hand-strip');
    const source = this.origin(root);
    if (!strip || !source) return '';
    this.clearTargets();
    const destinations = (this.queue[0]?.targets ?? []).map(({ id, label }) => {
      let node = this.targetElement(id);
      const rect = node?.getBoundingClientRect();
      const clip = node?.closest('.sh-seat-board, .sh-stack-cascade')?.getBoundingClientRect();
      // A phone has no cascade. Give each hidden stack entry or offscreen
      // object its own named endpoint, never the unrelated top spell.
      if (!node || (rect && clip && (rect.left + rect.width / 2 < clip.left || rect.left + rect.width / 2 > clip.right ||
          rect.top + rect.height / 2 < clip.top || rect.top + rect.height / 2 > clip.bottom))) {
        node = document.createElement('span');
        node.className = 'sh-preview-ref';
        node.textContent = label;
        strip.prepend(node);
      }
      node.classList.add('sh-preview-target');
      return node;
    });
    const divider = this.element.parentElement?.querySelector('.sh-felt-divider')?.getBoundingClientRect();
    const corner = this.element.getBoundingClientRect().left - root.left - 3;
    return destinations.map(node => {
      const to = node.getBoundingClientRect();
      const { x, cy } = source;
      const underStats = node.closest('[data-zone="opp-board"]') && node.closest('.sh-card-slot')?.querySelector('.sh-pt-override');
      const tx = to.left + to.width * (underStats ? .25 : .5) - root.left;
      const ty = to.top + to.height / 2 - root.top;
      // Travel between seats before turning into the target. Leave the
      // lower-right stat boxes unobstructed, even with a corner preview.
      const y = divider ? divider.top + divider.height / 2 - root.top : cy;
      const vertical = !node.closest('.sh-stack-cascade') && Math.abs(y - ty) > to.height / 2;
      const endX = vertical ? tx : to.right - root.left;
      const endY = vertical ? ty + Math.sign(y - ty) * to.height / 2 : ty;
      const turn = Math.min(20, Math.abs(x - endX) / 2, Math.abs(y - endY) / 2);
      const curve = vertical ? `H${endX + turn} Q${endX} ${y} ${endX} ${y + Math.sign(endY - y) * turn} V${endY}`
        : `Q${(x + endX) / 2} ${ty} ${endX} ${ty}`;
      return `<path class="sh-svg-line is-preview" d="M${x} ${cy} H${corner} V${y} ${curve}" marker-end="url(#sh-arrow-tgt)"/>`;
    }).join('');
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
    this.clearTargets();
    this.element.remove();
  }
}
