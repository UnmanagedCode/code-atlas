import assert from 'node:assert/strict';
import test from 'node:test';
import { codeFacts } from '../src/anchors/facts.js';
import { maskText } from '../src/anchors/textDefinitions.js';
import { expectedFacts, factsOf, fixture, qnames, ranges, resolveAll, resolveOne } from './_languageHarness.js';

// The grammar-free fallback (src/anchors/textDefinitions.js): any code file without a grammar anchors by declaration keyword and
// reads its extent from braces or indentation; every result is approximate and hashed as `t1:`.
const kt = fixture('text.kt');
const swift = fixture('text.swift');
const scala = fixture('text.scala');
const dart = fixture('text.dart');

test('text: a brace-delimited extent (Kotlin class and function) spans its braces; a line extent is its own line', async () => {
  const r = await ranges('A.kt', kt);
  assert.equal(r.Store, '6-22', 'from the class line to its closing brace; the @Entity above is outside');
  assert.equal(r['Store.get'], '17-17', 'the expression-bodied overload is one line (the last of the two is kept by ranges)');
  assert.equal(r.Id, '31-31');
});

test('text: an Allman-style brace on the next line is the extent (Swift)', async () => {
  const r = await ranges('A.swift', swift);
  assert.equal(r.Point, '3-11');
  assert.equal(r['Point.dist'], '6-10');
});

test('text: an indentation extent (Scala body on the following lines) ends at the last deeper line, trailing blanks excluded', async () => {
  const r = await ranges('A.scala', scala);
  assert.equal(r['Store.greet'], '6-7');
  assert.equal(r['Store.count'], '8-9');
  assert.equal(r.Greeter, '1-3');
});

test('text: members nest as qualified names; an extension and a Kotlin receiver qualify what they hold', async () => {
  assert.deepEqual(await qnames('A.kt', kt), [
    'Store', 'Store.count', 'Store.label', 'Store.get', 'Store.get.inner', 'Store.get', 'Store.Factory', 'Store.Factory.create', 'String.shout', 'Color', 'Repo', 'Repo.save', 'Id', 'Registry',
  ]);
  assert.deepEqual(await qnames('A.swift', swift), ['Point', 'Point.x', 'Point.dist', 'Point.double', 'Shape', 'Shape.area']);
});

test('text: a local val or let is not a definition, a primary-constructor parameter is not either', async () => {
  const names = await qnames('A.kt', kt);
  assert.ok(!names.includes('Store.get.local') && !names.includes('Store.get.text'));
  assert.ok(!names.includes('Store.name'));
  assert.ok(!(await qnames('A.swift', swift)).includes('Point.dist.d'));
});

test('text: a brace inside a string or a comment does not break an extent', async () => {
  const src = 'fun a() {\n  val s = "}"\n  // }\n  /* } */\n  val c = \'}\'\n}\nfun b() {}\n';
  const r = await ranges('A.kt', src);
  assert.equal(r.a, '1-6');
  assert.equal(r.b, '7-7');
  assert.equal(maskText('x = "a}b" // c}\n'), 'x = "   "      \n', 'string content and whole comments are blanked, offsets and newlines kept');
});

test('text: a symbol resolves approximately, with a t1: hash; a body edit and a comment edit are both drift', async () => {
  const a = await resolveOne('A.kt', kt, 'Store.Factory');
  assert.equal(a.state, 'resolved');
  assert.equal(a.approximate, true);
  assert.match(a.hash, /^t1:[0-9a-f]{16}$/);
  assert.deepEqual([a.line, a.endLine], [19, 21]);
  const body = await resolveOne('A.kt', kt.replace('Store("x")', 'Store("y")'), 'Store.Factory');
  assert.notEqual(body.hash, a.hash);
  const comment = await resolveOne('A.kt', kt.replace('fun create() = Store("x")', 'fun create() = Store("x") // note'), 'Store.Factory');
  assert.notEqual(comment.hash, a.hash, 'a comment edit is drift here: a false alarm is safer than a hidden change');
});

