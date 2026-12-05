import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SOURCES, addWorktree, git, makeRepo, mkTmp, startApp, write } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';
import { ARRANGEMENT_RE, HASH_RE } from '../src/model/schema.js';

// The tools end to end: the backend app against a fake cc whose exec runs on real temp checkouts.

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));
const OUTPUT = Object.fromEntries(manifest.mcp.tools.map((t) => [t.name, t.outputSchema]));

const API = { id: 'api', kind: 'module', name: 'API', anchors: [{ path: 'src/api.js', symbol: 'listItems' }, { path: 'src/api.js', symbol: 'Store.get' }] };
const SVC = { id: 'svc', kind: 'service', name: 'Service', anchors: [{ path: 'app/service.py', symbol: 'Service.run' }] };
const MAP = { id: 'main', title: 'Main', tier: 'schema', type: 'map', nodes: ['api', 'svc'], edges: [{ from: 'api', to: 'svc', label: 'calls' }] };
const FLOW = {
  id: 'req', title: 'Request', tier: 'schema', type: 'flow', participants: ['api', 'svc'],
  steps: [{ from: 'api', to: 'svc', label: 'run', anchor: { path: 'app/service.py', symbol: 'helper' } }, { from: 'svc', to: 'api', label: 'done', kind: 'reply' }],
};
const SKETCH = {
  id: 'sk', title: 'Sketch', tier: 'sketch', nodes: { A: { element: 'api' }, T: { anchor: { path: 'src/types.ts', symbol: 'Item' } } },
  edges: [{ from: 'A', to: 'T', anchor: { path: 'src/types.ts', symbol: 'Id' } }],
};
const SKETCH_SRC = 'flowchart LR\n  A[API] --> T[Types]\n';
const CANVAS = { id: 'cv', title: 'Canvas', tier: 'canvas' };
const CANVAS_SRC = '<div data-atlas-el="svc">svc</div><a data-atlas-anchor="src/App.tsx#App">app</a>';

