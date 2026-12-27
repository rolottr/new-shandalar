/**
 * New Shandalar — Labeled Classic 1997 Inline SVG Mana Pips & Rules-Text Tokenizer.
 *
 * Covers every observed braced token in Pack-0 (`W`, `U`, `B`, `R`, `G`, `C`, `T`, `X`,
 * and `0`–`10` including atomic `10`) plus graceful numeric/letter fallback.
 * Uses flat classic 1997 disc colors with dark ink (`currentColor`) vector glyph paths
 * and accessible `aria-label`s. Zero external fonts inside SVG data URIs.
 */

export type ManaPipSize = 'xs' | 'sm' | 'md' | 'inline';

interface ManaDiscStyle {
  readonly bg: string;
  readonly fg: string;
  readonly label: string;
  readonly glyphSvg: string;
}

const CLASSIC_DISC_PALETTE: Readonly<Record<string, ManaDiscStyle>> = {
  W: {
    bg: '#f6f0d8',
    fg: '#1a140c',
    label: 'White mana',
    // Classic 8-ray sunburst with inner ring
    glyphSvg:
      '<circle cx="12" cy="12" r="4.1" fill="currentColor"/>' +
      '<g stroke="currentColor" stroke-width="1.65" stroke-linecap="round">' +
      '<line x1="12" y1="3.4" x2="12" y2="5.7"/>' +
      '<line x1="12" y1="18.3" x2="12" y2="20.6"/>' +
      '<line x1="3.4" y1="12" x2="5.7" y2="12"/>' +
      '<line x1="18.3" y1="12" x2="20.6" y2="12"/>' +
      '<line x1="5.9" y1="5.9" x2="7.5" y2="7.5"/>' +
      '<line x1="16.5" y1="16.5" x2="18.1" y2="18.1"/>' +
      '<line x1="18.1" y1="5.9" x2="16.5" y2="7.5"/>' +
      '<line x1="7.5" y1="16.5" x2="5.9" y2="18.1"/>' +
      '</g>',
  },
  U: {
    bg: '#8bc4ee',
    fg: '#0d1b2c',
    label: 'Blue mana',
    // Classic 1997 water droplet
    glyphSvg:
      '<path fill="currentColor" d="M12 3.6C12 3.6 6.8 10.6 6.8 14.3a5.2 5.2 0 1 0 10.4 0C17.2 10.6 12 3.6 12 3.6zm-1.4 13.7a2.6 2.6 0 0 1-1.9-2.8c.1-.5.7-.5.9 0 .3 1 1 1.7 1.8 2 .5.2.1 1-.8.8z"/>',
  },
  B: {
    bg: '#aba0b4',
    fg: '#15101a',
    label: 'Black mana',
    // Classic 1997 skull
    glyphSvg:
      '<path fill="currentColor" d="M12 4.2c-4.1 0-6.8 2.8-6.8 6.4 0 2.1 1.1 3.9 2.7 4.9v2.3c0 .8.6 1.4 1.4 1.4h5.4c.8 0 1.4-.6 1.4-1.4v-2.3c1.6-1 2.7-2.8 2.7-4.9 0-3.6-2.7-6.4-6.8-6.4z"/>' +
      '<circle cx="9.6" cy="11.1" r="1.6" fill="#aba0b4"/>' +
      '<circle cx="14.4" cy="11.1" r="1.6" fill="#aba0b4"/>' +
      '<path fill="#aba0b4" d="M11.3 14.7h1.4l-.7-1.9z"/>' +
      '<rect x="9.6" y="16.7" width="1.1" height="2" fill="#aba0b4"/>' +
      '<rect x="11.45" y="16.7" width="1.1" height="2" fill="#aba0b4"/>' +
      '<rect x="13.3" y="16.7" width="1.1" height="2" fill="#aba0b4"/>',
  },
  R: {
    bg: '#ec9c7e',
    fg: '#250e08',
    label: 'Red mana',
    // Classic 1997 curling fireball/flame
    glyphSvg:
      '<path fill="currentColor" d="M13.5 3.6c.4 2.4-1.2 3.8-2.2 5.2-.9 1.2-1.1 2.5-.2 3.6.3-.9 1-1.6 1.9-2.1-.1 1.9 1.6 2.8 1.6 4.7 0 2-1.3 3.7-3.4 4.1 3.7.3 6.8-2.4 6.8-6.4 0-3.5-2.1-6.5-4.5-9.1z"/>' +
      '<path fill="currentColor" d="M9.6 7.4C7.3 9.2 6 11.7 6 14.2c0 3.3 2.5 5.4 5.7 5.5-2.1-.7-3.2-2.2-3.2-4 0-1.6.9-2.8 1.8-4-.8-1.4-.9-2.9-.7-4.3z"/>',
  },
  G: {
    bg: '#8bc79c',
    fg: '#0e2115',
    label: 'Green mana',
    // Classic 1997 ancient gnarled tree
    glyphSvg:
      '<path fill="currentColor" d="M12 4.1c-2 0-3.5 1.1-4.1 2.6-1.7.3-3 1.7-3 3.4 0 1.8 1.4 3.3 3.3 3.4.6.6 1.5 1 2.5 1.1v3.2l-2.3 1.7h7.2l-2.3-1.7v-3.2c1-.1 1.9-.5 2.5-1.1 1.9-.1 3.3-1.6 3.3-3.4 0-1.7-1.3-3.1-3-3.4-.6-1.5-2.1-2.6-4.1-2.6z"/>',
  },
  C: {
    bg: '#cbc4b6',
    fg: '#1a1510',
    label: 'Colorless mana',
    // Classic 4-point diamond star
    glyphSvg:
      '<path fill="currentColor" d="M12 3.8L14.9 9.1L20.2 12L14.9 14.9L12 20.2L9.1 14.9L3.8 12L9.1 9.1Z"/>',
  },
  T: {
    bg: '#cbc4b6',
    fg: '#1a1510',
    label: 'Tap',
    // Classic curved clockwise tap arrow
    glyphSvg:
      '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M7.4 16.4A6.1 6.1 0 1 1 17.5 10.6"/>' +
      '<polygon fill="currentColor" points="19.9,11.6 14.2,11.9 17.5,7.2"/>',
  },
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeManaToken(rawToken: string): string {
  return rawToken.trim().replace(/^\{|\}$/g, '').toUpperCase();
}

/**
 * Parses braced (`{2}{W}{W}`, `{10}`, `{X}{R}`) or space-separated (`1 G G`) mana strings
 * into normalized atomic tokens (preserving `10` as a single token).
 */
export function parseManaTokens(manaCost: string): string[] {
  if (!manaCost) return [];
  const braced = manaCost.match(/\{([^}]+)\}/g);
  if (braced && braced.length > 0) {
    return braced.map(normalizeManaToken).filter(Boolean);
  }
  return manaCost
    .trim()
    .split(/\s+/)
    .map(normalizeManaToken)
    .filter(Boolean);
}

