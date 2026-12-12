import assert from 'node:assert/strict';
import test from 'node:test';
import { grammarFor } from '../src/anchors/languages.js';
import { contractTests, expectedFacts, factsOf, fixture, qnames, ranges, resolveOne } from './_languageHarness.js';

// C++ symbols (tests/fixtures/languages/cpp.cpp): namespaces never qualify, an out-of-line definition is named by its qualifier,
// a prototype counts only without a definition, a template wrapper widens the range, access sections give visibility.
const text = fixture('cpp.cpp');

test('cpp: every definition in document order; destructors, operators and lambdas are not definitions, a prototype that has a definition is not counted twice', async () => {
  assert.deepEqual(await qnames('a.cpp', text), [
    'Store', 'Store.count', 'Store.a', 'Store.b', 'Store.Limit', 'Store.inl', 'Store.secret', 'Store.hidden', 'Point', 'Point.x', 'Point.y',
    'Bits', 'Bits.i', 'Bits.f', 'Color', 'Box', 'Box.value', 'Box.take', 'maxOf', 'Store.get', 'Store.Store', 'ptr', 'ref', 'uint', 'Id',
    'anon', 'free_fn', 'Store',
  ]);
});

test('cpp: the in-class prototype plus the out-of-line Store::get resolve to one definition, at the out-of-line body', async () => {
  const get = await resolveOne('a.cpp', text, 'Store.get');
  assert.equal(get.state, 'resolved');
  assert.deepEqual([get.line, get.endLine], [36, 41]);
});

test('cpp: a template<…> wrapper widens the range; an `int a, b;` is two fields; pointer and reference returns are found', async () => {
  const r = await ranges('a.cpp', text);
  assert.equal(r.Box, '26-31', 'from the template line');
  assert.equal(r.maxOf, '33-34');
  assert.equal(r['Store.a'], r['Store.b']);
  assert.ok('ptr' in r && 'ref' in r);
});

test('cpp: namespaces never qualify, so two same-named types in two namespaces are ambiguous; the facts carry the namespace', async () => {
  assert.equal((await resolveOne('a.cpp', text, 'Store')).state, 'ambiguous');
  const f = await factsOf('a.cpp', text);
  assert.equal(f.types.find((t) => t.symbol === 'Box').namespace, 'acme.billing');
  assert.ok(f.declarations.find((d) => d.symbol === 'anon'), 'an anonymous namespace contributes nothing: anon is a plain declaration');
});

test('cpp: `a::b::C::m` splits into segments; its type, not declared here, leaves it a declaration with the full symbol', async () => {
  const src = 'namespace a { namespace b { } }\nint a::b::C::m() { return 1; }\n';
  assert.deepEqual(await qnames('a.cpp', src), ['a.b.C.m']);
  const f = await factsOf('a.cpp', src);
  assert.deepEqual(f.declarations.map((d) => d.symbol), ['a.b.C.m']);
});

test('cpp: access sections apply, a class defaults private and a struct public, an out-of-line member has no visibility', async () => {
  const f = await factsOf('a.cpp', text);
  const vis = (type) => Object.fromEntries(f.types.find((t) => t.symbol === type).members.map((m) => [m.symbol, m.visibility]));
  assert.equal(vis('Store')['Store.count'], 'public');
  assert.equal(vis('Store')['Store.secret'], 'private');
  assert.equal(vis('Store')['Store.get'], null);
  assert.equal(vis('Point')['Point.x'], 'public');
  const priv = await factsOf('a.cpp', 'class K { int x; };\nstruct S { int y; };\n');
  assert.deepEqual(priv.types.map((t) => t.members[0].visibility), ['private', 'public']);
});

test('cpp: a method named like its type is a constructor; base classes are extends', async () => {
  const f = await factsOf('a.cpp', text);
  assert.equal(f.types.find((t) => t.symbol === 'Store').members.find((m) => m.symbol === 'Store.Store').kind, 'constructor');
  assert.deepEqual(f.types.find((t) => t.symbol === 'Store').supertypes.map((s) => [s.name, s.relation]), [['Base', 'extends'], ['Mixin', 'extends']]);
});

test('cpp: a .h and a .c file use the cpp grammar', async () => {
  assert.equal(grammarFor('x/y.h').name, 'cpp');
  assert.equal(grammarFor('x/y.c').name, 'cpp');
  assert.deepEqual(await qnames('y.h', 'struct P { int x; };\nint f(int a) { return a; }\n'), ['P', 'P.x', 'f']);
});

test('cpp: the facts of the fixture', async () => {
  assert.deepEqual(await factsOf('a.cpp', text), expectedFacts('cpp.cpp'));
});

// The pair that makes a symbol ambiguous is an overload.
const over = text.replace('int *ptr(int *p) { return p; }', 'int *ptr(int *p) { return p; }\nint *ptr(int *p, int n) { return p + n; }');
contractTests('cpp', {
  file: 'a.cpp', text: over, symbol: 'Store.get',
  commentEdit: ['auto p = new Point();', 'auto p = new Point(); // note'],
  stringEdits: [['line one\n', 'line one\n\n'], ['line one\n', 'line one \n'], ['line two', 'line 2']],
  bodyEdit: ['return id + count', 'return id - count'],
  ambiguous: 'ptr',
});

test('cpp: a prototype with no definition anywhere is a declaration, an in-class one is a member, and one with a definition still counts once', async () => {
  // Invariant: a prototype is suppressed only by a definition of the same symbol.
  const lone = await qnames('a.h', 'int compute(int);\nclass C { void run(); };\n');
  assert.deepEqual(lone, ['compute', 'C', 'C.run']);
  const both = await qnames('a.cpp', 'int compute(int);\nint compute(int x) { return x; }\n');
  assert.deepEqual(both, ['compute']);
});
