import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { addWorktree, git, makeRepo, mkTmp, startApp, write } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';

// Cross transitions: `links` read a project's linked worktree with its transition overlaid; apply lands on main checkouts.

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));
const OUTPUT = Object.fromEntries(manifest.mcp.tools.map((t) => [t.name, t.outputSchema]));

const API = { id: 'api', kind: 'module', name: 'API', anchors: [{ path: 'src/api.js', symbol: 'listItems' }] };
const QUEUE = { id: 'retry-queue', kind: 'queue', name: 'Retry queue', anchors: [{ path: 'src/retry.js', symbol: 'Retry.run' }] };
const LAND = { id: 'land', title: 'Landscape', tier: 'schema', type: 'map', nodes: ['shop:api'], edges: [] };
const LAND_AFTER = { ...LAND, nodes: ['shop:api', 'shop:retry-queue'], edges: [{ from: 'shop:api', to: 'shop:retry-queue', label: 'retries' }] };
const CROSS = { atlas: 'cross' };
const FEAT = { project: 'shop', worktree: 'feat' };
const LINKED = { shop: { worktree: 'feat', transition: 'retry' } };

/**
 * Project `shop` with a committed in-tree atlas (api) and a worktree `feat` whose transition `retry` adds retry-queue;
 * a cross atlas with view `land` showing shop:api, and cross transition `landscape` linked to shop/feat's `retry`.
 */