test('text: a vanished symbol is missing and absent with a did-you-mean; a duplicate is ambiguous; both are approximate', async () => {
  const [gone, dup] = await resolveAll({ 'A.kt': kt }, 'A.kt', ['Store.gett', 'Store.get']);
  assert.equal(gone.state, 'missing');
  assert.equal(gone.absent, true);
  assert.equal(gone.approximate, true);
  assert.match(gone.reason, /^no declaration named Store\.gett found by text match; did you mean Store\.get\?$/);
  assert.equal(dup.state, 'ambiguous');
  assert.equal(dup.approximate, true);
});

test('text: a file with no extension and the other keyword languages use the fallback; prose and data stay unsupported', async () => {
  assert.deepEqual(await qnames('A.dart', dart), ['Store'], 'Dart methods have no declaration keyword: only the class is found');
  assert.equal((await resolveOne('Tool', 'fun run() { }\n', 'run')).approximate, true);
  for (const file of ['notes.md', 'data.json', 'page.html', 'config.yaml']) {
    const r = await resolveOne(file, 'fun x() {}\n', 'x');
    assert.equal(r.state, 'unsupported', file);
    assert.equal(r.approximate, undefined);
  }
  assert.deepEqual(await codeFacts('fun x() {}\n', 'notes.md'), { unsupported: 'no grammar for this file type, so no symbols' });
});

test('text: degraded facts: types and members from the scan, explicit visibility only, header signatures, everything else unknown', async () => {
  const f = await factsOf('A.kt', kt);
  assert.deepEqual(f, expectedFacts('text.kt'));
  assert.equal(f.language, 'text');
  assert.equal(f.approximate, true);
  assert.equal(f.imports, null);
  const store = f.types.find((t) => t.symbol === 'Store');
  assert.equal(store.supertypes, null);
  assert.equal(store.namespace, null);
  assert.equal(store.members.find((m) => m.name === 'count').visibility, 'private');
  assert.equal(store.members.find((m) => m.name === 'label').visibility, null);
  assert.ok(store.members.every((m) => m.calls === null));
  const ext = (await factsOf('A.swift', swift)).types.find((t) => t.symbol === 'Point');
  assert.equal(ext.declared, true);
  const onlyExtension = await factsOf('A.swift', 'extension Array {\n  func second() -> Int { 1 }\n}\n');
  assert.deepEqual([onlyExtension.types[0].symbol, onlyExtension.types[0].declared, onlyExtension.types[0].members.map((m) => m.symbol)], ['Array', false, ['Array.second']]);
});

test('text: a keyword is a name when a declaration follows it, and a modifier only when another name follows it (`fun record(x)` declares record; `enum class X` declares X)', async () => {
  // Invariant: the keyword-as-name guard must not drop declarations whose name happens to be a keyword.
  assert.deepEqual(await qnames('A.kt', 'fun record(x: Int) {}\nfun interface Handler { fun run() }\n'), ['record', 'Handler', 'Handler.run']);
  assert.deepEqual(await qnames('A.swift', 'func protocol() {}\nfunc enum() {}\n'), ['protocol', 'enum']);
  assert.deepEqual(await qnames('A.swift', 'extension record {\n  func x() {}\n}\n'), ['record.x'], 'a member stays under an extension whose type is named like a keyword');
});

test('text: `enum class X` is an enum and a bare `enum Mode` stays an enum', async () => {
  // Invariant: the kind of a declaration is that of its declaring keyword, with `enum` winning over a following `class`.
  const kinds = async (file, src) => Object.fromEntries((await factsOf(file, src)).types.map((t) => [t.symbol, t.kind]));
  assert.deepEqual(await kinds('A.kt', 'enum class Color { RED }\nclass Plain\n'), { Color: 'enum', Plain: 'class' });
  assert.deepEqual(await kinds('A.swift', 'enum Mode { case a }\n'), { Mode: 'enum' });
});

test('text: an Allman brace may follow blank and comment-only lines and still opens the extent', async () => {
  // Invariant: the extent's first line with code decides Allman style; blank and comment-only lines before it are skipped.
  const blank = await ranges('A.swift', 'class A\n\n{\n  func f() {}\n}\n');
  assert.deepEqual([blank.A, blank['A.f']], ['1-5', '4-4']);
  const commented = await ranges('A.swift', 'class A\n// about the body\n\n{\n  func f() {}\n}\n');
  assert.deepEqual([commented.A, commented['A.f']], ['1-6', '5-5']);
});
