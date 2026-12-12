import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { addWorktree, makeRepo, mkTmp, startApp } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';
import { RENDER_MIN_SCALE } from '../src/limits.js';
import { Refusal } from '../src/refusals.js';

// render_view through the app: the capture step is a fake, so no browser runs. The real browser: render-real.test.js.

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));
const OUTPUT = manifest.mcp.tools.find((t) => t.name === 'render_view').outputSchema;

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SHOT = { png: PNG, width: 1, height: 1, state: 'ready', fonts: 'cc', overflow: null, scale: 1 };
const CANVAS_SHOT = { ...SHOT, scale: null, overflow: false };
const SKETCH = { id: 'sk', title: 'Sketch', tier: 'sketch', nodes: {}, edges: [] };
const MAP = { id: 'main', title: 'Main', tier: 'schema', type: 'map', nodes: ['api'], edges: [] };
const FLOW = { id: 'steps', title: 'Steps', tier: 'schema', type: 'flow', participants: ['api'], steps: [] };
const CANVAS = { id: 'board', title: 'Board', tier: 'canvas' };

/** An app over one repo `app` with a sketch, a map, a flow and a canvas; `capture` records its calls and answers `shot()` (a fake). */
async function setup(t, { shot = () => SHOT, dataDir = mkTmp(t), distDir } = {}) {
  const calls = [];
  const capture = async (a) => { calls.push(a); return shot(a); };
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo } }, dataDir, capture, distDir });
  await app.call('put_elements', { elements: [{ id: 'api', kind: 'module', name: 'API' }] }, { caller: { project: 'app' } });
  await app.call('put_view', { view: SKETCH, source: 'flowchart LR\n  A --> B\n' }, { caller: { project: 'app' } });
  await app.call('put_view', { view: MAP }, { caller: { project: 'app' } });
  await app.call('put_view', { view: FLOW }, { caller: { project: 'app' } });
  await app.call('put_view', { view: CANVAS, source: '<p>board</p>' }, { caller: { project: 'app' } });
  const render = (args = {}, opts = {}) => app.call('render_view', { view: 'sk', ...args }, { caller: { project: 'app' }, ...opts });
  return { app, calls, dataDir, render };
}

test('the json reply matches the outputSchema and names a PNG under <dataDir>/renders/ holding the captured bytes', async (t) => {
  const { render, dataDir, calls } = await setup(t);
  const r = await render({ theme: 'dark' });
  assert.deepEqual(validate(OUTPUT, r.structured), []);
  const d = r.structured;
  assert.equal(path.dirname(d.path), path.join(dataDir, 'renders'));
  assert.ok(path.isAbsolute(d.path));
  assert.deepEqual(fs.readFileSync(d.path), PNG);
  assert.equal(d.bytes, PNG.length);
  assert.deepEqual([d.view, d.tier, d.theme], ['sk', 'sketch', 'dark']);
  assert.deepEqual([calls[0].theme, calls[0].viewport], ['dark', { width: 1920, height: 1080 }]);
});

test('the reply matches the outputSchema: viewport null and scale from capture for a diagram; a viewport object and scale null for a canvas', async (t) => {
  const { render } = await setup(t, { shot: (a) => (new URL(a.url).searchParams.get('view') === 'board' ? CANVAS_SHOT : { ...SHOT, scale: 0.765 }) });
  for (const view of ['sk', 'main', 'steps']) {
    const d = (await render({ view, viewport: '3440x1440' })).structured;
    assert.deepEqual(validate(OUTPUT, d), [], view);
    assert.deepEqual([d.viewport, d.scale], [null, 0.765], view);
  }
  const c = (await render({ view: 'board', viewport: '3440x1440' })).structured;
  assert.deepEqual(validate(OUTPUT, c), []);
  assert.deepEqual([c.tier, c.viewport, c.scale], ['canvas', { width: 3440, height: 1440 }, null]);
});

// Invariant: only diagrams use render mode.
test('map, flow and sketch captures carry render=1; a canvas capture does not, and keeps the requested viewport', async (t) => {
  const { render, calls } = await setup(t);
  for (const view of ['sk', 'main', 'steps']) {
    await render({ view, viewport: '3440x1440' });
    const call = calls.at(-1);
    assert.equal(new URL(call.url).searchParams.get('render'), '1', view);
    assert.deepEqual(call.viewport, { width: 1920, height: 1080 }, `${view}: first pass at the default size`);
  }
  const r = await render({ view: 'board', viewport: '3440x1440' });
  assert.equal(r.structured.theme, 'light');
  assert.equal(new URL(calls.at(-1).url).searchParams.get('render'), null);
  assert.deepEqual(calls.at(-1).viewport, { width: 3440, height: 1440 });
});