/** The app over one local repo `app`; `call` asserts every json reply against the tool's manifest outputSchema. */
async function setup(t, { projects: extra = {}, dataDir = null, instances = [] } = {}) {
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo }, ...extra }, dataDir });
  app.fake.state.instances = instances;
  const call = async (tool, args = {}, caller = { project: 'app' }) => {
    const body = await app.call(tool, args, { caller });
    if (body.structured) {
      assert.deepEqual(Object.keys(body), ['structured']);
      assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${tool} reply matches its outputSchema`);
      return body.structured;
    }
    return body;
  };
  return { repo, app, call };
}

async function populate(call) {
  await call('put_elements', { elements: [API, SVC] });
  for (const [view, source] of [[MAP], [FLOW], [SKETCH, SKETCH_SRC], [CANVAS, CANVAS_SRC]]) {
    const r = await call('put_view', { view, ...(source ? { source } : {}) });
    assert.equal(r.view, view.id, JSON.stringify(r));
  }
}

test('happy path: put, read, get, check, in json and in text', async (t) => {
  const { repo, app, call } = await setup(t);
  const empty = await call('read_atlas');
  assert.equal(empty.atlas.mode, 'absent');
  const put = await call('put_elements', { elements: [API, SVC] });
  assert.deepEqual([put.created, put.updated, put.atlas.mode], [['api', 'svc'], [], 'in-tree']);
  assert.ok(fs.existsSync(path.join(repo, '.atlas/atlas.json')), 'the first write creates atlas.json');
  await populate(call);
  const read = await call('read_atlas');
  assert.deepEqual(read.elements.map((e) => e.id), ['api', 'svc']);
  assert.deepEqual(read.views.map((v) => `${v.id}:${v.tier}`), ['cv:canvas', 'main:schema', 'req:schema', 'sk:sketch']);
  assert.deepEqual(read.problems, []);
  assert.equal(read.atlas.root, repo);

  const got = await call('get_view', { view: 'sk' });
  assert.equal(got.source, SKETCH_SRC);
  assert.deepEqual(got.elements.map((e) => e.id), ['api']);
  assert.equal(got.status.status, 'unverified');
  const types = got.status.anchors.find((a) => a.ref === 'src/types.ts#Item');
  assert.deepEqual(types.owner, { view: 'sk', node: 'T' });
  assert.equal(types.editorLink, 'http://cc.internal/#open/file/?project=app&path=src%2Ftypes.ts&line=1', 'a cc file link: the project, the root-relative path, no worktree in the main checkout');

  const checked = await call('check');
  assert.equal(checked.valid, true);
  assert.equal(checked.stamped, null);
  assert.deepEqual(checked.views.map((v) => `${v.id}:${v.status}`), ['cv:unverified', 'main:unverified', 'req:unverified', 'sk:unverified']);

  for (const [tool, args] of [['read_atlas', {}], ['get_view', { view: 'main' }], ['check', {}], ['put_elements', { elements: [API] }], ['put_view', { view: MAP }], ['delete', { views: ['cv'] }]]) {
    const body = await app.call(tool, args, { caller: { project: 'app' }, format: 'text' });
    assert.deepEqual(Object.keys(body), ['text'], tool);
    assert.equal(typeof body.text, 'string');
  }
});

test('views aggregate their own step, sketch and canvas anchors', async (t) => {
  const { call } = await setup(t);
  await populate(call);
  const { views } = await call('check');
  const byId = Object.fromEntries(views.map((v) => [v.id, v]));
  assert.ok(byId.req.anchors.some((a) => a.ref === 'app/service.py#helper' && a.owner.step === 0));
  assert.ok(byId.cv.anchors.some((a) => a.ref === 'src/App.tsx#App' && a.owner.view === 'cv'));
  assert.deepEqual(byId.cv.elements, [{ ref: 'svc', status: 'unverified' }]);
  assert.ok(byId.main.anchors.every((a) => a.owner.element), 'a map has only its elements’ anchors');
});

test('stamp writes hashes and verifiedAt; a body edit is changed; an edit elsewhere is not', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  const head = git(repo, 'rev-parse', 'HEAD');
  const s = await call('check', { stamp: true });
  // Three element anchors (each element once, however many views show it) and four the views own.
  assert.deepEqual(s.stamped, { views: ['cv', 'main', 'req', 'sk'], anchors: 7, commit: head, at: '2026-01-02T03:04:05.000Z', notice: null });
  assert.ok(s.views.every((v) => v.status === 'ok'), JSON.stringify(s.views.map((v) => v.status)));
  const stored = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/elements/api.json'), 'utf8'));
  assert.ok(stored.anchors.every((a) => /^v2:[0-9a-f]{16}$/.test(a.hash)));
  const cv = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/cv.json'), 'utf8'));
  assert.deepEqual(Object.keys(cv.anchorHashes), ['src/App.tsx#App']);
  assert.deepEqual({ ...cv.verifiedAt, arrangement: undefined }, { commit: head, at: '2026-01-02T03:04:05.000Z', arrangement: undefined });
  assert.match(cv.verifiedAt.arrangement, ARRANGEMENT_RE);
  const sk = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/sk.json'), 'utf8'));
  assert.match(sk.edges[0].anchor.hash, /^v2:[0-9a-f]{16}$/, 'a stamp writes the edge anchor’s hash');
  assert.match(sk.edges[0].anchor.blob, /^[0-9a-f]{40}$/, 'and its blob');

  const src = path.join(repo, 'src/api.js');
  fs.writeFileSync(src, fs.readFileSync(src, 'utf8').replace('put(id, v) { return v; }', 'put(id, v) { return id; }'));
  let c = await call('check', { views: ['main'] });
  assert.equal(c.views[0].status, 'ok', 'Store.put is not anchored');
  fs.writeFileSync(src, fs.readFileSync(src, 'utf8').replace('return db.all();', 'return db.all().slice(1);'));
  c = await call('check', { views: ['main'] });
  assert.equal(c.views[0].status, 'changed');
  assert.deepEqual(c.views[0].elements, [{ ref: 'api', status: 'changed' }, { ref: 'svc', status: 'ok' }]);
  const changed = c.views[0].anchors.find((a) => a.status === 'changed');
  assert.equal(changed.ref, 'src/api.js#listItems');

  // Stamping through one view clears the element in every view.
  await call('check', { views: ['main'], stamp: true });
  const all = await call('check');
  assert.ok(all.views.every((v) => v.status === 'ok'));
});

test('stamp refusal causes carry the resolver’s reason per anchor, one cause per status', async (t) => {
  const { repo, call } = await setup(t, {});
  write(repo, 'app/dup.py', 'def twin():\n    pass\n\ndef twin():\n    pass\n');
  const el = { id: 'multi', kind: 'module', name: 'Multi', anchors: [{ path: 'app/service.py', symbol: 'Service.runn' }, { path: 'app/dup.py', symbol: 'twin' }] };
  await call('put_elements', { elements: [el] });
  await call('put_view', { view: { id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['multi'] } });
  const r = await call('check', { views: ['m'], stamp: true });
  assert.equal(r.code, 'STAMP_REFUSED');
  const causes = r.details.causes.filter((c) => c.view === 'm');
  assert.equal(causes.length, 2, 'one cause per status');
  const missing = causes.find((c) => c.anchors[0].includes(': missing'));
  const ambiguous = causes.find((c) => c.anchors[0].includes(': ambiguous'));
  assert.match(missing.anchors[0], /did you mean Service\.run\?/);
  assert.match(ambiguous.anchors[0], /lines 1, 4/);
  assert.notEqual(missing.reason, ambiguous.reason);
  assert.ok(!fs.readFileSync(path.join(repo, '.atlas/views/m.json'), 'utf8').includes('verifiedAt'), 'nothing written');
});

test('stamp is refused for a missing anchor and for an invalid view', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('put_elements', { elements: [{ ...SVC, anchors: [{ path: 'app/service.py', symbol: 'Gone.run' }] }] });
  const r = await call('check', { stamp: true });
  assert.equal(r.code, 'STAMP_REFUSED');
  assert.ok(r.details.causes.some((c) => c.view === 'main' && c.anchors[0].startsWith('app/service.py#Gone.run: missing')));
  assert.ok(r.details.causes.every((c) => !c.anchors || c.anchors.every((a) => /\(element svc\)$/.test(a))), 'each anchor names its owner');
  assert.ok(!fs.readFileSync(path.join(repo, '.atlas/views/main.json'), 'utf8').includes('verifiedAt'), 'nothing written');
  write(repo, '.atlas/views/main.json', JSON.stringify({ ...MAP, nodes: ['api', 'svc', 'ghost'] }));
  const inv = await call('check', { views: ['main'], stamp: true });
  assert.equal(inv.code, 'STAMP_REFUSED');
  const plain = await call('check', { views: ['main'] });
  assert.equal(plain.views[0].status, 'invalid');
  assert.equal(plain.valid, false);
});

const FAKE_HASH = '0123456789abcdef';
const FAKE_BLOB = '0123456789abcdef0123456789abcdef01234567';
/** Every put whose input carries hand-typed stamp fields, for each place a stamp lives. */
const stampedPuts = () => [
  ['put_elements', { elements: [{ ...API, anchors: API.anchors.map((a) => ({ ...a, hash: FAKE_HASH, blob: FAKE_BLOB })) }] }],
  ['put_view', { view: { ...MAP, verifiedAt: { commit: null, at: '2026-01-01T00:00:00Z' } } }],
  ['put_view', { view: { ...FLOW, steps: [{ ...FLOW.steps[0], anchor: { ...FLOW.steps[0].anchor, hash: FAKE_HASH, blob: FAKE_BLOB } }, FLOW.steps[1]] } }],
  ['put_view', { view: { ...SKETCH, nodes: { ...SKETCH.nodes, T: { anchor: { ...SKETCH.nodes.T.anchor, hash: FAKE_HASH, blob: FAKE_BLOB } } }, edges: [{ ...SKETCH.edges[0], anchor: { ...SKETCH.edges[0].anchor, hash: FAKE_HASH, blob: FAKE_BLOB } }] }, source: SKETCH_SRC }],
  ['put_view', { view: { ...CANVAS, anchorHashes: { 'src/App.tsx#App': FAKE_HASH }, anchorBlobs: { 'src/App.tsx#App': FAKE_BLOB } }, source: CANVAS_SRC }],
];

test('puts ignore stamp input on a fresh atlas: nothing hand-typed is stored', async (t) => {
  const { repo, call } = await setup(t);
  await call('put_elements', { elements: [SVC] });
  for (const [tool, args] of stampedPuts()) {
    const r = await call(tool, args);
    assert.ok(!r.code, `${tool}: ${JSON.stringify(r)}`);
  }
  const stored = fs.readdirSync(path.join(repo, '.atlas'), { recursive: true }).filter((f) => f.endsWith('.json')).map((f) => fs.readFileSync(path.join(repo, '.atlas', f), 'utf8'));
  assert.ok(stored.length >= 5);
  for (const text of stored) assert.doesNotMatch(text, /"(hash|blob|verifiedAt|anchorHashes|anchorBlobs)"/);
  const c = await call('check', { views: ['req', 'sk', 'cv'] });
  assert.deepEqual(c.views.map((v) => v.status), ['unverified', 'unverified', 'unverified']);
});

test('after a stamp, a hand-typed hash or blob never replaces the stored baseline', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('check', { stamp: true });
  const files = ['elements/api.json', 'views/req.json', 'views/sk.json', 'views/cv.json'];
  const snapshot = () => files.map((f) => fs.readFileSync(path.join(repo, '.atlas', f), 'utf8'));
  const before = snapshot();
  for (const [tool, args] of stampedPuts().filter(([, a]) => !a.view || a.view.id !== 'main')) {
    const r = await call(tool, args);
    assert.ok(!r.code, `${tool}: ${JSON.stringify(r)}`);
  }
  assert.deepEqual(snapshot(), before, 'the stored hashes, blob ids and stamps are byte-equal');
});

test('a read document put back unchanged is accepted and keeps every stamp', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('check', { stamp: true });
  const files = ['elements/api.json', 'elements/svc.json', 'views/main.json', 'views/req.json', 'views/sk.json', 'views/cv.json'];
  const snapshot = () => files.map((f) => fs.readFileSync(path.join(repo, '.atlas', f), 'utf8'));
  const before = snapshot();
  const { elements } = await call('read_atlas');
  const e = await call('put_elements', { elements });
  assert.ok(!e.code, JSON.stringify(e));
  for (const id of ['main', 'req', 'sk', 'cv']) {
    const got = await call('get_view', { view: id });
    const r = await call('put_view', { view: got.view, ...(got.source === null ? {} : { source: got.source }) });
    assert.equal(r.view, id, JSON.stringify(r));
  }
  assert.deepEqual(snapshot(), before);
  for (const v of (await call('check')).views) assert.deepEqual([v.id, v.status, v.rearranged], [v.id, 'ok', false]);
});

test('a retarget by spread drops the old stamp', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('check', { stamp: true });
  const before = readJson(repo, '.atlas/elements/api.json').anchors[0];
  assert.ok(before.hash);
  const r = await call('put_elements', { elements: [{ ...API, anchors: [{ ...before, symbol: 'Store.set' }] }] });
  assert.ok(!r.code, JSON.stringify(r));
  assert.equal(readJson(repo, '.atlas/elements/api.json').anchors[0].hash, undefined, 'a new target stores no hash');
});

test('put_view: source is required for sketch and canvas, refused for schema; a tier change drops the old source', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  assert.equal((await call('put_view', { view: SKETCH })).code, 'INVALID_ARGUMENT');
  assert.equal((await call('put_view', { view: MAP, source: 'x' })).code, 'INVALID_ARGUMENT');
  await call('put_view', { view: { id: 'sk', title: 'Now canvas', tier: 'canvas' }, source: '<p data-atlas-el="api">x</p>' });
  assert.deepEqual(fs.readdirSync(path.join(repo, '.atlas/views')).filter((n) => n.startsWith('sk.')).sort(), ['sk.html', 'sk.json']);
  assert.equal((await call('put_view', { view: { ...SKETCH, id: 'bad' }, source: 'flowchart LR\n  A\n  click A "x"\n' })).code, 'ATLAS_INVALID');
});

test('puts refuse only new error problems', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  write(repo, '.atlas/elements/broken.json', JSON.stringify({ id: 'broken', kind: 'database', name: 'B' }));
  const ok = await call('put_elements', { elements: [{ ...SVC, name: 'Svc 2' }] });
  assert.deepEqual(ok.updated, ['svc'], 'a pre-existing problem elsewhere does not block the put');
  const bad = await call('put_view', { view: { ...MAP, nodes: ['api', 'svc', 'ghost'] } });
  assert.equal(bad.code, 'ATLAS_INVALID');
  assert.deepEqual(bad.details.problems.map((p) => `${p.code} ${p.file} ${p.path}`), ['REF_DANGLING views/main.json $.nodes[2]']);
  const fixed = await call('put_elements', { elements: [{ id: 'broken', kind: 'store', name: 'B' }] });
  assert.deepEqual(fixed.updated, ['broken'], 'a put may fix a problem');
});

test('delete refuses while referenced, then deletes elements and views with their sources', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('put_elements', { elements: [{ ...API, drill: 'req' }] });
  const r = await call('delete', { elements: ['svc'] });
  assert.equal(r.code, 'REFERENCED');
  assert.deepEqual(r.details.references.map((x) => x.from).sort(), ['view:cv', 'view:main', 'view:req']);
  assert.equal((await call('delete', { views: ['req'] })).code, 'REFERENCED', 'api drills into req');
  assert.equal((await call('delete', { elements: ['nope'] })).code, 'ELEMENT_UNKNOWN');
  assert.equal((await call('delete', {})).code, 'INVALID_ARGUMENT');
  const d = await call('delete', { views: ['sk', 'cv'] });
  assert.deepEqual(d.deleted, { elements: [], views: ['sk', 'cv'] });
  assert.deepEqual(fs.readdirSync(path.join(repo, '.atlas/views')).sort(), ['main.json', 'req.json']);
  const all = await call('delete', { elements: ['api', 'svc'], views: ['main', 'req'] });
  assert.deepEqual(all.deleted.elements, ['api', 'svc']);
});

test('a worker in a worktree writes the worktree’s .atlas, not the main checkout’s', async (t) => {
  const base = mkTmp(t);
  const repo = makeRepo(t, { base });
  const wt = addWorktree(repo, path.join(base, 'wt-feat'), 'code-conductor/feat');
  const app = await startApp(t, { projects: { app: { dir: repo, worktrees: { feat: wt } } } });
  app.fake.state.instances = [{ sessionId: 'w1', project: 'app', worktree: { worktreeName: 'feat' }, status: 'busy' }];
  const r = (await app.call('put_elements', { elements: [API] }, { caller: { sessionId: 'w1', project: 'app' } })).structured;
  assert.deepEqual([r.atlas.project, r.atlas.worktree, r.atlas.root], ['app', 'feat', wt]);
  assert.ok(fs.existsSync(path.join(wt, '.atlas/elements/api.json')));
  assert.ok(!fs.existsSync(path.join(repo, '.atlas')));
  const c = (await app.call('check', { views: [] }, { caller: { sessionId: 'w1' } })).structured;
  assert.equal(c.atlas.worktree, 'feat');
  await app.call('put_view', { view: { id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['api'], edges: [] } }, { caller: { sessionId: 'w1' } });
  const shown = (await app.call('check', {}, { caller: { sessionId: 'w1' } })).structured;
  const api = shown.views[0].anchors.find((a) => a.owner.element === 'api');
  assert.ok(api.editorLink.includes('project=app&worktree=feat&path=src%2Fapi.js'), `a worktree atlas's file links name the worktree: ${api.editorLink}`);
});

test('a worktree atlas links another project\'s anchors to that project\'s main checkout, never the caller\'s worktree', async (t) => {
  const base = mkTmp(t);
  const repo = makeRepo(t, { base });
  const lib = makeRepo(t, { name: 'lib', base });
  const wt = addWorktree(repo, path.join(base, 'wt-feat'), 'code-conductor/feat');
  const app = await startApp(t, { projects: { app: { dir: repo, worktrees: { feat: wt } }, lib: { dir: lib } } });
  app.fake.state.instances = [{ sessionId: 'w1', project: 'app', worktree: { worktreeName: 'feat' }, status: 'busy' }];
  const el = { id: 'mix', kind: 'module', name: 'Mix', anchors: [{ path: 'src/api.js', symbol: 'listItems' }, { project: 'lib', path: 'app/service.py', symbol: 'Service.run' }] };
  const r = (await app.call('put_elements', { elements: [el] }, { caller: { sessionId: 'w1', project: 'app' } })).structured;
  assert.equal(r.atlas.worktree, 'feat');
  const own = r.anchors.find((a) => a.ref === 'src/api.js#listItems');
  const other = r.anchors.find((a) => a.ref === '@lib/app/service.py#Service.run');
  assert.ok(own.editorLink.includes('project=app&worktree=feat&'), own.editorLink);
  assert.ok(other.editorLink.startsWith('http://cc.internal/#open/file/?project=lib&path=app%2Fservice.py&line='), other.editorLink);
  assert.ok(!other.editorLink.includes('worktree='), `another project's anchor names its main checkout: ${other.editorLink}`);
});

