// render_view through the backend's MCP endpoint, in the theme of the run. The diagrams (the sample sketches, the
// conductor's map and flow) render once each, sized to their picture: each must be `state: ready`, within
// RENDER_MAX_EDGE and RENDER_MAX_TOKENS, and report its `scale`; each PNG is copied to out/render-<view>-<theme>.png.
// The shop canvas renders at 1920×1080 and 3440×1440, copied to out/render-<view>-<viewport>-<theme>.png. Compare them
// with the viewer's own screenshots (golden, widescreen).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RENDER_MAX_EDGE, RENDER_MAX_TOKENS } from '../../../src/limits.js';
import { visualTokens } from '../../../src/render/budget.js';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
const CANVAS_VIEWPORTS = ['1920x1080', '3440x1440'];
const DIAGRAMS = [
  ['samples', 'sample-flowchart'],
  ['samples', 'sample-state'],
  ['samples', 'sample-class'],
  ['conductor', 'system-map'],
  ['conductor', 'session-flow'],
];
const CANVASES = [['shop', 'release-board']];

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
    keep(r, view);
  }
  for (const viewport of CANVAS_VIEWPORTS) {
    for (const [project, view] of CANVASES) {
      const r = await call({ project, view, theme, viewport });
      check(r.state === 'ready', `${view} ${viewport}: state ready (fonts ${r.fonts}, ${r.width}×${r.height}, overflow ${r.overflow})`);
      keep(r, `${view}-${viewport}`);
    }
  }
}
