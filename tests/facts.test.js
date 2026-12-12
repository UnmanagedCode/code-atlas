import assert from 'node:assert/strict';
import test from 'node:test';
import { codeFacts } from '../src/anchors/facts.js';
import { CALL_RECEIVER_MAX_CHARS, SIGNATURE_MAX_CHARS } from '../src/limits.js';
import { SOURCES } from './_fixtures.js';
import { resolveOne } from './_languageHarness.js';

// The code-facts API (src/anchors/facts.js) for the languages that predate it, and its limits.

const TS = `import { Base } from './base';
export abstract class Store<T> extends Base<T> implements Repo, Closeable<T> {
  private x: number = 1;
  protected y = 2;
  #p = 3;
  z = 4;
  constructor(public a: string) { super(); }
  run(): void { this.helper(1); foo(); new Thing(); a.b.c(); }
}
export interface Repo extends A, B { m(): void }
export const k = <T,>(a: T) => g(a);
`;

const PY = `import os
from a.b import c

class Service(Base, mod.Mixin, metaclass=Meta):
    LIMIT = 10
    _hidden = 1

    def __init__(self):
        self.x = 1

    def run(self):
        helper(1)
        self.other.go(2)

    def _private(self): pass
    def __dunder__(self): pass

def top():
    def inner(): pass
`;

test('TypeScript: extends and implements, accessibility, JS-private names, constructor, calls with receivers, imports', async () => {
  const f = await codeFacts(TS, 'a.ts');
  assert.equal(f.language, 'js');
  assert.equal(f.approximate, false);
  const store = f.types.find((t) => t.symbol === 'Store');
  assert.deepEqual(store.supertypes.map((s) => [s.name, s.relation, s.text]), [['Base', 'extends', 'Base'], ['Repo', 'implements', 'Repo'], ['Closeable', 'implements', 'Closeable<T>']]);
  assert.deepEqual(store.members.map((m) => [m.name, m.kind, m.visibility]), [
    ['x', 'field', 'private'], ['y', 'field', 'protected'], ['#p', 'field', 'private'], ['z', 'field', 'public'], ['constructor', 'constructor', 'public'], ['run', 'method', 'public'],
  ]);
  assert.deepEqual(store.members.find((m) => m.name === 'run').calls, [
    { callee: 'helper', receiver: 'this', kind: 'call', line: 8 }, { callee: 'foo', receiver: null, kind: 'call', line: 8 },
    { callee: 'Thing', receiver: null, kind: 'new', line: 8 }, { callee: 'c', receiver: 'a.b', kind: 'call', line: 8 },
  ]);
  assert.equal(store.members.find((m) => m.name === 'run').signature, 'run(): void');
  assert.deepEqual(f.types.find((t) => t.symbol === 'Repo').supertypes.map((s) => [s.name, s.relation]), [['A', 'extends'], ['B', 'extends']]);
  assert.deepEqual(f.imports, [{ source: './base', line: 1 }]);
  assert.deepEqual(f.declarations.map((d) => [d.symbol, d.kind]), [['k', 'function']]);
  assert.equal(f.types[0].namespace, null, 'JavaScript has no namespace concept');
});

test('JavaScript: an object literal method is a declaration with its full symbol, a class field is a member', async () => {
  const f = await codeFacts(SOURCES['src/api.js'], 'src/api.js');
  assert.deepEqual(f.types.map((t) => [t.symbol, t.members.map((m) => m.name)]), [['Store', ['get', 'put']]]);
  assert.deepEqual(f.declarations.map((d) => d.symbol), ['listItems', 'api', 'api.list']);
  assert.equal(f.declarations.find((d) => d.symbol === 'api.list').kind, 'method');
});

test('Python: bases have no relation, __init__ is the constructor, the PEP 8 underscore rule gives visibility, imports and calls are read', async () => {
  const f = await codeFacts(PY, 'a.py');
  assert.equal(f.language, 'python');
  const svc = f.types[0];
  assert.deepEqual(svc.supertypes.map((s) => [s.name, s.relation]), [['Base', null], ['mod.Mixin', null]]);
  assert.deepEqual(svc.members.map((m) => [m.name, m.kind, m.visibility]), [
    ['LIMIT', 'variable', 'public'], ['_hidden', 'variable', 'private'], ['__init__', 'constructor', 'public'], ['run', 'method', 'public'], ['_private', 'method', 'private'], ['__dunder__', 'method', 'public'],
  ]);
  assert.deepEqual(svc.members.find((m) => m.name === 'run').calls.map((c) => [c.callee, c.receiver]), [['helper', null], ['go', 'self.other']]);
  assert.deepEqual(f.imports, [{ source: 'os', line: 1 }, { source: 'a.b', line: 2 }]);
  assert.deepEqual(f.declarations.map((d) => d.symbol), ['top', 'top.inner']);
});

