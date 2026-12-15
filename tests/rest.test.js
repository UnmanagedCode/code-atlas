import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as limits from '../src/limits.js';
import { addWorktree, makeRepo, mkTmp, startApp, write } from './_fixtures.js';

// The viewer's REST surface (docs/protocol.md → REST surface): read-only GETs over the same src/ops.js the MCP tools use.

const API = { id: 'api', kind: 'module', name: 'API', anchors: [{ path: 'src/api.js', symbol: 'listItems' }] };
const SVC = { id: 'svc', kind: 'service', name: 'Service', anchors: [{ path: 'app/service.py', symbol: 'Service.run' }] };
const MAP = { id: 'main', title: 'Main', tier: 'schema', type: 'map', nodes: ['api', 'svc'], edges: [{ from: 'api', to: 'svc', label: 'calls' }] };
const CANVAS = { id: 'cv', title: 'Canvas', tier: 'canvas' };

async function setup(t, { dataDir = null } = {}) {
  const base = mkTmp(t);
  const repo = makeRepo(t, { base });
  const wt = addWorktree(repo, path.join(base, 'wt'), 'feat');
  const lib = makeRepo(t, { name: 'lib', base });
  const app = await startApp(t, {
    dataDir,
    projects: { app: { dir: repo, worktrees: { feat: wt } }, lib: { dir: lib }, down: { dir: lib, system: 'docker', systemUnreachable: 'provider died' }, '.conduct': { dir: lib } },
  });
  const mcp = async (tool, args) => {
    const body = await app.call(tool, args, { caller: {} });
    assert.ok(body.structured, JSON.stringify(body));
    return body.structured;
  };
  await mcp('put_elements', { project: 'app', elements: [API, SVC] });
  await mcp('put_view', { project: 'app', view: MAP });
  await mcp('put_view', { project: 'app', view: CANVAS, source: '<div data-atlas-el="svc">svc</div>' });
  const get = (p) => app.raw('GET', p);
  return { repo, wt, app, mcp, get };
}

/** The presence probes among the fake's exec calls: the op is argv[5] of opsInvocation's argv. */
const presenceCalls = (app) => app.fake.state.execCalls.filter((b) => b.argv?.[5] === 'presence');
const where = (b) => (b.worktree ? `${b.project}/${b.worktree}` : b.project);

/** A repo at `<base>/<name>` with an atlas in-tree (an untracked `.atlas`). */
const withAtlas = (t, base, name, extra = {}) => {
  const dir = makeRepo(t, { name, base, extra });
  write(dir, '.atlas/atlas.json', '{}\n');
  return dir;
};

// Invariant: api/atlases lists a project iff its main checkout or a worktree has an `.atlas` (a real directory or a link),
// and a row's worktrees are exactly those that have one: in-tree, out-of-tree main copy and linked worktree all count.
test('api/atlases lists exactly the checkouts that have an atlas, in-tree and out-of-tree alike', async (t) => {
  const base = mkTmp(t);
  const app = withAtlas(t, base, 'app');
  addWorktree(app, path.join(base, 'app-feat'), 'feat');
  const lib = makeRepo(t, { name: 'lib', base });
  const oot = withAtlas(t, base, 'oot', { '.gitignore': '.atlas\n' });
  const linked = addWorktree(oot, path.join(base, 'oot-linked'), 'linked');
  fs.symlinkSync(path.join(oot, '.atlas'), path.join(linked, '.atlas'));
  addWorktree(oot, path.join(base, 'oot-unlinked'), 'unlinked');
  const solo = makeRepo(t, { name: 'solo', base });
  write(addWorktree(solo, path.join(base, 'solo-x'), 'x'), '.atlas/atlas.json', '{}\n');
  const remote = withAtlas(t, base, 'remote');
  const srv = await startApp(t, {
    dataDir: mkTmp(t),
    projects: {
      app: { dir: app, worktrees: { feat: path.join(base, 'app-feat') } },
      lib: { dir: lib },
      oot: { dir: oot, worktrees: { linked, unlinked: path.join(base, 'oot-unlinked') } },
      solo: { dir: solo, worktrees: { x: path.join(base, 'solo-x') } },
      remote: { dir: remote, system: 'docker' },
      '.conduct': { dir: app },
    },
  });
  const r = await srv.raw('GET', '/api/atlases');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    projects: [
      { name: 'app', system: 'local', atlas: true, worktrees: [] },
      { name: 'oot', system: 'local', atlas: true, worktrees: ['linked'] },
      { name: 'remote', system: 'docker', atlas: true, worktrees: [] },
      { name: 'solo', system: 'local', atlas: false, worktrees: ['x'] },
    ],
    cross: { available: true, atlas: false },
  });
});

