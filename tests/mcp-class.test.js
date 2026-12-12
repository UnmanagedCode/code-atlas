import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { makeRepo, startApp } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';

// Class views through the tools, against real files. Invariants pinned here (docs/class-views.md):
// - draft → put → check is valid and every item reads ok or unsupported, for every language family's fixture file;
// - the structure-only rule: a body edit leaves a class view ok while an element on the same class reads changed; a signature edit
//   reads differs (view status differs, stamp refused with causes[].items); a deleted member reads missing; comments and
//   reformatting never differ;
// - a stamp writes no hash or blob into a class anchor, but the view is stamped (verifiedAt);
// - text-fallback (.kt) items carry approximate, overloaded Java members each meet their own overload;
// - TS interface members and overload signatures are never anchored and still check ok;
// - draft_class_view is read-only (byte-identical atlas, no write exec) and refuses cross, no inputs and too many types;
// - a C# partial type drafts as one type and its anchor resolves to its own half (members of the other half carry their own anchors);
// - every reply matches the manifest.

const ROOT = path.join(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'conductor.plugin.json'), 'utf8'));
const OUTPUT = Object.fromEntries(manifest.mcp.tools.map((t) => [t.name, t.outputSchema]));
const FIX = path.join(import.meta.dirname, 'fixtures/languages');

const TS = [
  'export interface Repo {',
  '  find(id: string): Item;',
  '  save(item: Item): void;',
  '}',
  'export class Item { id = ""; }',
  'export class Store implements Repo {',
  '  private items: Item[] = [];',
  '  constructor(private name: string) {}',
  '  find(id: string): Item;',
  '  find(id: number): Item;',
  '  find(id: any): Item { return this.items[0]; }',
  '  save(item: Item): void { this.items.push(item); }',
  '}',
  '',
].join('\n');
const PY = 'class Base:\n    pass\n\nclass Service(Base):\n    def run(self, n: int) -> int:\n        return n\n\n    def _helper(self):\n        return 1\n';
const GO = 'package store\n\ntype Store struct{ N int }\n\nfunc (s *Store) Get(id int) int {\n\treturn id\n}\n';
const KT = 'class Box {\n    fun open(id: Int): Int {\n        return id\n    }\n}\n';
const JAVA = 'public class Calc {\n  public int add(int a, int b) { return a + b; }\n  public double add(double a, double b) { return a + b; }\n}\n';