test('the cross atlas refers to project elements by project:id and loads them from that project', async (t) => {
  const data = mkTmp(t);
  const other = makeRepo(t, { name: 'lib' });
  const { call } = await setup(t, { projects: { lib: { dir: other } }, dataDir: data });
  await call('put_elements', { elements: [API] });
  await call('put_elements', { elements: [{ ...SVC, anchors: [{ path: 'app/service.py', symbol: 'Service.run' }] }] }, { project: 'lib' });
  const cross = { atlas: 'cross' };
  const ext = { id: 'stripe', kind: 'external', name: 'Stripe' };
  assert.equal((await call('put_elements', { ...cross, elements: [{ ...ext, anchors: [{ path: 'x.js' }] }] })).code, 'ATLAS_INVALID', 'a cross anchor names its project');
  await call('put_elements', { ...cross, elements: [ext] });
  const view = { id: 'land', title: 'Landscape', tier: 'schema', type: 'map', nodes: ['app:api', 'lib:svc', 'stripe'], edges: [{ from: 'app:api', to: 'lib:svc' }] };
  const p = await call('put_view', { ...cross, view });
  assert.equal(p.view, 'land', JSON.stringify(p));
  assert.equal((await call('put_view', { ...cross, view: { ...view, id: 'bad', nodes: ['lib:nope'], edges: [] } })).code, 'ATLAS_INVALID');
  const got = await call('get_view', { ...cross, view: 'land' });
  assert.equal(got.atlas.scope, 'cross');
  assert.equal(got.atlas.root, path.join(data, 'cross'));
  assert.deepEqual(got.elements.map((e) => e.id), ['app:api', 'lib:svc', 'stripe']);
  assert.deepEqual(got.elements[1].anchors, [{ project: 'lib', path: 'app/service.py', symbol: 'Service.run' }]);
  const svcAnchor = got.status.anchors.find((a) => a.owner.element === 'lib:svc');
  assert.equal(svcAnchor.ref, '@lib/app/service.py#Service.run');
  assert.equal(svcAnchor.editorLink, 'http://cc.internal/#open/file/?project=lib&path=app%2Fservice.py&line=4&endLine=5', 'another project\'s anchor names that project\'s main checkout');
  assert.equal(svcAnchor.status, 'unverified');
  const s = await call('check', { ...cross, stamp: true });
  assert.equal(s.stamped.anchors, 0, 'project elements are stamped from their own atlas');
  assert.equal((await call('put_elements', { elements: [{ ...API }] }, { project: 'app' })).updated[0], 'api');
  assert.equal((await call('read_atlas', { atlas: 'cross', project: 'app' })).code, 'INVALID_ARGUMENT');
});

test('the cross atlas without a data dir is STORE_UNCONFIGURED', async (t) => {
  const { call } = await setup(t);
  assert.equal((await call('read_atlas', { atlas: 'cross' })).code, 'STORE_UNCONFIGURED');
});

test('an emulated-remote project works end to end', async (t) => {
  const remote = makeRepo(t, { name: 'far' });
  const { call } = await setup(t, { projects: { far: { dir: remote, system: 'box' } } });
  const caller = { project: 'far' };
  await call('put_elements', { elements: [API, SVC] }, caller);
  await call('put_view', { view: MAP }, caller);
  const s = await call('check', { stamp: true }, caller);
  assert.equal(s.views[0].status, 'ok');
  assert.match(s.stamped.commit, /^[0-9a-f]{40}$/);
  assert.equal(s.atlas.root, remote, 'the root is the path on the project’s System');
  const link = s.views[0].anchors.find((a) => a.owner.element === 'api').editorLink;
  assert.ok(link.startsWith('http://cc.internal/#open/file/?project=far&path=src%2Fapi.js&line='), link);
  assert.ok(!link.includes(encodeURIComponent(remote)) && !link.includes(remote), 'a remote-System anchor never carries the System\'s absolute root');
});

test('cc refusals pass through: unknown project and worktree, a System that is down', async (t) => {
  const { app, call } = await setup(t);
  assert.equal((await call('read_atlas', { project: 'nope' })).code, 'PROJECT_UNKNOWN');
  const unknown = await call('read_atlas', { project: 'app', worktree: 'nope' });
  assert.equal(unknown.code, 'WORKTREE_UNKNOWN');
  assert.match(unknown.error, /"@main"/, 'the refusal names the selector for the main checkout');
  app.fake.systemDown('app');
  assert.equal((await call('read_atlas')).code, 'SYSTEM_UNREACHABLE');
});

test('an anchor into an unreachable project is unreachable, not an error', async (t) => {
  const { app, call } = await setup(t, { projects: { lib: { dir: makeRepo(t, { name: 'lib' }) } } });
  await call('put_elements', { elements: [{ ...API, anchors: [{ project: 'lib', path: 'src/api.js', symbol: 'listItems' }] }] });
  await call('put_view', { view: { ...MAP, nodes: ['api'], edges: [] } });
  app.fake.systemDown('lib');
  const c = await call('check');
  assert.equal(c.views[0].status, 'unreachable');
  assert.match(c.views[0].anchors[0].reason, /unreachable/);
});

test('an atlas in an unknown format is read but never written', async (t) => {
  const { repo, call } = await setup(t);
  write(repo, '.atlas/atlas.json', '{"atlas": 2}');
  assert.deepEqual((await call('read_atlas')).problems.map((p) => p.code), ['FORMAT_UNSUPPORTED']);
  assert.equal((await call('put_elements', { elements: [API] })).code, 'ATLAS_INVALID');
  assert.ok(!fs.existsSync(path.join(repo, '.atlas/elements')));
});

test('envelope errors: unknown tool, unknown view, malformed envelope, bad arguments', async (t) => {
  const { app, call } = await setup(t);
  assert.deepEqual(await app.call('nope', {}), { error: 'unknown tool nope', code: 'TOOL_UNKNOWN' });
  assert.equal((await call('get_view', { view: 'nope' })).code, 'VIEW_UNKNOWN');
  assert.equal((await call('read_atlas', {}, {})).code, 'PROJECT_REQUIRED');
  assert.equal((await call('put_elements', { elements: [{ id: 'Bad' }] })).code, 'INVALID_ARGUMENT');
  const bad = await app.raw('POST', '/api/mcp', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ arguments: {} }) });
  assert.equal(bad.status, 400);
  const fmt = await app.raw('POST', '/api/mcp', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool: 'read_atlas', format: 'xml' }) });
  assert.equal(fmt.status, 400);
});