// Invariant: a project cc marks unreachable is dropped from the list before any probe: never exec'd, never waited on.
test('api/atlases never execs in a project cc marks unreachable', async (t) => {
  const { app, get } = await setup(t);
  app.fake.state.execHook = (body) => (body.project === 'down' ? 'hold' : undefined);
  app.fake.state.execCalls.length = 0;
  const r = await get('/api/atlases');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.projects.map((p) => p.name), ['app']);
  assert.deepEqual(app.fake.state.execCalls.filter((b) => b.project === 'down'), []);
});

// Invariant: a project cc lists as reachable whose System then fails (down, or the probe times out) is dropped, with one
// logged line naming the checkout and the code, and every probe runs under the bounded PRESENCE_TIMEOUT_MS deadline.
test('api/atlases drops a checkout whose System is down or whose probe times out', async (t) => {
  const base = mkTmp(t);
  const srv = await startApp(t, {
    projects: { app: { dir: withAtlas(t, base, 'app') }, ledger: { dir: withAtlas(t, base, 'ledger'), system: 'docker' }, slow: { dir: withAtlas(t, base, 'slow') } },
  });
  srv.fake.systemDown('ledger');
  srv.fake.state.execHook = (b) => (b.project === 'slow' ? { status: 504, body: { error: 'exec: timed out', code: 'EXEC_TIMEOUT' } } : undefined);
  const errors = t.mock.method(console, 'error', () => {});
  const r = await srv.raw('GET', '/api/atlases');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.projects.map((p) => p.name), ['app']);
  const probes = presenceCalls(srv);
  assert.deepEqual(probes.map(where).sort(), ['app', 'ledger', 'slow']);
  assert.ok(probes.every((b) => b.timeoutMs === limits.PRESENCE_TIMEOUT_MS), 'every probe carries the presence deadline');
  const logged = errors.mock.calls.map((c) => c.arguments.join(' '));
  assert.ok(logged.some((l) => l.includes('ledger') && l.includes('SYSTEM_UNREACHABLE')), logged.join('\n'));
  assert.ok(logged.some((l) => l.includes('slow') && l.includes('TIMEOUT')), logged.join('\n'));
});

// Invariant: a probe failing for any other reason keeps its checkout (unknown is not absent), and cc's exec being
// unavailable refuses the whole listing rather than answering an empty one.
test("api/atlases keeps a checkout whose probe fails otherwise, and refuses when cc's exec is unavailable", async (t) => {
  const base = mkTmp(t);
  const odd = makeRepo(t, { name: 'odd', base });
  const oddWt = addWorktree(odd, path.join(base, 'odd-w'), 'w');
  const srv = await startApp(t, { projects: { app: { dir: withAtlas(t, base, 'app') }, odd: { dir: odd, worktrees: { w: oddWt } } } });
  t.mock.method(console, 'error', () => {});
  srv.fake.state.execHook = (b) => (b.project === 'odd' ? { status: 500, body: { error: 'boom', code: 'WEIRD' } } : undefined);
  const r = await srv.raw('GET', '/api/atlases');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.projects, [
    { name: 'app', system: 'local', atlas: true, worktrees: [] },
    { name: 'odd', system: 'local', atlas: true, worktrees: ['w'] },
  ]);
  srv.fake.state.execHook = () => ({ status: 404, body: {} });
  const refused = await srv.raw('GET', '/api/atlases');
  assert.equal(refused.status, 503);
  assert.equal(refused.body.code, 'CONDUCTOR_UNAVAILABLE');
});

// Invariant: a probe cc never answers (a hung remote) leaves only its own checkout out, with one logged line; the
// healthy projects are still listed and the request answers 200, not CONDUCTOR_UNAVAILABLE.
test('api/atlases drops a checkout whose probe cc never answers and still lists the rest', async (t) => {
  const base = mkTmp(t);
  const srv = await startApp(t, { presenceTimeoutMs: 20, projects: { app: { dir: withAtlas(t, base, 'app') }, stuck: { dir: withAtlas(t, base, 'stuck'), system: 'docker' } } });
  srv.fake.state.execHook = (b) => (b.project === 'stuck' ? 'hold' : undefined);
  const errors = t.mock.method(console, 'error', () => {});
  const r = await srv.raw('GET', '/api/atlases');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.projects.map((p) => p.name), ['app']);
  const logged = errors.mock.calls.map((c) => c.arguments.join(' ')).filter((l) => l.includes('stuck'));
  assert.equal(logged.length, 1, logged.join('\n'));
  assert.match(logged[0], /TIMEOUT/);
});