// Invariant: every capture carries snapshot=1 (the page loads only the render's own read), for every tier; render=1 stays diagram-only.
test('every capture URL carries snapshot=1, canvas included', async (t) => {
  const { render, calls } = await setup(t);
  for (const view of ['sk', 'main', 'steps', 'board']) {
    await render({ view });
    assert.equal(new URL(calls.at(-1).url).searchParams.get('snapshot'), '1', view);
  }
});

/**
 * A fake capture that plays the page: it requests what the viewer requests (the shown atlas's read and view, a canvas's document,
 * and what the live viewer would also ask: the atlas list, a check, another worktree's read) through `respond`, as the browser
 * context's routes do. `seen` maps each request to its answer (null: aborted); `execs` and `projects` count the backend's reads
 * between the capture's start and end.
 */
function playPage(app, seen) {
  return async (a) => {
    const execBefore = app.fake.state.execCalls.length;
    const projectsBefore = app.fake.state.projectsRequests;
    const u = new URL(a.url);
    const target = new URLSearchParams([...u.searchParams].filter(([k]) => ['project', 'worktree', 'atlas'].includes(k)));
    const view = u.searchParams.get('view');
    const asks = [`/api/atlas?${target}`, `/api/view?${target}&view=${view}`, `/api/atlases`, `/api/check?${target}`, `/api/atlas?project=app&worktree=other`, `/api/view?${target}&view=other`, `/canvas?${target}&view=${view}`];
    for (const ask of asks) seen[ask] = a.respond(`${u.origin}${ask}`);
    seen.pageReads = app.fake.state.execCalls.length - execBefore;
    seen.pageProjects = app.fake.state.projectsRequests - projectsBefore;
    return SHOT;
  };
}

async function setupPlayed(t) {
  const seen = {};
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo } }, dataDir: mkTmp(t), capture: (a) => playPage(app, seen)(a) });
  const caller = { project: 'app' };
  await app.call('put_elements', { elements: [{ id: 'api', kind: 'module', name: 'API' }] }, { caller });
  await app.call('put_view', { view: SKETCH, source: 'flowchart LR\n  A --> B\n' }, { caller });
  await app.call('put_view', { view: CANVAS, source: '<p>board</p>' }, { caller });
  const reads = () => app.fake.state.execCalls.filter((c) => c.argv[5] === 'read-atlas').length;
  return { app, seen, reads, render: (view) => app.call('render_view', { view }, { caller }) };
}

// Invariant: a render reads its atlas once, however many requests its page makes, and the page's own requests read nothing.
test('a render reads its atlas once, whatever the page asks for', async (t) => {
  const { render, seen, reads } = await setupPlayed(t);
  for (const view of ['sk', 'board']) {
    const before = reads();
    assert.equal((await render(view)).structured?.view, view);
    assert.equal(reads() - before, 1, `${view}: one read-atlas for the whole render`);
    assert.equal(seen.pageReads, 0, `${view}: the page's requests ran no exec`);
    assert.equal(seen.pageProjects, 0, `${view}: the page's requests listed no projects`);
  }
});

// Invariant: the snapshot answers exactly what the live routes answer: one implementation, no drift.
test('the snapshot answers what the live routes answer', async (t) => {
  const { app, render, seen } = await setupPlayed(t);
  await render('sk');
  const live = async (p) => app.raw('GET', p);
  const atlas = await live('/api/atlas?project=app');
  const view = await live('/api/view?project=app&view=sk');
  const fromSnap = (ask) => JSON.parse(seen[ask].body);
  assert.deepEqual(fromSnap('/api/atlas?project=app'), atlas.body);
  assert.deepEqual(fromSnap('/api/view?project=app&view=sk'), view.body);
  assert.equal(seen['/api/atlas?project=app'].headers['content-type'], atlas.headers.get('content-type'));
  await render('board');
  const canvas = await live('/canvas?project=app&view=board');
  const snap = seen['/canvas?project=app&view=board'];
  assert.equal(snap.status, canvas.status);
  assert.equal(snap.body, canvas.body);
  assert.equal(snap.headers['content-security-policy'], canvas.headers.get('content-security-policy'));
});

