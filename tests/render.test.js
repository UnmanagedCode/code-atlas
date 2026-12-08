import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { addWorktree, makeRepo, mkTmp, startApp } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';
import { Refusal } from '../src/refusals.js';

// render_view through the app: the capture step is a fake, so no browser runs. The real browser: render-real.test.js.

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));
const OUTPUT = manifest.mcp.tools.find((t) => t.name === 'render_view').outputSchema;

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SHOT = { png: PNG, width: 1, height: 1, state: 'ready', fonts: 'cc', overflow: null };
const SKETCH = { id: 'sk', title: 'Sketch', tier: 'sketch', nodes: {}, edges: [] };
const MAP = { id: 'main', title: 'Main', tier: 'schema', type: 'map', nodes: ['api'], edges: [] };

/** An app over one repo `app` with a sketch and a map; `capture` records its calls and answers `shot()` (a fake). */
async function setup(t, { shot = () => SHOT, dataDir = mkTmp(t), distDir } = {}) {
  const calls = [];
  const capture = async (a) => { calls.push(a); return shot(a); };
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo } }, dataDir, capture, distDir });
  await app.call('put_elements', { elements: [{ id: 'api', kind: 'module', name: 'API' }] }, { caller: { project: 'app' } });
  await app.call('put_view', { view: SKETCH, source: 'flowchart LR\n  A --> B\n' }, { caller: { project: 'app' } });
  await app.call('put_view', { view: MAP }, { caller: { project: 'app' } });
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
  assert.deepEqual([d.view, d.tier, d.theme, d.viewport], ['sk', 'sketch', 'dark', { width: 1920, height: 1080 }]);
  assert.deepEqual([calls[0].theme, calls[0].viewport], ['dark', { width: 1920, height: 1080 }]);
});

test('theme defaults to light and viewport is passed through as numbers', async (t) => {
  const { render, calls } = await setup(t);
  const r = await render({ viewport: '3440x1440' });
  assert.equal(r.structured.theme, 'light');
  assert.deepEqual(calls[0].viewport, { width: 3440, height: 1440 });
  assert.deepEqual(r.structured.viewport, { width: 3440, height: 1440 });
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
