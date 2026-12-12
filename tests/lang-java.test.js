import assert from 'node:assert/strict';
import test from 'node:test';
import { contractTests, expectedFacts, factsOf, fixture, qnames, ranges } from './_languageHarness.js';

// Java symbols (tests/fixtures/languages/java.java): annotations are part of the range, the package is the facts' namespace, an
// overload is ambiguous, enum constants and anonymous classes hold no definitions.
const text = fixture('java.java');

test('java: every definition in document order; enum constants, lambdas and anonymous-class members are not definitions', async () => {
  assert.deepEqual(await qnames('A.java', text), [
    'Store', 'Store.a', 'Store.b', 'Store.LIMIT', 'Store.name', 'Store.text', 'Store.Store', 'Store.get', 'Store.get', 'Store.put',
    'Store.Color', 'Store.Color.code', 'Store.Repo', 'Store.Repo.save', 'Store.Repo.MAX', 'Store.Pair', 'Store.Pair.Pair', 'Store.Pair.sum',
    'Store.Marker', 'Store.Marker.value',
  ]);
});

test('java: annotations are inside the range, a text block spans its lines, the interface constant is a constant', async () => {
  const r = await ranges('A.java', text);
  assert.equal(r.Store, '6-44', 'the two annotations on lines 6-7 start the class');
  const f = await factsOf('A.java', text);
  assert.deepEqual(f.types[0].members.filter((m) => m.name === 'get').map((m) => [m.line, m.endLine]), [[20, 25], [27, 27]], 'the annotation line is in the range, each overload keeps its own');
  assert.equal(r['Store.text'], '12-15');
  assert.equal(f.types.find((t) => t.symbol === 'Store.Repo').members[1].kind, 'constant');
});

test('java: the package is the namespace and never qualifies; superclass and interfaces carry their relations', async () => {
  const f = await factsOf('A.java', text);
  assert.ok(f.types.every((t) => t.namespace === 'com.acme.billing'));
  assert.deepEqual(f.types.find((t) => t.symbol === 'Store').supertypes.map((s) => [s.name, s.relation]), [['BaseStore', 'extends'], ['Repo', 'implements'], ['Closeable', 'implements']]);
  assert.deepEqual(f.types.find((t) => t.symbol === 'Store.Repo').supertypes.map((s) => [s.name, s.relation]), [['Cloneable', 'extends'], ['Comparable', 'extends']]);
});

test('java: the facts of the fixture', async () => {
  assert.deepEqual(await factsOf('A.java', text), expectedFacts('java.java'));
});

contractTests('java', {
  file: 'A.java', text, symbol: 'Store.put',
  commentEdit: ['Runnable r = () -> run();', 'Runnable r = () -> run(); // note'],
  stringSymbol: 'Store.text',
  stringEdits: [['line one\n', 'line one\n\n'], ['line one\n', 'line one \n'], ['line two', 'line 2']],
  bodyEdit: ['Runnable r = () -> run();', 'Runnable r = () -> stop();'],
  ambiguous: 'Store.get',
});

test('java: a method inside an enum constant body is not a definition or a member of the enum', async () => {
  // Invariant: an enum constant's body is opaque, like an anonymous class: nothing in it is a symbol.
  const src = 'enum Color {\n  RED { void paint() {} },\n  GREEN;\n  void own() {}\n}\n';
  assert.deepEqual(await qnames('A.java', src), ['Color', 'Color.own']);
  assert.deepEqual((await factsOf('A.java', src)).types[0].members.map((m) => m.name), ['own']);
});