// Invariant: a request outside the snapshot is refused (null → aborted), never answered by a fresh read.
test('requests outside the snapshot are refused, not read', async (t) => {
  const { render, seen } = await setupPlayed(t);
  await render('sk');
  for (const ask of ['/api/atlases', '/api/check?project=app', '/api/atlas?project=app&worktree=other', '/api/view?project=app&view=other', '/canvas?project=app&view=sk']) {
    assert.equal(seen[ask], null, ask);
  }
  assert.notEqual(seen['/api/atlas?project=app'], null);
  assert.notEqual(seen['/api/view?project=app&view=sk'], null);
});

test('the text reply warns below RENDER_MIN_SCALE and not at or above it', async (t) => {
  let scale = 0.6;
  const { render } = await setup(t, { shot: () => ({ ...SHOT, scale }) });
  const low = (await render({}, { format: 'text' })).text;
  assert.match(low, /^scale: 0\.600 — too large/m);
  assert.match(low, /\(sketch, light, scale 0\.600\)/);
  // Just below the threshold: the shown scale is truncated, never rounded up to read as RENDER_MIN_SCALE.
  scale = 0.745;
  const edge = (await render({}, { format: 'text' })).text;
  assert.match(edge, /^scale: 0\.745 — too large/m);
  assert.match(edge, /\(sketch, light, scale 0\.745\)/);
  for (scale of [RENDER_MIN_SCALE, 1]) assert.doesNotMatch((await render({}, { format: 'text' })).text, /^scale:/m, String(scale));
});

// Invariant: a diagram the viewer could not draw whole says so, in its own words; a canvas keeps its frame wording.
test('the text reply says a cropped diagram shows only part of it, and a canvas overflow names its frame', async (t) => {
  const { render } = await setup(t, { shot: (a) => (new URL(a.url).searchParams.get('view') === 'board' ? { ...CANVAS_SHOT, overflow: true } : { ...SHOT, scale: 0.2, overflow: true }) });
  const diagram = (await render({ view: 'steps' }, { format: 'text' })).text;
  assert.match(diagram, /^overflow: the picture is too large for the viewer to draw whole even at its minimum zoom/m);
  assert.match(diagram, /^scale: 0\.200 — too large/m);
  assert.match((await render({ view: 'board' }, { format: 'text' })).text, /^overflow: the canvas is larger than its frame/m);
});

test('the text reply is one text part naming the path, with an optional line per state, fonts and overflow', async (t) => {
  const plain = await setup(t);
  const ok = await plain.render({}, { format: 'text' });
  assert.deepEqual(Object.keys(ok), ['text']);
  const { path: file } = (await plain.render()).structured;
  assert.match(ok.text, /Open it with Read/);
  assert.ok(ok.text.includes(path.join(plain.dataDir, 'renders')));
  assert.doesNotMatch(ok.text, /state: error|fonts: fallback|overflow:/);
  assert.ok(fs.existsSync(file));

  const loud = await setup(t, { shot: () => ({ ...SHOT, state: 'error', fonts: 'fallback', overflow: true }) });
  const text = (await loud.render({}, { format: 'text' })).text;
  assert.match(text, /^state: error/m);
  assert.match(text, /^fonts: fallback/m);
  assert.match(text, /^overflow: /m);
});

test('the capture URL carries the resolved project (and worktree), or atlas=cross', async (t) => {
  const { render, calls, app } = await setup(t);
  await render();
  const u = new URL(calls[0].url);
  assert.equal(u.origin, app.base);
  assert.deepEqual([u.searchParams.get('project'), u.searchParams.get('worktree'), u.searchParams.get('view'), u.searchParams.get('atlas')], ['app', null, 'sk', null]);
  assert.equal(calls[0].ccUrl, app.fake.url);
});

test('a worktree render names that worktree in the capture URL', async (t) => {
  const calls = [];
  const repo = makeRepo(t);
  const wt = addWorktree(repo, path.join(mkTmp(t), 'wt'), 'b');
  const app = await startApp(t, { projects: { app: { dir: repo, worktrees: { wt } } }, dataDir: mkTmp(t), capture: async (a) => { calls.push(a); return SHOT; } });
  const caller = { project: 'app' };
  const put = await app.call('put_view', { worktree: 'wt', view: SKETCH, source: 'flowchart LR\n  A --> B\n' }, { caller });
  assert.equal(put.structured?.view, 'sk', JSON.stringify(put));
  const r = await app.call('render_view', { view: 'sk', worktree: 'wt' }, { caller });
  assert.equal(r.structured?.atlas.worktree, 'wt', JSON.stringify(r));
  const u = new URL(calls[0].url);
  assert.deepEqual([u.searchParams.get('project'), u.searchParams.get('worktree'), u.searchParams.get('view')], ['app', 'wt', 'sk']);
});

