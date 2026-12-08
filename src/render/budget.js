// The size a map, flow or sketch is rendered at: the picture drawn whole at the largest zoom up to 100% whose image the
// agent reads without downscaling (docs/architecture.md → Rendering). Pure.
import { RENDER_MAX_EDGE, RENDER_MAX_TOKENS } from '../limits.js';

/** Margin (px) around the picture on each side: at least the viewer's fit padding (`FIT_PAD` in MapView, `PAD` in
 *  ZoomStage), so the viewer's fit at this size draws the picture whole at `scale` or slightly above it (a smaller
 *  padding leaves it more room). The zoom actually drawn is what the page reports and the reply carries. */
export const RENDER_MARGIN = 48;
const STEP = 0.005;
const TILE = 28;

/** The visual tokens the model counts for a `w`×`h` image. */
export const visualTokens = (w, h) => Math.ceil(w / TILE) * Math.ceil(h / TILE);

/**
 * `renderSize({width, height})` → `{width, height, scale}`: the page size that holds a picture of that natural size at
 * `scale` (0 < scale ≤ 1) with `RENDER_MARGIN` around it, within RENDER_MAX_EDGE and RENDER_MAX_TOKENS. The scale is
 * the largest multiple of 0.005 that fits; a picture too large for 0.005 gets the largest scale below it that fits.
 */
export function renderSize({ width: pw, height: ph }) {
  const size = (s) => ({ width: Math.ceil(pw * s + 2 * RENDER_MARGIN), height: Math.ceil(ph * s + 2 * RENDER_MARGIN) });
  // Monotone in s: a larger scale never gives a smaller image.
  const fits = (s) => { const z = size(s); return z.width <= RENDER_MAX_EDGE && z.height <= RENDER_MAX_EDGE && visualTokens(z.width, z.height) <= RENDER_MAX_TOKENS; };
  const room = RENDER_MAX_EDGE - 2 * RENDER_MARGIN;
  // Integer steps of STEP, so the scale stays an exact multiple of it.
  let n = Math.floor(Math.min(1, room / pw, room / ph) / STEP + 1e-9);
  while (n > 0 && !fits(n * STEP)) n -= 1;
  if (n > 0) {
    const scale = Number((n * STEP).toFixed(3));
    return { ...size(scale), scale };
  }
  // Below the grid: bisect (0, STEP) for the largest scale that fits.
  let lo = 0;
  let hi = STEP;
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid; else hi = mid;
  }
  if (!(lo > 0)) throw new Error(`renderSize: no positive scale fits a ${pw}x${ph} picture in the image budget`);
  return { ...size(lo), scale: lo };
}
