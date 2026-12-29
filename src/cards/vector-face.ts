/**
 * New Shandalar — Classic 1997 Fourth Edition / Beta Vector Frame Renderer (Cut Art).
 *
 * Lazy-imported ONLY when `CardViewMode === 'vector'`.
 * Renders an authentic 5:7 classic 1997 MTG frame (`viewBox="0 0 250 350"`) with:
 * - Warm off-white 4ED stock (or Beta black border for `lea`/`leb`/`2ed`)
 * - Mottled classic W/U/B/R/G/Artifact/Land/Multicolor frame tones
 * - Crisp `Goudy Medieval` title + right-aligned inline SVG mana pips
 * - Cut-art aperture (`x=20..230, y=42..204`) receiving ONLY Scryfall `art_crop`
 * - `MPlantin` type line (preserving printed-era Astral types) + rules from `pack0-display.json`
 * - Classic centered mana symbol watermark on Basic Lands
 * - Bold `tabular-nums` boxed P/T at lower right
 */

import './vector-face.css';
import {
  cardArtLoader,
  classifyCardTone,
  CLASSIC_FRAME_COLORS,
  type AcquiredCardArt,
  type ArtLoadPriority,
  type CardFrameTone,
  type CardManifestEntry,
} from './art-loader.ts';
import {
  createManaPipElement,
  createRulesTextFragment,
  parseManaTokens,
  type ManaPipSize,
} from './mana-svg.ts';
import type { CardFaceDensity, CardFaceModel } from './card-face.ts';

interface FrameMottleCue {
  readonly grainColor: string;
  readonly grainOpacity: number;
  readonly pinline: string;
}

const FRAME_MOTTLE_CUES: Readonly<Record<CardFrameTone, FrameMottleCue>> = {
  W: { grainColor: '#a6936c', grainOpacity: 0.22, pinline: '#7d6b47' },
  U: { grainColor: '#5c95d6', grainOpacity: 0.24, pinline: '#132a4c' },
  B: { grainColor: '#6d5b7a', grainOpacity: 0.24, pinline: '#16111a' },
  R: { grainColor: '#d16b4a', grainOpacity: 0.22, pinline: '#4d170e' },
  G: { grainColor: '#529b65', grainOpacity: 0.24, pinline: '#12301b' },
  artifact: { grainColor: '#b9a384', grainOpacity: 0.22, pinline: '#3d3020' },
  land: { grainColor: '#c2a676', grainOpacity: 0.24, pinline: '#3f321e' },
  multi: { grainColor: '#e4c472', grainOpacity: 0.25, pinline: '#594214' },
};

const BASIC_LAND_SYMBOL: Readonly<Record<string, string>> = {
  plains: 'W',
  island: 'U',
  swamp: 'B',
  mountain: 'R',
  forest: 'G',
};

let svgUidCounter = 0;

function isBetaBorderSet(preferredSet?: string): boolean {
  const s = (preferredSet ?? '').toLowerCase();
  return s === 'lea' || s === 'leb' || s === '2ed';
}

