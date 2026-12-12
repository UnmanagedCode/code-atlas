import assert from 'node:assert/strict';
import test from 'node:test';
import { contractTests, expectedFacts, factsOf, fixture, qnames, ranges } from './_languageHarness.js';

// C# symbols (tests/fixtures/languages/csharp.cs): namespaces never qualify, overloads are ambiguous, the facts API reads
// the namespace, supertypes, visibility and calls.
const text = fixture('csharp.cs');
const scoped = fixture('csharp-filescoped.cs');

test('csharp: every definition, in document order; destructor, operator, indexer and enum members are not definitions', async () => {
  assert.deepEqual(await qnames('A.cs', text), [
    'Store', 'Store.a', 'Store.b', 'Store.Limit', 'Store.Name', 'Store.Changed', 'Store.Tag', 'Store.Store', 'Store.Get', 'Store.Get.Helper',
    'Store.Get', 'Store.Put', 'Store.Text', 'Store.Callback', 'Store.Pair', 'Store.Pt', 'Store.Inner', 'Store.Inner.Go',
    'IStore', 'IStore.Put', 'IStore.Count', 'Point', 'Point.X', 'Color',
  ]);
});

test('csharp: line ranges (the class starts at its declaration, a verbatim string spans lines)', async () => {
  const r = await ranges('A.cs', text);
  assert.equal(r.Store, '8-45');
  assert.equal(r['Store.Put'], '28-33');
  assert.equal(r['Store.Text'], '37-38');
  assert.equal(r['Store.a'], '10-10');
  assert.equal(r['Store.b'], '10-10', '`int a, b;` is two fields sharing the declaration');
});

test('csharp: a block namespace and a file-scoped one give the same qualified names, with the namespace in the facts', async () => {
  const block = 'namespace Acme.Billing\n{\n    public class Store\n    {\n        public void Run() { }\n    }\n}\n';
  assert.deepEqual(await qnames('A.cs', block), ['Store', 'Store.Run']);
  assert.deepEqual(await qnames('A.cs', scoped), ['Store', 'Store.Run']);
  for (const src of [block, scoped]) assert.equal((await factsOf('A.cs', src)).types[0].namespace, 'Acme.Billing');
});

test('csharp: same-named types in two namespaces of one file are ambiguous (namespaces never qualify)', async () => {
  const two = 'namespace A { class Thing { } }\nnamespace B { class Thing { } }\n';
  assert.deepEqual(await qnames('A.cs', two), ['Thing', 'Thing']);
  const f = await factsOf('A.cs', two);
  assert.deepEqual(f.types.map((t) => [t.symbol, t.namespace]), [['Thing', 'A']]);
});

test('csharp: base_list relations: first entry unknown, later ones interfaces; an interface extends, a struct implements', async () => {
  const f = await factsOf('A.cs', text);
  const rel = (sym) => f.types.find((t) => t.symbol === sym).supertypes.map((s) => [s.name, s.relation]);
  assert.deepEqual(rel('Store'), [['BaseStore', null], ['IStore', 'implements'], ['IDisposable', 'implements']]);
  assert.deepEqual(rel('IStore'), [['IDisposable', 'extends']]);
  assert.deepEqual(rel('Point'), [['IEquatable', 'implements']]);
});

test('csharp: the facts of the fixture (kinds, namespace, supertypes, visibility, signatures, overloads, calls, imports)', async () => {
  assert.deepEqual(await factsOf('A.cs', text), expectedFacts('csharp.cs'));
  assert.deepEqual(await factsOf('A.cs', scoped), expectedFacts('csharp-filescoped.cs'));
});

contractTests('csharp', {
  file: 'A.cs', text, symbol: 'Store.Put',
  commentEdit: ['var s = new List<int>();', 'var s = new List<int>(); // note'],
  stringSymbol: 'Store.Text',
  stringEdits: [['line one\n', 'line one\n\n'], ['line one\n', 'line one \n'], ['line two', 'line 2']],
  bodyEdit: ['this.items?.Add(1);', 'this.items?.Add(2);'],
  ambiguous: 'Store.Get',
});

test('csharp: an import keeps the generic arguments of an alias or static using; a record base list has the base first', async () => {
  // Invariant: `<…>` is stripped from an import source only when it delimits the whole source, never a generic's arguments.
  const f = await factsOf('a.cs', 'using Alias = System.Collections.Generic.List<int>;\nusing static Some.Generic<int>;\nusing System.Linq;\npublic record Pair(int X) : Base, IThing;\n');
  assert.deepEqual(f.imports.map((i) => i.source), ['System.Collections.Generic.List<int>', 'Some.Generic<int>', 'System.Linq']);
  assert.deepEqual(f.types.find((t) => t.symbol === 'Pair').supertypes.map((s) => [s.name, s.relation]), [['Base', null], ['IThing', 'implements']]);
});