/** Every file under `dir` with its bytes, for "nothing was written" assertions. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}

test('replies stay schema-valid when a stored view does not parse', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  write(repo, '.atlas/views/broken.json', '{nope');
  const got = await call('get_view', { view: 'broken' });
  assert.equal(got.view, null);
  assert.equal(got.status.status, 'invalid');
  assert.deepEqual(got.status.problems.map((p) => p.code), ['PARSE_ERROR']);
  const read = await call('read_atlas');
  assert.deepEqual(read.views.find((v) => v.id === 'broken'), { id: 'broken', title: null, tier: null });
  assert.equal((await call('check')).views.find((v) => v.id === 'broken').status, 'invalid');
});

test('a malformed stored verifiedAt is never echoed, and a put drops it', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  for (const bad of [{ commit: 5, at: 6, extra: true }, { commit: null }, { commit: null, at: 'yesterday' }, { commit: 'abc', at: '2026-01-01T00:00:00Z', extra: 1 }]) {
    write(repo, '.atlas/views/main.json', JSON.stringify({ ...MAP, verifiedAt: bad }));
    const read = await call('read_atlas');
    assert.equal(read.views.find((v) => v.id === 'main').verifiedAt, undefined, JSON.stringify(bad));
    assert.ok(read.problems.some((p) => p.code === 'FIELD_INVALID' && p.path === '$.verifiedAt'));
    assert.equal((await call('get_view', { view: 'main' })).status.verifiedAt, null);
    assert.equal((await call('check', { views: ['main'] })).views[0].verifiedAt, null);
  }
  await call('put_view', { view: MAP });
  assert.ok(!('verifiedAt' in JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/main.json'), 'utf8'))));
});

test('an error in a shown element’s file makes the view invalid and blocks the stamp; unreachable does not', async (t) => {
  const { repo, app, call } = await setup(t, { projects: { lib: { dir: makeRepo(t, { name: 'lib' }) } } });
  await populate(call);
  const before = snapshot(path.join(repo, '.atlas'));
  write(repo, '.atlas/elements/api.json', '<<<<<<< HEAD\n{"id":"api"}\n=======\n{}\n>>>>>>> other\n');
  const c = await call('check', { views: ['main'] });
  assert.equal(c.views[0].status, 'invalid');
  assert.ok(c.views[0].problems.some((p) => p.code === 'PARSE_ERROR' && p.file === 'elements/api.json'));
  const corrupt = snapshot(path.join(repo, '.atlas'));
  assert.equal((await call('check', { views: ['main'], stamp: true })).code, 'STAMP_REFUSED');
  assert.deepEqual(snapshot(path.join(repo, '.atlas')), corrupt, 'a refused stamp writes nothing');
  write(repo, '.atlas/elements/api.json', before['elements/api.json']);
  await call('put_elements', { elements: [{ ...SVC, anchors: [{ project: 'lib', path: 'app/service.py', symbol: 'Service.run' }] }] });
  app.fake.systemDown('lib');
  const s = await call('check', { views: ['main'], stamp: true });
  assert.equal(s.views[0].status, 'unreachable', 'an unreachable anchor is stampable and keeps its status');
  assert.ok(s.stamped);
});

test('a stamp that would push a view past VIEW_BYTES_MAX is refused and writes nothing', async (t) => {
  const dir = Array.from({ length: 4 }, (_, i) => `${'d'.repeat(189)}${i}`).join('/');
  const names = Array.from({ length: 600 }, (_, i) => `f${i}_${'x'.repeat(240)}`);
  const { repo, call } = await setup(t);
  write(repo, `${dir}/big.js`, names.map((n) => `function ${n}() {}\n`).join(''));
  await call('put_elements', { elements: [SVC] });
  const source = names.map((n) => `<i data-atlas-anchor="${dir}/big.js#${n}"></i>`).join('\n');
  const put = await call('put_view', { view: CANVAS, source });
  assert.equal(put.view, 'cv', JSON.stringify(put).slice(0, 300));
  const before = snapshot(path.join(repo, '.atlas'));
  const r = await call('check', { views: ['cv'], stamp: true });
  assert.equal(r.code, 'ATLAS_INVALID');
  assert.deepEqual(r.details.problems.map((p) => `${p.code} ${p.file}`), ['TOO_LARGE views/cv.json']);
  assert.deepEqual(snapshot(path.join(repo, '.atlas')), before);
});

test('a view’s own anchors drive its status: flow step, sketch node, canvas attribute', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('check', { stamp: true });
  const edit = (rel, from, to) => {
    const p = path.join(repo, rel);
    const text = fs.readFileSync(p, 'utf8');
    assert.ok(text.includes(from), `${rel} contains ${from}`);
    fs.writeFileSync(p, text.replace(from, to));
  };
  for (const [view, rel, from, to, ref] of [
    ['req', 'app/service.py', 'return 2', 'return 3', 'app/service.py#helper'],
    ['sk', 'src/types.ts', 'interface Item { id: string }', 'interface Item { id: number }', 'src/types.ts#Item'],
    ['cv', 'src/App.tsx', '<div/>', '<span/>', 'src/App.tsx#App'],
  ]) {
    edit(rel, from, to);
    const s = (await call('check', { views: [view] })).views[0];
    assert.equal(s.status, 'changed', view);
    assert.ok(s.elements.every((e) => e.status === 'ok'), `${view}: its elements are untouched`);
    assert.deepEqual(s.anchors.filter((a) => a.status === 'changed').map((a) => a.ref), [ref]);
  }
  // The sketch's edge anchor is its own: it joins the node's, owned by the edge's index.
  edit('src/types.ts', 'export type Id = string;', 'export type Id = number;');
  const sk = (await call('check', { views: ['sk'] })).views[0];
  assert.deepEqual(sk.anchors.filter((a) => a.status === 'changed').map((a) => [a.ref, a.owner.edge ?? a.owner.node]), [['src/types.ts#Item', 'T'], ['src/types.ts#Id', 0]]);
});

test('cross atlas: an external project that is down makes its elements and the view unreachable; a cross stamp never writes into it', async (t) => {
  const data = mkTmp(t);
  const lib = makeRepo(t, { name: 'lib' });
  const { app, call } = await setup(t, { projects: { lib: { dir: lib } }, dataDir: data });
  await call('put_elements', { elements: [SVC] }, { project: 'lib' });
  const view = { id: 'land', title: 'Landscape', tier: 'schema', type: 'map', nodes: ['lib:svc'] };
  await call('put_view', { atlas: 'cross', view });
  const s = await call('check', { atlas: 'cross', stamp: true });
  assert.equal(s.stamped.anchors, 0);
  const stored = JSON.parse(fs.readFileSync(path.join(lib, '.atlas/elements/svc.json'), 'utf8'));
  assert.ok(stored.anchors.every((a) => !('hash' in a)), 'the project element file has no hash');
  app.fake.systemDown('lib');
  const got = await call('get_view', { atlas: 'cross', view: 'land' });
  assert.deepEqual(got.status.elements, [{ ref: 'lib:svc', status: 'unreachable' }]);
  assert.equal(got.status.status, 'unreachable');
  assert.deepEqual(got.elements, [], 'get_view.elements holds only elements it could read');
});

// An out-of-tree project: its main checkout holds the real .atlas (git ignores it), worktrees link to it.
const excludeAtlas = (repo, pattern = '/.atlas') => fs.appendFileSync(path.join(repo, '.git/info/exclude'), `${pattern}\n`);

/**
 * An out-of-tree project `app`: its main checkout, a worktree `feat` (session `w1` works there), and the shared `.atlas` in main
 * (`mainAtlas`), linked into the worktree (`link`). `call` asserts json replies against the manifest; its default caller is the
 * worktree session, `{ main: true }` the main checkout's.
 */
async function outOfTree(t, { mainAtlas = true, link = false, pattern = '/.atlas' } = {}) {
  const base = mkTmp(t);
  const repo = makeRepo(t, { base });
  const wt = addWorktree(repo, path.join(base, 'wt-feat'), 'code-conductor/feat');
  excludeAtlas(repo, pattern);
  if (mainAtlas) fs.mkdirSync(path.join(repo, '.atlas'));
  if (link) fs.symlinkSync(path.join(repo, '.atlas'), path.join(wt, '.atlas'));
  const app = await startApp(t, { projects: { app: { dir: repo, worktrees: { feat: wt } } }, dataDir: mkTmp(t) });
  app.fake.state.instances = [{ sessionId: 'w1', project: 'app', worktree: { worktreeName: 'feat' }, status: 'busy' }];
  const callers = { worktree: { sessionId: 'w1', project: 'app' }, main: { project: 'app' } };
  const call = async (tool, args = {}, who = 'worktree', format = 'json') => {
    const body = await app.call(tool, args, { caller: callers[who], format });
    if (body.structured) assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${tool} reply matches its outputSchema`);
    return body.structured ?? body;
  };
  const text = async (tool, args = {}, who = 'worktree') => (await call(tool, args, who, 'text')).text;
  const linkCommand = () => `cd '${wt}' && ln -s '${repo}/.atlas' .atlas && echo .atlas >> "$(git rev-parse --git-dir)/cc-linked-paths"`;
  return { base, repo, wt, app, call, text, linkCommand };
}

test('atlas.mode and atlas.shared: in-tree and unshared for a plain checkout; out-of-tree and shared for the cross atlas, a link and an out-of-tree project’s main checkout', async (t) => {
  const plain = await setup(t);
  await plain.call('put_elements', { elements: [API] });
  const own = (await plain.call('read_atlas')).atlas;
  assert.deepEqual([own.mode, own.ignored, own.shared, own.link], ['in-tree', false, false, null]);

  const o = await outOfTree(t, { link: true });
  const main = (await o.call('read_atlas', {}, 'main')).atlas;
  assert.deepEqual([main.mode, main.ignored, main.shared, main.link], ['out-of-tree', true, true, null], 'the real directory the links point at is the project’s shared copy');
  const link = (await o.call('read_atlas')).atlas;
  assert.deepEqual([link.mode, link.ignored, link.shared, link.link], ['out-of-tree', false, true, null]);
  assert.match(await o.text('read_atlas'), /atlas \(mode: out-of-tree, shared: true\)/, 'the text view names the mode and sharing by the docs\' field names');
  const cross = (await o.call('read_atlas', { atlas: 'cross' })).atlas;
  assert.deepEqual([cross.ignored, cross.shared, cross.link], [false, true, null]);

  assert.match(await o.text('put_elements', { elements: [API] }, 'main'), /atlas \(mode: out-of-tree, shared: true, ignored: true\)/, 'the text view says so');
});

test('an unlinked worktree of an out-of-tree project refuses every project-atlas write with LINK_MISSING and the exact link command', async (t) => {
  const o = await outOfTree(t);
  const read = (await o.call('read_atlas')).atlas;
  assert.deepEqual([read.mode, read.ignored, read.shared], ['absent', true, false], 'reads still work');
  const writes = [['put_elements', { elements: [API] }], ['put_view', { view: MAP }], ['delete', { views: ['main'] }], ['check', { stamp: true }], ['check', { stamp: true, views: ['main'] }]];
  for (const [tool, args] of writes) {
    const r = await o.call(tool, args);
    assert.equal(r.code, 'LINK_MISSING', tool);
    assert.match(r.error, /post-worktree-create\.sh/, `${tool}: names the remedy`);
    assert.match(r.error, /How it runs/, `${tool}: says where the argv is`);
    assert.ok(r.error.includes(o.linkCommand()), `${tool}: carries the exact command`);
    assert.deepEqual(r.details.link, read.link, `${tool}: details.link is the read's atlas.link`);
  }
  assert.ok(!fs.existsSync(path.join(o.wt, '.atlas')), 'nothing was created in the worktree');
  assert.equal((await o.call('check')).views.length, 0, 'check without stamp still reads');
  assert.equal((await o.call('put_elements', { elements: [API] }, 'main')).atlas.mode, 'out-of-tree', 'the main checkout is not refused');
});

test('the main checkout of an out-of-tree project with no .atlas yet: the first write creates the shared directory and reports out-of-tree', async (t) => {
  const o = await outOfTree(t, { mainAtlas: false });
  const before = (await o.call('read_atlas', {}, 'main')).atlas;
  assert.deepEqual([before.mode, before.ignored, before.link], ['absent', true, null], 'not set up yet is not a missing link');
  assert.match(await o.text('read_atlas', {}, 'main'), /scaffold/i, 'a main checkout still being set up is pointed at the scaffold');
  const put = (await o.call('put_elements', { elements: [API] }, 'main')).atlas;
  assert.ok(fs.statSync(path.join(o.repo, '.atlas')).isDirectory());
  assert.deepEqual([put.mode, put.shared, put.link], ['out-of-tree', true, null]);
  assert.deepEqual(put, (await o.call('read_atlas', {}, 'main')).atlas, 'what a write reports is what the next read reports');
});

test('a directory-only ignore pattern (.atlas/) reads the same: LINK_MISSING from a worktree, out-of-tree after the first write in main', async (t) => {
  const o = await outOfTree(t, { mainAtlas: false, pattern: '.atlas/' });
  const absent = (await o.call('read_atlas', {}, 'main')).atlas;
  assert.deepEqual([absent.mode, absent.ignored], ['absent', true], 'git matches .atlas/ even while .atlas does not exist');
  assert.equal((await o.call('put_elements', { elements: [API] })).code, 'LINK_MISSING');
  assert.ok(!fs.existsSync(path.join(o.wt, '.atlas')) && !fs.existsSync(path.join(o.repo, '.atlas')));

  const put = (await o.call('put_elements', { elements: [API] }, 'main')).atlas;
  const read = (await o.call('read_atlas', {}, 'main')).atlas;
  assert.deepEqual([put.mode, put.ignored, put.shared], ['out-of-tree', true, true]);
  assert.deepEqual(put, read, 'what a write reports is what the next read reports');
});

