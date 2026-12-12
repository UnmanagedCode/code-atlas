import assert from 'node:assert/strict';
import test from 'node:test';
import { contractTests, expectedFacts, factsOf, fixture, qnames, ranges, resolveOne } from './_languageHarness.js';

// Ruby symbols (tests/fixtures/languages/ruby.rb): `::` splits, `valid?`, `save!` and `name=` are names, visibility from sections and
// `private :x`, `include` is a mixin, a bare identifier is not a call.
const text = fixture('ruby.rb');

test('ruby: every definition in document order; attr_* macros are not definitions, class << self is transparent', async () => {
  assert.deepEqual(await qnames('a.rb', text), [
    'LIMIT', 'Acme', 'Acme.Billing', 'Acme.Billing.Store', 'Acme.Billing.Store.MAX', 'Acme.Billing.Store.initialize', 'Acme.Billing.Store.valid?',
    'Acme.Billing.Store.save!', 'Acme.Billing.Store.name=', 'Acme.Billing.Store.build', 'Acme.Billing.Store.text', 'Acme.Billing.Store.create',
    'Acme.Billing.Store.prot', 'Acme.Billing.Store.secret', 'Acme.Billing.Store.open', 'Acme.Billing.Store.late', 'Acme.Billing.Other',
    'Acme.Billing.Other.run', 'free',
  ]);
});

test('ruby: `class Acme::Billing::Other` splits into segments; valid?, save! and name= resolve', async () => {
  for (const s of ['Acme.Billing.Other', 'Acme.Billing.Store.valid?', 'Acme.Billing.Store.save!', 'Acme.Billing.Store.name=']) {
    assert.equal((await resolveOne('a.rb', text, s)).state, 'resolved', s);
  }
  const r = await ranges('a.rb', text);
  assert.equal(r['Acme.Billing.Store.text'], '39-44');
});

test('ruby: private and protected sections, `private :x` and public again apply to what follows or is named', async () => {
  const f = await factsOf('a.rb', text);
  const vis = Object.fromEntries(f.types.find((t) => t.symbol === 'Acme.Billing.Store').members.map((m) => [m.name, m.visibility]));
  assert.deepEqual([vis['valid?'], vis.prot, vis.secret, vis.open, vis.late], ['public', 'protected', 'private', 'public', 'private']);
});

test('ruby: include, extend and prepend are mixes-in; the superclass extends', async () => {
  const f = await factsOf('a.rb', text);
  assert.deepEqual(f.types.find((t) => t.symbol === 'Acme.Billing.Store').supertypes.map((s) => [s.name, s.relation]), [['Base', 'extends'], ['Comparable', 'mixes-in'], ['Forwardable', 'mixes-in']]);
});

test('ruby: a bare identifier is not a call, a bare call with arguments is, `X.new` is a construction', async () => {
  const f = await factsOf('a.rb', text);
  const members = f.types.find((t) => t.symbol === 'Acme.Billing.Store').members;
  assert.deepEqual(members.find((m) => m.name === 'initialize').calls.map((c) => c.callee), ['run'], '`setup` alone could be a local');
  assert.deepEqual(members.find((m) => m.name === 'save!').calls.map((c) => [c.callee, c.receiver]), [['puts', null], ['run', 'Util'], ['each', '@items'], ['touch', 'i']]);
  const ctor = await factsOf('a.rb', 'def f\n  Thing.new(1)\nend\n');
  assert.deepEqual(ctor.declarations[0].calls.map((c) => [c.callee, c.kind]), [['Thing', 'new']]);
});

test('ruby: the facts of the fixture', async () => {
  assert.deepEqual(await factsOf('a.rb', text), expectedFacts('ruby.rb'));
});

// Ruby method names do not overload, but a method reopened later is a second definition.
const dup = text.replace('      def late; end\n', '      def late; end\n      def late(x); end\n');
contractTests('ruby', {
  file: 'a.rb', text: dup, symbol: 'Acme.Billing.Store.save!',
  commentEdit: ['puts "x  y"', 'puts "x  y" # note'],
  stringSymbol: 'Acme.Billing.Store.text',
  stringEdits: [['line one\n', 'line one\n\n'], ['line one\n', 'line one \n'], ['line two', 'line 2']],
  bodyEdit: ['Util.run(@name)', 'Util.run(@other)'],
  ambiguous: 'Acme.Billing.Store.late',
});

test('ruby: a top-level `private` section and `private :name` apply at the top level; `prepend` is a mixes-in', async () => {
  // Invariant: visibility is read where the definition lives, including the program's top level.
  const f = await factsOf('a.rb', 'def shown; end\nprivate\ndef hidden; end\npublic\ndef again; end\ndef named; end\nprivate :named\n');
  assert.deepEqual(Object.fromEntries(f.declarations.map((d) => [d.name, d.visibility])), { shown: 'public', hidden: 'private', again: 'public', named: 'private' });
  const g = await factsOf('a.rb', 'class A\n  prepend Loud\n  include Quiet\nend\n');
  assert.deepEqual(g.types[0].supertypes.map((s) => [s.name, s.relation]), [['Loud', 'mixes-in'], ['Quiet', 'mixes-in']]);
});
