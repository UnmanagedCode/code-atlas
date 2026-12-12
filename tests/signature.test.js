import assert from 'node:assert/strict';
import test from 'node:test';
import { codeFacts } from '../src/anchors/facts.js';
import { draftSignature, normalizeSignature, signatureMatches, compareSignature, signatureTokens } from '../src/model/signature.js';

// Invariants pinned here (docs/class-views.md → Signatures): formatting never differs; strings are kept verbatim; a view may omit
// what precedes the member name but never what follows it; a missing name never matches; a signature cut at the facts cap
// matches up to the shorter side; a draft signature always matches the code it came from, in every language family.

test('whitespace, line breaks, spacing around punctuation and trailing commas never differ', () => {
  assert.ok(signatureMatches('get(id: string): Item', 'get( id : string ) : Item', 'get'));
  assert.ok(signatureMatches('f(a,\n  b,\n)', 'f(a, b)', 'f'));
  assert.ok(signatureMatches('f(a, b)', 'f(a,b,)', 'f'));
  assert.ok(signatureMatches('f(x: Array<A,>)', 'f(x: Array<A>)', 'f'));
  assert.deepEqual(signatureTokens('f(a) {'), signatureTokens('f(a)'));
  assert.deepEqual(signatureTokens('f(a) =>'), signatureTokens('f(a)'));
  assert.equal(normalizeSignature('a  (b)'), normalizeSignature('a(b)'));
});

test('quoted strings are one token, kept verbatim', () => {
  assert.deepEqual(signatureTokens('f(a = "x  y")'), ['f', '(', 'a', '=', '"x  y"', ')']);
  assert.ok(!signatureMatches('f(a = "x y")', 'f(a = "x  y")', 'f'));
  assert.deepEqual(signatureTokens("g(`a\\`b`, 'c')"), ['g', '(', '`a\\`b`', ',', "'c'", ')']);
});

test('a sigil-prefixed name in the declaration is the member name', () => {
  assert.ok(signatureMatches('int $count = 0', 'public int $count = 0', 'count'));
  assert.ok(!signatureMatches('int $other = 0', 'public int $count = 0', 'count'));
});

test('prefix omission matches, tail omission differs, a missing name differs', () => {
  assert.ok(signatureMatches('get(id: string): Item', 'public async get(id: string): Item', 'get'));
  assert.ok(signatureMatches('int get(int a)', 'public static int get(int a)', 'get'));
  assert.ok(!signatureMatches('get(id: string)', 'get(id: string): Item', 'get'));
  assert.ok(!signatureMatches('get(id: number): Item', 'get(id: string): Item', 'get'));
  assert.ok(!signatureMatches('private get(id)', 'get(id)', 'get'), 'the view may not add a prefix the code lacks');
  assert.ok(!signatureMatches('(id: string): Item', 'get(id: string): Item', 'get'));
  assert.ok(!signatureMatches('get(id)', 'put(id)', 'get'));
});

test('a signature cut at the facts cap matches up to the shorter side, on either side', () => {
  assert.ok(signatureMatches('f(alpha: string, beta: number)', 'f(alpha: string, be…', 'f'));
  assert.ok(signatureMatches('f(alpha: string, be…', 'f(alpha: string, beta: number)', 'f'));
  assert.ok(!signatureMatches('f(alpha: string, gamma: number)', 'f(alpha: string, be…', 'f'));
  assert.ok(!signatureMatches('f(alpha: number)', 'f(alpha: string, be…', 'f'));
});

test('draftSignature strips only a leading run of keywords and a pub/func group', () => {
  assert.equal(draftSignature('public static final int get(int a)'), 'int get(int a)');
  assert.equal(draftSignature('pub(crate) fn get(&self) -> u8'), 'get(&self) -> u8');
  assert.equal(draftSignature('func (s *Store) Get(id string) Item'), 'Get(id string) Item');
  assert.equal(draftSignature('export default async function run()'), 'run()');
  assert.equal(draftSignature('default(x)'), 'default(x)');
  assert.equal(draftSignature('def get(self, id)', 'get'), 'get(self, id)');
  assert.equal(draftSignature('get(a) { static }'), 'get(a) { static }');
});

