import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { makeRepo, mkTmp, startApp } from './_fixtures.js';
import { RENDER_MAX_EDGE, RENDER_MAX_TOKENS, RENDER_MIN_SCALE } from '../src/limits.js';
import { launchChromium } from '../src/render/browser.js';
import { visualTokens } from '../src/render/budget.js';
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

/** A map of `n` elements in four groups side by side, each a chain, the chains started from the first element: a
 *  roughly upright picture that grows with `n` (32 needs a zoom below 100%, 80 one below RENDER_MIN_SCALE). */
function bigMap(id, n) {
  const ids = Array.from({ length: n }, (_, i) => `e${i}`);
  const per = Math.ceil(n / 4);
  const edges = [];
  for (let g = 0; g < 4; g++) for (let k = 1; k < per; k++) edges.push({ from: ids[g * per + k - 1], to: ids[g * per + k], label: `calls ${g}.${k}` });
  for (let g = 1; g < 4; g++) edges.push({ from: ids[0], to: ids[g * per], label: `starts ${g}` });
  return {
    elements: ids.map((e, i) => ({ id: e, kind: i % 3 ? 'service' : 'store', name: `Element number ${i}` })),
    view: {
      id, title: `Map of ${n}`, tier: 'schema', type: 'map', nodes: ids, edges,
      groups: [0, 1, 2, 3].map((g) => ({ id: `g${g}`, label: `Group ${g}`, kind: 'layer', members: ids.slice(g * per, (g + 1) * per) })),
    },
  };
}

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
      if (id === 'short') assert.ok(r.width > 400 && r.height > 300, `${id} ${theme}: ${r.width}x${r.height}`);
      else assert.ok(r.width <= RENDER_MAX_EDGE && r.height <= RENDER_MAX_EDGE, `${id} ${theme}: ${r.width}x${r.height}`);
      bytes[`${id}-${theme}`] = fs.readFileSync(r.path);
    }
    assert.notDeepEqual(bytes[`${id}-light`], bytes[`${id}-dark`], `${id}: light and dark differ`);
  }
});

test('overflow is true for a canvas taller than its frame, false for a short one, false for a diagram drawn whole', real, async (t) => {
  const { render } = await seed(t);
  const overflow = async (view) => (await render({ view })).structured.overflow;
  assert.equal(await overflow('tall'), true);
  assert.equal(await overflow('short'), false);
  assert.equal(await overflow('map'), false);
  assert.equal(await overflow('sketch'), false);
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

/** A page of the app's own origin in a fresh Chromium, closed with the test. */
async function openPage(t, app, viewport = { width: 1920, height: 1080 }) {
  const browser = await launchChromium({});
  t.after(() => browser.close());
  const page = await (await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: 'light' })).newPage();
  return async (query) => {
    await page.goto(`${app.base}/?${query}`, { waitUntil: 'load' });
    await page.waitForSelector('.atlas-view-stage[data-atlas-render="ready"]');
    return page;
  };
}

// Invariant: a render-mode page draws no chrome for any tier (no Legend, no zoom controls); the interactive viewer keeps them.
test('render mode draws no chrome, the interactive viewer does', real, async (t) => {
  const { app } = await seed(t);
  const open = await openPage(t, app);
  const chrome = async (q) => {
    const page = await open(q);
    return [await page.locator('.atlas-stage-controls').count(), await page.getByRole('button', { name: 'Legend', exact: true }).count()];
  };
  for (const id of ['map', 'flow', 'sketch']) {
    assert.deepEqual(await chrome(`project=app&view=${id}&render=1`), [0, 0], `${id} render mode`);
    const [controls, legends] = await chrome(`project=app&view=${id}`);
    assert.equal(controls, 1, `${id} interactive controls`);
    assert.ok(legends >= 1, `${id} interactive Legend`);
  }
  assert.deepEqual(await chrome('project=app&view=short&render=1'), [0, 0], 'canvas render mode');
  const page = await open('project=app&view=short');
  assert.equal(await page.locator('.atlas-view-stage .atlas-stage-controls, .atlas-view-stage button').count(), 0, 'canvas interactive: nothing over the stage');
});

/** The smallest rendered element-name size (px) on a render-mode map page: computed font size × the map's zoom. */
async function smallestNamePx(page) {
  return page.evaluate(`(() => {
    const zoom = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a;
    return Math.min(...[...document.querySelectorAll('.atlas-node-name')].map((n) => parseFloat(getComputedStyle(n).fontSize) * zoom));
  })()`);
}