test('a cross-atlas render asks for atlas=cross', async (t) => {
  const { app, calls } = await setup(t);
  await app.call('put_view', { atlas: 'cross', view: { id: 'x', title: 'X', tier: 'canvas' }, source: '<p>x</p>' });
  const r = await app.call('render_view', { atlas: 'cross', view: 'x' });
  assert.equal(r.structured.atlas.scope, 'cross', JSON.stringify(r));
  const u = new URL(calls.at(-1).url);
  assert.deepEqual([u.searchParams.get('atlas'), u.searchParams.get('project'), u.searchParams.get('view')], ['cross', null, 'x']);
});

test('bad arguments, an unknown view and a missing data dir are refused without capturing', async (t) => {
  const { render, calls } = await setup(t);
  for (const args of [{ view: 'Not An Id' }, { theme: 'sepia' }, { viewport: '800x600' }, { viewport: 1920 }]) {
    assert.equal((await render(args)).code, 'INVALID_ARGUMENT', JSON.stringify(args));
  }
  assert.equal((await render({ view: 'nope' })).code, 'VIEW_UNKNOWN');
  const bare = await setup(t, { dataDir: null });
  assert.equal((await bare.render()).code, 'STORE_UNCONFIGURED');
  assert.equal(calls.length + bare.calls.length, 0);
});

test('an unbuilt viewer is RENDER_UNAVAILABLE, before capturing', async (t) => {
  const { render, calls } = await setup(t, { distDir: mkTmp(t) });
  const r = await render();
  assert.equal(r.code, 'RENDER_UNAVAILABLE');
  assert.equal(calls.length, 0);
});

test('a capture refusal passes through with its details; a bug in it is INTERNAL', async (t) => {
  let fail = new Refusal('RENDER_UNAVAILABLE', 'no chromium', { tried: ['x'], install: 'i' });
  const { render, dataDir } = await setup(t, { shot: () => { throw fail; } });
  const a = await render();
  assert.deepEqual([a.code, a.details], ['RENDER_UNAVAILABLE', { tried: ['x'], install: 'i' }]);
  fail = new Refusal('RENDER_FAILED', 'slow', { phase: 'settle' });
  const b = await render();
  assert.deepEqual([b.code, b.details], ['RENDER_FAILED', { phase: 'settle' }]);
  fail = new Error('boom');
  assert.equal((await render()).code, 'INTERNAL');
  assert.equal(fs.existsSync(path.join(dataDir, 'renders')), false, 'a failed render leaves no file');
});

test('render_view reads like the other read tools: @main is accepted', async (t) => {
  const { render } = await setup(t);
  const r = await render({ worktree: '@main' });
  assert.equal(r.structured?.view, 'sk', JSON.stringify(r));
});

/** setupPlayed plus transition `t` of the app atlas: the canvas's source changed, the sketch removed, a new map added. */
async function setupTransition(t) {
  const s = await setupPlayed(t);
  const caller = { caller: { project: 'app' } };
  await s.app.call('put_transition', { id: 't', title: 'T' }, caller);
  await s.app.call('put_view', { view: CANVAS, source: '<p>board after</p>', transition: 't' }, caller);
  await s.app.call('delete', { views: ['sk'], transition: 't' }, caller);
  await s.app.call('put_view', { view: { ...MAP, id: 'fresh' }, transition: 't' }, caller);
  const render = (args) => s.app.call('render_view', args, caller);
  return { ...s, render };
}

/** The page a transition render plays: what playPage asks, plus the transition's own requests and those of another transition. */
function playTransitionPage(app, seen) {
  return async (a) => {
    const u = new URL(a.url);
    const target = new URLSearchParams([...u.searchParams].filter(([k]) => ['project', 'worktree', 'atlas'].includes(k)));
    const view = u.searchParams.get('view');
    const side = u.searchParams.get('side');
    const tq = `transition=${u.searchParams.get('transition')}`;
    seen.url = a.url;
    const asks = [
      `/api/atlas?${target}&${tq}`, `/api/view?${target}&view=${view}&${tq}`, `/canvas?${target}&view=${view}&${tq}${side ? `&side=${side}` : ''}`,
      `/api/atlas?${target}`, `/api/view?${target}&view=${view}`, `/api/atlas?${target}&transition=other`, `/canvas?${target}&view=${view}&${tq}&side=${side ? 'after' : 'before'}`,
    ];
    for (const ask of asks) seen[ask] = a.respond(`${u.origin}${ask}`);
    return SHOT;
  };
}

