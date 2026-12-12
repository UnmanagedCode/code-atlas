import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { addWorktree, makeRepo, mkTmp, startApp, write } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';

// Project transitions end to end: the backend app against a fake cc whose exec runs on real temp checkouts.

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));
const OUTPUT = Object.fromEntries(manifest.mcp.tools.map((t) => [t.name, t.outputSchema]));

const API = { id: 'api', kind: 'module', name: 'API', anchors: [{ path: 'src/api.js', symbol: 'listItems' }] };
const SVC = { id: 'svc', kind: 'service', name: 'Service', anchors: [{ path: 'app/service.py', symbol: 'Service.run' }] };
const MAP = { id: 'main', title: 'Main', tier: 'schema', type: 'map', nodes: ['api', 'svc'], edges: [{ from: 'api', to: 'svc', label: 'calls' }] };
const RETRY = { id: 'retry', kind: 'queue', name: 'Retry queue', anchors: [{ path: 'src/retry.js', symbol: 'Retry.run' }] };
const T = { transition: 'retry' };

/** The app over one repo `app` with a stamped base (api, svc, main); `call` validates json replies against the manifest. */
async function setup(t, { stamp = true } = {}) {
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo } } });
  const call = async (tool, args = {}, format = 'json') => {
    const body = await app.call(tool, args, { caller: { project: 'app' }, format });
    if (body.structured) {
      assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${tool} reply matches its outputSchema`);
      return body.structured;
    }
    return format === 'text' && body.text !== undefined ? body.text : body;
  };
  assert.deepEqual((await call('put_elements', { elements: [API, SVC] })).created, ['api', 'svc']);
  await call('put_view', { view: MAP });
  if (stamp) assert.ok((await call('check', { stamp: true })).stamped);
  return { repo, app, call };
}

/** Every file under `<repo>/.atlas` outside transitions/, with its bytes. */
const baseFiles = (repo) => {
  const out = {};
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (r === 'transitions') continue;
      if (e.isDirectory()) walk(path.join(dir, e.name), r); else out[r] = fs.readFileSync(path.join(dir, e.name), 'utf8');
    }
  };
  walk(path.join(repo, '.atlas'), '');
  return out;
};
const transitionPath = (repo, id = 'retry') => path.join(repo, '.atlas/transitions', `${id}.json`);

// Invariant (a): every transition write leaves the base atlas's files byte-identical.
test('puts, delete and put_transition with a transition leave every base file byte-identical', async (t) => {
  const { repo, call } = await setup(t);
  const before = baseFiles(repo);
  const created = await call('put_transition', { id: 'retry', title: 'Retry failed payments', description: 'Failed charges go to a retry queue.' });
  assert.deepEqual([created.transition, created.created], ['retry', true]);
  assert.equal((await call('put_transition', { id: 'retry', title: 'Retry' })).created, false);
  const put = await call('put_elements', { elements: [RETRY, { ...API, name: 'The API' }], ...T });
  assert.deepEqual([put.created, put.updated, put.transition], [['retry'], ['api'], 'retry']);
  const view = await call('put_view', { view: { ...MAP, nodes: ['api', 'retry'], edges: [{ from: 'api', to: 'retry' }] }, ...T });
  assert.deepEqual([view.view, view.created, view.transition], ['main', false, 'retry']);
  const del = await call('delete', { elements: ['svc'], ...T });
  assert.deepEqual(del.deleted, { elements: ['svc'], views: [] });
  assert.deepEqual(baseFiles(repo), before, 'the base files did not change');
  const stored = JSON.parse(fs.readFileSync(transitionPath(repo), 'utf8'));
  assert.deepEqual(Object.keys(stored.elements).sort(), ['api', 'retry', 'svc']);
  assert.equal(stored.elements.svc.delete, true);
  assert.equal(stored.title, 'Retry', 'metadata replaced, entries kept');
});

// Invariant (b): planned appears only for an anchor new to the transition that names nothing yet, and never in a base reply.
test('a new anchor to code not built yet reads planned; the same anchor in the base reads missing', async (t) => {
  const { call } = await setup(t);
  await call('put_transition', { id: 'retry', title: 'Retry' });
  const put = await call('put_elements', { elements: [RETRY], ...T });
  assert.deepEqual(put.anchors.map((a) => `${a.ref} ${a.status}`), ['src/retry.js#Retry.run planned']);
  await call('put_view', { view: { ...MAP, nodes: ['api', 'svc', 'retry'] }, ...T });
  const checked = await call('check', T);
  const main = checked.views.find((v) => v.id === 'main');
  assert.equal(main.elements.find((e) => e.ref === 'retry').status, 'planned');
  assert.equal(main.status, 'planned', 'calm: the view reads planned, not stale');
  assert.deepEqual(checked.transition.counts, { resolved: 0, pending: 1, diverged: 0, unknown: 0 });

  // A base anchor that does not resolve is drift: missing, inside the transition too.
  await call('put_elements', { elements: [{ ...API, anchors: [{ path: 'src/api.js', symbol: 'gone' }] }] });
  const both = await call('check', T);
  assert.equal(both.views.find((v) => v.id === 'main').elements.find((e) => e.ref === 'api').status, 'missing');
  // A typo of existing code reads planned at first, with the did-you-mean.
  await call('put_elements', { elements: [{ ...SVC, anchors: [{ path: 'app/service.py', symbol: 'Service.rn' }] }], ...T });
  const typo = (await call('check', T)).transition.anchors.find((a) => a.ref === 'app/service.py#Service.rn');
  assert.equal(typo.verdict, 'pending');
  assert.match(typo.reason, /did you mean Service\.run/);

  const base = await call('check');
  const json = JSON.stringify([base, await call('read_atlas'), await call('get_view', { view: 'main' })]);
  assert.ok(!json.includes('"planned"'), 'no base reply carries planned');
  // The base atlas with the same anchor: missing.
  await call('put_elements', { elements: [RETRY] });
  assert.equal((await call('get_view', { view: 'main' })).status.anchors.length >= 1, true);
  assert.equal((await call('put_elements', { elements: [RETRY] })).anchors[0].status, 'missing');
});

// Invariant (c, d): conformance follows the code: built → resolved; an ambiguous or diverging anchor → diverged.
test('building the symbol moves its verdict from pending to resolved; an ambiguous one is diverged', async (t) => {
  const { repo, call } = await setup(t);
  await call('put_transition', { id: 'retry', title: 'Retry' });
  await call('put_elements', { elements: [RETRY], ...T });
  assert.deepEqual((await call('check', T)).transition.counts, { resolved: 0, pending: 1, diverged: 0, unknown: 0 });
  write(repo, 'src/retry.js', 'export class Retry {\n  run() { return 1; }\n}\n');
  const built = await call('check', T);
  assert.deepEqual(built.transition.counts, { resolved: 1, pending: 0, diverged: 0, unknown: 0 });
  assert.equal(built.transition.anchors[0].status, 'unverified');

  write(repo, 'src/dup.js', 'class A { get x() { return 1 } set x(v) {} }\n');
  await call('put_elements', { elements: [{ id: 'dup', kind: 'module', name: 'Dup', anchors: [{ path: 'src/dup.js', symbol: 'A.x' }] }], ...T });
  const amb = await call('check', T);
  assert.deepEqual(amb.transition.anchors.find((a) => a.ref === 'src/dup.js#A.x').verdict, 'diverged');
  assert.equal(amb.transition.counts.diverged, 1);
});

// Invariant (e): a base change under an entry is a conflict until the entry is put again.
test('a base put_view after the entry is a conflict; a re-put into the transition clears it', async (t) => {
  const { call } = await setup(t);
  await call('put_transition', { id: 'retry', title: 'Retry' });
  const changed = { ...MAP, title: 'Main (after)' };
  await call('put_view', { view: changed, ...T });
  assert.deepEqual((await call('check', T)).transition.conflicts, []);
  await call('put_view', { view: { ...MAP, description: 'moved on' } });
  const c = (await call('check', T)).transition.conflicts;
  assert.deepEqual(c.map((x) => `${x.kind} ${x.id} ${x.change}`), ['view main replace']);
  assert.equal((await call('read_atlas')).transitions[0].conflicts, 1);
  await call('put_view', { view: { ...changed, description: 'moved on' }, ...T });
  assert.deepEqual((await call('check', T)).transition.conflicts, []);
  // A re-stamp of the base is not a change.
  await call('check', { stamp: true });
  assert.deepEqual((await call('check', T)).transition.conflicts, []);
});

// Invariant (f): apply writes nothing while the transition is unbuilt, conflicting, or adds error problems.
test('apply refuses TRANSITION_UNBUILT, TRANSITION_CONFLICT and ATLAS_INVALID, writing nothing', async (t) => {
  const { repo, call } = await setup(t);
  // Each refusal is bracketed: the base files just before the apply equal the base files just after it.
  const refusedApply = async (code) => {
    const snapshot = baseFiles(repo);
    const r = await call('apply_transition', T);
    assert.equal(r.code, code);
    assert.deepEqual(baseFiles(repo), snapshot, `${code} wrote no base file`);
    assert.ok(fs.existsSync(transitionPath(repo)), `${code} kept the transition`);
    return r;
  };
  await call('put_transition', { id: 'retry', title: 'Retry' });
  await call('put_elements', { elements: [RETRY], ...T });
  const unbuilt = await refusedApply('TRANSITION_UNBUILT');
  assert.deepEqual(unbuilt.details.anchors.map((a) => `${a.ref} ${a.verdict}`), ['src/retry.js#Retry.run pending']);
  write(repo, 'src/retry.js', 'export class Retry {\n  run() { return 1; }\n}\n');

  await call('put_view', { view: { ...MAP, title: 'New title' }, ...T });
  await call('put_view', { view: { ...MAP, description: 'moved' } });
  const conflict = await refusedApply('TRANSITION_CONFLICT');
  assert.deepEqual(conflict.details.conflicts.map((c) => c.id), ['main']);
  await call('put_view', { view: { ...MAP, title: 'New title', description: 'moved', nodes: ['api'], edges: [] }, ...T });

  // A base view comes to show the element the transition deletes: the after picture would dangle.
  assert.deepEqual((await call('delete', { elements: ['svc'], ...T })).deleted.elements, ['svc']);
  await call('put_view', { view: { id: 'other', title: 'Other', tier: 'schema', type: 'map', nodes: ['svc'] } });
  const dangling = await refusedApply('ATLAS_INVALID');
  assert.ok(dangling.details.problems.some((p) => p.code === 'REF_DANGLING' && p.file === 'views/other.json'), JSON.stringify(dangling.details.problems));
});

// Invariant (g): apply writes what the same direct puts write (stamps carried over), removes the transition last, and the result stamps.
test('apply writes the base files the same puts would, removes the transition, and the views then stamp', async (t) => {
  const a = await setup(t);
  const b = await setup(t);
  const newMap = { ...MAP, nodes: ['api', 'svc', 'retry'], edges: [...MAP.edges, { from: 'svc', to: 'retry', label: 'enqueue' }] };
  const newApi = { ...API, name: 'The API' };
  for (const { repo } of [a, b]) write(repo, 'src/retry.js', 'export class Retry {\n  run() { return 1; }\n}\n');
  // a: through a transition; b: the same puts directly.
  await a.call('put_transition', { id: 'retry', title: 'Retry' });
  await a.call('put_elements', { elements: [RETRY, newApi], ...T });
  await a.call('put_view', { view: newMap, ...T });
  await a.call('put_view', { view: { id: 'gone', title: 'Gone', tier: 'schema', type: 'map', nodes: ['api'] } });
  await b.call('put_view', { view: { id: 'gone', title: 'Gone', tier: 'schema', type: 'map', nodes: ['api'] } });
  await a.call('delete', { views: ['gone'], ...T });
  const applied = await a.call('apply_transition', T);
  assert.deepEqual(applied.applied, { elements: { added: 1, changed: 1, removed: 0 }, views: { added: 0, changed: 1, removed: 1 } });
  await b.call('put_elements', { elements: [RETRY, newApi] });
  await b.call('put_view', { view: newMap });
  await b.call('delete', { views: ['gone'] });
  // The two repos' init commits differ by sha only.
  const sameCommit = (files) => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.replace(/"commit": "[0-9a-f]{40}"/, '"commit": "<head>"')]));
  assert.deepEqual(sameCommit(baseFiles(a.repo)), sameCommit(baseFiles(b.repo)), 'byte-equal to the direct puts, stamps carried over');
  assert.ok(!fs.existsSync(transitionPath(a.repo)), 'the transition file is removed');
  assert.ok(JSON.parse(fs.readFileSync(path.join(a.repo, '.atlas/elements/api.json'), 'utf8')).anchors[0].hash, 'the stamp of an unchanged anchor carried over');
  assert.equal((await a.call('check', { views: ['main'] })).views[0].status, 'unverified', 'rearranged: unverified until stamped');
  const stamped = await a.call('check', { stamp: true, views: ['main'] });
  assert.equal(stamped.views[0].status, 'ok');
  assert.equal((await a.call('read_atlas')).transitions.length, 0);
});

// Invariant (h): discard removes the transition and nothing else; an unknown transition is TRANSITION_UNKNOWN everywhere.
test('discard_transition removes only the transition; an unknown one is TRANSITION_UNKNOWN', async (t) => {
  const { repo, call } = await setup(t);
  const before = baseFiles(repo);
  await call('put_transition', { id: 'retry', title: 'Retry' });
  await call('put_elements', { elements: [RETRY], ...T });
  assert.deepEqual(await call('discard_transition', T).then((r) => r.discarded), 'retry');
  assert.ok(!fs.existsSync(transitionPath(repo)));
  assert.deepEqual(baseFiles(repo), before);
  for (const [tool, args] of [['discard_transition', T], ['apply_transition', T], ['read_atlas', T], ['get_view', { view: 'main', ...T }], ['check', T], ['put_elements', { elements: [RETRY], ...T }], ['put_view', { view: MAP, ...T }], ['delete', { views: ['main'], ...T }]]) {
    assert.equal((await call(tool, args)).code, 'TRANSITION_UNKNOWN', tool);
  }
});

// Invariant (i, k): every transition write refuses @main; stamp never combines with a transition.
test('@main is refused on every transition write, and stamp with a transition is INVALID_ARGUMENT', async (t) => {
  const { call } = await setup(t);
  await call('put_transition', { id: 'retry', title: 'Retry' });
  const main = { worktree: '@main' };
  for (const [tool, args] of [['put_transition', { id: 'x', title: 'X' }], ['apply_transition', T], ['discard_transition', T], ['put_elements', { elements: [RETRY], ...T }], ['put_view', { view: MAP, ...T }], ['delete', { views: ['main'], ...T }]]) {
    assert.equal((await call(tool, { ...args, ...main })).code, 'INVALID_ARGUMENT', tool);
  }
  assert.equal((await call('check', { stamp: true, ...T })).code, 'INVALID_ARGUMENT');
  assert.equal((await call('put_transition', { id: 'x', title: 'X', links: {} })).code, 'INVALID_ARGUMENT', 'links only in the cross atlas');
  assert.equal((await call('put_transition', { id: 'Bad', title: 'X' })).code, 'INVALID_ARGUMENT');
});

// Invariant (i): an unlinked worktree of an out-of-tree project refuses every transition write with LINK_MISSING.
test('LINK_MISSING on every transition write from an unlinked worktree', async (t) => {
  const base = mkTmp(t);
  const repo = makeRepo(t, { base });
  const wt = addWorktree(repo, path.join(base, 'wt-feat'), 'code-conductor/feat');
  fs.appendFileSync(path.join(repo, '.git/info/exclude'), '/.atlas\n');
  fs.mkdirSync(path.join(repo, '.atlas'));
  const app = await startApp(t, { projects: { app: { dir: repo, worktrees: { feat: wt } } } });
  const call = async (tool, args) => (await app.call(tool, { project: 'app', worktree: 'feat', ...args }, {})).code;
  for (const [tool, args] of [['put_transition', { id: 'x', title: 'X' }], ['apply_transition', T], ['discard_transition', T], ['put_elements', { elements: [RETRY], ...T }], ['put_view', { view: MAP, ...T }], ['delete', { views: ['main'], ...T }]]) {
    assert.equal(await call(tool, args), 'LINK_MISSING', tool);
  }
  assert.ok(!fs.existsSync(path.join(wt, '.atlas')));
});

// Invariant (l): an out-of-tree transition is shared: written from a worktree, it is visible from the main checkout.
test('out-of-tree: a transition written from a worktree is visible from the main checkout', async (t) => {
  const base = mkTmp(t);
  const repo = makeRepo(t, { base });
  const wt = addWorktree(repo, path.join(base, 'wt-feat'), 'code-conductor/feat');
  fs.appendFileSync(path.join(repo, '.git/info/exclude'), '/.atlas\n');
  fs.mkdirSync(path.join(repo, '.atlas'));
  fs.symlinkSync(path.join(repo, '.atlas'), path.join(wt, '.atlas'));
  const app = await startApp(t, { projects: { app: { dir: repo, worktrees: { feat: wt } } } });
  const call = async (tool, args) => (await app.call(tool, { project: 'app', ...args }, {})).structured;
  await call('put_transition', { worktree: 'feat', id: 'retry', title: 'Retry' });
  await call('put_elements', { worktree: 'feat', elements: [RETRY], ...T });
  const fromMain = await call('read_atlas', {});
  assert.deepEqual(fromMain.transitions.map((x) => [x.id, x.changes.elements.added]), [['retry', 1]]);
  assert.ok(fs.existsSync(path.join(repo, '.atlas/transitions/retry.json')));
});

// Invariant: read_atlas always lists the transitions; with `transition` it answers the after picture and the detail.
test('read_atlas lists every transition; with one it answers the after picture', async (t) => {
  const { call } = await setup(t);
  assert.deepEqual((await call('read_atlas')).transitions, []);
  await call('put_transition', { id: 'retry', title: 'Retry', description: 'why' });
  await call('put_transition', { id: 'other', title: 'Other' });
  await call('put_elements', { elements: [RETRY], ...T });
  await call('delete', { elements: ['svc'], views: ['main'], ...T });
  const read = await call('read_atlas');
  assert.deepEqual(read.transitions.map((x) => x.id), ['other', 'retry']);
  assert.deepEqual(read.transitions[1], { id: 'retry', title: 'Retry', description: 'why', changes: { elements: { added: 1, changed: 0, removed: 1 }, views: { added: 0, changed: 0, removed: 1 } }, conflicts: 0, valid: true });
  assert.deepEqual(read.elements.map((e) => e.id), ['api', 'svc'], 'the base picture');
  const after = await call('read_atlas', T);
  assert.deepEqual(after.elements.map((e) => e.id), ['api', 'retry']);
  assert.deepEqual(after.views.map((v) => v.id), []);
  assert.deepEqual(after.transition.entries, { elements: [{ id: 'retry', change: 'added' }, { id: 'svc', change: 'removed' }], views: [{ id: 'main', change: 'removed' }] });
  assert.equal(after.transition.links, null);
  const text = await call('read_atlas', {}, 'text');
  assert.match(text, /transitions \(2\):/);
  assert.match(text, /retry — Retry \(elements \+1 ~0 −1, views \+0 ~0 −1\)/);
  assert.match(await call('read_atlas', T, 'text'), /^app atlas .*, transition retry/);
});

// Invariant: get_view answers the after picture with the base reply beside it; a removed view answers its before picture.
test('get_view with a transition: after picture, base reply, added and removed views', async (t) => {
  const { call } = await setup(t);
  await call('put_transition', { id: 'retry', title: 'Retry' });
  await call('put_elements', { elements: [RETRY], ...T });
  await call('put_view', { view: { ...MAP, nodes: ['api', 'svc', 'retry'] }, ...T });
  await call('put_view', { view: { id: 'fresh', title: 'Fresh', tier: 'schema', type: 'map', nodes: ['retry'] }, ...T });
  const changed = await call('get_view', { view: 'main', ...T });
  assert.deepEqual(changed.view.nodes, ['api', 'svc', 'retry']);
  assert.deepEqual([changed.transition.change, changed.transition.elements], ['changed', { retry: 'added' }]);
  assert.deepEqual(changed.transition.before.view.nodes, ['api', 'svc']);
  assert.equal(changed.transition.before.status.status, 'ok');
  const added = await call('get_view', { view: 'fresh', ...T });
  assert.deepEqual([added.transition.change, added.transition.before, added.status.status], ['added', null, 'planned']);
  assert.equal((await call('get_view', { view: 'fresh' })).code, 'VIEW_UNKNOWN', 'not in the base');
  await call('delete', { views: ['main'], ...T });
  const removed = await call('get_view', { view: 'main', ...T });
  assert.deepEqual([removed.transition.change, removed.transition.before, removed.view.nodes], ['removed', null, ['api', 'svc']]);
  assert.equal((await call('get_view', { view: 'nope', ...T })).code, 'VIEW_UNKNOWN');
});

// Invariant: transition writes refuse only new error problems, pointing into the transition file; deletes check REFERENCED in the after picture.
test('a transition write refuses new error problems at their transition path, and delete checks the after picture', async (t) => {
  const { call } = await setup(t);
  await call('put_transition', { id: 'retry', title: 'Retry' });
  const bad = await call('put_elements', { elements: [{ id: 'x', kind: 'nope', name: 'X' }], ...T });
  assert.equal(bad.code, 'ATLAS_INVALID');
  assert.deepEqual(bad.details.problems.map((p) => `${p.file} ${p.path}`), ['transitions/retry.json $.elements.x.put.kind']);
  const dangling = await call('put_view', { view: { ...MAP, nodes: ['api', 'ghost'] }, ...T });
  assert.equal(dangling.code, 'ATLAS_INVALID');
  assert.equal(dangling.details.problems[0].path, '$.views.main.put.nodes[1]');
  const referenced = await call('delete', { elements: ['svc'], ...T });
  assert.equal(referenced.code, 'REFERENCED');
  assert.equal((await call('delete', { elements: ['ghost'], ...T })).code, 'ELEMENT_UNKNOWN');
  // Deleting what the transition added drops the addition.
  await call('put_elements', { elements: [RETRY], ...T });
  await call('delete', { elements: ['retry'], ...T });
  assert.deepEqual((await call('read_atlas', T)).transition.entries.elements, []);
  assert.equal((await call('delete', { elements: ['retry'], ...T })).code, 'ELEMENT_UNKNOWN');
});

// Invariant (n): a corrupt transition file never breaks a base reply, and every reply still matches its outputSchema.
test('a corrupt transition file: base replies stay valid and schema-shaped; writes into it are refused', async (t) => {
  const { repo, call } = await setup(t);
  write(repo, '.atlas/transitions/broken.json', '{nope');
  const read = await call('read_atlas');
  assert.deepEqual(read.problems, [], 'the base carries none of its problems');
  assert.deepEqual(read.transitions, [{ id: 'broken', title: null, description: null, changes: null, conflicts: 0, valid: false }]);
  const tread = await call('read_atlas', { transition: 'broken' });
  assert.equal(tread.transition.problems[0].code, 'PARSE_ERROR');
  assert.equal((await call('check', { transition: 'broken' })).valid, false);
  assert.equal((await call('check')).valid, true);
  assert.equal((await call('put_elements', { elements: [RETRY], transition: 'broken' })).code, 'ATLAS_INVALID');
  assert.equal((await call('put_transition', { id: 'broken', title: 'B' })).code, 'ATLAS_INVALID');
  assert.equal((await call('discard_transition', { transition: 'broken' })).discarded, 'broken');
});

// Invariant: check's text reply carries the conformance section: counts, each pending/diverged anchor with its reason, conflicts.
test('check text with a transition: the header names it, then the conformance section', async (t) => {
  const { call } = await setup(t);
  await call('put_transition', { id: 'retry', title: 'Retry' });
  await call('put_elements', { elements: [RETRY], ...T });
  const text = await call('check', T, 'text');
  assert.match(text, /^app atlas \(.*\), transition retry: valid/);
  assert.match(text, /conformance: resolved 0, pending 1, diverged 0/);
  assert.match(text, /pending\s+planned\s+src\/retry\.js#Retry\.run — element retry — no such file/);
});

const blockText = (b) => `# Plan\n\nBuild the retry queue.\n\n\`\`\`atlas-transition\n${JSON.stringify(b, null, 2)}\n\`\`\`\n`;
const RETRY_BLOCK = {
  id: 'retry', title: 'Retry failed payments',
  calls: [
    { tool: 'put_elements', elements: [{ ...RETRY, name: 'First name' }] },
    { tool: 'put_elements', elements: [RETRY] },
    { tool: 'put_view', view: { ...MAP, nodes: ['api', 'svc', 'retry'] } },
  ],
};
const ops = (app) => app.fake.state.execCalls.map((b) => b.argv[5]);

// Invariant (j): check with a draft replays and checks the block in memory and never writes; stamp or transition with it is refused.
test('check with a draft answers the after picture and conformance, and makes no write exec', async (t) => {
  const { app, call } = await setup(t);
  const from = app.fake.state.execCalls.length;
  const checked = await call('check', { draft: blockText(RETRY_BLOCK) });
  assert.equal(checked.transition.id, 'retry');
  assert.deepEqual(checked.transition.counts, { resolved: 0, pending: 1, diverged: 0, unknown: 0 });
  assert.deepEqual(checked.views.find((v) => v.id === 'main').elements.map((e) => e.ref).sort(), ['api', 'retry', 'svc']);
  assert.deepEqual(app.fake.state.execCalls.slice(from).map((b) => b.argv[5]).filter((op) => op === 'write' || op === 'delete'), [], 'no write or delete exec');
  assert.equal((await call('read_atlas')).transitions.length, 0, 'nothing stored');
  for (const extra of [{ stamp: true }, { transition: 'retry' }]) assert.equal((await call('check', { draft: blockText(RETRY_BLOCK), ...extra })).code, 'INVALID_ARGUMENT', JSON.stringify(extra));
  assert.equal((await call('check', { id: 'retry' })).code, 'INVALID_ARGUMENT', 'id without draft');
  const none = await call('check', { draft: '# a plan without a block' });
  assert.deepEqual([none.code, none.details], ['TRANSITION_BLOCK_INVALID', { blocks: [] }]);
  const text = await call('check', { draft: blockText(RETRY_BLOCK) }, 'text');
  assert.match(text.split('\n')[0], /, transition retry: /);
  assert.match(text, /pending\s+planned\s+src\/retry\.js#Retry\.run/);
});

// Invariant (m): import replays the calls in order into one stored transition; importing the same id again replaces it.
test('import_transition replays in order, writes one file, and replaces an existing id', async (t) => {
  const { repo, app, call } = await setup(t);
  const before = baseFiles(repo);
  const from = app.fake.state.execCalls.length;
  const imported = await call('import_transition', { text: blockText(RETRY_BLOCK) });
  assert.deepEqual([imported.transition, imported.created], ['retry', true]);
  assert.deepEqual(imported.changes, { elements: { added: 1, changed: 0, removed: 0 }, views: { added: 0, changed: 1, removed: 0 } });
  assert.deepEqual(imported.anchors.map((a) => `${a.ref} ${a.status}`), ['src/retry.js#Retry.run planned']);
  assert.deepEqual(ops(app).slice(from).filter((op) => op === 'write'), ['write'], 'one write: the transition file');
  assert.deepEqual(baseFiles(repo), before);
  const stored = JSON.parse(fs.readFileSync(transitionPath(repo), 'utf8'));
  assert.equal(stored.elements.retry.put.name, 'Retry queue', 'the later put wins');
  assert.equal(stored.elements.retry.base, null);

  await call('put_elements', { elements: [{ ...API, name: 'Extra' }], ...T });
  const again = await call('import_transition', { text: blockText({ ...RETRY_BLOCK, title: 'Second', calls: [{ tool: 'delete', views: ['main'] }] }) });
  assert.equal(again.created, false);
  const replaced = JSON.parse(fs.readFileSync(transitionPath(repo), 'utf8'));
  assert.equal(replaced.title, 'Second');
  assert.deepEqual([Object.keys(replaced.elements), Object.keys(replaced.views)], [[], ['main']], 'nothing of the old transition is kept');
});

// Invariant: import refuses, writing nothing, a block that does not fit the call, a call the tool would refuse (naming it), and new errors.
test('import_transition refusals write nothing', async (t) => {
  const { repo, app, call } = await setup(t);
  const from = app.fake.state.execCalls.length;
  const refusals = [
    [{ text: blockText({ ...RETRY_BLOCK, atlas: 'cross' }) }, 'TRANSITION_BLOCK_INVALID', /cross atlas/],
    [{ text: `${blockText(RETRY_BLOCK)}${blockText({ ...RETRY_BLOCK, id: 'two' })}` }, 'TRANSITION_BLOCK_INVALID', /name one with id/],
    [{ text: blockText({ ...RETRY_BLOCK, calls: [{ tool: 'delete', elements: ['nope'] }] }) }, 'ELEMENT_UNKNOWN', /^calls\[0\] \(delete\): /],
    [{ text: blockText({ ...RETRY_BLOCK, calls: [{ tool: 'delete', elements: ['svc'] }] }) }, 'REFERENCED', /^calls\[0\] \(delete\): /],
    [{ text: blockText({ ...RETRY_BLOCK, calls: [{ tool: 'put_view', view: { ...MAP, nodes: ['api', 'ghost'] } }] }) }, 'ATLAS_INVALID', /block's transition/],
    [{ text: blockText(RETRY_BLOCK), worktree: '@main' }, 'INVALID_ARGUMENT', /@main|main checkout/],
  ];
  for (const [args, code, message] of refusals) {
    const r = await call('import_transition', args);
    assert.equal(r.code, code, JSON.stringify(args).slice(0, 80));
    assert.match(r.error, message);
  }
  assert.deepEqual((await call('import_transition', { text: `${blockText(RETRY_BLOCK)}${blockText({ ...RETRY_BLOCK, id: 'two' })}` })).details, { blocks: ['retry', 'two'] });
  assert.deepEqual(ops(app).slice(from).filter((op) => op === 'write' || op === 'delete'), []);
  assert.equal(fs.existsSync(path.join(repo, '.atlas/transitions')), false);
});

// Invariant: a transition needs no atlas: on an absent one, in the main checkout and in an in-tree worktree, the whole
// lifecycle works against an empty base (draft, import, check, apply), everything reads `added`, nothing but the format
// marker and the transition file is written before apply, and applying it fills the base.
test('a transition is drafted, imported, checked and applied in a project with no .atlas/, main checkout and worktree', async (t) => {
  const repo = makeRepo(t);
  const wt = addWorktree(repo, path.join(mkTmp(t), 'feat'), 'feat');
  const app = await startApp(t, { projects: { app: { dir: repo, worktrees: { feat: wt } } } });
  for (const [where, dir, target] of [['main', repo, {}], ['worktree', wt, { worktree: 'feat' }]]) {
    const call = async (tool, args = {}) => {
      const body = await app.call(tool, { ...target, ...args }, { caller: { project: 'app' } });
      if (body.structured) assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${where} ${tool} reply matches its outputSchema`);
      return body.structured ?? body;
    };
    assert.equal(fs.existsSync(path.join(dir, '.atlas')), false, `${where}: no atlas`);
    assert.equal((await call('read_atlas')).atlas.mode, 'absent', `${where}: absent`);
    const block = { id: 'first', title: 'First picture', calls: [
      { tool: 'put_elements', elements: [API, RETRY] },
      { tool: 'put_view', view: { id: 'main', title: 'Main', tier: 'schema', type: 'map', nodes: ['api', 'retry'], edges: [{ from: 'api', to: 'retry', label: 'retries through' }] } },
    ] };

    const draft = await call('check', { draft: blockText(block) });
    assert.deepEqual(draft.transition.counts, { resolved: 1, pending: 1, diverged: 0, unknown: 0 }, `${where}: draft conformance`);
    assert.equal(fs.existsSync(path.join(dir, '.atlas')), false, `${where}: a draft writes nothing`);

    const imported = await call('import_transition', { text: blockText(block) });
    assert.deepEqual([imported.created, imported.changes], [true, { elements: { added: 2, changed: 0, removed: 0 }, views: { added: 1, changed: 0, removed: 0 } }], `${where}: everything added`);
    assert.deepEqual(fs.readdirSync(path.join(dir, '.atlas')).sort(), ['atlas.json', 'transitions'], `${where}: only the format marker and the transition file are written`);
    const read = await call('read_atlas', { transition: 'first' });
    assert.deepEqual(read.transition.entries, { elements: [{ id: 'api', change: 'added' }, { id: 'retry', change: 'added' }], views: [{ id: 'main', change: 'added' }] });
    assert.deepEqual((await call('read_atlas')).views, [], `${where}: the base stays empty`);
    assert.equal((await call('get_view', { view: 'main', transition: 'first' })).transition.change, 'added');

    assert.equal((await call('apply_transition', { transition: 'first' })).code, 'TRANSITION_UNBUILT', `${where}: unbuilt`);
    write(dir, 'src/retry.js', 'export class Retry {\n  run() {\n    return 1;\n  }\n}\n');
    const built = await call('check', { transition: 'first' });
    assert.deepEqual(built.transition.counts, { resolved: 2, pending: 0, diverged: 0, unknown: 0 }, `${where}: built`);
    const applied = await call('apply_transition', { transition: 'first' });
    assert.deepEqual(applied.applied, { elements: { added: 2, changed: 0, removed: 0 }, views: { added: 1, changed: 0, removed: 0 } }, `${where}: applied`);
    const after = await call('read_atlas');
    assert.deepEqual([after.atlas.mode, after.views.map((v) => v.id), after.transitions], ['in-tree', ['main'], []], `${where}: the atlas exists, without the transition`);
    const stamped = await call('check', { stamp: true, views: ['main'] });
    assert.equal(stamped.views.find((v) => v.id === 'main').status, 'ok', `${where}: the new view stamps`);
  }
  assert.ok(fs.existsSync(path.join(repo, '.atlas/views/main.json')) && fs.existsSync(path.join(wt, '.atlas/views/main.json')), 'each checkout has its own in-tree atlas');
});

// Invariant: conformance covers every anchor the transition's views own (a flow step's, a sketch node's and edge's, a
// canvas data-atlas-anchor), not only element anchors: unbuilt ones are pending and block apply, built ones resolve.
test('view anchors are in the conformance: pending while unbuilt, listed by TRANSITION_UNBUILT, resolved once built', async (t) => {
  const { repo, call } = await setup(t);
  const A = (p, symbol) => ({ path: p, symbol });
  await call('put_transition', { id: 'retry', title: 'Retry' });
  await call('put_view', { ...T, view: { id: 'steps', title: 'Steps', tier: 'schema', type: 'flow', style: 'sequence', participants: ['api', 'svc'], steps: [{ from: 'api', to: 'svc', label: 'run', anchor: A('src/flow.js', 'stepRun') }] } });
  await call('put_view', { ...T, view: { id: 'sk', title: 'Sketch', tier: 'sketch', nodes: { A: { anchor: A('src/sk.js', 'nodeGo') } }, edges: [{ from: 'A', to: 'B', anchor: A('src/sk.js', 'edgeGo') }] }, source: 'flowchart LR\n  A --> B\n' });
  await call('put_view', { ...T, view: { id: 'board', title: 'Board', tier: 'canvas' }, source: '<p><span data-atlas-anchor="src/cv.js#paint">paint</span></p>' });
  const REFS = ['src/cv.js#paint', 'src/flow.js#stepRun', 'src/sk.js#edgeGo', 'src/sk.js#nodeGo'];
  const verdicts = (anchors) => Object.fromEntries(anchors.filter((a) => REFS.includes(a.ref)).map((a) => [a.ref, `${a.status} ${a.verdict}`]));

  const pending = await call('check', T);
  assert.deepEqual(verdicts(pending.transition.anchors), Object.fromEntries(REFS.map((r) => [r, 'planned pending'])));
  const refused = await call('apply_transition', T);
  assert.equal(refused.code, 'TRANSITION_UNBUILT');
  assert.deepEqual(refused.details.anchors.map((a) => a.ref).sort(), REFS);

  write(repo, 'src/flow.js', 'export function stepRun() {\n  return 1;\n}\n');
  write(repo, 'src/sk.js', 'export function nodeGo() {\n  return 1;\n}\n\nexport function edgeGo() {\n  return 2;\n}\n');
  write(repo, 'src/cv.js', 'export function paint() {\n  return 3;\n}\n');
  const built = await call('check', T);
  assert.deepEqual(Object.values(verdicts(built.transition.anchors)).map((v) => v.split(' ')[1]), REFS.map(() => 'resolved'));
  assert.equal((await call('apply_transition', T)).transition, 'retry');
});

// Invariant: `planned` is only for code no base anchor names: an entry anchor already in the base that no longer
// resolves reads `missing`, which conformance counts as `diverged`, never as still to build; and apply refuses a
// diverged anchor as it does a pending one (TRANSITION_UNBUILT, listing it with its verdict), writing nothing.
test('an entry anchor the base already names that does not resolve is missing and diverged', async (t) => {
  const { repo, call } = await setup(t);
  const GONE = { id: 'gone', kind: 'module', name: 'Gone', anchors: [{ path: 'src/gone.js', symbol: 'Gone.run' }] };
  await call('put_elements', { elements: [GONE] });
  await call('put_transition', { id: 'retry', title: 'Retry' });
  await call('put_elements', { ...T, elements: [{ ...GONE, name: 'Gone, renamed' }] });
  const checked = await call('check', T);
  const a = checked.transition.anchors.find((x) => x.ref === 'src/gone.js#Gone.run');
  assert.deepEqual([a.status, a.verdict], ['missing', 'diverged']);
  assert.equal(checked.transition.counts.diverged, 1);
  assert.equal(checked.transition.counts.pending, 0);
  const before = baseFiles(repo);
  const refused = await call('apply_transition', T);
  assert.equal(refused.code, 'TRANSITION_UNBUILT');
  assert.deepEqual(refused.details.anchors.map((x) => `${x.ref} ${x.verdict}`), ['src/gone.js#Gone.run diverged']);
  assert.deepEqual(baseFiles(repo), before, 'the base is unchanged');
});

// Invariant: `planned` needs code that is merely absent: an anchor whose path leads outside the checkout or to a
// non-file reads `missing` inside a transition too.
test('inside a transition, an anchor outside the checkout or at a non-file is missing, not planned', async (t) => {
  const { repo, call } = await setup(t);
  const outside = path.join(mkTmp(t), 'outside.js');
  fs.writeFileSync(outside, 'export function far() {}\n');
  fs.symlinkSync(outside, path.join(repo, 'src/far.js'));
  await call('put_transition', { id: 'retry', title: 'Retry' });
  await call('put_elements', { ...T, elements: [{ id: 'far', kind: 'module', name: 'Far', anchors: [{ path: 'src/far.js', symbol: 'far' }, { path: 'src' }] }] });
  const anchors = (await call('check', T)).transition.anchors;
  assert.deepEqual(anchors.filter((a) => a.owner.element === 'far').map((a) => `${a.ref} ${a.status} ${a.verdict}`), ['src/far.js#far missing diverged', 'src missing diverged']);
});

// Invariant: a delete entry conflicts when the base item changes after it, apply then refuses TRANSITION_CONFLICT
// (change "delete"), and deleting the item again re-records the base and clears the conflict.
test('a delete entry conflicts when the base item changes; apply refuses; a re-delete clears it', async (t) => {
  const { call } = await setup(t);
  await call('put_view', { view: { id: 'extra', title: 'Extra', tier: 'schema', type: 'map', nodes: ['api'] } });
  await call('put_transition', { id: 'retry', title: 'Retry' });
  assert.deepEqual((await call('delete', { ...T, views: ['extra'] })).deleted.views, ['extra']);
  await call('put_view', { view: { id: 'extra', title: 'Extra, edited', tier: 'schema', type: 'map', nodes: ['api'] } });
  const checked = await call('check', T);
  assert.deepEqual(checked.transition.conflicts.map((c) => `${c.kind} ${c.id} ${c.change}`), ['view extra delete']);
  const refused = await call('apply_transition', T);
  assert.equal(refused.code, 'TRANSITION_CONFLICT');
  assert.deepEqual(refused.details.conflicts.map((c) => c.change), ['delete']);
  assert.deepEqual((await call('delete', { ...T, views: ['extra'] })).deleted.views, ['extra'], 'a re-delete is accepted');
  assert.deepEqual((await call('check', T)).transition.conflicts, []);
  assert.deepEqual((await call('apply_transition', T)).applied.views, { added: 0, changed: 0, removed: 1 });
});

// Invariant: an atlas holds at most TRANSITIONS_MAX transitions: the last one fits, one more is refused through
// put_transition and import_transition alike, and replacing an existing id is never counted as one more.
test('TRANSITIONS_MAX: the limit fits, one over is refused by put_transition and import_transition', async (t) => {
  const { TRANSITIONS_MAX } = await import('../src/limits.js');
  const { repo, call } = await setup(t, { stamp: false });
  for (let i = 0; i < TRANSITIONS_MAX - 1; i++) assert.equal((await call('put_transition', { id: `t${i}`, title: `T${i}` })).created, true);
  assert.equal((await call('import_transition', { text: blockText({ id: 'last', title: 'Last', calls: [] }) })).created, true, 'the limit itself fits');
  const files = () => fs.readdirSync(path.join(repo, '.atlas/transitions')).sort();
  const at = files();
  assert.equal(at.length, TRANSITIONS_MAX);
  for (const [tool, args] of [['put_transition', { id: 'over', title: 'Over' }], ['import_transition', { text: blockText({ id: 'over', title: 'Over', calls: [] }) }]]) {
    const r = await call(tool, args);
    assert.equal(r.code, 'ATLAS_INVALID', tool);
    assert.deepEqual(r.details.problems.map((p) => p.code), ['COUNT_EXCEEDED'], tool);
    assert.deepEqual(files(), at, `${tool} wrote nothing`);
  }
  assert.equal((await call('put_transition', { id: 't0', title: 'Replaced' })).created, false, 'replacing is not one more');
  assert.equal((await call('import_transition', { text: blockText({ id: 'last', title: 'Again', calls: [] }) })).created, false);
});

// Invariant: a write that would store a transition over TRANSITION_BYTES_MAX is refused ATLAS_INVALID (TOO_LARGE), and
// the stored transition is left as it was.
test('a put that would grow the transition past TRANSITION_BYTES_MAX is refused and writes nothing', async (t) => {
  const { TRANSITION_BYTES_MAX } = await import('../src/limits.js');
  const { repo, call } = await setup(t, { stamp: false });
  await call('put_transition', { id: 'retry', title: 'Retry' });
  const chunk = 1_000_000;
  const source = (i) => `<p>${String(i).repeat(chunk)}</p>`;
  let i = 0;
  for (; (i + 1) * chunk < TRANSITION_BYTES_MAX; i++) assert.equal((await call('put_view', { ...T, view: { id: `big-${i}`, title: `Big ${i}`, tier: 'canvas' }, source: source(i % 10) })).transition, 'retry');
  const before = fs.readFileSync(transitionPath(repo));
  const r = await call('put_view', { ...T, view: { id: `big-${i}`, title: `Big ${i}`, tier: 'canvas' }, source: source(i % 10) });
  assert.equal(r.code, 'ATLAS_INVALID');
  assert.deepEqual(r.details.problems.map((p) => `${p.code} ${p.file}`), ['TOO_LARGE transitions/retry.json']);
  assert.ok(fs.readFileSync(transitionPath(repo)).equals(before), 'the stored transition is unchanged');
});

// Invariant: import_transition replaces a transition file that does not parse instead of refusing it.
test('import_transition replaces a corrupt transition file', async (t) => {
  const { repo, call } = await setup(t);
  write(repo, '.atlas/transitions/retry.json', '{ not json');
  assert.equal((await call('put_transition', { id: 'retry', title: 'Retry' })).code, 'ATLAS_INVALID', 'put_transition refuses it');
  const imported = await call('import_transition', { text: blockText(RETRY_BLOCK) });
  assert.equal(imported.created, false);
  assert.equal(JSON.parse(fs.readFileSync(transitionPath(repo), 'utf8')).title, RETRY_BLOCK.title);
});
