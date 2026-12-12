import assert from 'node:assert/strict';
import test from 'node:test';
import { contractTests, expectedFacts, factsOf, fixture, qnames, ranges, resolveOne } from './_languageHarness.js';

// Rust symbols (tests/fixtures/languages/rust.rs): an impl names the type it extends, `mod` qualifies, leading attributes are in the
// range, two trait impls' same-named methods are ambiguous, macros are neither definitions nor calls.
const text = fixture('rust.rs');

test('rust: every definition in document order; enum variants are not definitions, macro_rules is', async () => {
  assert.deepEqual(await qnames('a.rs', text), [
    'LIMIT', 'COUNTER', 'Id', 'twice', 'Store', 'Store.name', 'Store.count', 'Color', 'Bits', 'Bits.i', 'Bits.f', 'Repo', 'Repo.get', 'Repo.put',
    'Store.new', 'Store.get', 'Store.helper', 'Store.fmt', 'Store.fmt', 'Vec.get', 'tests', 'tests.check', 'free', 'free.inner',
  ]);
});

test('rust: leading attributes are inside the range (a comment between them too), the doc comment above is not', async () => {
  const r = await ranges('a.rs', text);
  assert.equal(r.Store, '13-19', '#[derive] on line 13 starts it; the /// on line 12 does not');
});

test('rust: impl Store and impl Display for Store both name their methods Store.*; two trait impls of one method name are ambiguous', async () => {
  assert.equal((await resolveOne('a.rs', text, 'Store.helper')).state, 'resolved');
  assert.equal((await resolveOne('a.rs', text, 'Store.fmt')).state, 'ambiguous');
});

test('rust: mod qualifies; a trait\'s bounds extend, an impl of a trait implements, a type only impl\'d here is not declared here', async () => {
  const f = await factsOf('a.rs', text);
  assert.ok(f.declarations.some((d) => d.symbol === 'tests.check'));
  assert.deepEqual(f.types.find((t) => t.symbol === 'Repo').supertypes.map((s) => [s.name, s.relation]), [['Clone', 'extends'], ['Display', 'extends']]);
  assert.deepEqual(f.types.find((t) => t.symbol === 'Store').supertypes.map((s) => [s.name, s.relation]), [['Display', 'implements'], ['Debug', 'implements']]);
  const vec = f.types.find((t) => t.symbol === 'Vec');
  assert.equal(vec.declared, false);
  assert.deepEqual(vec.supertypes.map((s) => s.name), ['Repo']);
});

test('rust: pub(crate) is internal, pub public, an inherent impl member private, a trait or trait-impl member public', async () => {
  const f = await factsOf('a.rs', text);
  const vis = (sym) => f.types.flatMap((t) => t.members).filter((m) => m.symbol === sym).map((m) => m.visibility);
  assert.deepEqual(vis('Store.get'), ['internal']);
  assert.deepEqual(vis('Store.new'), ['public']);
  assert.deepEqual(vis('Store.helper'), ['private']);
  assert.deepEqual(vis('Repo.get'), ['public']);
  assert.deepEqual(vis('Store.fmt'), ['public', 'public']);
});

test('rust: macro invocations are not calls', async () => {
  const f = await factsOf('a.rs', text);
  const get = f.types.find((t) => t.symbol === 'Store').members.find((m) => m.symbol === 'Store.get');
  assert.deepEqual(get.calls.map((c) => c.callee), ['helper', 'run', 'new', 'len']);
});

test('rust: the facts of the fixture', async () => {
  assert.deepEqual(await factsOf('a.rs', text), expectedFacts('rust.rs'));
});

contractTests('rust', {
  file: 'a.rs', text, symbol: 'Store.helper',
  commentEdit: ['fn helper(&self, x: u32) -> u32 { x }', 'fn helper(&self, x: u32) -> u32 { x /* note */ }'],
  stringSymbol: 'Store.get',
  stringEdits: [['line one\n', 'line one\n\n'], ['line one\n', 'line one \n'], ['line two', 'line 2']],
  bodyEdit: ['fn helper(&self, x: u32) -> u32 { x }', 'fn helper(&self, x: u32) -> u32 { x + 1 }'],
  ambiguous: 'Store.fmt',
});

test('rust: editing a doc comment inside an item does not change its hash, and adding one does not either', async () => {
  const before = (await resolveOne('a.rs', text, 'Store.get')).hash;
  const doc = text.replace('    pub(crate) fn get', '    /// docs\n    pub(crate) fn get');
  assert.equal((await resolveOne('a.rs', doc, 'Store.get')).hash, before, 'the doc line above is outside get');
  const inner = text.replace('        println!("{}", text);', '        /// not a real doc\n        println!("{}", text);');
  assert.equal((await resolveOne('a.rs', inner, 'Store.get')).hash, before, 'a doc comment inside a body is stripped with its line break');
});

test('rust: a trailing doc comment inside a body does not change the hash', async () => {
  // Invariant: a `///` line is a comment wherever it sits, including as the last line before the closing brace.
  const plain = 'fn f() {\n    let a = 1;\n}\n';
  const trailing = 'fn f() {\n    let a = 1;\n    /// trailing\n}\n';
  assert.equal((await resolveOne('a.rs', trailing, 'f')).hash, (await resolveOne('a.rs', plain, 'f')).hash);
  const strukt = (await resolveOne('a.rs', 'struct S {\n    a: u32,\n    /// last\n}\n', 'S')).hash;
  assert.equal(strukt, (await resolveOne('a.rs', 'struct S {\n    a: u32,\n}\n', 'S')).hash);
});