// Invariant: a transition render shows the requested side: its URL carries transition (and side=before), in the viewer's key order.
test('a transition render carries transition and side in the capture URL; side alone or a bad side is refused', async (t) => {
  const seen = {};
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo } }, dataDir: mkTmp(t), capture: (a) => playTransitionPage(app, seen)(a) });
  const caller = { caller: { project: 'app' } };
  await app.call('put_elements', { elements: [{ id: 'api', kind: 'module', name: 'API' }] }, caller);
  await app.call('put_view', { view: MAP }, caller);
  await app.call('put_transition', { id: 't', title: 'T' }, caller);
  await app.call('put_view', { view: { ...MAP, title: 'After' }, transition: 't' }, caller);
  const r = await app.call('render_view', { view: 'main', transition: 't', side: 'before' }, caller);
  assert.deepEqual(validate(OUTPUT, r.structured), []);
  assert.equal(new URL(seen.url).search, '?project=app&view=main&transition=t&side=before&snapshot=1&render=1');
  await app.call('render_view', { view: 'main', transition: 't' }, caller);
  assert.equal(new URL(seen.url).search, '?project=app&view=main&transition=t&snapshot=1&render=1', 'after is the default and not written');
  for (const args of [{ side: 'before' }, { transition: 't', side: 'sideways' }, { transition: 'Bad' }]) {
    assert.equal((await app.call('render_view', { view: 'main', ...args }, caller)).code, 'INVALID_ARGUMENT', JSON.stringify(args));
  }
  assert.equal((await app.call('render_view', { view: 'main', transition: 'nope' }, caller)).code, 'TRANSITION_UNKNOWN');
});

// Invariant: the snapshot answers the transition's requests exactly as the live routes do, and aborts the base's and another transition's.
test('a transition snapshot answers its own requests as the live routes do, and aborts the others', async (t) => {
  const seen = {};
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo } }, dataDir: mkTmp(t), capture: (a) => playTransitionPage(app, seen)(a) });
  const caller = { caller: { project: 'app' } };
  await app.call('put_elements', { elements: [{ id: 'api', kind: 'module', name: 'API' }] }, caller);
  await app.call('put_view', { view: CANVAS, source: '<p>board</p>' }, caller);
  await app.call('put_transition', { id: 't', title: 'T' }, caller);
  await app.call('put_view', { view: CANVAS, source: '<p>board after</p>', transition: 't' }, caller);
  for (const side of [undefined, 'before']) {
    assert.equal((await app.call('render_view', { view: 'board', transition: 't', ...(side ? { side } : {}) }, caller)).structured?.tier, 'canvas');
    const s = side ? '&side=before' : '';
    const own = [`/api/atlas?project=app&transition=t`, `/api/view?project=app&view=board&transition=t`, `/canvas?project=app&view=board&transition=t${s}`];
    for (const ask of own) {
      const live = await app.raw('GET', ask);
      assert.equal(seen[ask]?.body, typeof live.body === 'string' ? live.body : JSON.stringify(live.body), `${ask} answered as live`);
    }
    assert.match(seen[own[2]].body, side ? /<p>board<\/p>/ : /<p>board after<\/p>/, 'the canvas side drawn');
    for (const ask of ['/api/atlas?project=app', '/api/view?project=app&view=board', '/api/atlas?project=app&transition=other', `/canvas?project=app&view=board&transition=t&side=${side ? 'after' : 'before'}`]) {
      assert.equal(seen[ask], null, `${ask} aborted`);
    }
  }
});

// Invariant: a view a transition adds has no before side, one it removes no after side: render refuses rather than drawing an empty state.
test('a transition render of a side the view lacks is VIEW_UNKNOWN', async (t) => {
  const { render } = await setupTransition(t);
  assert.equal((await render({ view: 'fresh', transition: 't', side: 'before' })).code, 'VIEW_UNKNOWN');
  assert.equal((await render({ view: 'sk', transition: 't' })).code, 'VIEW_UNKNOWN');
  assert.equal((await render({ view: 'sk', transition: 't', side: 'before' })).structured?.tier, 'sketch');
  assert.equal((await render({ view: 'fresh', transition: 't' })).structured?.tier, 'schema');
});
