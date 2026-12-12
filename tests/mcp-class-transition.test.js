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
