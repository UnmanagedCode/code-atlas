import assert from 'node:assert/strict';
import test from 'node:test';
import { checkClassView, mentions, relationTarget } from '../src/anchors/classCheck.js';
import { pairClass } from '../src/model/viewDiff.js';

// Pure conformance rules over canned CodeFacts (docs/class-views.md → Items and statuses). Invariants pinned here:
// - a type reads ok / differs (kind, or a function not a type) / unsupported (no fact, no symbol);
// - a member reads missing, differs on kind, visibility or signature (the reason lists every overload), and a null fact is never compared;
// - overloads meet their own overload and report that overload's lines;
// - every relation row of the table: satisfied, differs, unsupported on null, missing otherwise;
// - approximate facts check existence only, mark every item approximate and leave relations unsupported;
// - unanchored and unresolved types emit no items, a planned type emits planned items;
// - in a transition (judged against the pairing of the view with its own base version): an item the pairing leaves unpaired reads planned,
//   a member the code still has as its paired base version reads planned, and a paired item matching neither stays missing/differs;
//   a moved member is paired by name (a change), a renamed type id is a new type, only the single paired base member counts.

const M = (name, extra = {}) => ({ symbol: `Store.${name}`, name, kind: 'method', visibility: 'public', signature: `${name}()`, line: 10, endLine: 12, calls: [], ...extra });
const TF = (extra = {}) => ({ symbol: 'Store', name: 'Store', kind: 'class', declared: true, namespace: null, line: 1, endLine: 30, supertypes: [], members: [], ...extra });
const FACTS = (types, extra = {}) => ({ language: 'typescript', approximate: false, types, declarations: [], imports: null, ...extra });
const A = { path: 'src/s.ts', symbol: 'Store' };
const VIEW = (types, relations = []) => ({ id: 'v', title: 'V', tier: 'schema', type: 'class', types, relations });
const T = (extra = {}) => ({ id: 'store', name: 'Store', kind: 'class', anchor: A, members: [], ...extra });
const BASE_T = { id: 'base', name: 'Base', kind: 'class' };