// Invariant: the probes run in parallel, PRESENCE_CONCURRENCY at a time and never more.
test('api/atlases probes in parallel', { timeout: 60_000 }, async (t) => {
  const N = limits.PRESENCE_CONCURRENCY;
  assert.ok(Number.isInteger(N) && N > 1, 'PRESENCE_CONCURRENCY is a bound above 1');
  const base = mkTmp(t);
  const dir = withAtlas(t, base, 'repo');
  const names = Array.from({ length: N + 4 }, (_, i) => `p${String(i).padStart(2, '0')}`);
  const srv = await startApp(t, { projects: Object.fromEntries(names.map((n) => [n, { dir }])) });
  const held = [];
  let arrived = 0;
  let inFlight = 0;
  let most = 0;
  srv.fake.state.execHook = (b) => {
    if (b.argv?.[5] !== 'presence') return undefined;
    arrived++;
    most = Math.max(most, ++inFlight);
    const answer = new Promise((resolve) => held.push(() => { inFlight--; resolve(undefined); }));
    // Release the oldest once the pool is full, and every one once the last has arrived.
    if (arrived === names.length) held.splice(0).forEach((r) => r());
    else if (held.length === N) held.shift()();
    return answer;
  };
  const r = await srv.raw('GET', '/api/atlases');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.projects.map((p) => p.name), names);
  assert.equal(most, N, `${N} probes in flight together, never more`);
});

// Invariant: the cross card's presence follows the cross store: available needs an absolute data dir, atlas its cross/ dir.
test('api/atlases reports the cross atlas unavailable without an absolute data dir', async (t) => {
  const { get } = await setup(t);
  assert.deepEqual((await get('/api/atlases')).body.cross, { available: false, atlas: false });
});

test('api/atlases reports whether the cross atlas exists', async (t) => {
  const { mcp, get } = await setup(t, { dataDir: mkTmp(t) });
  assert.deepEqual((await get('/api/atlases')).body.cross, { available: true, atlas: false });
  await mcp('put_elements', { atlas: 'cross', elements: [{ id: 'stripe', kind: 'external', name: 'Stripe' }] });
  assert.deepEqual((await get('/api/atlases')).body.cross, { available: true, atlas: true });
});

test('api/atlas, api/view and api/check answer exactly what the MCP tools answer', async (t) => {
  const { mcp, get } = await setup(t);
  assert.deepEqual((await get('/api/atlas?project=app')).body, await mcp('read_atlas', { project: 'app' }));
  assert.deepEqual((await get('/api/atlas?project=app&worktree=feat')).body, await mcp('read_atlas', { project: 'app', worktree: 'feat' }));
  assert.deepEqual((await get('/api/view?project=app&view=main')).body, await mcp('get_view', { project: 'app', view: 'main' }));
  assert.deepEqual((await get('/api/check?project=app')).body, await mcp('check', { project: 'app' }));
  assert.deepEqual((await get('/api/check?project=app&view=main&view=cv')).body, await mcp('check', { project: 'app', views: ['main', 'cv'] }));
});

// Invariant: the transition-mode REST replies are the MCP tools' own; `draft` is not a REST argument.
test('a class view\'s api/view and api/check answer exactly what the MCP tools answer, items included', async (t) => {
  const { mcp, get } = await setup(t);
  const d = await mcp('draft_class_view', { project: 'app', view: 'cls', paths: ['src/api.js'] });
  await mcp('put_view', { project: 'app', view: d.view });
  const v = (await get('/api/view?project=app&view=cls')).body;
  assert.deepEqual(v, await mcp('get_view', { project: 'app', view: 'cls' }));
  assert.ok(v.status.items.length > 0);
  assert.deepEqual((await get('/api/check?project=app&view=cls')).body, await mcp('check', { project: 'app', views: ['cls'] }));
});