test('read_atlas and check from an unlinked worktree carry atlas.link, and its command links the worktree', async (t) => {
  const o = await outOfTree(t);
  await o.call('put_elements', { elements: [API, SVC] }, 'main');
  const { atlas } = await o.call('read_atlas');
  assert.deepEqual(atlas.link, { main: o.repo, command: o.linkCommand() });
  assert.deepEqual((await o.call('check')).atlas.link, atlas.link);
  for (const tool of ['read_atlas', 'check']) {
    const text = await o.text(tool);
    assert.ok(text.includes('No atlas link here') && text.includes('post-worktree-create.sh') && text.includes(o.linkCommand()), `${tool}: ${text}`);
  }
  const ran = spawnSync('sh', ['-c', atlas.link.command], { encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stderr);
  const linked = await o.call('read_atlas');
  assert.deepEqual([linked.atlas.mode, linked.atlas.link, linked.elements.map((e) => e.id)], ['out-of-tree', null, ['api', 'svc']]);
  const gitDir = git(o.wt, 'rev-parse', '--git-dir');
  assert.equal(fs.readFileSync(path.join(gitDir, 'cc-linked-paths'), 'utf8'), '.atlas\n', 'the record the delete hook reads');
});

test('with no .atlas in the main checkout, the link hint has no command and names the scaffold', async (t) => {
  const o = await outOfTree(t, { mainAtlas: false });
  const { atlas } = await o.call('read_atlas');
  assert.deepEqual(atlas.link, { main: o.repo, command: null });
  const text = await o.text('read_atlas');
  assert.ok(text.includes(o.repo) && text.includes('scaffolds/atlas.md') && !text.includes('ln -s'), text);
  assert.equal((await o.call('put_elements', { elements: [API] })).details.link.command, null);
});

test('worktree "@main" reads and checks the main checkout from a worktree session', async (t) => {
  const o = await outOfTree(t, { link: true });
  await o.call('put_elements', { elements: [API, SVC] });
  await o.call('put_view', { view: MAP });
  assert.equal((await o.call('read_atlas')).atlas.worktree, 'feat');
  for (const tool of ['read_atlas', 'check']) {
    const a = (await o.call(tool, { worktree: '@main' })).atlas;
    assert.deepEqual([a.worktree, a.root], [null, o.repo], tool);
  }
  assert.equal((await o.call('get_view', { worktree: '@main', view: 'main' })).atlas.root, o.repo);
  const s = await o.call('check', { worktree: '@main', stamp: true, views: ['main'] });
  assert.equal(s.stamped.notice, null);
  assert.ok(s.views.every((v) => !('worktree' in v.verifiedAt)), 'a main-checkout stamp names no worktree');
  assert.equal(s.atlas.root, o.repo);
});

test('put_elements, put_view and delete refuse worktree "@main" with INVALID_ARGUMENT before any exec', async (t) => {
  const o = await outOfTree(t, { link: true });
  const calls = o.app.fake.state.execCalls.length;
  for (const [tool, args] of [['put_elements', { elements: [API] }], ['put_view', { view: MAP }], ['delete', { views: ['main'] }]]) {
    const r = await o.call(tool, { ...args, worktree: '@main' });
    assert.equal(r.code, 'INVALID_ARGUMENT', tool);
    assert.match(r.error, /read_atlas, get_view and check/, tool);
  }
  assert.equal(o.app.fake.state.execCalls.length, calls, 'nothing was asked of any checkout');
});

test('a worktree stamp of a shared atlas records the worktree and returns the notice; main reads the branch code as changed until it matches', async (t) => {
  const o = await outOfTree(t, { link: true });
  await o.call('put_elements', { elements: [API, SVC] });
  await o.call('put_view', { view: MAP });
  const file = 'src/api.js';
  const edited = SOURCES[file].replace('return db.all();', 'return db.all().slice();');
  assert.notEqual(edited, SOURCES[file]);
  fs.writeFileSync(path.join(o.wt, file), edited);

  const s = await o.call('check', { stamp: true, views: ['main'] });
  assert.match(s.stamped.notice, /worktree feat/);
  assert.match(s.stamped.notice, /"@main"/);
  assert.equal(s.views[0].verifiedAt.worktree, 'feat');
  assert.match(await o.text('check', { stamp: true, views: ['main'] }), /notice: This atlas is shared/);

  const main = await o.call('check', { views: ['main'] }, 'main');
  assert.equal(main.views[0].status, 'changed', 'main’s code differs from the stamped branch');
  assert.equal(main.views[0].verifiedAt.worktree, 'feat');
  assert.match(await o.text('check', { views: ['main'] }, 'main'), /changed\s+main — verified .* in worktree feat/);

  fs.writeFileSync(path.join(o.repo, file), edited);
  assert.equal((await o.call('check', { views: ['main'] }, 'main')).views[0].status, 'ok', 'after the merge main matches');

  const restamped = await o.call('check', { worktree: '@main', stamp: true, views: ['main'] });
  assert.ok(!('worktree' in restamped.views[0].verifiedAt), 'stamping main clears the recorded worktree');
});

test('a worktree stamp of an in-tree atlas carries no notice and no worktree', async (t) => {
  const base = mkTmp(t);
  const repo = makeRepo(t, { base });
  const wt = addWorktree(repo, path.join(base, 'wt-feat'), 'code-conductor/feat');
  const app = await startApp(t, { projects: { app: { dir: repo, worktrees: { feat: wt } } } });
  const caller = { project: 'app', worktree: 'feat' };
  for (const [tool, args] of [['put_elements', { elements: [API, SVC] }], ['put_view', { view: MAP }]]) await app.call(tool, { ...args, worktree: 'feat' }, { caller });
  const s = (await app.call('check', { worktree: 'feat', stamp: true }, { caller })).structured;
  assert.equal(s.atlas.shared, false);
  assert.equal(s.stamped.notice, null);
  assert.ok(s.views.every((v) => !('worktree' in v.verifiedAt)));
});

test('put_elements and put_view reply with each written anchor’s resolution', async (t) => {
  const { call } = await setup(t);
  const typo = { id: 'api', kind: 'module', name: 'API', anchors: [{ path: 'src/api.js', symbol: 'listItems' }, { path: 'src/api.js', symbol: 'Store.gett' }, { path: 'src/gone.js' }] };
  const put = await call('put_elements', { elements: [typo, SVC] });
  assert.deepEqual(put.anchors.map((a) => [a.ref, a.status, a.owner.element]), [
    ['src/api.js#listItems', 'unverified', 'api'], ['src/api.js#Store.gett', 'missing', 'api'], ['src/gone.js', 'missing', 'api'], ['app/service.py#Service.run', 'unverified', 'svc'],
  ], 'every anchor of every written element, in input order');
  assert.deepEqual([put.anchors[0].line, put.anchors[0].endLine], [1, 3], 'a resolved anchor carries its lines');
  assert.match(put.anchors[1].reason, /did you mean Store\.get\?/);

  await call('put_elements', { elements: [API, SVC] });
  await call('put_view', { view: MAP });
  await call('check', { stamp: true });
  const again = await call('put_elements', { elements: [API] });
  assert.deepEqual(again.anchors.map((a) => a.status), ['ok', 'ok'], 'a re-put of unchanged anchors keeps their stamp');

  const view = await call('put_view', { view: SKETCH, source: SKETCH_SRC });
  assert.deepEqual(view.anchors.map((a) => [a.ref, a.owner]), [['src/types.ts#Item', { view: 'sk', node: 'T' }], ['src/types.ts#Id', { view: 'sk', edge: 0 }]], 'only the view’s own anchors, not its elements’');
  const flow = await call('put_view', { view: FLOW });
  assert.deepEqual(flow.anchors.map((a) => [a.ref, a.status, a.owner.step]), [['app/service.py#helper', 'unverified', 0]]);
  const canvas = await call('put_view', { view: CANVAS, source: CANVAS_SRC });
  assert.deepEqual(canvas.anchors.map((a) => [a.ref, a.owner]), [['src/App.tsx#App', { view: 'cv' }]]);
});

test('a put’s anchors are resolved against the code as it is before the write', async (t) => {
  // Resolution cannot throw for a valid anchor (an unreadable source becomes `unreachable`), so the ordering is pinned
  // through what it can observe: an element anchored to its own, not yet written, file reads `missing`.
  const { repo, call } = await setup(t);
  const self = { id: 'self', kind: 'module', name: 'Self', anchors: [{ path: '.atlas/elements/self.json' }] };
  const first = await call('put_elements', { elements: [self] });
  assert.deepEqual(first.anchors.map((a) => a.status), ['missing'], 'the file did not exist when the anchor was resolved');
  assert.ok(fs.existsSync(path.join(repo, '.atlas/elements/self.json')), 'and the write still happened');
  const again = await call('put_elements', { elements: [self] });
  assert.deepEqual(again.anchors.map((a) => a.status), ['unverified'], 'now the file exists');
});

test('a refused put writes nothing', async (t) => {
  const { repo, call } = await setup(t);
  const r = await call('put_elements', { elements: [{ id: 'bad', kind: 'module', name: 'Bad', anchors: [{ path: '../escape.js' }] }] });
  assert.equal(r.code, 'ATLAS_INVALID');
  assert.ok(!fs.existsSync(path.join(repo, '.atlas/elements/bad.json')));
  const v = await call('put_view', { view: { id: 'bad', title: 'B', tier: 'schema', type: 'map', nodes: ['ghost'] } });
  assert.equal(v.code, 'ATLAS_INVALID');
  assert.ok(!fs.existsSync(path.join(repo, '.atlas/views/bad.json')));
});

test('check’s json reply is identical with and without verbose; a non-boolean verbose is INVALID_ARGUMENT', async (t) => {
  const { call } = await setup(t);
  await populate(call);
  const plain = await call('check');
  assert.deepEqual(await call('check', { verbose: true }), plain);
  assert.deepEqual(await call('check', { verbose: false }), plain);
  assert.equal((await call('check', { verbose: 'yes' })).code, 'INVALID_ARGUMENT');
});

test('check text is compact by default and full with verbose, through the envelope', async (t) => {
  const { app } = await setup(t);
  const call = (tool, args) => app.call(tool, args, { caller: { project: 'app' }, format: 'text' });
  await call('put_elements', { elements: [API, SVC] });
  await call('put_view', { view: MAP });
  const compact = (await call('check', {})).text;
  const full = (await call('check', { verbose: true })).text;
  assert.match(compact, /^views \(1\): unverified 1$/m);
  assert.match(compact, /^anchors \(3\): unverified 3$/m);
  assert.ok(!compact.includes('src/api.js#listItems'), 'unverified anchors are counted, not listed');
  assert.ok(full.includes('src/api.js#listItems') && full.includes('app/service.py#Service.run'), 'verbose lists every anchor');
  assert.ok(!compact.includes('http://') && !full.includes('http://'), 'no editor link in text');
});

const BROKEN_SRC = 'flowchart TD\n  B{{unclosed\n';

test('put_view refuses an unparseable sketch with SKETCH_PARSE_ERROR and Mermaid’s message, writing nothing', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  const fresh = await call('put_view', { view: { ...SKETCH, id: 'fresh' }, source: BROKEN_SRC });
  assert.equal(fresh.code, 'SKETCH_PARSE_ERROR');
  assert.match(fresh.error, /Parse error/);
  assert.ok(!(await call('read_atlas')).views.some((v) => v.id === 'fresh'), 'the refused view was not written');
  const file = path.join(repo, '.atlas/views/sk.mmd');
  const before = fs.readFileSync(file);
  const upd = await call('put_view', { view: SKETCH, source: BROKEN_SRC });
  assert.equal(upd.code, 'SKETCH_PARSE_ERROR');
  assert.deepEqual(fs.readFileSync(file), before, 'the stored source is byte-identical');
});