const SAMPLES = {
  'a.ts': 'export class A {\n  public static async make(x: number): Promise<A> { return new A(); }\n  private readonly count: number = 0;\n  constructor(private a: string) {}\n  get(id: string): string { return id; }\n}\nexport interface I { run(a: number): void; }\n',
  'A.java': 'public class A {\n  public static final int MAX = 3;\n  protected synchronized List<String> names(int a) { return null; }\n  public A() {}\n}\n',
  'a.go': 'package a\ntype A struct{ N int }\nfunc (a *A) Get(id string) string { return id }\nfunc New() *A { return nil }\n',
  'a.rs': 'pub struct A { pub n: u8 }\nimpl A {\n  pub(crate) fn get(&self, id: u8) -> u8 { id }\n  pub fn new() -> A { A { n: 0 } }\n}\n',
  'a.php': '<?php\nclass A {\n  public int $count = 0;\n  private $a, $b;\n  public function get($x) { return $x; }\n}\n',
  'a.py': 'class A:\n    def get(self, id: str) -> str:\n        return id\n    async def run(self):\n        pass\n',
  'A.cs': 'public class A {\n  public static int Max = 3;\n  private async Task<int> Run(int a) { return 0; }\n  public string Name { get; set; }\n}\n',
};

test('a draft signature always matches the code signature it came from, across the grammar families', async () => {
  let checked = 0;
  for (const [file, text] of Object.entries(SAMPLES)) {
    const facts = await codeFacts(text, file);
    assert.ok(!facts.unsupported, file);
    for (const t of facts.types) {
      for (const m of t.members) {
        if (!m.signature) continue;
        checked++;
        assert.ok(signatureMatches(draftSignature(m.signature, m.name), m.signature, m.name), `${file} ${m.symbol}: ${m.signature}`);
      }
    }
  }
  assert.ok(checked >= 12, `only ${checked} signatures sampled`);
});

// Invariant: when the facts cut a code signature before the member name, only what precedes the name can be compared. A view whose
// text before the name contradicts the known start differs; a compatible one matches (`prefix`, not `match`: the rest is unknown); a
// view that says nothing before the name cannot be decided (`unknown`, never a match). The draft omits a signature without the name.
test('a code signature cut before the name is compared on the known start only', () => {
  const known = `public static final java.util.Map<${'String, '.repeat(40)}`;
  const cut = `${known}…`;
  assert.equal(compareSignature('void get(int a)', cut, 'get'), 'differs', 'a contradicting return type');
  assert.ok(!signatureMatches('void get(int a)', cut, 'get'));
  assert.equal(compareSignature(`java.util.Map<${'String, '.repeat(40)}String> get(id: string)`, cut, 'get'), 'prefix', 'the known start is the start of the view\'s');
  assert.ok(signatureMatches(`java.util.Map<${'String, '.repeat(40)}String> get(id: string)`, cut, 'get'));
  assert.equal(compareSignature(`java.util.List<String> get(id: string)`, cut, 'get'), 'differs', 'a longer view that does not begin with the known start');
  assert.equal(compareSignature('java.util.List<X> get()', 'java.util.Lis…', 'get'), 'prefix', 'the cut falls inside a word of the known start');
  assert.equal(compareSignature('java.util.Map<X> get()', 'java.util.Lis…', 'get'), 'differs');
  assert.equal(compareSignature('get(id: string)', cut, 'get'), 'unknown', 'nothing before the name to compare');
  assert.ok(!signatureMatches('get(id: string)', cut, 'get'));
  assert.equal(compareSignature('get(id: string)', 'put(id: string)', 'get'), 'differs', 'an uncut code signature without the name still differs');
  assert.equal(draftSignature(cut, 'get'), undefined);
  assert.equal(draftSignature('public int get(int a)', 'get'), 'int get(int a)');
});