function buildFrameSvgMarkup(tone: CardFrameTone, betaBorder: boolean, uid: string): string {
  const p = CLASSIC_FRAME_COLORS[tone] ?? CLASSIC_FRAME_COLORS.artifact;
  const cue = FRAME_MOTTLE_CUES[tone] ?? FRAME_MOTTLE_CUES.artifact;
  const outerFill = betaBorder ? '#17130f' : p.outer;
  const patternId = `vf-grain-${uid}`;

  return [
    `<svg class="sh-vface-svg" viewBox="0 0 250 350" preserveAspectRatio="none" aria-hidden="true" focusable="false">`,
    `<defs>`,
    `<pattern id="${patternId}" width="16" height="16" patternUnits="userSpaceOnUse">`,
    `<rect width="16" height="16" fill="${p.frame}"/>`,
    `<circle cx="3" cy="4" r="1.4" fill="${cue.grainColor}" opacity="${cue.grainOpacity}"/>`,
    `<circle cx="11" cy="2" r="1.1" fill="#000000" opacity="0.08"/>`,
    `<circle cx="13" cy="10" r="1.6" fill="${cue.grainColor}" opacity="${cue.grainOpacity * 0.9}"/>`,
    `<circle cx="6" cy="13" r="1.2" fill="#ffffff" opacity="0.07"/>`,
    `<path d="M0 9 Q4 7 8 9 T16 9" fill="none" stroke="${cue.grainColor}" stroke-width="0.7" opacity="${cue.grainOpacity * 0.65}"/>`,
    `</pattern>`,
    `</defs>`,
    // Outer card stock (4ED warm off-white or Beta black)
    `<rect x="0" y="0" width="250" height="350" rx="10" fill="${outerFill}"/>`,
    // Dark hairline at 10
    `<rect x="10" y="10" width="230" height="330" rx="4.5" fill="none" stroke="#18130e" stroke-width="1.6"/>`,
    // Mottled colored frame inside 11
    `<rect x="11" y="11" width="228" height="328" rx="4" fill="url(#${patternId})"/>`,
    // Second lighter inset bevel at 13
    `<rect x="13" y="13" width="224" height="324" rx="3" fill="none" stroke="rgba(255,248,230,0.34)" stroke-width="1"/>`,
    // Title bar parchment well (x=19..231, y=18..39)
    `<rect x="19" y="18" width="212" height="21" rx="1.5" fill="${p.box}" stroke="${cue.pinline}" stroke-width="1.4"/>`,
    // Art aperture engraved frame (x=20..230, y=42..204)
    `<rect x="19" y="41" width="212" height="164" fill="#17120d"/>`,
    `<rect x="20" y="42" width="210" height="162" fill="${p.inner}" stroke="${p.accent}" stroke-opacity="0.45" stroke-width="1"/>`,
    // Type bar parchment well (x=19..231, y=207..227)
    `<rect x="19" y="207" width="212" height="20" rx="1.5" fill="${p.box}" stroke="${cue.pinline}" stroke-width="1.4"/>`,
    // Rules parchment well (x=20..230, y=230..315)
    `<rect x="20" y="230" width="210" height="85" rx="1" fill="${p.box}" stroke="${cue.pinline}" stroke-width="1.5"/>`,
    `<rect x="21.5" y="231.5" width="207" height="82" rx="0.5" fill="none" stroke="rgba(255,252,240,0.45)" stroke-width="0.8"/>`,
    // Classic subtle bottom baseline rule
    `<line x1="22" y1="327" x2="178" y2="327" stroke="rgba(255,245,220,0.22)" stroke-width="0.8"/>`,
    `</svg>`,
  ].join('');
}

function buildArtOrnamentSvg(tone: CardFrameTone): string {
  const p = CLASSIC_FRAME_COLORS[tone] ?? CLASSIC_FRAME_COLORS.artifact;
  return [
    `<svg class="sh-vface-art-ornament" viewBox="0 0 210 162" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">`,
    `<rect width="210" height="162" fill="${p.inner}"/>`,
    `<circle cx="105" cy="81" r="46" fill="${p.accent}" opacity="0.22"/>`,
    `<circle cx="105" cy="81" r="31" fill="none" stroke="${p.box}" stroke-width="1.6" opacity="0.48"/>`,
    `<polygon points="105,46 130,81 105,116 80,81" fill="none" stroke="${p.box}" stroke-width="1.2" opacity="0.42"/>`,
    `<line x1="22" y1="81" x2="188" y2="81" stroke="${p.box}" stroke-width="0.8" opacity="0.24"/>`,
    `</svg>`,
  ].join('');
}

export interface VectorFaceInstance {
  readonly root: HTMLElement;
  update(model: CardFaceModel, density: CardFaceDensity): void;
  dispose(): void;
}

/**
 * Mounts an authentic 1997 Vector Frame inside `container`, fetching ONLY `art_crop`
 * into the inner art aperture and lazily reading rules text from `pack0-display.json`.
 */