test('a file with no symbols, and a parse past its budget, are unsupported with the reason resolve gives', async () => {
  assert.deepEqual(await codeFacts('# x\n', 'README.md'), { unsupported: 'no grammar for this file type, so no symbols' });
  let t = 0;
  const slow = await codeFacts(`const a = [${'1,'.repeat(200000)}];\n`, 'slow.js', { budgetMs: 10, now: () => (t += 1000) });
  assert.deepEqual(slow, { unsupported: 'parsing took longer than PARSE_BUDGET_MS' });
});

test('a signature is cut at SIGNATURE_MAX_CHARS with an ellipsis, comments inside it dropped, whitespace collapsed', async () => {
  const params = Array.from({ length: 60 }, (_, i) => `arg${i}: number`).join(', ');
  const f = await codeFacts(`function long(${params}) {}\nfunction short(a /* the a */,\n   b) {}\n`, 'a.ts');
  const [long, short] = f.declarations;
  assert.equal(long.signature.length, SIGNATURE_MAX_CHARS);
  assert.ok(long.signature.endsWith('…'));
  assert.ok(long.signature.startsWith('function long(arg0: number, arg1: number'));
  assert.equal(short.signature, 'function short(a , b)');
});

test('a call receiver is cut at CALL_RECEIVER_MAX_CHARS with an ellipsis; a call outside every definition is not reported', async () => {
  const chain = Array.from({ length: 40 }, (_, i) => `part${i}`).join('.');
  const f = await codeFacts(`topLevel();\nfunction f() { ${chain}.go(); }\n`, 'a.js');
  const calls = f.declarations[0].calls;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].receiver.length, CALL_RECEIVER_MAX_CHARS);
  assert.ok(calls[0].receiver.endsWith('…'));
  assert.ok(!f.declarations.some((d) => d.calls.some((c) => c.callee === 'topLevel')));
});

test('ts facts: interface members and class overload signatures are members with their own signature and range, and no anchor target', async () => {
  // Invariant: the facts list members the definitions rule does not (interface members, overload signatures); anchors and their
  // hashes stay as they were (tests/hash-stability.test.js).
  const src = 'interface I {\n  a: number;\n  m(x: number): void;\n  n?(): string;\n}\nclass C {\n  f(x: number): void;\n  f(x: string): void;\n  f(x: any) {}\n}\n';
  const f = await codeFacts(src, 'a.ts');
  const members = (sym) => f.types.find((t) => t.symbol === sym).members.map((m) => [m.name, m.kind, m.signature, m.line, m.endLine]);
  assert.deepEqual(members('I'), [['a', 'property', 'a: number', 2, 2], ['m', 'method', 'm(x: number): void', 3, 3], ['n', 'method', 'n?(): string', 4, 4]]);
  assert.deepEqual(members('C'), [['f', 'method', 'f(x: number): void', 7, 7], ['f', 'method', 'f(x: string): void', 8, 8], ['f', 'method', 'f(x: any)', 9, 9]]);
  const commas = await codeFacts('interface K { a: string, b: number }', 'a.ts');
  assert.deepEqual(commas.types[0].members.map((m) => [m.name, m.signature]), [['a', 'a: string'], ['b', 'b: number']], 'comma-separated interface members are each listed with their own signature');
  assert.equal((await resolveOne('a.ts', src, 'I.m')).state, 'missing', 'an interface member is not an anchor target');
});

test('ts facts: signatures inside a nested object type and computed or string-literal names are not members', async () => {
  // Invariant: only signatures directly in the owner's own body are its members, and only those with an identifier name.
  const names = async (src) => (await codeFacts(src, 'a.ts')).types.flatMap((t) => t.members.map((m) => `${t.symbol}.${m.name}`));
  assert.deepEqual(await names('interface I { a: { b: string; c(): void }; d: string }'), ['I.a', 'I.d']);
  assert.deepEqual(await names('class C { f(o: { m(): void }): void {} }'), ['C.f']);
  assert.deepEqual(await names('interface Props { user: { name: string } }'), ['Props.user']);
  assert.deepEqual(await names('interface J { [Symbol.iterator](): void; "a-b": string; ok: number }'), ['J.ok']);
});
