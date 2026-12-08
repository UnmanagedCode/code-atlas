import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { makeRepo, mkTmp, startApp } from './_fixtures.js';
import { RENDER_VIEWPORTS } from '../src/render/renderView.js';

// render_view with a real Chromium and the real built viewer. Needs `npm run prepare` and a Chromium on this machine:
// RUN_REAL_RENDER=1 node --test tests/render-real.test.js
const real = { skip: process.env.RUN_REAL_RENDER ? false : 'set RUN_REAL_RENDER=1 to render with a real Chromium', timeout: 120_000 };

const ELEMENTS = [
  { id: 'api', kind: 'service', name: 'Order API', anchors: [{ path: 'src/api.js', symbol: 'listItems' }] },
  { id: 'db', kind: 'store', name: 'Orders DB' },
];
const VIEWS = [
  [{ id: 'map', title: 'Map', tier: 'schema', type: 'map', nodes: ['api', 'db'], edges: [{ from: 'api', to: 'db', label: 'reads' }] }],
  [{ id: 'flow', title: 'Flow', tier: 'schema', type: 'flow', participants: ['api', 'db'], steps: [{ from: 'api', to: 'db', label: 'query' }, { from: 'db', to: 'api', label: 'rows', kind: 'reply' }] }],
  [{ id: 'sketch', title: 'Sketch', tier: 'sketch', nodes: { A: { element: 'api' } }, edges: [] }, 'flowchart LR\n  A[Order API] --> B[(Orders DB)]\n  B --> C[Report]\n'],
  [{ id: 'short', title: 'Short canvas', tier: 'canvas' }, '<h1>Short</h1><p>One paragraph.</p>'],
  [{ id: 'tall', title: 'Tall canvas', tier: 'canvas' }, `<h1>Tall</h1>${'<p>A paragraph of canvas text that fills a line.</p>'.repeat(200)}`],
];

async function seed(t, options = {}) {
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo } }, dataDir: mkTmp(t), ...options });
  const caller = { project: 'app' };
  await app.call('put_elements', { elements: ELEMENTS }, { caller });
  for (const [view, source] of VIEWS) {
    const r = await app.call('put_view', { view, ...(source ? { source } : {}) }, { caller });
    assert.equal(r.structured?.view, view.id, JSON.stringify(r));
  }
  return { app, render: (args) => app.call('render_view', args, { caller }) };
}

/** The IHDR size of a PNG file, after checking its signature. */
function pngDims(file) {
  const b = fs.readFileSync(file);
  assert.deepEqual([...b.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG signature');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

test('every tier renders ready, in both themes, as a PNG of the reported size', real, async (t) => {
  const { render } = await seed(t);
  const bytes = {};
  for (const id of ['map', 'flow', 'sketch', 'short']) {
    for (const theme of ['light', 'dark']) {
      const r = (await render({ view: id, theme })).structured;
      assert.ok(r, `${id} ${theme}`);
      assert.equal(r.state, 'ready', `${id} ${theme}`);
      assert.deepEqual(pngDims(r.path), { width: r.width, height: r.height }, `${id} ${theme}`);
      assert.ok(r.width > 400 && r.height > 300, `${id} ${theme}: ${r.width}x${r.height}`);
      bytes[`${id}-${theme}`] = fs.readFileSync(r.path);
    }
    assert.notDeepEqual(bytes[`${id}-light`], bytes[`${id}-dark`], `${id}: light and dark differ`);
  }
});

test('overflow is true for a canvas taller than its frame, false for a short one, null for other tiers', real, async (t) => {
  const { render } = await seed(t);
  const overflow = async (view) => (await render({ view })).structured.overflow;
  assert.equal(await overflow('tall'), true);
  assert.equal(await overflow('short'), false);
  assert.equal(await overflow('map'), null);
  assert.equal(await overflow('sketch'), null);
});

test('each viewport gives a larger image than the one before', real, async (t) => {
  const { render } = await seed(t);
  const widths = [];
  for (const viewport of RENDER_VIEWPORTS) widths.push((await render({ view: 'short', viewport })).structured.width);
  assert.deepEqual([...widths].sort((a, b) => a - b), widths);
  assert.ok(new Set(widths).size === widths.length);
});

test('fonts are "fallback" against a cc without a theme, and "cc" against one serving it', real, async (t) => {
  const plain = await seed(t);
  assert.equal((await plain.render({ view: 'map' })).structured.fonts, 'fallback');
  const themed = await seed(t, { pluginTheme: true });
  assert.equal((await themed.render({ view: 'map' })).structured.fonts, 'cc');
});