test('check reports a stored unparseable sketch invalid, the atlas not valid, and refuses to stamp it', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  write(repo, '.atlas/views/broken.json', JSON.stringify({ id: 'broken', title: 'Broken', tier: 'sketch', nodes: {} }));
  write(repo, '.atlas/views/broken.mmd', BROKEN_SRC);
  const c = await call('check');
  const v = c.views.find((x) => x.id === 'broken');
  assert.equal(v.status, 'invalid');
  assert.ok(v.problems.some((p) => p.code === 'SKETCH_PARSE_ERROR' && p.file === 'views/broken.mmd' && /Parse error/.test(p.message)));
  assert.equal(c.valid, false);
  assert.equal((await call('get_view', { view: 'broken' })).status.status, 'invalid');
  assert.ok((await call('read_atlas')).problems.some((p) => p.code === 'SKETCH_PARSE_ERROR'));
  assert.equal((await call('check', { views: ['broken'], stamp: true })).code, 'STAMP_REFUSED');
  assert.equal((await call('put_elements', { elements: [{ ...SVC, id: 'other' }] })).created?.[0], 'other', 'a pre-existing problem does not block unrelated writes');
});

test('a never-stamped view reads unverified though its elements were stamped through another view; stamping it makes it ok', async (t) => {
  const { call } = await setup(t);
  await populate(call);
  await call('put_view', { view: { id: 'second', title: 'Second', tier: 'schema', type: 'map', nodes: ['api'], edges: [] } });
  await call('check', { views: ['main'], stamp: true });
  const c = await call('check', { views: ['main', 'second'] });
  assert.deepEqual(c.views.map((v) => `${v.id}:${v.status}`), ['main:ok', 'second:unverified']);
  assert.ok(c.views[1].elements.every((e) => e.status === 'ok'), 'the shared element is ok in both');
  await call('check', { views: ['second'], stamp: true });
  assert.equal((await call('check', { views: ['second'] })).views[0].status, 'ok');
});

test('a never-stamped view still shows real drift', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('put_view', { view: { id: 'second', title: 'Second', tier: 'schema', type: 'map', nodes: ['api'], edges: [] } });
  await call('check', { views: ['main'], stamp: true });
  const p = path.join(repo, 'src/api.js');
  const text = fs.readFileSync(p, 'utf8');
  fs.writeFileSync(p, text.replace(/(function listItems[^{]*\{)/, '$1 /* drift */ void 0;'));
  assert.notEqual(fs.readFileSync(p, 'utf8'), text, 'the edit landed in listItems');
  assert.equal((await call('check', { views: ['second'] })).views[0].status, 'changed');
});

// ── drift signal quality: comments, change size, old-scheme hashes, dirty and orphaned stamps ──────────────────────

const readJson = (repo, rel) => JSON.parse(fs.readFileSync(path.join(repo, rel), 'utf8'));
const commitAll = (repo, msg = 'edit') => { git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', msg); return git(repo, 'rev-parse', 'HEAD'); };
const textOf = async (app, tool, args = {}) => (await app.call(tool, args, { caller: { project: 'app' }, format: 'text' })).text;
const BIG = `export class Big {\n${Array.from({ length: 200 }, (_, i) => `  m${i}() {\n    return ${i};\n  }\n`).join('')}}\n`;

test('a comment-only edit inside an anchored symbol leaves its view ok', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('check', { stamp: true });
  const src = path.join(repo, 'src/api.js');
  fs.writeFileSync(src, fs.readFileSync(src, 'utf8')
    .replace('return db.all();', '// everything\n  return db.all(); // trailing')
    .replace('  get(id) { return id; }', '  /** by id */\n\n  get(id) { return id; }'));
  const c = await call('check', { views: ['main'] });
  assert.equal(c.views[0].status, 'ok', JSON.stringify(c.views[0].anchors));
  fs.writeFileSync(src, fs.readFileSync(src, 'utf8').replace('return db.all();', 'return db.all().slice(1);'));
  assert.equal((await call('check', { views: ['main'] })).views[0].status, 'changed', 'a code edit still is');
});

test('a 1-line edit in a large class reports +1 −0 of N lines, in Class.method', async (t) => {
  const { repo, app, call } = await setup(t);
  write(repo, 'src/big.js', BIG);
  commitAll(repo, 'big');
  await call('put_elements', { elements: [{ id: 'big', kind: 'module', name: 'Big', anchors: [{ path: 'src/big.js', symbol: 'Big' }] }] });
  await call('put_view', { view: { id: 'bigmap', title: 'Big', tier: 'schema', type: 'map', nodes: ['big'] } });
  await call('check', { stamp: true });
  const stored = readJson(repo, '.atlas/elements/big.json').anchors[0];
  assert.match(stored.blob, /^[0-9a-f]{40}$/);
  assert.equal(stored.blob, git(repo, 'rev-parse', 'HEAD:src/big.js'), 'the blob id is git’s own');
  fs.writeFileSync(path.join(repo, 'src/big.js'), BIG.replace('  m150() {\n', '  m150() {\n    audit();\n'));
  const c = await call('check', { views: ['bigmap'] });
  const a = c.views[0].anchors[0];
  assert.equal(a.status, 'changed');
  assert.deepEqual([a.change.added, a.change.removed, a.change.lines, a.change.in, a.change.truncated], [1, 0, 603, ['Big.m150'], false]);
  assert.match(a.change.diff, /^@@ -451,4 \+451,5 @@\n/);
  assert.match(a.change.diff, /\+    audit\(\);/);
  assert.equal(a.reason, '+1 −0 of 603 lines, in Big.m150');
  const text = await textOf(app, 'check', { views: ['bigmap'] });
  assert.match(text, /src\/big\.js#Big.*\+1 −0 of 603 lines, in Big\.m150/);
  assert.doesNotMatch(text, /@@|audit/, 'text carries the size line, not the hunk');
});

test('an anchor stamped under the old scheme stays ok after upgrade; changed it reads size unknown; re-stamping rewrites it as v2', async (t) => {
  const { repo, call } = await setup(t);
  const { legacyBodyHash } = await import('../src/anchors/symbols.js');
  await call('put_elements', { elements: [{ id: 'api', kind: 'module', name: 'API', anchors: [{ path: 'src/api.js', symbol: 'listItems' }] }] });
  await call('put_view', { view: { id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['api'] } });
  // As an older code-atlas stamped it: an unmarked hash of the body text, comments and blank lines kept.
  const el = readJson(repo, '.atlas/elements/api.json');
  el.anchors[0].hash = legacyBodyHash('function listItems(db) {\n  return db.all();\n}');
  write(repo, '.atlas/elements/api.json', JSON.stringify(el));
  const upgraded = (await call('check')).views[0];
  assert.equal(upgraded.anchors[0].status, 'ok', 'no storm after the upgrade');
  assert.equal(upgraded.status, 'unverified', 'the view itself was never stamped');
  const src = path.join(repo, 'src/api.js');
  fs.writeFileSync(src, fs.readFileSync(src, 'utf8').replace('return db.all();', 'return db.all().slice(1);'));
  const changed = (await call('check')).views[0].anchors[0];
  assert.equal(changed.status, 'changed');
  assert.equal(changed.reason, 'size unknown: the stamp predates blob ids');
  assert.equal(changed.change, null);
  await call('check', { stamp: true });
  const after = readJson(repo, '.atlas/elements/api.json').anchors[0];
  assert.match(after.hash, /^v2:[0-9a-f]{16}$/);
  assert.match(after.blob, /^[0-9a-f]{40}$/);
  assert.equal((await call('check')).views[0].status, 'ok');
});

test('a stamp over an uncommitted edit in a stamped file records verifiedAt.dirty and renders "+ uncommitted"; a dirty unrelated file does not', async (t) => {
  const { repo, app, call } = await setup(t);
  await populate(call);
  fs.appendFileSync(path.join(repo, 'src/types.ts'), 'export type Extra = number;\n'); // anchored by sk
  fs.appendFileSync(path.join(repo, 'README.md'), 'more\n'); // anchored by nothing
  const s = await call('check', { stamp: true });
  const by = Object.fromEntries(s.views.map((v) => [v.id, v.verifiedAt]));
  assert.equal(by.sk.dirty, true);
  for (const id of ['main', 'req', 'cv']) assert.equal('dirty' in by[id], false, id);
  assert.equal(readJson(repo, '.atlas/views/sk.json').verifiedAt.dirty, true);
  assert.equal('dirty' in readJson(repo, '.atlas/views/main.json').verifiedAt, false);
  const text = await textOf(app, 'check', { views: ['sk', 'main'], verbose: true });
  assert.match(text, /view sk: ok \(verified \S+ at [0-9a-f]{12} \+ uncommitted\)/);
  assert.match(text, /view main: ok \(verified \S+ at [0-9a-f]{12}\)/);
  commitAll(repo);
  await call('check', { stamp: true });
  assert.equal('dirty' in readJson(repo, '.atlas/views/sk.json').verifiedAt, false, 'a clean re-stamp drops the flag');
});

test('an orphaned stamp commit reads commitReachable false and "not reachable from HEAD"; its anchor’s change still reports a diff from the blob', async (t) => {
  const { repo, app, call } = await setup(t);
  await populate(call);
  const s = await call('check', { stamp: true });
  assert.ok(s.views.every((v) => v.commitReachable === true), 'HEAD itself is reachable');
  assert.equal((await call('check')).views[0].commitReachable, true);
  git(repo, 'commit', '-q', '--amend', '-m', 'rebased', '--date', '2001-01-01T00:00:00'); // the stamped commit is orphaned
  const src = path.join(repo, 'src/api.js');
  fs.writeFileSync(src, fs.readFileSync(src, 'utf8').replace('return db.all();', 'return db.all().slice(1);'));
  const c = await call('check', { views: ['main'] });
  assert.equal(c.views[0].commitReachable, false);
  const a = c.views[0].anchors.find((x) => x.status === 'changed');
  assert.deepEqual([a.change.added, a.change.removed, a.change.in], [1, 1, ['listItems']]);
  const text = await textOf(app, 'check', { views: ['main'] });
  assert.match(text, /main — verified \S+ at [0-9a-f]{12}, not reachable from HEAD/);
  const got = await call('get_view', { view: 'main' });
  assert.equal(got.status.commitReachable, false);
  const other = await call('get_view', { view: 'req' });
  assert.equal(other.status.commitReachable, false, 'every view stamped at that commit');
});

test('a stamp that was never in git gives change null with a size-unknown reason', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  const src = path.join(repo, 'src/api.js');
  fs.writeFileSync(src, fs.readFileSync(src, 'utf8').replace('return db.all();', 'return db.all().length;')); // uncommitted when stamped
  await call('check', { stamp: true });
  fs.writeFileSync(src, fs.readFileSync(src, 'utf8').replace('.length', '.slice(2)'));
  const a = (await call('check', { views: ['main'] })).views[0].anchors.find((x) => x.status === 'changed');
  assert.equal(a.change, null);
  assert.equal(a.reason, 'size unknown: the stamped file is not in git');
});

test('puts carry stored blob ids over with their hashes', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('check', { stamp: true });
  const el = readJson(repo, '.atlas/elements/api.json');
  await call('put_elements', { elements: [{ ...API, name: 'Renamed' }] });
  assert.deepEqual(readJson(repo, '.atlas/elements/api.json').anchors.map((a) => [a.hash, a.blob]), el.anchors.map((a) => [a.hash, a.blob]));
  await call('put_view', { view: { ...FLOW, title: 'Renamed' } });
  await call('put_view', { view: { ...SKETCH, title: 'Renamed' }, source: SKETCH_SRC });
  await call('put_view', { view: CANVAS, source: `${CANVAS_SRC}<b data-atlas-anchor="README.md">r</b>` });
  assert.match(readJson(repo, '.atlas/views/req.json').steps[0].anchor.blob, /^[0-9a-f]{40}$/);
  assert.match(readJson(repo, '.atlas/views/sk.json').nodes.T.anchor.blob, /^[0-9a-f]{40}$/);
  const cv = readJson(repo, '.atlas/views/cv.json');
  assert.deepEqual(Object.keys(cv.anchorBlobs), ['src/App.tsx#App'], 'only the unchanged anchor keeps its blob');
});