function run(view, files, { state = 'resolved', planned = false, pairing = null, lines = {} } = {}) {
  const keyOf = (a) => (a?.path ? `self\0${a.path}${a.symbol ? `#${a.symbol}` : ''}` : null);
  return checkClassView(view, {
    locationOf: () => ({ state, planned }),
    factsOf: (a) => files[a.path] ?? null,
    linesOf: (a, f, t) => (lines[a.path] ?? []).slice(f - 1, t),
    sourceOf: () => 'self', keyOf, pairing,
  });
}
const byOwner = (items) => Object.fromEntries(items.map((i) => [JSON.stringify(i.owner), i]));
const status = (items) => items.map((i) => i.status);

test('type: ok, kind differs, a function is not a type, no TypeFact is unsupported, no symbol is unsupported', () => {
  assert.deepEqual(status(run(VIEW([T()]), { 'src/s.ts': FACTS([TF()]) })), ['ok']);
  const kind = run(VIEW([T({ kind: 'interface' })]), { 'src/s.ts': FACTS([TF()]) });
  assert.deepEqual([kind[0].status, kind[0].reason], ['differs', 'kind differs: view interface, code class']);
  const fn = run(VIEW([T()]), { 'src/s.ts': FACTS([], { declarations: [{ symbol: 'Store', name: 'Store', kind: 'function', line: 3, endLine: 4 }] }) });
  assert.deepEqual([fn[0].status, fn[0].reason], ['differs', 'Store is a function, not a type']);
  assert.equal(run(VIEW([T()]), { 'src/s.ts': FACTS([]) })[0].status, 'unsupported');
  const nosym = run(VIEW([T({ anchor: { path: 'src/s.ts' }, members: [{ name: 'a', kind: 'method' }] })]), { 'src/s.ts': FACTS([TF()]) });
  assert.deepEqual(status(nosym), ['unsupported']);
  assert.equal(run(VIEW([T()]), { 'src/s.ts': FACTS([TF({ kind: null })]) })[0].status, 'ok', 'a null kind is not compared');
});

test('unsupported and unreachable files give those statuses to the type and its members', () => {
  const v = VIEW([T({ members: [{ name: 'a', kind: 'method' }] })]);
  assert.deepEqual(status(run(v, { 'src/s.ts': { unsupported: 'too big' } })), ['unsupported', 'unsupported']);
  assert.deepEqual(status(run(v, { 'src/s.ts': { unreachable: 'cc is down' } })), ['unreachable', 'unreachable']);
});

test('member: missing, kind, visibility and signature differ, nulls are not compared', () => {
  const facts = FACTS([TF({ members: [M('get', { signature: 'get(id: string): Item' }), M('n', { kind: null, visibility: null, signature: null })] })]);
  const items = (members) => run(VIEW([T({ members })]), { 'src/s.ts': facts }).slice(1);
  assert.deepEqual(status(items([{ name: 'nope', kind: 'method' }])), ['missing']);
  assert.deepEqual(status(items([{ name: 'get', kind: 'field' }])), ['differs']);
  assert.match(items([{ name: 'get', kind: 'field' }])[0].reason, /kind differs: view field, code method/);
  assert.match(items([{ name: 'get', kind: 'method', visibility: 'private' }])[0].reason, /visibility differs: view private, code public/);
  assert.deepEqual(status(items([{ name: 'get', kind: 'method', visibility: 'public', signature: 'public get( id : string ) : Item' }])), ['differs']);
  assert.deepEqual(status(items([{ name: 'get', kind: 'method', signature: 'get(id: string): Item' }])), ['ok']);
  assert.deepEqual(status(items([{ name: 'n', kind: 'field', visibility: 'private', signature: 'whatever' }])), ['ok']);
  const r = items([{ name: 'get', kind: 'method' }])[0];
  assert.deepEqual([r.line, r.endLine], [10, 12]);
});

test('overloads: each view overload meets its own, with its lines; a miss lists every code overload', () => {
  const facts = FACTS([TF({ members: [M('f', { signature: 'f(a: string): void', line: 5, endLine: 5 }), M('f', { signature: 'f(a: number): void', line: 6, endLine: 6 })] })]);
  const view = VIEW([T({ members: [{ name: 'f', kind: 'method', signature: 'f(a: number): void' }, { name: 'f', kind: 'method', signature: 'f(a: string): void' }] })]);
  const items = run(view, { 'src/s.ts': facts }).slice(1);
  assert.deepEqual(items.map((i) => [i.status, i.line]), [['ok', 6], ['ok', 5]]);
  const miss = run(VIEW([T({ members: [{ name: 'f', kind: 'method', signature: 'f(a: boolean): void' }] })]), { 'src/s.ts': facts })[1];
  assert.equal(miss.status, 'differs');
  assert.match(miss.reason, /signature differs: view "f\(a: boolean\): void", code "f\(a: string\): void", "f\(a: number\): void"/);
  const first = run(VIEW([T({ members: [{ name: 'f', kind: 'method' }] })]), { 'src/s.ts': facts })[1];
  assert.deepEqual([first.status, first.line], ['ok', 5], 'no signature: the first overload');
});

test('a member with its own anchor is looked up by symbol in that anchor\'s file', () => {
  const other = FACTS([TF({ declared: false, kind: null, members: [M('Fetch', { symbol: 'Store.Fetch', line: 2, endLine: 4 })] })]);
  const view = VIEW([T({ members: [{ name: 'Fetch', kind: 'method', anchor: { path: 'src/o.ts', symbol: 'Store.Fetch' } }] })]);
  const items = run(view, { 'src/s.ts': FACTS([TF()]), 'src/o.ts': other });
  assert.deepEqual([items[1].status, items[1].path, items[1].line, items[1].ref], ['ok', 'src/o.ts', 2, 'src/o.ts#Store.Fetch']);
  assert.equal(run(VIEW([T({ members: [{ name: 'Fetch', kind: 'method' }] })]), { 'src/s.ts': FACTS([TF()]), 'src/o.ts': other })[1].status, 'missing', 'unanchored: only the type\'s file is read');
});

const REL = (kind) => VIEW([T(), { id: 'base', name: 'Base', kind: 'class', anchor: { path: 'src/b.ts', symbol: 'Base' } }], [{ from: 'store', to: 'base', kind }]);
const relOf = (kind, tf, extra = {}) => run(REL(kind), { 'src/s.ts': FACTS([TF(tf)]) }, extra).find((i) => i.owner.relation === 0);
const sup = (name, relation, line = 3) => ({ name, text: name, relation, line });

test('relations inherits and implements: relation words, null counts as either, the other kind differs, null supertypes are unsupported', () => {
  assert.equal(relOf('inherits', { supertypes: [sup('Base', 'extends')] }).status, 'ok');
  assert.equal(relOf('inherits', { supertypes: [sup('Base', 'embeds')] }).status, 'ok');
  assert.equal(relOf('inherits', { supertypes: [sup('Base', null)] }).status, 'ok');
  assert.equal(relOf('implements', { supertypes: [sup('Base', null)] }).status, 'ok');
  assert.equal(relOf('implements', { supertypes: [sup('Base', 'mixes-in')] }).status, 'ok');
  assert.equal(relOf('implements', { supertypes: [sup('ns.Base', 'implements', 7)] }).line, 7);
  assert.equal(relOf('inherits', { supertypes: [sup('Base', 'implements')] }).status, 'differs');
  assert.equal(relOf('implements', { supertypes: [sup('Base', 'extends')] }).status, 'differs');
  assert.equal(relOf('inherits', { supertypes: [] }).status, 'missing');
  assert.equal(relOf('inherits', { supertypes: null }).status, 'unsupported');
});

test('relations composes, aggregates and uses', () => {
  const field = M('b', { kind: 'field', signature: 'private b: Base' });
  assert.equal(relOf('composes', { members: [field] }).status, 'ok');
  assert.equal(relOf('aggregates', { members: [M('m', { kind: 'method', signature: 'm(x: Base)' })] }).status, 'missing', 'a method signature is not composition');
  assert.equal(relOf('composes', { supertypes: [sup('Base', 'embeds')] }).status, 'ok');
  assert.equal(relOf('composes', { members: [M('b', { kind: 'field', signature: 'b: BaseX' })] }).status, 'missing', 'whole identifier tokens only');
  assert.equal(relOf('composes', { members: null }).status, 'unsupported');
  assert.equal(relOf('uses', { members: [M('m', { signature: 'm(x: Base)' })] }).status, 'ok');
  assert.equal(relOf('uses', { members: [M('m', { calls: [{ callee: 'run', receiver: 'Base', kind: 'call', line: 11 }] })] }).line, 11);
  assert.equal(relOf('uses', { members: [M('m', { calls: [{ callee: 'Base', receiver: null, kind: 'new', line: 12 }] })] }).status, 'ok');
  assert.equal(relOf('uses', { members: [M('m')] }).status, 'missing');
  const src = run(REL('uses'), { 'src/s.ts': FACTS([TF({ members: [M('m', { line: 2, endLine: 3 })] })]) }, { lines: { 'src/s.ts': ['class Store {', '  m() {', '    use(Base.x);', '  }'] } });
  const hit = src.find((i) => i.owner.relation === 0);
  assert.deepEqual([hit.status, hit.line], ['ok', 3], 'the type\'s own source lines are scanned');
  assert.equal(relOf('uses', { members: null }).status, 'unsupported');
});

test('the relation target is the anchor symbol\'s last segment, else the name without type arguments', () => {
  assert.equal(relationTarget({ anchor: { symbol: 'a.B.Item' } }), 'Item');
  assert.equal(relationTarget({ name: 'Map<K, V>' }), 'Map');
  assert.equal(relationTarget({ name: 'std::vector[T]' }), 'vector');
  assert.ok(mentions('x: Base<T>', 'Base') && !mentions('xBase', 'Base') && !mentions('Base2', 'Base'));
  assert.ok(mentions('a$b', 'a') === false);
});

test('approximate facts check existence only, mark every item and leave relations unsupported', () => {
  const facts = FACTS([TF({ kind: 'class', supertypes: null, members: [M('get', { visibility: null, signature: null })] })], { language: 'text', approximate: true });
  const view = VIEW([T({ kind: 'interface', members: [{ name: 'get', kind: 'field', visibility: 'private', signature: 'zzz' }, { name: 'nope', kind: 'method' }] }), BASE_T], [{ from: 'store', to: 'base', kind: 'inherits' }]);
  const items = run(view, { 'src/s.ts': facts });
  assert.deepEqual(status(items), ['ok', 'ok', 'missing', 'unsupported']);
  assert.ok(items.every((i) => i.approximate === true));
});

test('unanchored types and types whose anchor is not resolved emit no items; a planned type emits planned items', () => {
  const v = VIEW([{ id: 'ext', name: 'Ext', kind: 'class', members: [{ name: 'a', kind: 'method' }] }, T({ members: [{ name: 'a', kind: 'method' }] })], []);
  assert.deepEqual(run(v, { 'src/s.ts': FACTS([TF()]) }).map((i) => i.owner.type), ['store', 'store']);
  for (const state of ['missing', 'ambiguous', 'unsupported', 'unreachable']) assert.deepEqual(run(v, {}, { state }), [], state);
  const planned = run(VIEW([T({ members: [{ name: 'a', kind: 'method' }] }), BASE_T], [{ from: 'store', to: 'base', kind: 'uses' }]), {}, { state: 'missing', planned: true });
  assert.deepEqual(status(planned), ['planned', 'planned', 'planned']);
  assert.match(planned[0].reason, /type Store is not built yet/);
});

test('transition: new keys and still-as-before code read planned; a base key matching neither stays missing or differs', () => {
  const view = VIEW([T({ members: [{ name: 'save', kind: 'method', signature: 'save(a, b)' }, { name: 'extra', kind: 'method' }, { name: 'gone', kind: 'method', signature: 'gone()' }] }), BASE_T],
    [{ from: 'store', to: 'base', kind: 'inherits' }, { from: 'store', to: 'base', kind: 'uses' }]);
  const keyOf = (a) => `self\0${a.path}#${a.symbol}`;
  const baseView = VIEW([T({ members: [{ name: 'save', kind: 'method', signature: 'save(a)' }, { name: 'gone', kind: 'method', signature: 'gone()' }] }), BASE_T], [{ from: 'store', to: 'base', kind: 'uses' }]);
  const pairing = pairClass(baseView, view);
  const facts = FACTS([TF({ members: [M('save', { signature: 'save(a)' }), M('gone', { signature: 'gone(zzz)' })] })]);
  const items = run(view, { 'src/s.ts': facts }, { pairing });
  const m = items.filter((i) => i.owner.member !== undefined);
  assert.deepEqual(m.map((i) => [i.status, i.reason]), [['planned', 'still as before: to change'], ['planned', 'not built yet'], ['differs', m[2].reason]]);
  const r = items.filter((i) => i.owner.relation !== undefined);
  assert.deepEqual(r.map((i) => [i.status, i.reason]), [['planned', 'not built yet'], ['missing', r[1].reason]], 'a new relation is planned, a base one stays missing');
});

// Invariant: an item cites the file of its own evidence: a relation found in a method of a second file (a Go method, a C# partial)
// reports that file's path and lines, not the type anchor's; an unanchored member is looked up in the type anchor's file only.
test('items cite the file of their evidence, and an unanchored member is not found through a sibling anchor', () => {
  const a = { path: 'a.go', symbol: 'Store' };
  const b = { path: 'b.go', symbol: 'Store.Get' };
  const view = VIEW([
    { id: 'store', name: 'Store', kind: 'struct', anchor: a, members: [{ name: 'Get', kind: 'method', anchor: b }, { name: 'Only', kind: 'method' }] },
    { id: 'other', name: 'Other', kind: 'struct' },
  ], [{ from: 'store', to: 'other', kind: 'uses' }]);
  const files = {
    'a.go': FACTS([TF({ kind: 'struct', line: 1, endLine: 4, members: [] })]),
    'b.go': FACTS([TF({ kind: 'struct', line: 50, endLine: 60, members: [M('Get', { signature: 'Get(o Other)', line: 52, endLine: 55 }), M('Only', { line: 57, endLine: 58 })] })]),
  };
  const items = run(view, files);
  const rel = items.find((i) => i.owner.relation === 0);
  assert.deepEqual([rel.status, rel.path, rel.line, rel.endLine], ['ok', 'b.go', 52, 55]);
  assert.equal(rel.evidencePath, 'b.go', 'the ref is the from-type\'s (a.go): the other file is named');
  assert.equal(items.find((i) => i.owner.type === 'store' && i.owner.member === undefined).evidencePath, undefined, 'an item in its ref\'s own file names none');
  const get = items.find((i) => i.owner.member === 0);
  assert.deepEqual([get.path, get.line], ['b.go', 52]);
  const only = items.find((i) => i.owner.member === 1);
  assert.equal(only.status, 'missing', 'Only is in b.go, not in the type anchor file');
});

// Invariant: a member whose own anchor moved is a change, not new: it is paired with its base version by name, so it reads planned
// while the code is still where the base had it, ok where the view puts it, and missing when the code matches neither.
test('transition: a moved member is a change: planned at the old place, ok at the new, missing at neither', () => {
  const type = (file) => T({ members: [{ name: 'Get', kind: 'method', signature: 'Get()', anchor: { path: file, symbol: 'Store.Get' } }] });
  const view = VIEW([type('new.go')]);
  const pairing = pairClass(VIEW([type('old.go')]), view);
  const facts = (withGet) => FACTS([TF({ members: withGet ? [M('Get', { signature: 'Get()' })] : [] })]);
  const get = (files) => run(view, { 'src/s.ts': facts(false), ...files }, { pairing }).find((i) => i.owner.member === 0);
  const old = get({ 'old.go': facts(true), 'new.go': facts(false) });
  assert.deepEqual([old.status, old.reason], ['planned', 'still as before: to change']);
  assert.equal(get({ 'old.go': facts(false), 'new.go': facts(true) }).status, 'ok');
  assert.equal(get({ 'old.go': facts(false), 'new.go': facts(false) }).status, 'missing');
});

// Invariant: a type whose id is renamed is a new type: its members and relations are new (planned when the code lacks them);
// with the same id they are paired and a missing one stays missing. A view the base lacks makes every item new.
test('transition: a renamed type id is a new type; a view new to the base has only new items', () => {
  const mk = (id) => VIEW([T({ id, members: [{ name: 'purge', kind: 'method', signature: 'purge()' }] }), BASE_T], [{ from: id, to: 'base', kind: 'uses' }]);
  const files = { 'src/s.ts': FACTS([TF({ members: [] })]) };
  const rows = (items) => items.filter((i) => i.owner.type === undefined || i.owner.member !== undefined || i.owner.relation !== undefined).map((i) => [i.status, i.reason]);
  const planned = [['planned', 'not built yet'], ['planned', 'not built yet']];
  assert.deepEqual(rows(run(mk('storage'), files, { pairing: pairClass(mk('store'), mk('storage')) })), planned);
  const same = rows(run(mk('store'), files, { pairing: pairClass(mk('store'), mk('store')) }));
  assert.deepEqual(same.map((r) => r[0]), ['missing', 'missing']);
  assert.deepEqual(rows(run(mk('store'), files, { pairing: pairClass(null, mk('store')) })), planned);
});

// Invariant: only the single base member the pairing chooses counts: a different overload the code still has is not "still as before".
test('transition: another overload of the name is not the base version', () => {
  const view = VIEW([T({ members: [{ name: 'find', kind: 'method', signature: 'find(x)' }] })]);
  const baseView = VIEW([T({ members: [{ name: 'find', kind: 'method', signature: 'find(a)' }, { name: 'find', kind: 'method', signature: 'find(a, b)' }] })]);
  const facts = FACTS([TF({ members: [M('find', { signature: 'find(a, b)' })] })]);
  const m = run(view, { 'src/s.ts': facts }, { pairing: pairClass(baseView, view) }).find((i) => i.owner.member === 0);
  assert.equal(m.status, 'differs');
});

// Invariant: a member whose code signature the facts cut before the name reads differs when the view's text before the name
// contradicts the known start, ok when compatible, and unsupported (never ok) when the view says nothing to compare; among overloads
// the one whose signature actually matches is the candidate (its lines), ahead of a cut one.
test('a code signature cut before the name: differs on contradiction, ok when compatible, unsupported when undecidable; overloads prefer the real match', () => {
  const known = `public static final java.util.Map<${'String, '.repeat(40)}`;
  const cut = M('get', { signature: `${known}…`, line: 20, endLine: 22 });
  const one = (signature, ...more) => run(VIEW([T({ members: [{ name: 'get', kind: 'method', signature }] })]), { 'src/s.ts': FACTS([TF({ members: [cut, ...more] })]) })[1];
  const d = one('void get(int a)');
  assert.equal(d.status, 'differs');
  assert.match(d.reason, /signature differs/);
  assert.equal(one(`java.util.Map<${'String, '.repeat(40)}String> get(id: string)`).status, 'ok');
  const u = one('get(id: string)');
  assert.equal(u.status, 'unsupported');
  assert.match(u.reason, /cut before the name/);
  const real = M('get', { signature: 'get(id: string)', line: 30, endLine: 31 });
  const paired = one('get(id: string)', real);
  assert.deepEqual([paired.status, paired.line], ['ok', 30]);
});

// Invariant: among candidates for one member, the one whose signature really matches is chosen ahead of a candidate with no signature
// (a field of the same name, earlier in the file): the item's lines are the matching overload's.
test('a matching overload is chosen over an earlier candidate without a signature', () => {
  const view = VIEW([T({ members: [{ name: 'get', kind: 'method', signature: 'get(id: string)' }] })]);
  const items = run(view, { 'src/s.ts': FACTS([TF({ members: [M('get', { signature: null, kind: 'field', line: 5, endLine: 5 }), M('get', { signature: 'get(id: string)', line: 7, endLine: 7 })] })]) });
  const get = items.find((i) => i.owner.member === 0);
  assert.deepEqual([get.status, get.line, get.endLine], ['ok', 7, 7]);
});

// Invariant: `evidencePath` is set when the evidence is another file, and also when it is the same path in another source (a cross-atlas
// view reading another checkout); not when source and path both match; a relation item carries a `From — kind To` label.
test('evidencePath compares the source as well as the path; a relation item carries its label', () => {
  const a = { path: 'a.go', symbol: 'Store' };
  const view = VIEW([
    { id: 'store', name: 'Store', kind: 'struct', anchor: a, members: [{ name: 'Get', kind: 'method', anchor: { path: 'a.go', symbol: 'Store.Get', project: 'other' } }] },
    { id: 'other', name: 'Other', kind: 'struct' },
  ], [{ from: 'store', to: 'other', kind: 'uses' }]);
  const self = FACTS([TF({ kind: 'struct', members: [] })]);
  const theirs = FACTS([TF({ kind: 'struct', members: [M('Get', { signature: 'Get(o Other)' })] })]);
  const items = checkClassView(view, {
    locationOf: () => ({ state: 'resolved', planned: false }), factsOf: (x) => (x.project ? theirs : self), linesOf: () => [],
    sourceOf: (x) => (x.project ? `p:${x.project}` : 'self'), keyOf: (x) => `${x.project ?? 'self'}:${x.path}`, base: null,
  });
  assert.equal(items.find((i) => i.owner.member === 0).evidencePath, undefined, 'the member\'s own anchor is its evidence: same source, same path as itself');
  const rel = items.find((i) => i.owner.relation === 0);
  assert.equal(rel.label, 'Store — uses Other');
  assert.equal(rel.evidencePath, '@other/a.go', 'the call is in the other project\'s a.go: named with its project, not as the ref\'s own path');
});

// Invariant: evidence in another file of the same checkout (same project, same source) is named by its plain path, not project-qualified.
test('evidencePath is a plain path when the evidence is in the same checkout', () => {
  const view = VIEW([
    { id: 'store', name: 'Store', kind: 'struct', anchor: { path: 'a.go', symbol: 'Store', project: 'p' }, members: [{ name: 'Get', kind: 'method', anchor: { path: 'b.go', symbol: 'Store.Get', project: 'p' } }] },
    { id: 'other', name: 'Other', kind: 'struct' },
  ], [{ from: 'store', to: 'other', kind: 'uses' }]);
  const files = { 'a.go': FACTS([TF({ kind: 'struct', members: [] })]), 'b.go': FACTS([TF({ kind: 'struct', members: [M('Get', { signature: 'Get(o Other)' })] })]) };
  const items = checkClassView(view, {
    locationOf: () => ({ state: 'resolved', planned: false }), factsOf: (x) => files[x.path], linesOf: () => [],
    sourceOf: (x) => `p:${x.project}`, keyOf: (x) => `${x.project}:${x.path}`, base: null,
  });
  assert.equal(items.find((i) => i.owner.relation === 0).evidencePath, 'b.go');
});