// Invariant: a large map is drawn within the image budget at a legible scale; a small one at 100%, in a smaller image than a display-size frame.
test('a large map is drawn within the budget at a legible scale; a small one at 100% in a smaller image', real, async (t) => {
  const { app, render } = await seed(t);
  const big = bigMap('big', 32);
  await app.call('put_elements', { elements: big.elements }, { caller: { project: 'app' } });
  assert.equal((await app.call('put_view', { view: big.view }, { caller: { project: 'app' } })).structured?.view, 'big');
  const r = (await render({ view: 'big' })).structured;
  assert.equal(r.state, 'ready');
  assert.deepEqual(pngDims(r.path), { width: r.width, height: r.height });
  assert.ok(r.width <= RENDER_MAX_EDGE && r.height <= RENDER_MAX_EDGE, `${r.width}x${r.height}`);
  assert.ok(visualTokens(r.width, r.height) <= RENDER_MAX_TOKENS, `${visualTokens(r.width, r.height)} tokens`);
  assert.ok(r.scale >= RENDER_MIN_SCALE && r.scale < 1, `scale ${r.scale}`);
  const open = await openPage(t, app, { width: r.width, height: r.height });
  const px = await smallestNamePx(await open('project=app&view=big&render=1'));
  assert.ok(px >= 11, `names drawn at ${px} px`);

  const small = (await render({ view: 'map' })).structured;
  assert.equal(small.scale, 1);
  assert.ok(small.width < 1632 && small.height < 939, `${small.width}x${small.height}`);
});

// Invariant: a map too large for RENDER_MIN_SCALE within the budget says so, telling the agent to split it.
test('a map too large for the floor warns', real, async (t) => {
  const { app } = await seed(t);
  const big = bigMap('huge', 80);
  await app.call('put_elements', { elements: big.elements }, { caller: { project: 'app' } });
  assert.equal((await app.call('put_view', { view: big.view }, { caller: { project: 'app' } })).structured?.view, 'huge');
  const r = await app.call('render_view', { view: 'huge' }, { caller: { project: 'app' } });
  assert.ok(r.structured.scale < RENDER_MIN_SCALE, `scale ${r.structured.scale}`);
  const text = (await app.call('render_view', { view: 'huge' }, { caller: { project: 'app' }, format: 'text' })).text;
  assert.match(text, /too large to draw legibly.*Split the view into drill views/);
});

// Invariant: a flow's reported size (data-atlas-picture) encloses every label and header box it draws, so a render
// sized to it clips nothing: a self-step note on the last participant and footer headers (a store's is the tallest) included.
test("a flow's drawn labels and headers lie inside its reported picture", real, async (t) => {
  const { app } = await seed(t);
  const caller = { project: 'app' };
  const steps = [
    ...Array.from({ length: 7 }, (_, i) => ({ from: i % 2 ? 'db' : 'api', to: i % 2 ? 'api' : 'db', label: `step ${i}` })),
    { from: 'db', to: 'db', label: 'pick local or remote exec, apply the timeout and cap output', note: 'cold sessions only' },
  ];
  const put = await app.call('put_view', { view: { id: 'edge', title: 'Edge', tier: 'schema', type: 'flow', participants: ['api', 'db'], steps } }, { caller });
  assert.equal(put.structured?.view, 'edge', JSON.stringify(put));
  const open = await openPage(t, app);
  const page = await open('project=app&view=edge&render=1');
  const out = JSON.parse(await page.evaluate(`(() => {
    const stage = document.querySelector('[data-atlas-picture]');
    const [w, h] = stage.dataset.atlasPicture.split('x').map(Number);
    const inner = stage.firstElementChild;
    const k = new DOMMatrix(getComputedStyle(inner).transform).a;
    const o = inner.getBoundingClientRect();
    return JSON.stringify([...inner.querySelectorAll('.atlas-flow-label, .atlas-node')].map((n) => {
      const b = n.getBoundingClientRect();
      return { what: n.className.split(' ')[0] + ':' + (n.textContent || '').slice(0, 20), l: (b.left - o.left) / k, t: (b.top - o.top) / k, r: (b.right - o.left) / k, b: (b.bottom - o.top) / k, w, h };
    }));
  })()`));
  assert.ok(out.some((x) => x.what.startsWith('atlas-flow-label:pick local')), 'the self-step label is drawn');
  for (const x of out) assert.ok(x.l >= -0.5 && x.t >= -0.5 && x.r <= x.w + 0.5 && x.b <= x.h + 0.5, `${x.what} at [${x.l}, ${x.t}, ${x.r}, ${x.b}] outside ${x.w}x${x.h}`);
});

/** A sequence flow of `n` steps between two participants. */
const longFlow = (id, n) => ({ id, title: `Flow of ${n}`, tier: 'schema', type: 'flow', participants: ['api', 'db'], steps: Array.from({ length: n }, (_, i) => ({ from: i % 2 ? 'db' : 'api', to: i % 2 ? 'api' : 'db', label: `step ${i}` })) });

