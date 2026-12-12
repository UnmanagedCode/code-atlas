import assert from 'node:assert/strict';
import test from 'node:test';
import { checkClassView } from '../src/anchors/classCheck.js';
import { codeFacts } from '../src/anchors/facts.js';
import { draftClassView, draftTypeId } from '../src/classDraft.js';
import { validateAtlas } from '../src/model/validate.js';
import { fromFiles } from '../src/store/files.js';

// Pure drafting over real facts. Invariants pinned here (docs/class-views.md → The draft tool):
// - ids are the kebab-cased symbol, prefixed when they would not start with a letter, collisions numbered in order, and a
//   re-draft of unchanged code keeps them;
// - a declared:false fact merges its members (each with its own anchor) into the declared type; one with no counterpart is left out with a note;
// - nested types are their own types, never members; same-name members the view cannot tell apart keep the first with a note;
// - relations only between drafted types, an ambiguous target is skipped with a note, approximate files give no relations or signatures;
// - a draft is a valid document, and checking it against the same facts reads nothing missing or differing.

const facts = async (files) => Promise.all(Object.entries(files).map(async ([path, text]) => ({ path, facts: await codeFacts(text, path) })));
const draft = async (files, extra = {}) => draftClassView({ view: 'v', title: 'V', files: await facts(files), ...extra });

function checked(view, fs) {
  const byPath = Object.fromEntries(fs.map((f) => [f.path, f.facts]));
  return checkClassView(view, {
    locationOf: () => ({ state: 'resolved' }), factsOf: (a) => byPath[a.path] ?? null, linesOf: () => [], sourceOf: () => 'self', keyOf: (a) => `${a.path}#${a.symbol}`,
  });
}

test('type ids: kebab-cased symbols, t- prefix, ID_MAX, collisions numbered and stable across re-drafts', async () => {
  assert.equal(draftTypeId('Store.Inner'), 'store-inner');
  assert.equal(draftTypeId('_Private'), 'private');
  assert.equal(draftTypeId('$1st'), 't-1st');
  assert.equal(draftTypeId('A'.repeat(100)).length, 64);
  const files = { 'a.ts': 'export class Store {}', 'b.ts': 'export class Store {}\nexport class Other {}' };
  const one = await draft(files);
  assert.deepEqual(one.view.types.map((t) => t.id), ['store', 'store-2', 'other']);
  assert.deepEqual((await draft(files)).view.types.map((t) => t.id), ['store', 'store-2', 'other']);
});

test('members: prefix-stripped signatures, nested types are types of their own, an indistinguishable pair keeps the first', async () => {
  const d = await draft({ 'a.ts': 'export class Outer {\n  public static async make(x: number): Outer { return null; }\n  private v = 1;\n  class_(): void {}\n}\n' });
  const outer = d.view.types[0];
  assert.deepEqual(outer.members.map((m) => [m.name, m.kind, m.visibility, m.signature]), [
    ['make', 'method', 'public', 'make(x: number): Outer'], ['v', 'field', 'private', 'v = 1'], ['class_', 'method', 'public', 'class_(): void'],
  ]);
  const kt = await draft({ 'a.kt': 'class A {\n    fun f(a: Int) {}\n    fun f(b: Int) {}\n}\n' });
  assert.equal(kt.view.types[0].members.length, 1);
  assert.ok(kt.notes.some((n) => /f appears more than once/.test(n)));
  assert.ok(kt.view.types[0].members.every((m) => !('signature' in m)), 'no signature from approximate facts');
  const nested = await draft({ 'a.java': 'class O { class I { void m() {} } void n() {} }\n' });
  assert.deepEqual(nested.view.types.map((t) => [t.id, t.members.map((m) => m.name)]), [['o', ['n']], ['o-i', ['m']]]);
});

test('a declared:false fact merges into its declared type with member anchors; an orphan is left out with a note', async () => {
  const files = { 'a.go': 'package a\ntype Store struct{}\n', 'b.go': 'package a\nfunc (s *Store) Get() int { return 1 }\nfunc (o *Orphan) Run() {}\n' };
  const d = await draft(files);
  assert.deepEqual(d.view.types.map((t) => t.name), ['Store']);
  assert.deepEqual(d.view.types[0].members.map((m) => [m.name, m.anchor]), [['Get', { path: 'b.go', symbol: 'Store.Get' }]]);
  assert.ok(d.notes.some((n) => /Orphan in b\.go has members but no declaration/.test(n)));
});