async function setup(t) {
  const shop = makeRepo(t, { name: 'shop' });
  const wt = path.join(mkTmp(t), 'feat');
  const app = await startApp(t, { projects: { shop: { dir: shop, worktrees: { feat: wt } } }, dataDir: mkTmp(t) });
  const call = async (tool, args = {}, format = 'json') => {
    const body = await app.call(tool, args, { format });
    if (body.structured) {
      assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${tool} reply matches its outputSchema`);
      return body.structured;
    }
    return format === 'text' && body.text !== undefined ? body.text : body;
  };
  await call('put_elements', { project: 'shop', elements: [API] });
  git(shop, 'add', '-A');
  git(shop, 'commit', '-q', '-m', 'atlas');
  addWorktree(shop, wt, 'feat');
  await call('put_transition', { ...FEAT, id: 'retry', title: 'Retry queue' });
  assert.equal((await call('put_elements', { ...FEAT, transition: 'retry', elements: [QUEUE] })).transition, 'retry');
  await call('put_view', { ...CROSS, view: LAND });
  await call('put_transition', { ...CROSS, id: 'landscape', title: 'Retry landscape', links: LINKED });
  return { shop, wt, call };
}

// Invariant: a `<project>:<id>` ref resolves in the linked worktree's atlas with its transition overlaid, and only with the link.
test('a ref to an element only a linked transition adds validates with the link, and only with it', async (t) => {
  const { call } = await setup(t);
  const put = await call('put_view', { ...CROSS, transition: 'landscape', view: LAND_AFTER });
  assert.equal(put.view, 'land', JSON.stringify(put));
  await call('put_transition', { ...CROSS, id: 'bare', title: 'No links' });
  const refused = await call('put_view', { ...CROSS, transition: 'bare', view: LAND_AFTER });
  assert.equal(refused.code, 'ATLAS_INVALID');
  assert.ok(refused.details.problems.some((p) => p.code === 'REF_DANGLING' && p.file === 'transitions/bare.json'), JSON.stringify(refused.details));
  assert.equal((await call('put_transition', { project: 'shop', id: 'x', title: 'X', links: LINKED })).code, 'INVALID_ARGUMENT', 'links are cross only');
});

// Invariant: the linked transition's element anchors are in the conformance and resolve in the linked worktree, not on main.
test('the anchors of a linked element read planned until built in the linked worktree, then resolved', async (t) => {
  const { wt, call } = await setup(t);
  await call('put_view', { ...CROSS, transition: 'landscape', view: LAND_AFTER });
  const pending = await call('check', { ...CROSS, transition: 'landscape' });
  assert.deepEqual(pending.transition.anchors.map((a) => [a.ref, a.owner.element, a.status, a.verdict]), [['@shop/src/retry.js#Retry.run', 'shop:retry-queue', 'planned', 'pending']]);
  assert.deepEqual(pending.views[0].elements.find((e) => e.ref === 'shop:retry-queue').status, 'planned');
  assert.deepEqual(pending.transition.notices, []);
  assert.equal((await call('check', CROSS)).views[0].anchors.some((a) => a.status === 'planned'), false, 'the base never reads planned');

  write(wt, 'src/retry.js', 'export class Retry {\n  run() { return 1; }\n}\n');
  const built = await call('check', { ...CROSS, transition: 'landscape' });
  assert.deepEqual(built.transition.counts, { resolved: 1, pending: 0, diverged: 0, unknown: 0 });
  assert.equal(built.transition.anchors[0].reason, null);
  const view = await call('get_view', { ...CROSS, transition: 'landscape', view: 'land' });
  const anchor = view.status.anchors.find((a) => a.ref === '@shop/src/retry.js#Retry.run');
  assert.deepEqual([anchor.status, anchor.line], ['unverified', 2], 'resolved in the worktree, where the code is');
  assert.deepEqual(view.transition.elements, { 'shop:retry-queue': 'added' }, 'a linked transition\'s change is the view\'s element change');
});

// Invariant: a linked worktree cc does not know falls back to the main checkout, and the reply says so.
test('an unknown linked worktree reads the main checkout, with a notice', async (t) => {
  const { call } = await setup(t);
  await call('put_view', { ...CROSS, transition: 'landscape', view: LAND_AFTER });
  await call('put_transition', { ...CROSS, id: 'landscape', title: 'Retry landscape', links: { shop: { worktree: 'gone', transition: 'retry' } } });
  const checked = await call('check', { ...CROSS, transition: 'landscape' });
  assert.equal(checked.transition.notices.length, 1);
  assert.match(checked.transition.notices[0], /^shop: cc does not know worktree 'gone'/);
  assert.ok(checked.problems.some((p) => p.code === 'REF_DANGLING'), 'main has no retry-queue');
  assert.match(await call('check', { ...CROSS, transition: 'landscape' }, 'text'), /\nnotice: shop: cc does not know worktree 'gone'/);
});

// Invariant: apply ignores links: refused while main lacks the linked elements, accepted once the project's transition merged.
test('apply waits for the linked transition to land on main, then succeeds', async (t) => {
  const { shop, wt, call } = await setup(t);
  await call('put_view', { ...CROSS, transition: 'landscape', view: LAND_AFTER });
  write(wt, 'src/retry.js', 'export class Retry {\n  run() { return 1; }\n}\n');
  assert.equal((await call('check', { ...CROSS, transition: 'landscape' })).transition.counts.resolved, 1, 'built in the worktree');
  const early = await call('apply_transition', { ...CROSS, transition: 'landscape' });
  assert.equal(early.code, 'ATLAS_INVALID');
  assert.ok(early.details.problems.some((p) => p.code === 'REF_DANGLING'), JSON.stringify(early.details));

  assert.deepEqual((await call('apply_transition', { ...FEAT, transition: 'retry' })).applied.elements, { added: 1, changed: 0, removed: 0 });
  git(wt, 'add', '-A');
  git(wt, 'commit', '-q', '-m', 'retry queue');
  git(shop, 'merge', '-q', 'feat');

  const applied = await call('apply_transition', { ...CROSS, transition: 'landscape' });
  assert.deepEqual(applied.applied.views, { added: 0, changed: 1, removed: 0 });
  const after = await call('check', CROSS);
  assert.deepEqual(after.views[0].elements.map((e) => [e.ref, e.status]), [['shop:api', 'unverified'], ['shop:retry-queue', 'unverified']]);
  assert.deepEqual((await call('read_atlas', CROSS)).transitions, []);
});

// Invariant: put_transition without `links` keeps the transition's links; an explicit `links: {}` clears them.
test('put_transition keeps links it is not given, and links: {} clears them', async (t) => {
  const { call } = await setup(t);
  const linksOf = async () => (await call('read_atlas', { ...CROSS, transition: 'landscape' })).transition.links;
  assert.deepEqual(await linksOf(), LINKED);
  assert.equal((await call('put_transition', { ...CROSS, id: 'landscape', title: 'Renamed' })).created, false);
  assert.deepEqual(await linksOf(), LINKED, 'kept');
  await call('put_transition', { ...CROSS, id: 'landscape', title: 'Renamed', links: {} });
  assert.equal(await linksOf(), null, 'cleared');
});

// Invariant: any non-empty linked worktree name is resolved through cc, not only id-shaped ones, so one cc does not know
// (here a name with capitals, a dot and an underscore) gets the documented fallback notice instead of a silent main read.
test('a non-id-shaped linked worktree name is resolved, and an unknown one gets the fallback notice', async (t) => {
  const { call } = await setup(t);
  await call('put_view', { ...CROSS, transition: 'landscape', view: LAND_AFTER });
  const put = await call('put_transition', { ...CROSS, id: 'landscape', title: 'Retry landscape', links: { shop: { worktree: 'Gone.Branch_2', transition: 'retry' } } });
  assert.equal(put.transition, 'landscape', JSON.stringify(put));
  const checked = await call('check', { ...CROSS, transition: 'landscape' });
  assert.deepEqual(checked.transition.notices.map((n) => n.replace(/ \(.*$/, '')), ["shop: cc does not know worktree 'Gone.Branch_2'"]);
});

// Invariant: an anchor whose project cannot be reached reads `unreachable` inside a transition, which conformance
// counts as `unknown`: neither still to build nor diverged; apply refuses it (TRANSITION_UNBUILT, listing it as
// unknown) and writes nothing outside the transition.
test('a transition anchor in an unreachable project is unreachable and unknown', async (t) => {
  const lib = makeRepo(t, { name: 'lib' });
  const dataDir = mkTmp(t);
  const app = await startApp(t, { projects: { down: { dir: lib } }, dataDir });
  const call = async (tool, args) => (await app.call(tool, args, { format: 'json' })).structured;
  await call('put_transition', { ...CROSS, id: 'far', title: 'Far' });
  const sketch = { id: 'far', title: 'Far', tier: 'sketch', nodes: { A: { anchor: { project: 'down', path: 'src/far.js', symbol: 'far' } } } };
  assert.equal((await call('put_view', { ...CROSS, transition: 'far', view: sketch, source: 'flowchart LR\n  A --> B\n' })).transition, 'far');
  app.fake.systemDown('down');
  const checked = await call('check', { ...CROSS, transition: 'far' });
  assert.deepEqual(checked.transition.anchors.map((a) => `${a.ref} ${a.status} ${a.verdict}`), ['@down/src/far.js#far unreachable unknown']);
  assert.deepEqual(checked.transition.counts, { resolved: 0, pending: 0, diverged: 0, unknown: 1 });
  const before = filesUnder(dataDir);
  assert.ok(Object.keys(before).some((f) => f.endsWith('atlas.json')), 'the snapshot holds the cross atlas');
  const refused = await app.call('apply_transition', { ...CROSS, transition: 'far' }, { format: 'json' });
  assert.equal(refused.code, 'TRANSITION_UNBUILT');
  assert.deepEqual(refused.details.anchors.map((a) => `${a.ref} ${a.verdict}`), ['@down/src/far.js#far unknown']);
  assert.deepEqual(filesUnder(dataDir), before, 'nothing outside the transition is written');
});

/** Every file under `dir` (relative path → content), the transition files left out. */
function filesUnder(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.name === 'transitions') continue;
      if (e.isDirectory()) walk(path.join(d, e.name), r); else out[r] = fs.readFileSync(path.join(d, e.name), 'utf8');
    }
  };
  walk(dir, '');
  return out;
}

// Invariant: a cross block's `links` are in force while its calls replay and are stored with the transition, so a
// `<project>:<id>` ref only the linked transition adds is accepted, kept, and resolved by later reads.
test('import_transition of a cross block with links stores them and resolves refs through them', async (t) => {
  const { call } = await setup(t);
  const block = { id: 'imported', title: 'Imported landscape', atlas: 'cross', links: LINKED, calls: [{ tool: 'put_view', view: LAND_AFTER }] };
  const text = `\`\`\`atlas-transition\n${JSON.stringify(block, null, 2)}\n\`\`\`\n`;
  const imported = await call('import_transition', { ...CROSS, text });
  assert.equal(imported.transition, 'imported', JSON.stringify(imported));
  const read = await call('read_atlas', { ...CROSS, transition: 'imported' });
  assert.deepEqual(read.transition.links, LINKED);
  const view = await call('get_view', { ...CROSS, transition: 'imported', view: 'land' });
  assert.deepEqual(view.status.elements.map((e) => `${e.ref} ${e.status}`), ['shop:api unverified', 'shop:retry-queue planned']);
  assert.deepEqual(view.transition.elements, { 'shop:retry-queue': 'added' });
});
