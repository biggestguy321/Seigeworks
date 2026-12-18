// Piece glyphs shared by the 2D board, the side trays, the inspector and the rules diagrams.
// Each glyph is drawn in a 100 x 100 box with two layers:
//   .g-body   — the silhouette (filled with the side's "ink")
//   .g-detail — small cut-outs (eyes, stars, bands) filled with the token colour
// Colours come from CSS custom properties so one glyph serves both sides.

const SVGNS = 'http://www.w3.org/2000/svg';

export const GLYPHS = {
  monarch: `
    <path class="g-body" d="M17 70 L12 33 L31 49 L50 21 L69 49 L88 33 L83 70 Z"/>
    <rect class="g-body" x="16" y="74" width="68" height="11" rx="2.5"/>
    <circle class="g-body" cx="12" cy="29" r="5.5"/>
    <circle class="g-body" cx="50" cy="16" r="6.5"/>
    <circle class="g-body" cx="88" cy="29" r="5.5"/>
    <path class="g-detail" d="M50 46 L56 56 L50 66 L44 56 Z"/>
    <circle class="g-detail" cx="29" cy="60" r="3.2"/>
    <circle class="g-detail" cx="71" cy="60" r="3.2"/>`,
  dragon: `
    <path class="g-body" d="M22 91 C20 72 21 56 29 43 L10 12 L40 32 C49 28 58 29 65 34 L86 45
      C92 48 95 53 93 58 L70 61 L90 69 C85 76 74 78 63 75 C57 81 55 86 55 91 Z"/>
    <path class="g-body" d="M26 60 L12 56 L24 51 Z M25 74 L11 72 L23 66 Z M36 33 L33 18 L45 30 Z"/>
    <circle class="g-detail" cx="55" cy="43" r="4.2"/>
    <path class="g-detail" d="M84 50 L88 52 L84 54 Z"/>`,
  wizard: `
    <path class="g-body" d="M70 8 C58 13 50 24 45 36 C40 48 34 60 29 70 L73 70 C68 56 64 42 64 30 C64 22 66 15 70 8 Z"/>
    <ellipse class="g-body" cx="51" cy="75" rx="40" ry="10"/>
    <path class="g-detail" d="M53 39 L55.5 46 L62 48 L55.5 50.5 L53 57 L50.5 50.5 L44 48 L50.5 46 Z"/>
    <path class="g-detail" d="M31 66 C44 62 60 62 72 66 L73 70 L29 70 Z"/>`,
  archer: `
    <path class="g-stroke" fill="none" stroke-width="7.5" stroke-linecap="round" d="M36 10 C76 26 76 74 36 90"/>
    <path class="g-stroke" fill="none" stroke-width="2.6" d="M36 10 L36 90"/>
    <path class="g-stroke" fill="none" stroke-width="5" stroke-linecap="round" d="M16 50 L78 50"/>
    <path class="g-body" d="M92 50 L74 40 L78 50 L74 60 Z"/>
    <path class="g-body" d="M8 41 L22 46 L24 50 L10 50 Z M8 59 L22 54 L24 50 L10 50 Z"/>`,
  griffin: `
    <path class="g-body" d="M16 84 C18 54 38 26 84 12 C80 22 74 28 66 33 C76 33 84 31 92 28
      C86 41 76 46 64 48 C73 50 82 50 90 49 C82 60 68 64 55 64 C62 68 69 70 76 72
      C62 82 42 86 26 84 Z"/>
    <path class="g-detail" d="M30 74 C38 60 50 46 66 36 C54 48 44 60 36 76 Z"/>`,
  golem: `
    <path class="g-body" d="M24 30 L32 14 L68 14 L76 30 L82 86 L18 86 Z"/>
    <path class="g-detail" d="M33 38 L46 40 L46 47 L33 46 Z M54 40 L67 38 L67 46 L54 47 Z"/>
    <path class="g-detail" d="M40 62 L60 62 L58 67 L42 67 Z"/>
    <path class="g-detail" d="M70 20 L63 30 L68 33 L61 42 L64 33 L59 31 Z"/>`,
  soldier: `
    <path class="g-body" d="M50 9 C63 15 75 17 85 17 C86 52 74 76 50 91 C26 76 14 52 15 17 C25 17 37 15 50 9 Z"/>
    <path class="g-detail" d="M46 22 L54 22 L54 44 L74 44 L73 52 L54 52 L54 78 L50 81 L46 78 L46 52 L27 52 L26 44 L46 44 Z"/>`,
};

/** SVG markup for a glyph (body uses currentColor-like CSS vars). */
export function glyphSVG(type, side, { cls = '', title = '' } = {}) {
  const t = title ? `<title>${title}</title>` : '';
  return `<svg class="glyph glyph-${side} ${cls}" viewBox="0 0 100 100" aria-hidden="${title ? 'false' : 'true'}">${t}${GLYPHS[type] || ''}</svg>`;
}

/** A glyph as an SVG <g> element for embedding in a larger SVG (2D board, diagrams). */
export function glyphGroup(type, side, size = 1) {
  const g = document.createElementNS(SVGNS, 'g');
  g.setAttribute('class', `glyph glyph-${side}`);
  g.innerHTML = GLYPHS[type] || '';
  if (size !== 1) g.setAttribute('transform', `scale(${size})`);
  return g;
}

/** Round "game counter" token: disc + rim + glyph, in a 100x100 box centred at (50,50). */
export function tokenMarkup(type, side) {
  return `<g class="token token-${side}">
      <circle class="tk-shadow" cx="50" cy="54" r="44"/>
      <circle class="tk-disc" cx="50" cy="50" r="44"/>
      <circle class="tk-rim" cx="50" cy="50" r="40" fill="none"/>
      <g class="glyph glyph-${side}" transform="translate(19 19) scale(0.62)">${GLYPHS[type] || ''}</g>
    </g>`;
}

export function tokenSVG(type, side, cls = '') {
  return `<svg class="token-svg ${cls}" viewBox="0 0 100 100" aria-hidden="true">${tokenMarkup(type, side)}</svg>`;
}

export const SVG_NS = SVGNS;