test('api/atlas, api/view and api/check with a transition answer exactly what the MCP tools answer', async (t) => {
  const { mcp, get } = await setup(t);
  await mcp('put_transition', { project: 'app', id: 'retry', title: 'Retry' });
  await mcp('put_elements', { project: 'app', transition: 'retry', elements: [{ id: 'retry', kind: 'queue', name: 'Q', anchors: [{ path: 'src/retry.js' }] }] });
  await mcp('put_view', { project: 'app', transition: 'retry', view: { ...MAP, nodes: ['api', 'svc', 'retry'] } });
  const T = { project: 'app', transition: 'retry' };
  assert.deepEqual((await get('/api/atlas?project=app&transition=retry')).body, await mcp('read_atlas', T));
  assert.deepEqual((await get('/api/view?project=app&view=main&transition=retry')).body, await mcp('get_view', { ...T, view: 'main' }));
  const checked = (await get('/api/check?project=app&transition=retry')).body;
  assert.deepEqual(checked, await mcp('check', T));
  assert.equal(checked.transition.counts.pending, 1);
  assert.deepEqual((await get('/api/check?project=app&draft=x')).body, await mcp('check', { project: 'app' }), 'draft is ignored over REST');
  assert.equal((await get('/api/atlas?project=app&transition=nope')).status, 404);
});

test('api/check never stamps: any stamp key is refused and nothing is written', async (t) => {
  const { repo, get } = await setup(t);
  const snapshot = () => Object.fromEntries(fs.readdirSync(path.join(repo, '.atlas'), { recursive: true }).sort().map((f) => {
    const p = path.join(repo, '.atlas', f);
    return [f, fs.statSync(p).isFile() ? fs.readFileSync(p, 'utf8') : null];
  }));
  const before = snapshot();
  for (const q of ['stamp=true', 'stamp=', 'stamp=false', 'stamp']) {
    const r = await get(`/api/check?project=app&${q}`);
    assert.equal(r.status, 400, q);
    assert.equal(r.body.code, 'INVALID_ARGUMENT', q);
  }
  assert.deepEqual(snapshot(), before, 'atlas files are byte-identical');
  const read = await get('/api/atlas?project=app');
  assert.ok(read.body.views.every((v) => !('verifiedAt' in v)), 'no view was stamped');
});

test('refusals answer with their CODES status and the refusal body', async (t) => {
  const { app, get } = await setup(t);
  const cases = [
    ['/api/atlas', 400, 'PROJECT_REQUIRED'],
    ['/api/view?project=app&view=nope', 404, 'VIEW_UNKNOWN'],
    ['/api/view?project=app', 400, 'INVALID_ARGUMENT'],
    ['/api/atlas?atlas=cross&project=app', 400, 'INVALID_ARGUMENT'],
    ['/api/atlas?project=ghost', 404, 'PROJECT_UNKNOWN'],
    ['/api/atlas?project=app&worktree=ghost', 404, 'WORKTREE_UNKNOWN'],
    ['/api/atlas?atlas=cross', 503, 'STORE_UNCONFIGURED'],
  ];
  app.fake.systemDown('lib');
  cases.push(['/api/atlas?project=lib', 502, 'SYSTEM_UNREACHABLE']);
  for (const [p, status, code] of cases) {
    const r = await get(p);
    assert.equal(r.status, status, p);
    assert.equal(r.body.code, code, p);
    assert.equal(typeof r.body.error, 'string', p);
    assert.equal(r.headers.get('cache-control'), 'no-store', p);
  }
});

test('the REST routes are read-only: any other method is 405', async (t) => {
  const { app } = await setup(t);
  for (const p of ['/api/atlases', '/api/atlas?project=app', '/api/view?project=app&view=main', '/api/check?project=app', '/canvas?project=app&view=cv']) {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const r = await app.raw(method, p);
      assert.equal(r.status, 405, `${method} ${p}`);
      assert.equal(r.headers.get('allow'), 'GET, HEAD');
    }
  }
});

test('every response carries the CSP, nosniff and no-referrer', async (t) => {
  const { app, get } = await setup(t);
  const responses = [
    await get('/api/atlases'), await get('/api/atlas'), await get('/nope.png'), await get('/api/nope'), await get('/'),
    await get('/api/health'), await app.raw('GET', '/api/mcp'), await app.raw('POST', '/api/mcp', { body: '{nope' }),
    await app.raw('POST', '/api/atlases'), await get('/canvas?project=app&view=cv'),
  ];
  for (const r of responses) {
    assert.match(r.headers.get('content-security-policy') ?? '', /frame-ancestors 'self'/, String(r.status));
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  }
});

