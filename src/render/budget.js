// The size a map, flow or sketch is rendered at: the picture drawn whole at the largest zoom up to 100% whose image the
// agent reads without downscaling (docs/architecture.md → Rendering). Pure.
import { RENDER_MAX_EDGE, RENDER_MAX_TOKENS } from '../limits.js';

/** Margin (px) around the picture on each side: at least the viewer's fit padding (`FIT_PAD` in MapView, `PAD` in ZoomStage), so the fit at this size draws at the planned scale. */
export const RENDER_MARGIN = 48;
const STEP = 0.005;
const TILE = 28;

/** The visual tokens the model counts for a `w`×`h` image. */
export const visualTokens = (w, h) => Math.ceil(w / TILE) * Math.ceil(h / TILE);

/**
 * `renderSize({width, height})` → `{width, height, scale}`: the page size that draws a picture of that natural size at
 * `scale` (≤ 1, a multiple of 0.005) with `RENDER_MARGIN` around it, the largest such scale within RENDER_MAX_EDGE and
 * RENDER_MAX_TOKENS.
 */
export function renderSize({ width: pw, height: ph }) {
  const size = (s) => ({ width: Math.ceil(pw * s + 2 * RENDER_MARGIN), height: Math.ceil(ph * s + 2 * RENDER_MARGIN) });
  const room = RENDER_MAX_EDGE - 2 * RENDER_MARGIN;
  // Integer steps of STEP, so the scale stays an exact multiple of it.
  let n = Math.floor(Math.min(1, room / pw, room / ph) / STEP + 1e-9);
  const fits = (k) => { const z = size(k * STEP); return z.width <= RENDER_MAX_EDGE && z.height <= RENDER_MAX_EDGE && visualTokens(z.width, z.height) <= RENDER_MAX_TOKENS; };
  while (n > 1 && !fits(n)) n -= 1;
  const scale = Number((n * STEP).toFixed(3));
  return { ...size(scale), scale };
}