export function manaSymbolAriaLabel(rawToken: string): string {
  const token = normalizeManaToken(rawToken);
  const preset = CLASSIC_DISC_PALETTE[token];
  if (preset) return preset.label;
  if (token === 'X') return 'X generic mana';
  if (/^\d+$/.test(token)) return `${token} generic mana`;
  return `${token} mana`;
}

function buildManaSvgInner(token: string): { bg: string; fg: string; inner: string } {
  const preset = CLASSIC_DISC_PALETTE[token];
  if (preset) {
    return { bg: preset.bg, fg: preset.fg, inner: preset.glyphSvg };
  }
  const safe = escapeHtml(token.slice(0, 3));
  const fontSize = safe.length >= 2 ? '12.5' : '15.2';
  const y = safe.length >= 2 ? '16.2' : '17.1';
  return {
    bg: '#cbc4b6',
    fg: '#181410',
    inner: `<text x="12" y="${y}" text-anchor="middle" fill="currentColor" font-family="'Inter',system-ui,sans-serif" font-weight="800" font-size="${fontSize}" letter-spacing="-0.6">${safe}</text>`,
  };
}

/**
 * Renders a single accessible flat-disc classic 1997 inline SVG mana pip.
 */
export function renderManaPipHtml(
  rawToken: string,
  options: { readonly size?: ManaPipSize } = {},
): string {
  const token = normalizeManaToken(rawToken);
  if (!token) return '';
  const size = options.size ?? 'sm';
  const aria = escapeHtml(manaSymbolAriaLabel(token));
  const { bg, fg, inner } = buildManaSvgInner(token);
  return (
    `<span class="sh-mpip sh-mpip-${size}" role="img" aria-label="${aria}" title="${aria}" style="color:${fg}">` +
    `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">` +
    `<circle cx="12" cy="12" r="11" fill="${bg}" stroke="#16120d" stroke-width="1.5"/>` +
    inner +
    `</svg></span>`
  );
}