async function setup(t, extra = {}) {
  const repo = makeRepo(t, { extra: { 'src/store.ts': TS, 'app/svc.py': PY, 'lib/store.go': GO, 'lib/Box.kt': KT, 'lib/Calc.java': JAVA, ...extra } });
  const app = await startApp(t, { projects: { app: { dir: repo } } });
  const call = async (tool, args = {}, format = 'json') => {
    const body = await app.call(tool, args, { caller: { project: 'app' }, format });
    if (body.structured) {
      assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${tool} reply matches its outputSchema`);
      return body.structured;
    }
    return format === 'text' && body.text !== undefined ? body.text : body;
  };
  const draftPut = async (view, paths, edit = (v) => v) => {
    const d = await call('draft_class_view', { view, paths });
    const doc = edit(d.view);
    await call('put_view', { view: doc });
    return { doc, draft: d };
  };
  return { repo, app, call, draftPut };
}
const items = (c, id) => c.views.find((v) => v.id === id).items;
const edit = (repo, rel, fn) => fs.writeFileSync(path.join(repo, rel), fn(fs.readFileSync(path.join(repo, rel), 'utf8')));
const TS_ELEMENT = { id: 'store-el', kind: 'module', name: 'Store', anchors: [{ path: 'src/store.ts', symbol: 'Store' }] };

test('draft → put → check: valid, every item ok, TS interface members and overloads are never anchored', async (t) => {
  const { call, draftPut } = await setup(t);
  const { doc } = await draftPut('ts-classes', ['src/store.ts']);
  assert.deepEqual(doc.types.map((x) => x.id), ['repo', 'item', 'store']);
  const anchored = doc.types.flatMap((x) => x.members.filter((m) => m.anchor));
  assert.deepEqual(anchored, [], 'no member of a same-file type is anchored');
  assert.ok(doc.relations.some((r) => r.from === 'store' && r.to === 'repo' && r.kind === 'implements'));
  const c = await call('check');
  assert.equal(c.valid, true);
  const its = items(c, 'ts-classes');
  assert.ok(its.length >= 10);
  assert.deepEqual([...new Set(its.map((i) => i.status))], ['ok']);
  const finds = its.filter((i) => i.ref.endsWith('Store.find'));
  assert.equal(finds.length, 3, 'two overload signatures and the implementation');
  assert.equal(new Set(finds.map((i) => i.line)).size, 3);
  assert.equal(c.views[0].status, 'unverified');
});

test('every language fixture drafts, then checks with no missing or differs item', async (t) => {
  const files = fs.readdirSync(FIX).filter((f) => !f.endsWith('.json'));
  const extra = Object.fromEntries(files.map((f) => [`fx/${f}`, fs.readFileSync(path.join(FIX, f), 'utf8')]));
  const { call } = await setup(t, extra);
  let types = 0;
  for (const f of files) {
    const id = `v-${f.replace(/[^a-z0-9]/gi, '-').toLowerCase()}`;
    const d = await call('draft_class_view', { view: id, paths: [`fx/${f}`] });
    types += d.view.types.length;
    assert.equal((await call('put_view', { view: d.view })).view, id, f);
    const c = await call('check', { views: [id] });
    const bad = (items(c, id) ?? []).filter((i) => ['missing', 'differs', 'ambiguous'].includes(i.status));
    assert.deepEqual(bad.map((i) => `${i.ref} ${i.status} ${i.reason}`), [], f);
    assert.ok(!c.views[0].status.match(/missing|differs|ambiguous/), `${f}: view ${c.views[0].status}`);
  }
  assert.ok(types > 10);
});

test('structure only: a body edit leaves the class view ok while an element on the class reads changed', async (t) => {
  const { repo, call, draftPut } = await setup(t);
  await draftPut('ts-classes', ['src/store.ts']);
  await call('put_elements', { elements: [TS_ELEMENT] });
  await call('put_view', { view: { id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['store-el'], edges: [] } });
  assert.ok((await call('check', { stamp: true })).stamped);
  edit(repo, 'src/store.ts', (s) => s.replace('this.items.push(item);', 'this.items.push(item); this.items.length;'));
  const c = await call('check');
  assert.equal(c.views.find((v) => v.id === 'm').status, 'changed');
  const cv = c.views.find((v) => v.id === 'ts-classes');
  assert.equal(cv.status, 'ok');
  assert.ok(cv.anchors.every((a) => a.status === 'ok'));
  assert.ok(cv.items.every((i) => i.status === 'ok'));
});

test('a comment or a reformat of a signature never differs; a changed signature does, and stamping is refused with items', async (t) => {
  const { repo, call, draftPut } = await setup(t);
  await draftPut('ts-classes', ['src/store.ts']);
  edit(repo, 'src/store.ts', (s) => s.replace('save(item: Item): void { this.items.push(item); }', '/* saves */ save( item : Item ) : void { // go\n this.items.push(item); }'));
  let c = await call('check');
  assert.deepEqual([...new Set(items(c, 'ts-classes').map((i) => i.status))], ['ok']);
  edit(repo, 'src/store.ts', (s) => s.replace('save( item : Item ) : void', 'save(item: Item, now: Date): void'));
  c = await call('check');
  const bad = items(c, 'ts-classes').filter((i) => i.status === 'differs');
  assert.equal(bad.length, 1);
  assert.match(bad[0].reason, /signature differs: view "save\(item: Item\): void", code "save\(item: Item, now: Date\)/);
  assert.equal(c.views[0].status, 'differs');
  const refused = await app_error(call, 'check', { stamp: true });
  assert.equal(refused.error?.code ?? refused.code, 'STAMP_REFUSED');
  const causes = (refused.error?.details ?? refused.details).causes;
  assert.ok(causes.some((x) => x.view === 'ts-classes' && x.items?.some((l) => l.includes('differs'))), JSON.stringify(causes));
  assert.match(await call('check', {}, 'text'), /items \(\d+\): differs 1, ok \d+/);
});

async function app_error(call, tool, args) {
  const r = await call(tool, args);
  return r;
}

test('a deleted member reads missing; a deleted type leaves its anchor missing and no items', async (t) => {
  const { repo, call, draftPut } = await setup(t);
  await draftPut('py-classes', ['app/svc.py']);
  edit(repo, 'app/svc.py', (s) => s.replace('    def _helper(self):\n        return 1\n', ''));
  let c = await call('check');
  const missing = items(c, 'py-classes').filter((i) => i.status === 'missing');
  assert.deepEqual(missing.map((i) => i.owner.member), [1]);
  assert.equal(c.views[0].status, 'missing');
  edit(repo, 'app/svc.py', (s) => s.replace('class Service(Base):', 'class Renamed(Base):'));
  c = await call('check');
  assert.ok(c.views[0].anchors.some((a) => a.status === 'missing'));
  assert.ok(!items(c, 'py-classes').some((i) => i.owner.type === 'service'), 'a type whose anchor is missing has no items');
});

test('a stamp writes no hash or blob into a class anchor, sets verifiedAt, and a stamped class view reads ok', async (t) => {
  const { repo, call, draftPut } = await setup(t);
  await draftPut('go-classes', ['lib/store.go']);
  const stamp = await call('check', { stamp: true });
  assert.equal(stamp.stamped.anchors, 0, 'class anchors are not counted');
  const stored = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/go-classes.json'), 'utf8'));
  assert.ok(stored.verifiedAt.arrangement);
  assert.ok(!JSON.stringify(stored.types).includes('"hash"') && !JSON.stringify(stored.types).includes('"blob"'));
  assert.equal(stamp.views[0].status, 'ok');
  // a hand-written hash is dropped by the put
  stored.types[0].anchor.hash = 'v2:0123456789abcdef';
  await call('put_view', { view: stored });
  assert.ok(!('hash' in JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/go-classes.json'), 'utf8')).types[0].anchor));
});

test('a Go method in a file of its own needs its anchor, and the draft writes it', async (t) => {
  const { call, draftPut } = await setup(t, { 'lib/store_get.go': 'package store\n\nfunc (s *Store) Fetch(id int) int {\n\treturn id\n}\n' });
  const { doc } = await draftPut('go2', ['lib/store.go', 'lib/store_get.go']);
  const store = doc.types.find((x) => x.name === 'Store');
  assert.ok(store.members.some((m) => m.name === 'Fetch' && m.anchor?.path === 'lib/store_get.go' && m.anchor.symbol === 'Store.Fetch'));
  const c = await call('check');
  assert.deepEqual([...new Set(items(c, 'go2').map((i) => i.status))], ['ok']);
});

test('.kt items carry approximate: existence only', async (t) => {
  const { repo, call, draftPut } = await setup(t);
  const d = await call('draft_class_view', { view: 'kt', paths: ['lib/Box.kt'] });
  assert.equal(d.files[0].approximate, true);
  assert.ok(d.view.types[0].members.every((m) => !('signature' in m)), 'no signature from the text fallback');
  await draftPut('kt', ['lib/Box.kt']);
  let c = await call('check');
  assert.ok(items(c, 'kt').length >= 2 && items(c, 'kt').every((i) => i.approximate === true && i.status === 'ok'));
  assert.match(await call('check', {}, 'text'), /kt: |approximate/);
  edit(repo, 'lib/Box.kt', (s) => s.replace('fun open', 'fun close'));
  c = await call('check');
  assert.ok(items(c, 'kt').some((i) => i.status === 'missing' && i.approximate === true));
});

test('overloaded Java members each meet their own overload', async (t) => {
  const { call, draftPut } = await setup(t);
  const { doc } = await draftPut('calc', ['lib/Calc.java']);
  assert.equal(doc.types[0].members.filter((m) => m.name === 'add').length, 2);
  assert.ok(doc.types[0].members.every((m) => !m.anchor), 'an overloaded member is left unanchored');
  const its = items(await call('check'), 'calc').filter((i) => i.ref.endsWith('Calc.add'));
  assert.equal(its.length, 2);
  assert.deepEqual(its.map((i) => i.status), ['ok', 'ok']);
  assert.notEqual(its[0].line, its[1].line);
});

test('draft_class_view writes nothing and refuses cross, no inputs, an unknown element and too many types', async (t) => {
  const { repo, call, app } = await setup(t);
  const before = JSON.stringify(fs.existsSync(path.join(repo, '.atlas')) ? fs.readdirSync(path.join(repo, '.atlas')) : null);
  const execsBefore = app.fake.state.execCalls.length;
  const d = await call('draft_class_view', { view: 'x', paths: ['src/store.ts', 'nope.ts', 'README.md'] });
  assert.deepEqual(d.files.map((f) => [f.path, !!f.skipped]), [['src/store.ts', false], ['nope.ts', true], ['README.md', true]]);
  assert.equal(d.view.title, 'Classes in src/store.ts');
  assert.equal(JSON.stringify(fs.existsSync(path.join(repo, '.atlas')) ? fs.readdirSync(path.join(repo, '.atlas')) : null), before);
  const ops = app.fake.state.execCalls.slice(execsBefore).map((e) => e.argv[5]);
  assert.ok(ops.length > 0 && ops.every((op) => op.startsWith('read-')), `only read ops ran: ${ops}`);
  const refusal = (r) => r.error?.code ?? r.code;
  assert.equal(refusal(await call('draft_class_view', { view: 'x' })), 'INVALID_ARGUMENT');
  assert.equal(refusal(await call('draft_class_view', { view: 'x', paths: ['src/store.ts'], atlas: 'cross' })), 'INVALID_ARGUMENT');
  assert.equal(refusal(await call('draft_class_view', { view: 'x', element: 'nope' })), 'ELEMENT_UNKNOWN');
  const big = Array.from({ length: 1001 }, (_, i) => `class C${i} {}`).join('\n');
  const { repo: r2, call: call2 } = await setup(t, { 'big/a.js': big });
  void r2;
  assert.equal(refusal(await call2('draft_class_view', { view: 'x', paths: ['big/a.js'] })), 'INVALID_ARGUMENT');
  const some = await call2('draft_class_view', { view: 'x', paths: ['big/a.js'], types: ['C1'] });
  assert.equal(some.view.types.length, 1);
});

test('draft_class_view from an element reads that element\'s anchored files; its text reply carries the document', async (t) => {
  const { call } = await setup(t);
  await call('put_elements', { elements: [TS_ELEMENT] });
  const d = await call('draft_class_view', { view: 'by-el', element: 'store-el', types: ['Store'] });
  assert.equal(d.view.title, 'Classes of Store');
  assert.deepEqual(d.view.types.map((x) => x.id), ['store']);
  const text = await call('draft_class_view', { view: 'by-el', element: 'store-el' }, 'text');
  assert.match(text, /drafted by-el: 3 types, \d+ members, \d+ relations from 1 files/);
  assert.ok(text.split('\n').at(-1).startsWith('{"id":"by-el"'));
});

// Invariant: a type whose own anchor does not resolve has no item (the anchor already says so), and the status the viewer shows for it comes
// from the view's `anchors` entry with owner `{view, type}`.
test('an unresolved type anchor reports through status.anchors, not items', async (t) => {
  const { call, draftPut } = await setup(t);
  await draftPut('gone', ['src/store.ts'], (v) => ({ ...v, types: v.types.map((x) => (x.id === 'store' ? { ...x, anchor: { path: 'src/nope.ts', symbol: 'Store' } } : x)) }));
  const c = await call('check');
  const view = c.views.find((v) => v.id === 'gone');
  assert.ok(!view.items.some((i) => i.owner.type === 'store' && i.owner.member === undefined), 'no item for the type itself');
  const own = view.anchors.find((a) => a.owner.type === 'store' && a.owner.member === undefined);
  assert.equal(own?.status, 'missing');
  assert.equal(view.status, 'missing');
});

// Invariant (structure-only rule for every class anchor kind): a class view whose member is anchored in another file (a Go method) and
// whose relation carries an anchor stamps ok (never unverified or changed), stores no hash or blob in either anchor, and a body edit
// of that method afterwards leaves the view ok.
test('member and relation anchors in other files stamp ok, carry no hash, and ignore body edits', async (t) => {
  const { repo, call, draftPut } = await setup(t, { 'lib/store_get.go': 'package store\n\ntype Other struct{}\n\nfunc (s *Store) Fetch(o Other) int {\n\treturn 1\n}\n' });
  const { doc } = await draftPut('go3', ['lib/store.go', 'lib/store_get.go'], (v) => ({
    ...v,
    relations: v.relations.map((r) => (r.from === 'store' && r.to === 'other' ? { ...r, anchor: { path: 'lib/store_get.go', symbol: 'Store.Fetch' } } : r)),
  }));
  assert.ok(doc.relations.some((r) => r.from === 'store' && r.to === 'other' && r.anchor), 'the draft has the uses relation, anchored by the edit');
  const stamp = await call('check', { stamp: true, views: ['go3'] });
  const view = stamp.views.find((v) => v.id === 'go3');
  assert.equal(view.status, 'ok');
  const stored = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/go3.json'), 'utf8'));
  assert.ok(stored.verifiedAt);
  assert.ok(!/"(hash|blob)"/.test(JSON.stringify(stored.types) + JSON.stringify(stored.relations)));
  assert.ok(stored.types.find((x) => x.id === 'store').members.some((m) => m.anchor?.path === 'lib/store_get.go'), 'a member is anchored in the second file');
  edit(repo, 'lib/store_get.go', (s) => s.replace('return 1', 'return 2'));
  const after = (await call('check', { views: ['go3'] })).views.find((v) => v.id === 'go3');
  assert.equal(after.status, 'ok');
  assert.equal(after.items.find((i) => i.owner.relation !== undefined && i.ref.endsWith('#Store'))?.label, 'Store — uses Other', 'a check item of a relation carries its From — kind To label');
  assert.ok(![...after.anchors, ...after.items].some((a) => a.status === 'changed' || a.status === 'unverified'));
});

// Invariant: a symbol with more than one definition in a file (the same class name in two C++ namespaces) is drafted without an anchor and
// with a note, so the draft checks clean instead of reading ambiguous.
test('draft_class_view leaves a type with several definitions unanchored, notes it, and checks clean', async (t) => {
  const { call, draftPut } = await setup(t, { 'lib/dup.cpp': 'namespace a { class Store { public: int get() { return 1; } }; }\nnamespace b { class Store { public: int put() { return 2; } }; }\n' });
  const { doc, draft } = await draftPut('dup', ['lib/dup.cpp']);
  assert.ok(doc.types.length >= 1 && doc.types.every((x) => !x.anchor), 'no anchor on a symbol with two definitions');
  assert.ok(draft.notes.some((n) => /more than one definition/.test(n)), draft.notes.join('|'));
  const c = await call('check');
  assert.ok(!items(c, 'dup').some((i) => i.status === 'ambiguous' || i.status === 'missing'));
});

// Invariant: a C# partial type split over files drafts as one type through the tools; its type anchor resolves to its own half only (the
// item cites those lines, no evidencePath), the other half's member is anchored in its file, and every item checks ok.
test('a C# partial type drafts as one type through the tools; its anchor resolves to its own half and every item checks ok', async (t) => {
  const ns = (body) => `namespace Shop\n{\n${body}}\n`;
  const cs = {
    'cs/Order.cs': ns('    public partial class Order : EntityBase\n    {\n        public string Id { get; }\n        public decimal Total { get; private set; }\n        public void MarkPaid() { }\n    }\n'),
    'cs/Order.Pricing.cs': ns('    public partial class Order\n    {\n        public decimal ApplyDiscount(decimal pct) { Total = Total * (1m - pct / 100m); return Total; }\n    }\n'),
    'cs/EntityBase.cs': ns('    public abstract class EntityBase { }\n'),
    'cs/IOrderRepository.cs': ns('    public interface IOrderRepository\n    {\n        Order Find(string id);\n        void Save(Order order);\n    }\n'),
    'cs/SqlOrderRepository.cs': ns('    public sealed class SqlOrderRepository : IOrderRepository\n    {\n        public Order Find(string id) { return null; }\n        public void Save(Order order) { }\n    }\n'),
  };
  const { call, draftPut } = await setup(t, cs);
  const { doc } = await draftPut('cs-orders', Object.keys(cs));
  assert.deepEqual(doc.types.map((x) => x.id), ['order', 'entitybase', 'iorderrepository', 'sqlorderrepository']);
  assert.deepEqual(doc.types[0].members.find((m) => m.name === 'ApplyDiscount').anchor, { path: 'cs/Order.Pricing.cs', symbol: 'Order.ApplyDiscount' });
  assert.deepEqual(doc.relations.map((r) => `${r.from}>${r.to} ${r.kind}`).sort(), [
    'iorderrepository>order uses', 'order>entitybase inherits', 'sqlorderrepository>iorderrepository implements', 'sqlorderrepository>order uses',
  ]);
  const c = await call('check');
  assert.equal(c.valid, true);
  const its = items(c, 'cs-orders');
  assert.deepEqual([...new Set(its.map((i) => i.status))], ['ok']);
  const typeItem = c.views.find((v) => v.id === 'cs-orders').anchors.find((a) => a.owner.type === 'order' && a.owner.member === undefined);
  assert.equal(typeItem.ref, 'cs/Order.cs#Order');
  assert.equal(typeItem.line, 3);
  assert.equal(typeItem.endLine, 8);
  const typeCheckItem = its.find((i) => i.owner.type === 'order' && i.owner.member === undefined);
  assert.equal(typeCheckItem.evidencePath, undefined);
  assert.ok(its.find((i) => i.owner.member === 3).ref.startsWith('cs/Order.Pricing.cs#'));
});
