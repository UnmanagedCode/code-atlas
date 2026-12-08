// render_view through the backend's MCP endpoint, in the theme of the run: the sample sketches, the shop canvas, and the
// conductor's map and flow, at 1920×1080 and 3440×1440. Each reply must be `state: ready`; each PNG is copied to
// out/render-<view>-<viewport>-<theme>.png to compare with the viewer's own screenshots (golden, widescreen).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
const VIEWPORTS = ['1920x1080', '3440x1440'];
const VIEWS = [
  ['samples', 'sample-flowchart'],
  ['samples', 'sample-state'],
  ['samples', 'sample-class'],
  ['shop', 'release-board'],
  ['conductor', 'system-map'],
  ['conductor', 'session-flow'],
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
  for (const viewport of VIEWPORTS) {
    for (const [project, view] of VIEWS) {
      const r = await call({ project, view, theme, viewport });
      check(r.state === 'ready', `${view} ${viewport}: state ready (fonts ${r.fonts}, ${r.width}×${r.height}${r.overflow === null ? '' : `, overflow ${r.overflow}`})`);
      const file = path.join(out, `render-${view}-${viewport}-${theme}.png`);
      fs.copyFileSync(r.path, file);
      console.log(`  render: ${path.relative(process.cwd(), file)}`);
    }
  }
}