test('HEAD answers the GET headers with no body', async (t) => {
  const { app } = await setup(t);
  const res = await fetch(`${app.base}/api/atlas?project=app`, { method: 'HEAD' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.equal(await res.text(), '');
});

test('the cross atlas reads over REST, with project:id elements', async (t) => {
  const data = mkTmp(t);
  const { mcp, get } = await setup(t, { dataDir: data });
  await mcp('put_elements', { atlas: 'cross', elements: [{ id: 'stripe', kind: 'external', name: 'Stripe' }] });
  await mcp('put_view', { atlas: 'cross', view: { id: 'land', title: 'Landscape', tier: 'schema', type: 'map', nodes: ['app:api', 'stripe'], edges: [{ from: 'app:api', to: 'stripe' }] } });
  const r = await get('/api/view?atlas=cross&view=land');
  assert.equal(r.status, 200);
  assert.equal(r.body.atlas.scope, 'cross');
  assert.deepEqual(r.body.elements.map((e) => e.id), ['app:api', 'stripe']);
  assert.deepEqual(r.body.elements[0].anchors, [{ project: 'app', path: 'src/api.js', symbol: 'listItems' }]);
  assert.deepEqual(r.body, await mcp('get_view', { atlas: 'cross', view: 'land' }));
});

test('api/check and api/atlas report a stored unparseable sketch as MCP does', async (t) => {
  const { repo, app, mcp, get } = await setup(t);
  fs.writeFileSync(path.join(repo, '.atlas/views/broken.json'), JSON.stringify({ id: 'broken', title: 'Broken', tier: 'sketch', nodes: {} }));
  fs.writeFileSync(path.join(repo, '.atlas/views/broken.mmd'), 'flowchart TD\n  B{{unclosed\n');
  const viaMcp = await mcp('check', { project: 'app' });
  const rest = await get('/api/check?project=app');
  assert.equal(rest.status, 200);
  assert.deepEqual(rest.body, viaMcp);
  assert.equal(rest.body.views.find((v) => v.id === 'broken').status, 'invalid');
  const atlas = await get('/api/atlas?project=app');
  assert.ok(atlas.body.problems.some((p) => p.code === 'SKETCH_PARSE_ERROR'));
});

test('api/check on a changed anchor leaves the atlas byte-identical and answers what the tool answers', async (t) => {
  const { repo, mcp, get } = await setup(t);
  await mcp('check', { project: 'app', stamp: true });
  const src = path.join(repo, 'src/api.js');
  fs.writeFileSync(src, fs.readFileSync(src, 'utf8').replace('return db.all();', 'return db.all().slice(1);'));
  const snapshot = () => Object.fromEntries(fs.readdirSync(path.join(repo, '.atlas'), { recursive: true }).sort().filter((f) => fs.statSync(path.join(repo, '.atlas', f)).isFile()).map((f) => [f, fs.readFileSync(path.join(repo, '.atlas', f), 'utf8')]));
  const before = snapshot();
  const r = await get('/api/check?project=app&view=main');
  assert.equal(r.body.views[0].anchors.find((a) => a.status === 'changed').change.added, 1);
  assert.deepEqual(r.body, await mcp('check', { project: 'app', views: ['main'] }));
  assert.deepEqual(snapshot(), before);
});

// Invariant: the canvas route serves the side of a transition it names: after by default, before on side=before; side needs a transition.
test('canvas with a transition serves its after source, or its before source on side=before', async (t) => {
  const { mcp, get } = await setup(t);
  await mcp('put_transition', { project: 'app', id: 'redo', title: 'Redo' });
  await mcp('put_view', { project: 'app', view: CANVAS, source: '<div data-atlas-el="api">api</div>', transition: 'redo' });
  const after = await get('/canvas?project=app&view=cv&transition=redo');
  assert.equal(after.status, 200);
  assert.match(after.body, /data-atlas-el="api"/);
  for (const p of ['/canvas?project=app&view=cv&transition=redo&side=before', '/canvas?project=app&view=cv']) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.match(r.body, /data-atlas-el="svc"/, p);
  }
  assert.equal((await get('/canvas?project=app&view=cv&side=before')).status, 400);
  assert.equal((await get('/canvas?project=app&view=cv&transition=redo&side=sideways')).status, 400);
  assert.equal((await get('/canvas?project=app&view=cv&transition=nope')).status, 404);
});
