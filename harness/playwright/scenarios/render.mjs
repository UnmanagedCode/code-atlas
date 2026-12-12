// render_view through the backend's MCP endpoint, in the theme of the run. The diagrams (the sample sketches, the
// conductor's map and flow) render once each, sized to their picture: each must be `state: ready`, within
// RENDER_MAX_EDGE and RENDER_MAX_TOKENS, and report its `scale`; each PNG is copied to out/render-<view>-<theme>.png.
// The shop canvas renders at 1920×1080 and 3440×1440, copied to out/render-<view>-<viewport>-<theme>.png. Compare them
// with the viewer's own screenshots (golden, widescreen). In transition mode (shop's TRANSITION): the map and the flow
// after, the sketch on both sides, and the canvas after at both viewports, each `state: ready`, copied to
// out/render-<view>-<side>[-<viewport>]-<theme>.png. The classes project's class view renders plain and after its transition, and the
// sequences project's long sequence view likewise, each publishing its picture's natural size.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RENDER_MAX_EDGE, RENDER_MAX_TOKENS } from '../../../src/limits.js';
import { visualTokens } from '../../../src/render/budget.js';
import { CLASS_TRANSITION } from '../fixtures/classes.mjs';
import { SEQUENCE_TRANSITION, SEQUENCE_VIEW } from '../fixtures/sequences.mjs';
import { TRANSITION } from '../seed.mjs';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
const CANVAS_VIEWPORTS = ['1920x1080', '3440x1440'];
const DIAGRAMS = [
  ['samples', 'sample-flowchart'],
  ['samples', 'sample-state'],
  ['samples', 'sample-class'],
  ['conductor', 'system-map'],
  ['conductor', 'session-flow'],
  ['classes', 'class-model'],
  ['sequences', SEQUENCE_VIEW],
];
const CANVASES = [['shop', 'release-board']];
// [view, side, viewport?] of shop in TRANSITION.
const TRANSITION_RENDERS = [
  ['system-map', 'after'], ['checkout-retry', 'after'], ['order-states', 'after'], ['order-states', 'before'],
  ...CANVAS_VIEWPORTS.map((v) => ['release-board', 'after', v]),
];

export default async function render(ctx) {
  const { page, theme, check } = ctx;
  await ctx.open('');
  const origin = new URL(page.url()).origin;
  const call = async (args) => {
    const res = await fetch(`${origin}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool: 'render_view', arguments: args, caller: {}, format: 'json' }) });
    const body = await res.json();
    if (!body.structured) throw new Error(`render_view refused: ${JSON.stringify(body)}`);
    return body.structured;
  };
  const keep = (r, name) => {
    const file = path.join(out, `render-${name}-${theme}.png`);
    fs.copyFileSync(r.path, file);
    console.log(`  render: ${path.relative(process.cwd(), file)}`);
  };
  for (const [project, view] of DIAGRAMS) {
    const r = await call({ project, view, theme });
    const tokens = visualTokens(r.width, r.height);
    check(r.state === 'ready', `${view}: state ready (fonts ${r.fonts}, ${r.width}×${r.height}, scale ${r.scale})`);
    check(r.width <= RENDER_MAX_EDGE && r.height <= RENDER_MAX_EDGE && tokens <= RENDER_MAX_TOKENS, `${view}: within the image budget (${r.width}×${r.height}, ${tokens} tokens)`);
    check(typeof r.scale === 'number', `${view}: scale reported (${r.scale})`);
    if (project === 'sequences') check(r.overflow === false, `${view}: the long sequence is drawn whole, not cropped at the viewer's floor (overflow ${r.overflow})`);
    keep(r, view);
  }
  for (const viewport of CANVAS_VIEWPORTS) {
    for (const [project, view] of CANVASES) {
      const r = await call({ project, view, theme, viewport });
      check(r.state === 'ready', `${view} ${viewport}: state ready (fonts ${r.fonts}, ${r.width}×${r.height}, overflow ${r.overflow})`);
      keep(r, `${view}-${viewport}`);
    }
  }
  for (const [view, side, viewport] of TRANSITION_RENDERS) {
    const r = await call({ project: 'shop', view, theme, transition: TRANSITION.id, side, ...(viewport ? { viewport } : {}) });
    check(r.state === 'ready', `${view} ${side}${viewport ? ` ${viewport}` : ''} in ${TRANSITION.id}: state ready (fonts ${r.fonts}, ${r.width}×${r.height}, scale ${r.scale})`);
    keep(r, [view, side, viewport].filter(Boolean).join('-'));
  }
  // The class view after its transition: its marks render too.
  const cr = await call({ project: 'classes', view: 'class-model', theme, transition: CLASS_TRANSITION.id, side: 'after' });
  check(cr.state === 'ready', `class-model after in ${CLASS_TRANSITION.id}: state ready (fonts ${cr.fonts}, ${cr.width}×${cr.height}, scale ${cr.scale})`);
  keep(cr, 'class-model-after');
  // The sequence view after its transition: its marks render too, uncropped (the floor is the viewer's, not render_view's).
  const sr = await call({ project: 'sequences', view: SEQUENCE_VIEW, theme, transition: SEQUENCE_TRANSITION.id, side: 'after' });
  check(sr.state === 'ready', `${SEQUENCE_VIEW} after in ${SEQUENCE_TRANSITION.id}: state ready (fonts ${sr.fonts}, ${sr.width}×${sr.height}, scale ${sr.scale})`);
  check(typeof sr.scale === 'number' && sr.overflow === false, `${SEQUENCE_VIEW} after: the picture was published and drawn whole (scale ${sr.scale}, overflow ${sr.overflow})`);
  keep(sr, `${SEQUENCE_VIEW}-after`);
}