/** The zoom a render-mode page of `view` draws its picture at, opened at the reply's size: the map's viewport or the flow's picture transform. */
async function drawnZoom(t, app, view, r) {
  const open = await openPage(t, app, { width: r.width, height: r.height });
  const page = await open(`project=app&view=${view}&render=1`);
  return page.evaluate(`(() => {
    const e = document.querySelector('.react-flow__viewport') ?? document.querySelector('[data-atlas-picture]').firstElementChild;
    return new DOMMatrix(getComputedStyle(e).transform).a;
  })()`);
}

// Invariant: the reported scale is the zoom the picture is drawn at, for a map and for a flow (whose fit padding is not RENDER_MARGIN).
test('the reported scale is the zoom the picture is drawn at', real, async (t) => {
  const { app, render } = await seed(t);
  const caller = { project: 'app' };
  const big = bigMap('big', 32);
  await app.call('put_elements', { elements: big.elements }, { caller });
  assert.equal((await app.call('put_view', { view: big.view }, { caller })).structured?.view, 'big');
  assert.equal((await app.call('put_view', { view: longFlow('long', 45) }, { caller })).structured?.view, 'long');
  for (const view of ['big', 'long']) {
    const r = (await render({ view })).structured;
    assert.ok(r.scale < 1 && r.overflow === false, `${view}: scale ${r.scale}, overflow ${r.overflow}`);
    const k = await drawnZoom(t, app, view, r);
    assert.ok(Math.abs(k - r.scale) < 1e-6, `${view}: reported ${r.scale}, drawn ${k}`);
  }
});

// Invariant: the reported scale is the zoom the picture is drawn at, also below the viewer's minimum zoom, where the
// image shows only part of the picture and the reply says so.
test("a picture too large for the viewer's minimum zoom reports that zoom and overflow, and the text says it is cropped", real, async (t) => {
  const { app, render } = await seed(t);
  const caller = { project: 'app' };
  assert.equal((await app.call('put_view', { view: longFlow('huge', 250) }, { caller })).structured?.view, 'huge');
  const r = (await render({ view: 'huge' })).structured;
  assert.equal(r.overflow, true);
  const k = await drawnZoom(t, app, 'huge', r);
  assert.ok(Math.abs(k - r.scale) < 1e-6, `reported ${r.scale}, drawn ${k}`);
  const [, ph] = (await (await openPage(t, app, { width: r.width, height: r.height }))('project=app&view=huge&render=1').then((p) => p.getAttribute('[data-atlas-picture]', 'data-atlas-picture'))).split('x').map(Number);
  assert.ok(ph * r.scale > r.height, `the drawn picture (${ph} × ${r.scale}) is taller than the image (${r.height})`);
  const text = (await app.call('render_view', { view: 'huge' }, { caller, format: 'text' })).text;
  assert.match(text, /^overflow: the picture is too large for the viewer to draw whole/m);
});

// Invariant: a real render reads its atlas once end to end (server read only): the page, its resize reload and a canvas's frame ask the backend for nothing more.
test('a real render reads its atlas once and the page reads nothing', real, async (t) => {
  const other = makeRepo(t, { name: 'other' });
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo }, other: { dir: other } }, dataDir: mkTmp(t) });
  const caller = { project: 'app' };
  await app.call('put_elements', { elements: ELEMENTS }, { caller });
  for (const [view, source] of VIEWS) await app.call('put_view', { view, ...(source ? { source } : {}) }, { caller });
  const state = app.fake.state;
  const strays = [];
  const log = console.error;
  console.error = (...a) => { if (/outside its snapshot/.test(String(a[0]))) strays.push(String(a[0])); else log(...a); };
  t.after(() => { console.error = log; });
  const reads = (from) => state.execCalls.slice(from).filter((c) => c.argv[5] === 'read-atlas');
  for (const view of ['map', 'sketch', 'short']) {
    const from = state.execCalls.length;
    const projects = state.projectsRequests;
    const r = (await app.call('render_view', { view }, { caller })).structured;
    assert.equal(r.state, 'ready', view);
    await new Promise((resolve) => setTimeout(resolve, 2000)); // stray requests from a late probe or check would land here
    const all = reads(from);
    const ofProject = (p) => all.filter((c) => c.project === p).length;
    console.log(`${view}: read-atlas app=${ofProject('app')} other=${ofProject('other')}, projects requests +${state.projectsRequests - projects}, execs ${state.execCalls.length - from}`);
    assert.equal(ofProject('app'), 1, `${view}: the shown atlas is read once`);
    assert.equal(ofProject('other'), 0, `${view}: no other project is probed`);
    assert.equal(state.projectsRequests - projects, 0, `${view}: cc's project list is not requested`);
    assert.deepEqual(strays, [], `${view}: the page asks for nothing outside its snapshot (the viewer honours snapshot=1)`);
  }
});