export function createVectorFace(
  container: HTMLElement,
  initialModel: CardFaceModel,
  initialDensity: CardFaceDensity,
): VectorFaceInstance {
  const uid = String(++svgUidCounter);
  let disposed = false;
  let currentModel = initialModel;
  let currentDensity = initialDensity;
  let renderSeq = 0;
  let activeArt: AcquiredCardArt | null = null;

  const root = document.createElement('div');
  root.className = 'sh-vface';
  root.dataset.cardRenderMode = 'vector';

  const frameHost = document.createElement('div');
  frameHost.style.cssText = 'position:absolute;inset:0;pointer-events:none;';

  const header = document.createElement('div');
  header.className = 'sh-vface-header';

  const titleEl = document.createElement('span');
  titleEl.className = 'sh-vface-title';

  const costEl = document.createElement('span');
  costEl.className = 'sh-vface-cost';

  header.append(titleEl, costEl);

  const artWell = document.createElement('div');
  artWell.className = 'sh-vface-artwell';
  artWell.dataset.artState = 'loading';

  const ornamentHost = document.createElement('div');
  ornamentHost.style.cssText = 'position:absolute;inset:0;pointer-events:none;';

  const artImg = document.createElement('img');
  artImg.className = 'sh-vface-art-img';
  artImg.alt = '';
  artImg.draggable = false;
  artImg.decoding = 'async';

  artWell.append(ornamentHost, artImg);

  const typeBar = document.createElement('div');
  typeBar.className = 'sh-vface-typebar';

  const typeEl = document.createElement('span');
  typeEl.className = 'sh-vface-type';
  typeBar.appendChild(typeEl);

  const rulesBox = document.createElement('div');
  rulesBox.className = 'sh-vface-rulesbox';

  const ptEl = document.createElement('div');
  ptEl.className = 'sh-vface-pt';
  ptEl.hidden = true;

  root.append(frameHost, header, artWell, typeBar, rulesBox, ptEl);
  container.replaceChildren(root);

  let lastFrameKey = '';
  let lastArtKey = '';

  const releaseArt = (): void => {
    if (activeArt) {
      activeArt.release();
      activeArt = null;
    }
  };

  const applyRules = (model: CardFaceModel, entry?: CardManifestEntry): void => {
    const basicSym = BASIC_LAND_SYMBOL[model.cardName.trim().toLowerCase()];
    const oracle =
      model.oracleText !== undefined
        ? model.oracleText
        : cardArtLoader.getOracleText(model.cardName) ?? entry?.oracleText ?? '';

    // Keep all ability lines. Leave parenthetical reminder text for Inspect.
    const short = oracle.replace(/\s*\([^()]*\)/g, '').trim();
    const trimmed = currentDensity === 'inspect' || !short ? oracle.trim() : short;
    const len = trimmed.length;
    rulesBox.replaceChildren();
    root.classList.toggle('is-rules-md', len > 75 && len <= 145);
    root.classList.toggle('is-rules-lg', len > 145 && len <= 230);
    root.classList.toggle('is-rules-xl', len > 230);
    root.classList.toggle('is-long-rules', len > 145);

    if (len > 0) {
      rulesBox.appendChild(createRulesTextFragment(trimmed));
      return;
    }

    if (basicSym) {
      const mark = document.createElement('div');
      mark.className = 'sh-vface-land-mark';
      mark.appendChild(createManaPipElement(basicSym, { size: 'md' }));
      rulesBox.appendChild(mark);
    }
  };

  const render = (model: CardFaceModel, density: CardFaceDensity): void => {
    if (disposed) return;
    currentModel = model;
    currentDensity = density;
    const seq = ++renderSeq;

    const entry = cardArtLoader.getEntry(model.cardName);
    const tone = classifyCardTone(model, entry);
    const p = CLASSIC_FRAME_COLORS[tone] ?? CLASSIC_FRAME_COLORS.artifact;
    const betaBorder = isBetaBorderSet(model.preferredSet ?? entry?.preferredSet);

    root.classList.toggle('is-beta', betaBorder);
    root.classList.toggle('is-inspect', density === 'inspect');
    root.classList.toggle('is-long-title', (model.cardName || '').length >= 20);
    root.dataset.cardDensity = density;
    root.style.setProperty('--vf-ink', p.ink);
    root.style.setProperty('--vf-box', p.box);
    root.style.setProperty('--vf-inner', p.inner);

    const frameKey = `${tone}:${betaBorder ? 'b' : 'w'}`;
    if (frameKey !== lastFrameKey) {
      lastFrameKey = frameKey;
      frameHost.innerHTML = buildFrameSvgMarkup(tone, betaBorder, uid);
      ornamentHost.innerHTML = buildArtOrnamentSvg(tone);
    }

    titleEl.textContent = model.cardName || entry?.name || '';

    const manaCost = model.manaCost ?? entry?.manaCost ?? '';
    const tokens = parseManaTokens(manaCost);
    const pipSize: ManaPipSize =
      density === 'inspect' ? 'md' : density === 'hand' ? 'sm' : 'xs';
    costEl.replaceChildren(...tokens.map((tok) => createManaPipElement(tok, { size: pipSize })));

    typeEl.textContent = model.typeLine ?? entry?.typeLine ?? '';

    const power = model.power !== undefined ? model.power : entry?.power ?? null;
    const toughness = model.toughness !== undefined ? model.toughness : entry?.toughness ?? null;
    if (power !== null && toughness !== null && power !== '' && toughness !== '') {
      ptEl.hidden = false;
      ptEl.textContent = `${power}/${toughness}`;
      root.classList.add('has-pt');
    } else {
      ptEl.hidden = true;
      ptEl.textContent = '';
      root.classList.remove('has-pt');
    }

    applyRules(model, entry);

    // Lazily load `pack0-display.json` once if rules aren't populated yet
    if (model.oracleText === undefined && !cardArtLoader.hasOracleTextLoaded(model.cardName)) {
      void cardArtLoader.ensureDisplayRulesLoaded().then(() => {
        if (disposed || seq !== renderSeq) return;
        applyRules(currentModel, cardArtLoader.getEntry(currentModel.cardName));
      });
    }

    // Load ONLY Scryfall `art_crop` into the cut-art aperture
    const plan = cardArtLoader.planFaceArt(model, 'vector');
    const nextArtKey = plan?.key ?? '';
    if (nextArtKey && nextArtKey === lastArtKey && activeArt) {
      artWell.dataset.artState = 'loaded';
      return;
    }

    lastArtKey = nextArtKey;
    releaseArt();
    artImg.removeAttribute('src');
    artImg.removeAttribute('srcset');
    artWell.dataset.artState = 'loading';

    const priority: ArtLoadPriority = density === 'inspect' ? 0 : 1;
    void cardArtLoader.acquireCardArt(model, priority).then((acquired) => {
      if (disposed || seq !== renderSeq) {
        acquired?.release();
        return;
      }
      if (!acquired || acquired.variant !== 'art_crop') {
        acquired?.release();
        artWell.dataset.artState = 'fallback';
        return;
      }
      releaseArt();
      activeArt = acquired;
      lastArtKey = acquired.key;
      artImg.onload = () => {
        if (!disposed && seq === renderSeq) {
          artWell.dataset.artState = 'loaded';
        }
      };
      artImg.onerror = () => {
        if (!disposed && seq === renderSeq) {
          artWell.dataset.artState = 'fallback';
        }
      };
      artImg.src = acquired.url;
      if (artImg.complete && artImg.naturalWidth > 0) {
        artWell.dataset.artState = 'loaded';
      }
    });
  };

  render(initialModel, initialDensity);

  return {
    root,
    update: (nextModel, nextDensity) => render(nextModel, nextDensity),
    dispose: () => {
      disposed = true;
      renderSeq += 1;
      releaseArt();
      artImg.onload = null;
      artImg.onerror = null;
      artImg.removeAttribute('src');
      root.remove();
    },
  };
}
