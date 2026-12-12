import assert from 'node:assert/strict';
import test from 'node:test';
import { contractTests, expectedFacts, factsOf, fixture, qnames, ranges } from './_languageHarness.js';

// PHP symbols (tests/fixtures/languages/php.php): namespaces never qualify in either form, a property is named without its `$`,
// trait `use` is a mixin, a heredoc is a string.
const text = fixture('php.php');

test('php: every definition in document order; enum cases and promoted constructor properties are not definitions', async () => {
  assert.deepEqual(await qnames('a.php', text), [
    'Loggable', 'Loggable.log', 'Repo', 'Repo.save', 'Repo.MAX', 'Store', 'Store.LIMIT', 'Store.OTHER', 'Store.count', 'Store.a', 'Store.b',
    'Store.name', 'Store.__construct', 'Store.get', 'Store.hidden', 'Store.text', 'Color', 'Color.label', 'free',
  ]);
});

test('php: ranges; a heredoc method spans its lines', async () => {
  const r = await ranges('a.php', text);
  assert.equal(r.Store, '14-42');
  assert.equal(r['Store.text'], '35-41');
});

test('php: `namespace X;` and the block form give the same qualified names and the same facts namespace', async () => {
  const statement = '<?php\nnamespace Acme\\Billing;\nclass Store { public function run() {} }\n';
  const block = '<?php\nnamespace Acme\\Billing {\n  class Store { public function run() {} }\n}\n';
  for (const src of [statement, block]) {
    assert.deepEqual(await qnames('a.php', src), ['Store', 'Store.run']);
    assert.equal((await factsOf('a.php', src)).types[0].namespace, 'Acme.Billing');
  }
});

test('php: supertypes: extends, implements, and a trait `use` is mixes-in; the leading backslash is dropped from the name', async () => {
  const f = await factsOf('a.php', text);
  assert.deepEqual(f.types.find((t) => t.symbol === 'Store').supertypes.map((s) => [s.name, s.relation, s.text]), [
    ['Base', 'extends', 'Base'], ['Repo', 'implements', 'Repo'], ['JsonSerializable', 'implements', '\\JsonSerializable'], ['Loggable', 'mixes-in', 'Loggable'],
  ]);
});

test('php: the facts of the fixture', async () => {
  assert.deepEqual(await factsOf('a.php', text), expectedFacts('php.php'));
});

// PHP has no overloads; a same-name pair is a method declared twice.
const dup = text.replace('    private function hidden() {}', '    private function hidden() {}\n    private function hidden($x) {}');
contractTests('php', {
  file: 'a.php', text: dup, symbol: 'Store.get',
  commentEdit: ['$s = new Helper();', '$s = new Helper(); // note'],
  stringSymbol: 'Store.text',
  stringEdits: [['line one\n', 'line one\n\n'], ['line one\n', 'line one \n'], ['line two', 'line 2']],
  bodyEdit: ['Util::run($id);', 'Util::run($id + 1);'],
  ambiguous: 'Store.hidden',
});

test('php: a nullsafe call is a call with its receiver; a nowdoc body holds no definitions', async () => {
  // Invariant: `$a?->m()` reads as a call on `$a`; a nowdoc is string text, so a declaration inside it is not a symbol.
  const src = '<?php\nclass A {\n  function run($o) {\n    $o?->touch();\n    return <<<\'RAW\'\nfunction fake() {}\nRAW;\n  }\n}\n';
  assert.deepEqual(await qnames('a.php', src), ['A', 'A.run']);
  const run = (await factsOf('a.php', src)).types[0].members[0];
  assert.deepEqual(run.calls.map((c) => [c.callee, c.receiver]), [['touch', '$o']]);
});