test('relations: supertypes by relation, composes from fields, uses from signatures and calls, ambiguity noted', async () => {
  const d = await draft({ 'a.ts': [
    'interface Repo { find(): Item }', 'class Item {}', 'class Base {}', 'class Cache {}', 'class Log {}',
    'class Store extends Base implements Repo {', '  items: Item;', '  find(): Item { return null; }', '  go(c: Cache) { Log.info(); }', '}', ''].join('\n') });
  const rel = d.view.relations.map((r) => `${r.from}>${r.to} ${r.kind}`).sort();
  assert.deepEqual(rel, ['repo>item uses', 'store>base inherits', 'store>cache uses', 'store>item composes', 'store>log uses', 'store>repo implements']);
  const amb = await draft({ 'a.ts': 'class A extends B {}', 'b.ts': 'class B {}', 'c.ts': 'class B {}' });
  assert.deepEqual(amb.view.relations, []);
  assert.ok(amb.notes.some((n) => /which 2 drafted types share/.test(n)));
  const py = await draft({ 'a.py': 'class Proto:\n    pass\nclass Impl(Proto):\n    pass\n' });
  assert.deepEqual(py.view.relations, [{ from: 'impl', to: 'proto', kind: 'inherits' }]);
  const approx = await draft({ 'a.kt': 'class A : B() {}\nclass B {}\n' });
  assert.deepEqual(approx.view.relations, []);
});

test('the types filter keeps the named symbols and a draft is a valid class view', async () => {
  const d = await draft({ 'a.ts': 'class A {}\nclass B {}\n' }, { types: ['B'] });
  assert.deepEqual(d.view.types.map((t) => t.name), ['B']);
  const m = fromFiles([{ rel: 'atlas.json', text: '{"atlas":1}' }, { rel: 'views/v.json', text: JSON.stringify(d.view) }]);
  assert.deepEqual(validateAtlas(m, { scope: 'project' }), []);
});

test('checking a draft against the same facts reads no missing, differs or diverged item', async () => {
  const files = {
    'a.ts': 'export interface Repo { find(id: string): Item; }\nexport class Item { id = ""; }\nexport class Store implements Repo {\n  items: Item[] = [];\n  find(id: string): Item;\n  find(id: number): Item;\n  find(id: any): Item { return this.items[0]; }\n}\n',
    'b.py': 'class Base:\n    pass\nclass S(Base):\n    def run(self, n: int) -> int:\n        return n\n',
    'c.rs': 'pub trait T { fn t(&self); }\npub struct S { pub n: u8 }\nimpl T for S { fn t(&self) {} }\nimpl S { pub(crate) fn get(&self) -> u8 { 1 } }\n',
  };
  const fs = await facts(files);
  const d = draftClassView({ view: 'v', title: 'V', files: fs });
  const items = checked(d.view, fs);
  assert.ok(items.length > 10);
  assert.deepEqual(items.filter((i) => !['ok'].includes(i.status)).map((i) => `${i.ref} ${i.status} ${i.reason}`), []);
});

// Invariant: a method whose long generic return type makes the facts cut its signature before the name drafts without a signature, and
// the draft of unchanged code checks clean (no differs), so stamping is not refused.
test('a signature cut before the member name is left out of the draft and the draft checks clean', async () => {
  const generic = `java.util.Map<${'String, '.repeat(60)}Integer>`;
  const src = `class Repo {\n  public static ${generic} lookup(int a) { return null; }\n}\n`;
  const fs = await facts({ 'Repo.java': src });
  const member = fs[0].facts.types[0].members.find((m) => m.name === 'lookup');
  assert.ok(member.signature.endsWith('…') && !/lookup/.test(member.signature), 'the facts cut before the name');
  const d = draftClassView({ view: 'v', title: 'V', files: fs });
  const drafted = d.view.types[0].members.find((m) => m.name === 'lookup');
  assert.ok(drafted && !('signature' in drafted));
  assert.deepEqual(checked(d.view, fs).filter((i) => i.status !== 'ok'), []);
});

// Invariant: a drafted type that embeds another drafted type (Go) gets a `composes` relation, one that mixes in another (Ruby) an
// `implements` relation, and the draft of that unchanged code checks clean.
test('embedding (Go) and mixing in (Ruby) between drafted types draft the right relation kinds and check clean', async () => {
  const go = await facts({ 'a.go': 'package a\n\ntype Base struct{ N int }\n\ntype Child struct {\n\tBase\n\tM int\n}\n' });
  const gd = draftClassView({ view: 'v', title: 'V', files: go });
  assert.deepEqual(gd.view.relations.filter((r) => r.from === 'child').map((r) => [r.to, r.kind]), [['base', 'composes']]);
  assert.deepEqual(checked(gd.view, go).filter((i) => i.status !== 'ok'), []);
  const rb = await facts({ 'a.rb': 'module Greet\n  def hi\n    1\n  end\nend\n\nclass Person\n  include Greet\n  def name\n    2\n  end\nend\n' });
  const rd = draftClassView({ view: 'v', title: 'V', files: rb });
  assert.deepEqual(rd.view.relations.filter((r) => r.from === 'person').map((r) => [r.to, r.kind]), [['greet', 'implements']]);
  assert.deepEqual(checked(rd.view, rb).filter((i) => i.status !== 'ok'), []);
});
