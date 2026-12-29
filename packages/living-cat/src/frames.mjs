// Single-source per-cat paper slip frame geometry & speech tail SVG builder shared by
// desktop companion (`lines.mjs`) and Cat Café web living room (`LivingRoomStage.tsx`).

export const CAT_FRAME_PAPER = '#fffbf6';

/**
 * Each cat's own frame parameters (packed by companion/scripts/pack-frames.py):
 * - k: page px per source drawing px
 * - line: [outer, inner] stroke distances from the drawing edge in source px
 * - ink: stroke color for the hand-drawn speech tail
 * - over: protrusion above the frame box in CSS px (e.g. naigai milk-foam dollop)
 */
export const CAT_FRAME_SPECS = Object.freeze({
  director: Object.freeze({
    k: 0.165,
    line: Object.freeze([1, 34]),
    ink: '#72301a',
    over: 0,
  }),
  xianxian: Object.freeze({
    k: 0.165,
    line: Object.freeze([6, 16]),
    ink: '#a9825c',
    over: 0,
  }),
  yanyan: Object.freeze({
    k: 0.105,
    line: Object.freeze([23, 50]),
    ink: '#2f2826',
    over: 0,
  }),
  naigai: Object.freeze({
    k: 0.115,
    line: Object.freeze([1, 29]),
    ink: '#f0b07d',
    over: 17,
  }),
});

export function getCatFrameSpec(bodyId) {
  return CAT_FRAME_SPECS[bodyId] ?? null;
}

/** Vertical inset (CSS px) anchoring the 20px-tall speech tail onto the inner border line. */
export function frameTailInsetPx(specOrId) {
  const spec = typeof specOrId === 'string' ? getCatFrameSpec(specOrId) : specOrId;
  if (!spec) return -16;
  return Number((spec.line[1] * spec.k - 20).toFixed(2));
}

/** Build the 22x20 inline SVG markup for a cat's paper slip speech tail (HTML5 inline SVG; no external URI). */
export function buildFrameTailSvg(specOrId) {
  const spec = typeof specOrId === 'string' ? getCatFrameSpec(specOrId) : specOrId;
  if (!spec) return '';
  const {
    k,
    line: [outer, inner],
    ink,
  } = spec;
  const wide = (inner - outer) * k;
  const y = Number((wide / 2).toFixed(2));
  const tipY = Number((y + 10).toFixed(2));
  const ctrlY = Number((y + 0.6).toFixed(2));
  const coverY = Number((y + 3).toFixed(2));
  const strokeW = Number(Math.max(1.1, wide * 0.92).toFixed(2));
  return `<svg viewBox="0 0 22 20" width="22" height="20" fill="${CAT_FRAME_PAPER}"><path d="M2 -.8H20V${y}L11 ${tipY}L2 ${y}Z"/><path d="M1.5 ${y}Q6 ${ctrlY} 11 ${tipY}Q16 ${ctrlY} 20.5 ${y}" stroke="${ink}" stroke-width="${strokeW}" stroke-linejoin="round" stroke-linecap="round"/><path d="M4 -.8H18L13.5 ${coverY}H8.5Z"/></svg>`;
}