test('a canvas stamp writes anchorBlobs and drops stale keys', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('put_view', { view: CANVAS, source: `${CANVAS_SRC}<b data-atlas-anchor="README.md">r</b>` });
  await call('check', { views: ['cv'], stamp: true });
  assert.deepEqual(Object.keys(readJson(repo, '.atlas/views/cv.json').anchorBlobs), ['README.md', 'src/App.tsx#App']);
  assert.deepEqual(Object.keys(readJson(repo, '.atlas/views/cv.json').anchorHashes), ['README.md', 'src/App.tsx#App']);
  await call('put_view', { view: CANVAS, source: CANVAS_SRC });
  await call('check', { views: ['cv'], stamp: true });
  const cv = readJson(repo, '.atlas/views/cv.json');
  assert.deepEqual(Object.keys(cv.anchorBlobs), ['src/App.tsx#App']);
  assert.deepEqual(Object.keys(cv.anchorHashes), ['src/App.tsx#App']);
  await call('put_view', { view: CANVAS, source: '<div data-atlas-el="svc">svc</div>' });
  await call('check', { views: ['cv'], stamp: true });
  const bare = readJson(repo, '.atlas/views/cv.json');
  assert.equal('anchorBlobs' in bare || 'anchorHashes' in bare, false, 'an emptied map is dropped');
});

test('an anchor at a block-scoped data local reads missing; at a function-valued local, ok', async (t) => {
  const { repo, call } = await setup(t);
  write(repo, 'src/scoped.js', 'export function f(x) {\n  if (x) {\n    const data = 1;\n    return data;\n  }\n  const data = 2;\n  const run = () => data;\n  return run();\n}\n');
  await call('put_elements', { elements: [{ id: 'sc', kind: 'module', name: 'Scoped', anchors: [{ path: 'src/scoped.js', symbol: 'f.data' }, { path: 'src/scoped.js', symbol: 'f.run' }] }] });
  await call('put_view', { view: { id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['sc'] } });
  const anchors = (await call('check')).views[0].anchors;
  assert.deepEqual(anchors.map((a) => [a.ref, a.status]), [['src/scoped.js#f.data', 'missing'], ['src/scoped.js#f.run', 'unverified']]);
  assert.equal(anchors[0].reason, 'no definition named f.data');
});

// ── a rearranged view loses its stamp ───────────────────────────────────────────────────────────────────────────────

const MATERIAL = [
  ['a map’s added edge', { view: { ...MAP, edges: [...MAP.edges, { from: 'svc', to: 'api' }] } }, 'main'],
  ['a flow’s changed step label', { view: { ...FLOW, steps: [{ ...FLOW.steps[0], label: 'run it' }, FLOW.steps[1]] } }, 'req'],
  ['a sketch’s changed source', { view: SKETCH, source: 'flowchart LR\n  A[API] --> T[Types]\n  T --> A\n' }, 'sk'],
  ['a sketch node remapped to another element', { view: { ...SKETCH, nodes: { ...SKETCH.nodes, A: { element: 'svc' } } }, source: SKETCH_SRC }, 'sk'],
  ['a canvas’s changed source', { view: CANVAS, source: `${CANVAS_SRC}<p>more</p>` }, 'cv'],
];

test('a sketch node named hash or blob survives a read-put round trip', async (t) => {
  const { call } = await setup(t);
  await populate(call);
  const nodes = { ...SKETCH.nodes, hash: { element: 'svc' }, blob: { anchor: { path: 'src/api.js', symbol: 'listItems' } }, verifiedAt: { element: 'api' } };
  const source = `${SKETCH_SRC}  A --> hash[H]\n  A --> blob[B]\n  A --> verifiedAt[V]\n`;
  const first = await call('put_view', { view: { ...SKETCH, nodes }, source });
  assert.equal(first.view, 'sk', JSON.stringify(first));
  await call('check', { stamp: true });

  const got = await call('get_view', { view: 'sk' });
  assert.match(got.view.nodes.blob.anchor.hash ?? '', HASH_RE, 'the node named blob carries a stamped anchor');
  const r = await call('put_view', { view: got.view, source: got.source });
  assert.equal(r.view, 'sk', JSON.stringify(r));
  const after = await call('get_view', { view: 'sk' });
  assert.deepEqual(after.view.nodes, got.view.nodes, 'every node mapping survives the re-put, and the anchor keeps its stamp');
  assert.deepEqual(after.view.verifiedAt, got.view.verifiedAt, 'the view keeps its stamp');
  const c = (await call('check', { views: ['sk'] })).views[0];
  assert.deepEqual([c.status, c.rearranged], ['ok', false], 'nothing material was lost');
});

test('a put_view that changes a stamped view’s arrangement reads unverified (rearranged) until stamped again', async (t) => {
  for (const [what, put, id] of MATERIAL) {
    const { call, app } = await setup(t);
    await populate(call);
    await call('check', { stamp: true });
    const at = (await call('check', { views: [id] })).views[0].verifiedAt.at;
    await call('put_view', put);
    const c = (await call('check', { views: [id] })).views[0];
    assert.deepEqual([c.status, c.rearranged, c.verifiedAt.at], ['unverified', true, at], what);
    assert.match(await textOf(app, 'check', { views: [id] }), new RegExp(`unverified\\s+${id} — rearranged since verified `), what);
    const s = (await call('check', { views: [id], stamp: true })).views[0];
    assert.deepEqual([s.status, s.rearranged], ['ok', false], `${what}: stamping again`);
  }
});

test('a put_view that changes nothing material keeps the stamp', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('check', { stamp: true });
  const arrangements = () => Object.fromEntries(['main', 'req', 'sk', 'cv'].map((id) => [id, readJson(repo, `.atlas/views/${id}.json`).verifiedAt.arrangement]));
  const before = arrangements();
  for (const [what, put] of [
    ['an identical re-put of the map', { view: MAP }],
    ['an identical re-put of the flow', { view: FLOW }],
    ['an identical re-put of the sketch', { view: SKETCH, source: SKETCH_SRC }],
    ['an identical re-put of the canvas', { view: CANVAS, source: CANVAS_SRC }],
    ['a new title and description, keys in another order', { view: { edges: MAP.edges, nodes: MAP.nodes, description: 'new words', title: 'Renamed', type: 'map', tier: 'schema', id: 'main' } }],
    ['a flow’s style', { view: { ...FLOW, style: 'swimlane' } }],
    ['a sketch’s source with CRLF, trailing spaces and a blank line', { view: SKETCH, source: 'flowchart LR\r\n  A[API] --> T[Types]   \r\n\r\n' }],
  ]) {
    await call('put_view', put);
    const views = (await call('check')).views;
    assert.ok(views.every((v) => v.status === 'ok' && v.rearranged === false), `${what}: ${JSON.stringify(views.map((v) => [v.id, v.status, v.rearranged]))}`);
    assert.deepEqual(arrangements(), before, what);
  }
});

test('a rearrangement that skips put_view (a merge, a hand edit) reads rearranged', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('check', { stamp: true });
  const stored = readJson(repo, '.atlas/views/main.json');
  write(repo, '.atlas/views/main.json', JSON.stringify({ ...stored, edges: [...stored.edges, { from: 'svc', to: 'api' }] }));
  const c = (await call('check', { views: ['main'] })).views[0];
  assert.deepEqual([c.status, c.rearranged], ['unverified', true]);
});

