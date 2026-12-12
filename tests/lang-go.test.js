import assert from 'node:assert/strict';
import test from 'node:test';
import { contractTests, expectedFacts, factsOf, fixture, qnames, ranges } from './_languageHarness.js';

// Go symbols (tests/fixtures/languages/go.go): a method is named from its receiver, embedding is a supertype, visibility is
// capitalisation, function-local declarations are not definitions.
const text = fixture('go.go');

test('go: every definition in document order; function-local var, const and the short declaration are not definitions', async () => {
  assert.deepEqual(await qnames('a.go', text), [
    'Limit', 'A', 'b', 'Global', 'other', 'counter', 'Store', 'Store.Name', 'Store.Other', 'Store.count', 'Repo', 'Repo.Get', 'Repo.Put',
    'Alias', 'ID', 'Stack', 'Stack.items', 'Store.Get', 'Store.put', 'Stack.Push', 'Orphan.Run', 'New', 'New2',
  ]);
});

test('go: ranges; a multi-name field declaration is one body shared by its names', async () => {
  const r = await ranges('a.go', text);
  assert.equal(r.Store, '19-24');
  assert.equal(r['Store.Get'], '36-42');
  assert.equal(r['Store.Name'], '20-20');
  assert.equal(r['Store.Other'], '20-20');
});

test('go: a method whose struct is not in the file gives a type that is not declared here', async () => {
  const f = await factsOf('a.go', text);
  const orphan = f.types.find((t) => t.symbol === 'Orphan');
  assert.deepEqual([orphan.declared, orphan.kind, orphan.line], [false, null, null]);
  assert.deepEqual(orphan.members.map((m) => m.symbol), ['Orphan.Run']);
  assert.deepEqual(f.types.find((t) => t.symbol === 'Stack').members.map((m) => m.symbol), ['Stack.items', 'Stack.Push'], 'a generic receiver names its type without the parameters');
});

test('go: embedded fields and interfaces are embeds; visibility follows capitalisation; the package is the namespace', async () => {
  const f = await factsOf('a.go', text);
  assert.deepEqual(f.types.find((t) => t.symbol === 'Store').supertypes.map((s) => [s.name, s.relation]), [['Base', 'embeds'], ['Logger', 'embeds']]);
  assert.deepEqual(f.types.find((t) => t.symbol === 'Repo').supertypes.map((s) => [s.name, s.relation]), [['io.Closer', 'embeds']]);
  const members = f.types.find((t) => t.symbol === 'Store').members;
  assert.deepEqual(members.map((m) => [m.name, m.visibility]), [['Name', 'public'], ['Other', 'public'], ['count', 'package'], ['Get', 'public'], ['put', 'package']]);
  assert.ok(f.types.every((t) => t.namespace === 'billing'));
});

test('go: the facts of the fixture', async () => {
  assert.deepEqual(await factsOf('a.go', text), expectedFacts('go.go'));
});

// Go has no overloads; the same-name pair is a method declared twice (a compile error, but a fair ambiguity).
const dup = `${text}\nfunc (s *Stack[T]) Push(x, y T) {}\n`;
contractTests('go', {
  file: 'a.go', text: dup, symbol: 'Store.Get',
  commentEdit: ['return s.helper(id)', 'return s.helper(id) // note'],
  stringSymbol: 'Store.put',
  stringEdits: [['line one\n', 'line one\n\n'], ['line one\n', 'line one \n'], ['line two', 'line 2']],
  bodyEdit: ['return s.helper(id)', 'return s.other(id)'],
  ambiguous: 'Stack.Push',
});
