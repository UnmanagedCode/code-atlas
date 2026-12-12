import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { makeRepo, startApp } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';

// Class views in a transition (docs/class-views.md → Transitions). Invariants pinned here:
// - a type, member or relation new to the transition reads pending (planned) until it is built, then resolved;
// - a changed member reads pending while the code is as before, diverged when it matches neither version, resolved when built;
// - a removed member is never checked and never blocks apply;
// - conformance counts sum anchors and items; apply is refused TRANSITION_UNBUILT with details.items until built, then lands;
// - a new item is judged against the same view's base version only: drift another base view claims on the same code stays that view's;
// - a Go method whose anchor moves to another file reads pending while it is still in the old file, resolved once moved;
// - check {draft} over a block whose put_view carries a drafted-then-edited class view reports the same items, and writes nothing.

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));
const OUTPUT = Object.fromEntries(manifest.mcp.tools.map((t) => [t.name, t.outputSchema]));

const TS = 'export interface Repo {\n  find(id: string): Item;\n}\nexport class Item {\n  id = "";\n}\nexport class Store implements Repo {\n  find(id: string): Item { return new Item(); }\n  save(item: Item): void {}\n  drop(id: string): void {}\n}\n';
const T = { transition: 'cls' };

async function setup(t) {
  const repo = makeRepo(t, { extra: { 'src/store.ts': TS } });
  const app = await startApp(t, { projects: { app: { dir: repo } } });
  const call = async (tool, args = {}, format = 'json') => {
    const body = await app.call(tool, args, { caller: { project: 'app' }, format });
    if (body.structured) {
      assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${tool} reply matches its outputSchema`);
      return body.structured;
    }
    return format === 'text' && body.text !== undefined ? body.text : body;
  };
  const d = await call('draft_class_view', { view: 'cv', paths: ['src/store.ts'] });
  await call('put_view', { view: d.view });
  assert.ok((await call('check', { stamp: true })).stamped);
  await call('put_transition', { id: 'cls', title: 'Class change' });
  return { repo, app, call, base: d.view };
}
const edit = (repo, rel, fn) => fs.writeFileSync(path.join(repo, rel), fn(fs.readFileSync(path.join(repo, rel), 'utf8')));
const conf = async (call) => (await call('check', T)).transition;
const find = (c, pred) => c.items.filter(pred);
const store = (v) => v.types.find((x) => x.id === 'store');
const withView = (base, fn) => { const v = structuredClone(base); fn(v); return v; };

test('a class view put into a transition with no code change is all resolved; a transition without one has no items', async (t) => {
  const { call, base } = await setup(t);
  assert.equal((await conf(call)).items, undefined, 'no class view among the entries, no items');
  await call('put_view', { view: { ...base, title: 'Renamed' }, ...T });
  const c = await conf(call);
  assert.ok(c.items.length > 5);
  assert.ok(c.items.every((i) => i.verdict === 'resolved'));
  assert.equal(c.counts.resolved, c.anchors.length + c.items.length);
});

test('an added type is pending with its members, then resolved once written', async (t) => {
  const { repo, call, base } = await setup(t);
  const v = withView(base, (x) => { x.types.push({ id: 'cache', name: 'Cache', kind: 'class', anchor: { path: 'src/cache.ts', symbol: 'Cache' }, members: [{ name: 'get', kind: 'method', signature: 'get(k: string): string' }] }); });
  await call('put_view', { view: v, ...T });
  let c = await conf(call);
  const cache = find(c, (i) => i.owner.type === 'cache');
  assert.deepEqual(cache.map((i) => [i.status, i.verdict]), [['planned', 'pending'], ['planned', 'pending']]);
  assert.match(cache[0].reason, /type Cache is not built yet/);
  assert.equal(c.counts.pending, 3, 'the anchor and its two items');
  fs.writeFileSync(path.join(repo, 'src/cache.ts'), 'export class Cache {\n  get(k: string): string { return k; }\n}\n');
  c = await conf(call);
  assert.ok(find(c, (i) => i.owner.type === 'cache').every((i) => i.verdict === 'resolved'));
});

test('an added member is pending, then resolved; a removed member is never checked and never blocks apply', async (t) => {
  const { repo, call, base } = await setup(t);
  const v = withView(base, (x) => {
    store(x).members = store(x).members.filter((m) => m.name !== 'drop');
    store(x).members.push({ name: 'clear', kind: 'method', signature: 'clear(): void' });
  });
  await call('put_view', { view: v, ...T });
  let c = await conf(call);
  const clear = find(c, (i) => i.owner.member !== undefined && i.ref.endsWith('Store.clear'));
  assert.deepEqual(clear.map((i) => [i.status, i.reason]), [['planned', 'not built yet']]);
  assert.ok(!c.items.some((i) => i.ref.endsWith('Store.drop')), 'a removed member has no item');
  const refused = await call('apply_transition', T);
  assert.equal(refused.code, 'TRANSITION_UNBUILT');
  assert.ok(refused.details.items.some((i) => i.ref.endsWith('Store.clear') && i.verdict === 'pending'));
  edit(repo, 'src/store.ts', (s) => s.replace('  drop(id: string): void {}\n', '  clear(): void {}\n'));
  c = await conf(call);
  assert.ok(c.items.every((i) => i.verdict === 'resolved'));
  const applied = await call('apply_transition', T);
  assert.equal(applied.transition, 'cls');
  const stored = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/cv.json'), 'utf8'));
  assert.ok(store(stored).members.some((m) => m.name === 'clear'));
});

test('a changed signature is pending while the code is as before, diverged when it matches neither, resolved when built', async (t) => {
  const { repo, call, base } = await setup(t);
  const v = withView(base, (x) => { store(x).members.find((m) => m.name === 'save').signature = 'save(item: Item, at: Date): void'; });
  await call('put_view', { view: v, ...T });
  const save = (c) => find(c, (i) => i.ref.endsWith('Store.save'))[0];
  let s = save(await conf(call));
  assert.deepEqual([s.status, s.verdict, s.reason], ['planned', 'pending', 'still as before: to change']);
  edit(repo, 'src/store.ts', (src) => src.replace('save(item: Item): void', 'save(other: number): void'));
  s = save(await conf(call));
  assert.deepEqual([s.status, s.verdict], ['differs', 'diverged']);
  assert.match(s.reason, /signature differs/);
  edit(repo, 'src/store.ts', (src) => src.replace('save(other: number): void', 'save(item: Item, at: Date): void'));
  s = save(await conf(call));
  assert.deepEqual([s.status, s.verdict], ['ok', 'resolved']);
});

test('an added relation is pending, then resolved when the code shows it', async (t) => {
  const { repo, call, base } = await setup(t);
  const v = withView(base, (x) => { x.relations.push({ from: 'item', to: 'repo', kind: 'implements' }); });
  await call('put_view', { view: v, ...T });
  const rel = (c) => find(c, (i) => i.owner.relation !== undefined && i.ref.endsWith('#Item'));
  let r = rel(await conf(call));
  assert.deepEqual(r.map((i) => [i.status, i.reason]), [['planned', 'not built yet']]);
  edit(repo, 'src/store.ts', (s) => s.replace('export class Item {', 'export class Item implements Repo {'));
  r = rel(await conf(call));
  assert.deepEqual(r.map((i) => i.verdict), ['resolved']);
});

test('check {draft} over a block carrying a drafted, edited class view reports its items and writes nothing', async (t) => {
  const { repo, call, app, base } = await setup(t);
  const v = withView(base, (x) => { store(x).members.push({ name: 'clear', kind: 'method', signature: 'clear(): void' }); });
  const block = { id: 'cls2', title: 'Clear', calls: [{ tool: 'put_view', view: v }] };
  const text = `# Plan\n\n\`\`\`atlas-transition\n${JSON.stringify(block)}\n\`\`\`\n`;
  const before = fs.readdirSync(path.join(repo, '.atlas/views')).join();
  const c = await call('check', { draft: text });
  assert.ok(c.transition.items.some((i) => i.ref.endsWith('Store.clear') && i.verdict === 'pending'));
  assert.equal(fs.readdirSync(path.join(repo, '.atlas/views')).join(), before);
  assert.ok(!fs.existsSync(path.join(repo, '.atlas/transitions/cls2.json')));
  const txt = await call('check', { draft: text }, 'text');
  assert.match(txt, /pending\s+planned\s+src\/store\.ts#Store\.clear — member \d+ of type store in cv — not built yet/);
  void app;
});

// Invariant: an item new to a view reads planned even when another base view already claims it (and the code lacks it): that other
// view keeps reading missing (members and relations alike); apply is refused as pending (not diverged) until the code is built.
test('a member new to a view is planned although another base view claims it; that view keeps its drift', async (t) => {
  const { repo, call, base } = await setup(t);
  const probe = { id: 'probe', title: 'Probe', tier: 'schema', type: 'class', types: [{ id: 'store', name: 'Store', kind: 'class', anchor: { path: 'src/store.ts', symbol: 'Store' }, members: [{ name: 'clear', kind: 'method', signature: 'clear(): void' }] }, { id: 'item', name: 'Item', kind: 'class', anchor: { path: 'src/store.ts', symbol: 'Item' }, members: [] }], relations: [{ from: 'item', to: 'repo', kind: 'implements' }] };
  probe.types.push({ id: 'repo', name: 'Repo', kind: 'interface', anchor: { path: 'src/store.ts', symbol: 'Repo' }, members: [] });
  await call('put_view', { view: probe });
  const v = withView(base, (x) => { store(x).members.push({ name: 'clear', kind: 'method', signature: 'clear(): void' }); x.relations.push({ from: 'item', to: 'repo', kind: 'implements' }); });
  await call('put_view', { view: v, ...T });
  const c = await conf(call);
  const rel = find(c, (i) => i.owner.relation !== undefined && i.ref.endsWith('#Item'));
  assert.deepEqual(rel.map((i) => [i.status, i.reason]), [['planned', 'not built yet']], 'a relation another base view claims is still new here');
  assert.equal((await call('check', { ...T, views: ['probe'] })).views.find((x) => x.id === 'probe').items.find((i) => i.owner.relation !== undefined).status, 'missing');
  const clear = find(c, (i) => i.ref.endsWith('Store.clear'));
  assert.deepEqual(clear.map((i) => [i.status, i.verdict, i.reason]), [['planned', 'pending', 'not built yet']]);
  const reply = await call('check', { ...T, views: ['probe'] });
  assert.equal(reply.views.find((x) => x.id === 'probe').items.find((i) => i.ref.endsWith('Store.clear')).status, 'missing');
  assert.equal((await call('check', { views: ['probe'] })).views.find((x) => x.id === 'probe').items.find((i) => i.ref.endsWith('Store.clear')).status, 'missing');
  const refused = await call('apply_transition', T);
  assert.equal(refused.code, 'TRANSITION_UNBUILT');
  const listed = refused.details.items.filter((i) => i.ref.endsWith('Store.clear'));
  assert.deepEqual(listed.map((i) => i.verdict), ['pending']);
  assert.ok(!refused.details.items.some((i) => i.verdict === 'diverged'));
  edit(repo, 'src/store.ts', (src) => src.replace('  drop(id: string): void {}\n', '  drop(id: string): void {}\n  clear(): void {}\n').replace('export class Item {', 'export class Item implements Repo {'));
  assert.equal((await call('apply_transition', T)).transition, 'cls');
});

// Invariant: a member whose own anchor moves to another file is a change: pending while the code is still in the old file (so
// the old file's facts are read), resolved once moved, diverged when it is in neither.
test('a Go method moved to another file is pending until moved', async (t) => {
  const repo = makeRepo(t, { extra: { 'go/o/types.go': 'package o\n\ntype Order struct{ Total float64 }\n', 'go/o/methods.go': 'package o\n\nfunc (o *Order) Apply(p float64) {}\n' } });
  const app = await startApp(t, { projects: { app: { dir: repo } } });
  const call = (tool, args = {}) => app.call(tool, args, { caller: { project: 'app' }, format: 'json' }).then((b) => b.structured ?? b);
  const d = await call('draft_class_view', { view: 'orders', paths: ['go/o/types.go', 'go/o/methods.go'] });
  await call('put_view', { view: d.view });
  assert.ok((await call('check', { stamp: true })).stamped);
  await call('put_transition', { id: 'mv', title: 'Move' });
  const moved = structuredClone(d.view);
  const apply = moved.types.find((x) => x.name === 'Order').members.find((m) => m.name === 'Apply');
  assert.equal(apply.anchor.path, 'go/o/methods.go', 'the draft anchors the method at its file');
  apply.anchor = { path: 'go/o/apply.go', symbol: 'Order.Apply' };
  await call('put_view', { view: moved, transition: 'mv' });
  const item = async () => (await call('check', { transition: 'mv' })).transition.items.find((i) => i.ref.endsWith('Order.Apply'));
  let i = await item();
  assert.deepEqual([i.status, i.verdict, i.reason], ['planned', 'pending', 'still as before: to change']);
  fs.writeFileSync(path.join(repo, 'go/o/apply.go'), 'package o\n\nfunc (o *Order) Apply(p float64) {}\n');
  fs.writeFileSync(path.join(repo, 'go/o/methods.go'), 'package o\n');
  i = await item();
  assert.equal(i.verdict, 'resolved');
  fs.writeFileSync(path.join(repo, 'go/o/apply.go'), 'package o\n');
  i = await item();
  assert.deepEqual([i.status, i.verdict], ['missing', 'diverged']);
});

// Invariant: a paired base member whose own anchor is unreadable (here a file over SOURCE_MAX_BYTES, `unsupported`) cannot vouch
// "still as before": the item falls back to the ordinary verdict (missing: the code lacks the member at its new anchor) and check, apply_transition and transition-mode get_view reply normally, not INTERNAL.
test('a moved member whose base anchor is unreadable reads missing, not an internal error', async (t) => {
  const repo = makeRepo(t, { extra: {
    'go/s/store.go': 'package s\n\ntype Store struct{ N int }\n',
    'go/s/big.go': `package s\n\n${'// padding\n'.repeat(250000)}func (s *Store) Get() int { return 1 }\n`,
    'go/s/small.go': 'package s\n',
  } });
  const app = await startApp(t, { projects: { app: { dir: repo } } });
  const call = (tool, args = {}) => app.call(tool, args, { caller: { project: 'app' }, format: 'json' }).then((b) => b.structured ?? b);
  const view = (file) => ({ id: 'st', title: 'St', tier: 'schema', type: 'class', relations: [], types: [{ id: 'store', name: 'Store', kind: 'struct', anchor: { path: 'go/s/store.go', symbol: 'Store' }, members: [{ name: 'Get', kind: 'method', signature: 'Get() int', anchor: { path: file, symbol: 'Store.Get' } }] }] });
  await call('put_view', { view: view('go/s/big.go') });
  await call('put_transition', { id: 'mv', title: 'Move' });
  await call('put_view', { view: view('go/s/small.go'), transition: 'mv' });
  const c = await call('check', { transition: 'mv' });
  assert.equal(c.code, undefined, `check replied ${c.code}`);
  const get = c.transition.items.find((i) => i.ref.endsWith('Store.Get'));
  assert.deepEqual([get.status, get.verdict], ['missing', 'diverged']);
  const refused = await call('apply_transition', { transition: 'mv' });
  assert.equal(refused.code, 'TRANSITION_UNBUILT');
  const got = await call('get_view', { view: 'st', transition: 'mv' });
  assert.equal(got.code, undefined, `get_view replied ${got.code}`);
});