test('a stamp without an arrangement hash is trusted; put_view records the stored arrangement', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  await call('check', { stamp: true });
  const strip = () => {
    const stored = readJson(repo, '.atlas/views/main.json');
    delete stored.verifiedAt.arrangement;
    write(repo, '.atlas/views/main.json', JSON.stringify(stored));
  };
  strip();
  let c = (await call('check', { views: ['main'] })).views[0];
  assert.deepEqual([c.status, c.rearranged], ['ok', false]);
  await call('put_view', { view: MAP });
  assert.match(readJson(repo, '.atlas/views/main.json').verifiedAt.arrangement, ARRANGEMENT_RE);
  c = (await call('check', { views: ['main'] })).views[0];
  assert.deepEqual([c.status, c.rearranged], ['ok', false]);
  strip();
  await call('put_view', { view: { ...MAP, edges: [...MAP.edges, { from: 'svc', to: 'api' }] } });
  c = (await call('check', { views: ['main'] })).views[0];
  assert.deepEqual([c.status, c.rearranged], ['unverified', true]);
});

test('in a shared atlas a put from a worktree rearranges the view for every checkout; a stamp from any checkout clears it', async (t) => {
  const o = await outOfTree(t, { link: true });
  await o.call('put_elements', { elements: [API, SVC] });
  await o.call('put_view', { view: MAP });
  await o.call('check', { stamp: true, views: ['main'] });
  await o.call('put_view', { view: { ...MAP, edges: [] } });
  for (const who of ['main', 'worktree']) {
    const v = (await o.call('check', { views: ['main'] }, who)).views[0];
    assert.deepEqual([v.status, v.rearranged], ['unverified', true], who);
  }
  await o.call('check', { worktree: '@main', stamp: true, views: ['main'] });
  for (const who of ['main', 'worktree']) {
    const v = (await o.call('check', { views: ['main'] }, who)).views[0];
    assert.deepEqual([v.status, v.rearranged], ['ok', false], who);
  }
});

test('remapping a sketch node named hash or blob reads rearranged', async (t) => {
  for (const id of ['hash', 'blob']) {
    const { call } = await setup(t);
    await populate(call);
    const sketch = (element) => ({ view: { ...SKETCH, nodes: { ...SKETCH.nodes, [id]: { element } } }, source: `flowchart LR\n  A[API] --> T[Types]\n  A --> ${id}[Named]\n` });
    const first = await call('put_view', sketch('api'));
    assert.equal(first.view, 'sk', JSON.stringify(first));
    await call('check', { stamp: true });
    const second = await call('put_view', sketch('svc'));
    assert.equal(second.view, 'sk', JSON.stringify(second));
    const c = (await call('check', { views: ['sk'] })).views[0];
    assert.deepEqual([c.status, c.rearranged], ['unverified', true], id);
  }
});

// ── flow fragments ──────────────────────────────────────────────────────────────────────────────────────────────────

const FRAG_FLOW = { ...FLOW, steps: [...FLOW.steps, { from: 'api', to: 'svc', label: 'again' }], fragments: [{ kind: 'alt', label: 'ok', first: 0, last: 2, else: [{ at: 1, label: 'not ok' }] }, { kind: 'opt', label: 'maybe', first: 2, last: 2 }] };

test('put_view stores flow fragments and returns them from get_view', async (t) => {
  const { repo, call } = await setup(t);
  await populate(call);
  const r = await call('put_view', { view: FRAG_FLOW });
  assert.equal(r.view, 'req', JSON.stringify(r));
  assert.deepEqual((await call('get_view', { view: 'req' })).view.fragments, FRAG_FLOW.fragments);
  assert.deepEqual(readJson(repo, '.atlas/views/req.json').fragments, FRAG_FLOW.fragments);
});

test('put_view refuses ATLAS_INVALID for a partly overlapping fragment (details.problems has FRAGMENT_OVERLAP)', async (t) => {
  const { call } = await setup(t);
  await populate(call);
  const r = await call('put_view', { view: { ...FRAG_FLOW, fragments: [{ kind: 'opt', label: 'a', first: 0, last: 1 }, { kind: 'loop', label: 'b', first: 1, last: 2 }] } });
  assert.equal(r.code, 'ATLAS_INVALID');
  assert.ok(r.details.problems.some((p) => p.code === 'FRAGMENT_OVERLAP' && p.path === '$.fragments[1]'), JSON.stringify(r.details));
});

test('changing only a stamped flow\'s fragments reads rearranged', async (t) => {
  const { call } = await setup(t);
  await populate(call);
  await call('put_view', { view: FRAG_FLOW });
  await call('check', { stamp: true });
  assert.equal((await call('check', { views: ['req'] })).views[0].rearranged, false);
  await call('put_view', { view: { ...FRAG_FLOW, fragments: [{ ...FRAG_FLOW.fragments[0], label: 'fine' }, FRAG_FLOW.fragments[1]] } });
  const c = (await call('check', { views: ['req'] })).views[0];
  assert.deepEqual([c.status, c.rearranged], ['unverified', true]);
});

const EDGE_STATE_SRC = 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy : start work\n  Idle --> Busy : resume\n  Busy --> Idle\n';
const STATE = { id: 'st', title: 'States', tier: 'sketch', nodes: {}, edges: [
  { from: 'Idle', to: 'Busy', label: 'start work', anchor: { path: 'src/api.js', symbol: 'listItems' } },
  { from: 'Busy', to: 'Idle', anchor: { path: 'src/api.js', symbol: 'Store.get' } },
] };

test('put_view stores sketch edges and resolves their anchors with owner.edge', async (t) => {
  const { repo, call } = await setup(t);
  const r = await call('put_view', { view: STATE, source: EDGE_STATE_SRC });
  assert.equal(r.view, 'st', JSON.stringify(r));
  assert.deepEqual(r.anchors.map((a) => [a.ref, a.owner]), [['src/api.js#listItems', { view: 'st', edge: 0 }], ['src/api.js#Store.get', { view: 'st', edge: 1 }]]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/st.json'), 'utf8')).edges.map((e) => e.from), ['Idle', 'Busy']);
  assert.deepEqual((await call('get_view', { view: 'st' })).view.edges, STATE.edges);
});

test('put_view refuses ATLAS_INVALID for an absent, an ambiguous and a duplicate edge mapping, writing nothing', async (t) => {
  const { repo, call } = await setup(t);
  const anchor = STATE.edges[0].anchor;
  const cases = [
    ['SKETCH_EDGE_ABSENT', [{ from: 'Busy', to: 'Idle', label: 'nope', anchor }]],
    ['SKETCH_EDGE_AMBIGUOUS', [{ from: 'Idle', to: 'Busy', anchor }]],
    ['REF_DUPLICATE', [{ from: 'Busy', to: 'Idle', anchor }, { from: 'Busy', to: 'Idle', anchor }]],
  ];
  for (const [code, edges] of cases) {
    const r = await call('put_view', { view: { ...STATE, edges }, source: EDGE_STATE_SRC });
    assert.equal(r.code, 'ATLAS_INVALID', code);
    assert.ok(r.details.problems.some((p) => p.code === code && p.file === 'views/st.json'), `${code}: ${JSON.stringify(r.details.problems)}`);
  }
  assert.ok(!fs.existsSync(path.join(repo, '.atlas/views/st.json')) && !fs.existsSync(path.join(repo, '.atlas/views/st.mmd')), 'nothing was written');
});

test('put_view refuses edges on a sequence diagram with SKETCH_EDGE_UNSUPPORTED', async (t) => {
  const { call } = await setup(t);
  const r = await call('put_view', { view: { ...STATE, edges: [{ from: 'Alice', to: 'Bob', anchor: STATE.edges[0].anchor }] }, source: 'sequenceDiagram\n  Alice->>Bob: Hi\n' });
  assert.equal(r.code, 'ATLAS_INVALID');
  assert.deepEqual(r.details.problems.map((p) => p.code), ['SKETCH_EDGE_UNSUPPORTED']);
});

test('check reports a stored sketch whose edge no longer matches as invalid', async (t) => {
  const { repo, call } = await setup(t);
  await call('put_view', { view: STATE, source: EDGE_STATE_SRC });
  assert.equal((await call('check', { views: ['st'] })).views[0].status, 'unverified');
  write(repo, '.atlas/views/st.mmd', 'stateDiagram-v2\n  Idle --> Busy : start work\n  Busy --> Done\n');
  const c = await call('check');
  const v = c.views.find((x) => x.id === 'st');
  assert.equal(v.status, 'invalid');
  assert.ok(v.problems.some((p) => p.code === 'SKETCH_EDGE_ABSENT' && p.path === '$.edges[1]'));
  assert.equal(c.valid, false);
  assert.equal((await call('check', { views: ['st'], stamp: true })).code, 'STAMP_REFUSED');
});

test('a missing edge anchor refuses the stamp, its cause naming "edge <i> of <view>"', async (t) => {
  const { repo, call } = await setup(t);
  const gone = { ...STATE, edges: [STATE.edges[0], { ...STATE.edges[1], anchor: { path: 'src/api.js', symbol: 'Gone' } }] };
  await call('put_view', { view: gone, source: EDGE_STATE_SRC });
  const r = await call('check', { stamp: true });
  assert.equal(r.code, 'STAMP_REFUSED');
  assert.ok(r.details.causes.some((c) => c.view === 'st' && c.anchors.some((a) => /\(edge 1 of st\)$/.test(a))), JSON.stringify(r.details.causes));
  assert.ok(!fs.readFileSync(path.join(repo, '.atlas/views/st.json'), 'utf8').includes('verifiedAt'));
});

test('a sketch edge that fails the static checks yields exactly its static problem, never also SKETCH_EDGE_ABSENT', async (t) => {
  const { repo, call } = await setup(t);
  const anchor = STATE.edges[0].anchor;
  const bad = [
    [{ to: 'Busy', anchor }, 'FIELD_REQUIRED', '$.edges[0].from'],
    [{ from: 'Idle', to: 'Busy', label: 'a < b', anchor }, 'FIELD_INVALID', '$.edges[0].label'],
  ];
  for (const [edge, code, at] of bad) {
    const r = await call('put_view', { view: { ...STATE, edges: [edge] }, source: EDGE_STATE_SRC });
    assert.equal(r.code, 'ATLAS_INVALID', code);
    assert.deepEqual(r.details.problems.map((p) => [p.code, p.path]), [[code, at]], 'one mistake, one problem');
  }
  // The same through check, for a stored view.
  write(repo, '.atlas/views/st.json', JSON.stringify({ ...STATE, edges: [bad[1][0]] }));
  write(repo, '.atlas/views/st.mmd', EDGE_STATE_SRC);
  const v = (await call('check', { views: ['st'] })).views[0];
  assert.deepEqual(v.problems.map((p) => [p.code, p.path]), [['FIELD_INVALID', '$.edges[0].label']]);
});