export function createManaPipElement(
  rawToken: string,
  options: { readonly size?: ManaPipSize } = {},
): HTMLSpanElement {
  const wrap = document.createElement('span');
  wrap.innerHTML = renderManaPipHtml(rawToken, options);
  return (wrap.firstElementChild as HTMLSpanElement) ?? wrap;
}

export function renderManaCostPipsHtml(
  manaCost: string,
  options: { readonly size?: ManaPipSize } = {},
): string {
  const tokens = parseManaTokens(manaCost);
  if (tokens.length === 0) return '';
  return tokens.map((tok) => renderManaPipHtml(tok, options)).join('');
}

/**
 * Tokenizes Oracle rules text containing `{W}`, `{10}`, `{T}`, etc. and real newlines
 * into escaped HTML paragraphs with inline classic 1997 SVG mana pips.
 */
export function renderRulesTextWithManaHtml(oracleText: string): string {
  if (!oracleText) return '';
  const paragraphs = oracleText.split(/\r?\n/);
  return paragraphs
    .map((para) => {
      const trimmed = para.trim();
      if (!trimmed) return '';
      const parts: string[] = [];
      let lastIndex = 0;
      const tokenRe = /\{([^}]+)\}/g;
      let match: RegExpExecArray | null;
      while ((match = tokenRe.exec(trimmed)) !== null) {
        if (match.index > lastIndex) {
          parts.push(escapeHtml(trimmed.slice(lastIndex, match.index)));
        }
        parts.push(renderManaPipHtml(match[1] ?? '', { size: 'inline' }));
        lastIndex = tokenRe.lastIndex;
      }
      if (lastIndex < trimmed.length) {
        parts.push(escapeHtml(trimmed.slice(lastIndex)));
      }
      return `<p class="sh-vface-para">${parts.join('')}</p>`;
    })
    .filter(Boolean)
    .join('');
}

/**
 * Safe DOM-node builder for Oracle rules text (escaped Text nodes + inline SVG pip spans).
 */
export function createRulesTextFragment(oracleText: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  if (!oracleText) return frag;
  const paragraphs = oracleText.split(/\r?\n/);
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const p = document.createElement('p');
    p.className = 'sh-vface-para';
    let lastIndex = 0;
    const tokenRe = /\{([^}]+)\}/g;
    let match: RegExpExecArray | null;
    while ((match = tokenRe.exec(trimmed)) !== null) {
      if (match.index > lastIndex) {
        p.appendChild(document.createTextNode(trimmed.slice(lastIndex, match.index)));
      }
      p.appendChild(createManaPipElement(match[1] ?? '', { size: 'inline' }));
      lastIndex = tokenRe.lastIndex;
    }
    if (lastIndex < trimmed.length) {
      p.appendChild(document.createTextNode(trimmed.slice(lastIndex)));
    }
    frag.appendChild(p);
  }
  return frag;
}
