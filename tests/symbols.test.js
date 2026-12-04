import assert from 'node:assert/strict';
import test from 'node:test';
import { GRAMMARS, LANGUAGES } from '../src/anchors/languages.js';
import { parse } from '../src/anchors/parser.js';
import { resolveLocations } from '../src/anchors/resolve.js';
import { nearDefinitions } from '../src/anchors/suggest.js';
import { SUGGESTIONS_MAX } from '../src/limits.js';
import { COMMENT_TYPES, LOCAL_DEFINITION_VALUES, STRING_TYPES } from '../src/anchors/languages.js';
import { bodyHash, definitions, legacyBodyHash, normalize } from '../src/anchors/symbols.js';
import { SOURCES } from './_fixtures.js';

// Anchors resolve by qualified name in every supported language, and the hash moves only with the anchored body.

/** A reader over in-memory files: {path: string | {status}}. */
const reader = (files) => async (_source, paths) => ({
  root: '/w',
  results: new Map(paths.map((p) => {
    const f = files[p];
    if (f === undefined) return [p, { status: 'missing' }];
    if (typeof f === 'object') return [p, f];
    return [p, { status: 'ok', bytes: Buffer.from(f) }];
  })),
});

async function resolve(files, anchors) {
  const locs = new Map(anchors.map(([path, symbol]) => [`${path}#${symbol ?? ''}`, { source: 'self', path, symbol }]));
  const out = await resolveLocations(locs, reader(files));
  return anchors.map(([path, symbol]) => out.get(`${path}#${symbol ?? ''}`));
}

test('every grammar loads and parses (pins the wasm ABI to the runtime)', async () => {
  for (const g of new Set(Object.values(LANGUAGES))) {
    const tree = await parse(g.family === 'python' ? 'x = 1\n' : 'let x = 1;\n', g);
    assert.ok(tree, g.name);
    assert.equal(tree.rootNode.hasError, false, g.name);
    tree.delete();
  }
});

test('qualified names across JS, TS, TSX and Python', async () => {
  const got = await resolve(SOURCES, [
    ['src/api.js', 'listItems'], ['src/api.js', 'Store.get'], ['src/api.js', 'api.list'], ['src/api.js', 'api'],
    ['src/types.ts', 'Item'], ['src/types.ts', 'Id'], ['src/types.ts', 'Color'], ['src/types.ts', 'Util.f'],
    ['src/App.tsx', 'App'],
    ['app/service.py', 'Service.run'], ['app/service.py', 'helper'], ['app/service.py', 'LIMIT'],
  ]);
  for (const r of got) assert.equal(r.state, 'resolved', JSON.stringify(r));
  assert.deepEqual([got[0].line, got[0].endLine], [1, 3]);
  assert.deepEqual([got[1].line, got[1].endLine], [6, 6]);
  assert.deepEqual([got[10].line, got[10].endLine], [7, 9], 'a decorated function includes its decorator');
});

test('a JS private member and class fields', async () => {
  const [p, f] = await resolve({ 'a.js': 'class A {\n  #secret = 1;\n  count = 0;\n}\n' }, [['a.js', 'A.#secret'], ['a.js', 'A.count']]);
  assert.equal(p.state, 'resolved');
  assert.equal(f.state, 'resolved');
});

test('a block-scoped non-function local is not a definition', async () => {
  const got = await resolve({
    'a.js': 'export function top() {\n  const data = 1;\n  return data;\n}\n',
    'b.ts': 'function outer(): number {\n  let local: number = 2;\n  return local;\n}\n',
    'c.py': 'class K:\n    y: int = 2\n    def m(self):\n        z = 3\n',
  }, [['a.js', 'top.data'], ['b.ts', 'outer.local'], ['c.py', 'K.y'], ['c.py', 'K.m.z']]);
  assert.deepEqual(got.map((r) => r.state), ['missing', 'missing', 'resolved', 'missing'], 'Python counts class-level, not function-local, assignments');
  assert.equal(got[2].line, 2);
});

test('a second const of the same name in another branch does not make an anchor ambiguous', async () => {
  const [r, f] = await resolve({
    'a.js': 'function f(x) {\n  if (x) {\n    const v = 1;\n    return v;\n  }\n  const v = 2;\n  return v;\n}\n',
  }, [['a.js', 'f.v'], ['a.js', 'f']]);
  assert.equal(r.state, 'missing');
  assert.equal(f.state, 'resolved');
});

test('function-, arrow-, generator- and class-valued locals still resolve', async () => {
  const got = await resolve({
    'a.js': 'function f() {\n  const a = () => 1;\n  const b = function () {};\n  const c = function* () {};\n  const d = class {};\n  const e = function named() {};\n}\n',
  }, ['a', 'b', 'c', 'd', 'e'].map((n) => ['a.js', `f.${n}`]));
  assert.deepEqual(got.map((r) => r.state), ['resolved', 'resolved', 'resolved', 'resolved', 'resolved']);
});

test('top-level and namespace-level non-function consts still count', async () => {
  const got = await resolve({
    'a.ts': 'export const LIMIT = 3;\nvar legacy = 1;\nnamespace N {\n  export const inside = 2;\n  const hidden = 3;\n}\n',
  }, [['a.ts', 'LIMIT'], ['a.ts', 'legacy'], ['a.ts', 'N.inside'], ['a.ts', 'N.hidden']]);
  assert.deepEqual(got.map((r) => r.state), ['resolved', 'resolved', 'resolved', 'resolved']);
});

test('a non-counted local still qualifies its nested definitions', async () => {
  const got = await resolve({
    'a.js': 'function f() {\n  const api = { list() { return 1; } };\n  return api;\n}\n',
  }, [['a.js', 'f.api.list'], ['a.js', 'f.api']]);
  assert.deepEqual(got.map((r) => r.state), ['resolved', 'missing']);
});

test('every COMMENT_TYPES and STRING_TYPES name is produced by its grammars', async () => {
  const seen = async (text, grammar) => {
    const tree = await parse(text, grammar);
    const types = new Set();
    const walk = (n) => { types.add(n.type); n.children.forEach(walk); };
    walk(tree.rootNode);
    tree.delete();
    return types;
  };
  const js = 'const c = 1; // c\n<!-- h\nconst s = `a${b}c`;\nconst q = "x\\\ny";\n';
  for (const g of [GRAMMARS.javascript, GRAMMARS.typescript, GRAMMARS.tsx]) {
    const types = await seen(js, g);
    for (const n of [...COMMENT_TYPES.js, ...STRING_TYPES.js]) assert.ok(types.has(n), `${g.name}: ${n}`);
  }
  const py = await seen('# c\nx = "a\\\nb"\ny = """doc"""\n', GRAMMARS.python);
  for (const n of [...COMMENT_TYPES.python, ...STRING_TYPES.python]) assert.ok(py.has(n), `python: ${n}`);
});

test('every LOCAL_DEFINITION_VALUES type resolves a local in value position, in JS, TS and TSX', async () => {
  const VALUES = { arrow_function: '() => 1', function_expression: 'function () {}', generator_function: 'function* () {}', class: 'class {}' };
  assert.deepEqual(Object.keys(VALUES).sort(), [...LOCAL_DEFINITION_VALUES].sort(), 'a listed type needs an example here, and an example a listed type');
  for (const [type, value] of Object.entries(VALUES)) {
    for (const file of ['a.js', 'a.ts', 'a.tsx']) {
      const text = `function f() { const x = ${value}; }\n`;
      const g = file.endsWith('tsx') ? GRAMMARS.tsx : file.endsWith('ts') ? GRAMMARS.typescript : GRAMMARS.javascript;
      const tree = await parse(text, g);
      const declarator = tree.rootNode.descendantsOfType('variable_declarator')[0];
      assert.equal(declarator.childForFieldName('value').type, type, `${file}: the value node is ${type}`);
      tree.delete();
      const [r] = await resolve({ [file]: text }, [[file, 'f.x']]);
      assert.equal(r.state, 'resolved', `${file}: ${type}`);
    }
  }
});

test('top-level and namespace-level non-function consts still count', async () => {
  const got = await resolve({
    'a.ts': 'export const LIMIT = 3;\nvar legacy = 1;\nnamespace N {\n  export const inside = 2;\n  const hidden = 3;\n}\n',
  }, [['a.ts', 'LIMIT'], ['a.ts', 'legacy'], ['a.ts', 'N.inside'], ['a.ts', 'N.hidden']]);
  assert.deepEqual(got.map((r) => r.state), ['resolved', 'resolved', 'resolved', 'resolved']);
});

test('a non-counted local still qualifies its nested definitions', async () => {
  const got = await resolve({
    'a.js': 'function f() {\n  const api = { list() { return 1; } };\n  return api;\n}\n',
  }, [['a.js', 'f.api.list'], ['a.js', 'f.api']]);
  assert.deepEqual(got.map((r) => r.state), ['resolved', 'missing']);
});

test('every COMMENT_TYPES and LOCAL_DEFINITION_VALUES name is produced by its grammars', async () => {
  const seen = async (text, grammar) => {
    const tree = await parse(text, grammar);
    const types = new Set();
    const walk = (n) => { types.add(n.type); n.children.forEach(walk); };
    walk(tree.rootNode);
    tree.delete();
    return types;
  };
  const js = [
    await seen('// c\n<!-- h\nfunction f() {\n  const a = () => 1;\n  const b = function () {};\n  const c = function* () {};\n  const d = class {};\n}\n', GRAMMARS.javascript),
    await seen('// c\n<!-- h\nfunction f() {\n  const a = () => 1;\n  const b = function () {};\n  const c = function* () {};\n  const d = class {};\n}\n', GRAMMARS.typescript),
    await seen('// c\n<!-- h\nfunction f() {\n  const a = () => 1;\n  const b = function () {};\n  const c = function* () {};\n  const d = class {};\n}\n', GRAMMARS.tsx),
  ];
  for (const types of js) for (const n of [...COMMENT_TYPES.js, ...LOCAL_DEFINITION_VALUES]) assert.ok(types.has(n), n);
  const py = await seen('# c\nx = 1\n', GRAMMARS.python);
  for (const n of COMMENT_TYPES.python) assert.ok(py.has(n), n);
});

test('missing and ambiguous symbols, a missing file', async () => {
  const [missing, ambiguous, noFile] = await resolve(
    { 'a.js': 'function f() {}\nclass A { get x() { return 1 } set x(v) {} }\n' },
    [['a.js', 'nope'], ['a.js', 'A.x'], ['gone.js', 'f']],
  );
  assert.equal(missing.state, 'missing');
  assert.equal(ambiguous.state, 'ambiguous');
  assert.equal(noFile.state, 'missing');
});

test('matching is exact: no suffix match', async () => {
  const [r] = await resolve(SOURCES, [['src/api.js', 'get']]);
  assert.equal(r.state, 'missing', 'a suffix candidate (Store.get) is suggested, never resolved');
  assert.match(r.reason, /did you mean Store\.get\?/);
});

test('a missing symbol’s reason suggests near definitions: tail matches first, then case, then spelling, at most SUGGESTIONS_MAX', () => {
  const names = ['Instance.prompt', 'ns.Store.get', 'Service.run', 'listItems', 'Other.promptly', 'InstanceManager.prompt'];
  assert.deepEqual(nearDefinitions(names, 'prompt'), ['Instance.prompt', 'InstanceManager.prompt']);
  assert.deepEqual(nearDefinitions(names, 'Store.get'), ['ns.Store.get'], 'a qualified tail matches whole segments');
  assert.deepEqual(nearDefinitions(names, 'Gone.run'), ['Service.run'], 'the last segment matches when the qualifier differs');
  assert.deepEqual(nearDefinitions(['listItems', 'lists'], 'listitems'), ['listItems'], 'a case-only difference');
  assert.deepEqual(nearDefinitions(['alpha', 'alphb', 'alphabet'], 'alphc'), ['alpha', 'alphb'], 'spelling within two edits, nearest then document order');
  assert.ok(nearDefinitions(Array.from({ length: 10 }, (_, i) => `C${i}.run`), 'run').length <= SUGGESTIONS_MAX);
  assert.deepEqual(nearDefinitions(['a', 'a', 'a.b'], 'zzzzzz'), [], 'nothing near, nothing suggested');
});

test('suggestions come only from a parsed file’s missing symbol: none for a missing file or an ambiguous name', async () => {
  const files = { 'src/api.js': SOURCES['src/api.js'], 'dup.js': 'function f() {}\nfunction f() {}\n' };
  const [gone, dup, nothing] = await resolve(files, [['nope.js', 'Store.get'], ['dup.js', 'f'], ['src/api.js', 'zzzzzzzzzz']]);
  assert.ok(!gone.reason.includes('did you mean'));
  assert.equal(dup.state, 'ambiguous');
  assert.ok(!dup.reason.includes('did you mean'));
  assert.equal(nothing.reason, 'no definition named zzzzzzzzzz', 'nothing near: the plain reason');
});

test('unsupported: a symbol in a file with no grammar, an over-cap file, a parse past its budget', async () => {
  const [noGrammar, fileLevel, big] = await resolve({ 'notes.md': '# x\n', 'big.js': { status: 'too-large', size: 1 } }, [['notes.md', 'x'], ['notes.md'], ['big.js', 'f']]);
  assert.equal(noGrammar.state, 'unsupported');
  assert.equal(fileLevel.state, 'resolved', 'a file without a grammar still anchors at file level');
  assert.equal(fileLevel.line, 1);
  assert.equal(big.state, 'unsupported');
  let t = 0;
  const tick = () => (t += 1000);
  const locs = new Map([['k', { source: 'self', path: 'slow.js', symbol: 'f' }]]);
  const out = await resolveLocations(locs, reader({ 'slow.js': `const a = [${'1,'.repeat(200000)}];\n` }), { budgetMs: 10, now: tick });
  assert.equal(out.get('k').state, 'unsupported');
});

test('a source that cannot be read leaves its anchors unreachable', async () => {
  const { Refusal } = await import('../src/refusals.js');
  const locs = new Map([['k', { source: 'other', path: 'a.js' }]]);
  const out = await resolveLocations(locs, async () => { throw new Refusal('SYSTEM_UNREACHABLE', 'down'); });
  assert.deepEqual(out.get('k'), { state: 'unreachable', reason: 'down' });
});

test('the hash ignores trailing whitespace and CRLF, moves with the body, not with the rest of the file', async () => {
  const base = 'function f() {\n  return 1;\n}\nfunction g() {}\n';
  const h = async (text) => (await resolve({ 'a.js': text }, [['a.js', 'f']]))[0].hash;
  const h0 = await h(base);
  assert.equal(await h(base.replace(/\n/g, '\r\n')), h0);
  assert.equal(await h(base.replace('return 1;', 'return 1;   ')), h0);
  assert.equal(await h(base.replace('function g() {}', 'function g() { return 2; }')), h0);
  assert.equal(await h(`// header\n${base}`), h0, 'moving the symbol does not change it');
  assert.notEqual(await h(base.replace('return 1', 'return 2')), h0);
  assert.match(h0, /^v2:[0-9a-f]{16}$/);
  assert.equal(bodyHash(normalize('a \r\nb\t\n').lines), bodyHash(normalize('a\nb\n').lines));
});

test('a comment-only edit leaves the body hash unchanged', async () => {
  const code = { 'a.js': 'function f() {\n  return 1;\n}\n', 'a.ts': 'function f(): number {\n  return 1;\n}\n', 'a.tsx': 'function f() {\n  return <b>1</b>;\n}\n', 'a.py': 'def f():\n    return 1\n' };
  const commented = {
    'a.js': '/** doc */\nfunction f() {\n  // line\n  /* block\n     spanning */\n  return 1; // trailing\n}\n',
    'a.ts': 'function f(): number { // t\n  /** jsdoc */\n  return 1;\n}\n',
    'a.tsx': 'function f() {\n  return <b>{/* jsx */}1</b>;\n}\n',
    'a.py': 'def f():\n    # note\n    return 1  # trailing\n',
  };
  for (const p of Object.keys(code)) {
    const [a, b] = await Promise.all([resolve({ [p]: code[p] }, [[p, 'f']]), resolve({ [p]: commented[p] }, [[p, 'f']])]);
    assert.equal(a[0].hash, b[0].hash, p);
  }
});

test('a blank-line-only edit leaves the body hash unchanged; a code edit changes it; re-indenting Python changes it', async () => {
  const h = async (p, text) => (await resolve({ [p]: text }, [[p, 'f']]))[0].hash;
  const js = 'function f() {\n  const a = 1;\n  return a;\n}\n';
  assert.equal(await h('a.js', 'function f() {\n\n  const a = 1;\n\n\n  return a;\n}\n'), await h('a.js', js));
  assert.notEqual(await h('a.js', js.replace('const a = 1', 'const a = 2')), await h('a.js', js));
  const py = 'def f():\n    if x:\n        return 1\n    return 2\n';
  assert.notEqual(await h('a.py', 'def f():\n    if x:\n        return 1\n        return 2\n'), await h('a.py', py));
});

test('comment text inside a string is not stripped', async () => {
  const h = async (text) => (await resolve({ 'a.js': text }, [['a.js', 'f']]))[0].hash;
  assert.notEqual(await h("function f() { return 'http://x'; }\n"), await h("function f() { return 'http:'; }\n"));
  assert.notEqual(await h("function f() { return '/* a */'; }\n"), await h("function f() { return ''; }\n"));
});

test('comment cuts map rows correctly after non-ASCII text', async () => {
  const text = "function f() {\n  const s = 'café😀'; /* gone */ const t = 1;\n  return s + t;\n}\n";
  const [r] = await resolve({ 'a.js': text }, [['a.js', 'f']]);
  assert.deepEqual(r.body.lines, ["function f() {", "  const s = 'café😀'; const t = 1;", '  return s + t;', '}']);
  assert.deepEqual(r.body.rows, [1, 2, 3, 4], 'tree-sitter indexes are UTF-16 units, so the cut lands on the comment');
});

test('the old-scheme hash is computed only when asked, and is the unmodified text hash', async () => {
  const text = 'function f() {\n  // c\n  return 1;\n}\n';
  const locs = (legacy) => new Map([['k', { source: 'self', path: 'a.js', symbol: 'f', legacy }]]);
  const plain = (await resolveLocations(locs(false), reader({ 'a.js': text }))).get('k');
  const asked = (await resolveLocations(locs(true), reader({ 'a.js': text }))).get('k');
  assert.equal('legacyHash' in plain, false);
  assert.equal(asked.legacyHash, legacyBodyHash('function f() {\n  // c\n  return 1;\n}'));
  assert.match(asked.legacyHash, /^[0-9a-f]{16}$/);
});

test('definitions report qualified names in document order', async () => {
  const tree = await parse('class K:\n    def m(self):\n        local = 1\n', GRAMMARS.python);
  assert.deepEqual(definitions(tree, 'python').map((d) => d.qname), ['K', 'K.m'], 'a function-local assignment is not a definition');
  tree.delete();
});

const hashOf = async (file, text, symbol = 'f') => (await resolve({ [file]: text }, [[file, symbol]]))[0].hash;

test('adding, removing or editing a comment never changes the hash, inline or at line start', async () => {
  const same = [
    ['return 1 /*x*/ + 2;', 'return 1 + 2;'],
    ['/* note */ return 1;', 'return 1;'],
    ['g(a, /* x */ b);', 'g(a, b);'],
    ['g(a, /* x */b);', 'g(a, b);'],
    ['g(a,/* x */ b);', 'g(a, b);'],
    ['return a /* spans\n   two lines */ + b;', 'return a + b;'],
    ['return 1 /* a */ /* b */ + 2;', 'return 1 + 2;'],
    ['return 1 /* a */ /* edited */ + 2; // tail', 'return 1 + 2;'],
    ['return a/**/ + b;', 'return a + b;'],
    ['return 1 /* c */+ 2;', 'return 1 + 2;'],
    ['return 1/* c */ + 2;', 'return 1 + 2;'],
    ['const x = 1; /* end */', 'const x = 1;'],
    ['/* first */ /* second */ return 1;', 'return 1;'],
  ];
  for (const [commented, plain] of same) {
    assert.equal(await hashOf('a.js', `function f() {\n  ${commented}\n}\n`), await hashOf('a.js', `function f() {\n  ${plain}\n}\n`), commented);
  }
  assert.equal(await hashOf('a.py', 'def f():\n    x = 1  # c\n    return x  # d\n'), await hashOf('a.py', 'def f():\n    x = 1\n    return x\n'));
  assert.equal(await hashOf('a.ts', 'function f() {\n  return g<number/* t */>(1);\n}\n'), await hashOf('a.ts', 'function f() {\n  return g<number>(1);\n}\n'), 'a comment inside a type argument list');
});

test('any token change still changes the hash, and a comment never glues two identifiers', async () => {
  const f = (body) => hashOf('a.js', `function f() {\n  ${body}\n}\n`);
  assert.notEqual(await f('return 1 /*x*/ + 2;'), await f('return 1 /*x*/ + 3;'));
  assert.notEqual(await f('return 1 /*x*/ + 2;'), await f('return 1 /*x*/ - 2;'));
  assert.notEqual(await f('return a/**/b;'), await f('return ab;'), 'a comment between identifiers separates them');
  assert.equal(await f('return a/**/b;'), await f('return a b;'));
  assert.notEqual(await f('g(a,  b);'), await f('g(a, b);'), 'whitespace between tokens that no comment touches still counts');
});

test('Python indentation still counts next to comments; nothing inside a string is touched', async () => {
  const py = (body) => hashOf('a.py', `def f():\n${body}`);
  assert.notEqual(await py('    if x:\n        # c\n        return 1\n    return 2\n'), await py('    if x:\n        # c\n    return 1\n    return 2\n'));
  assert.equal(await py('    if x:\n        # c\n        return 1\n    return 2\n'), await py('    if x:\n        return 1\n    return 2\n'));
  const js = (body) => hashOf('a.js', `function f() {\n  return ${body};\n}\n`);
  assert.notEqual(await js("'a /* x */ b'"), await js("'a b'"));
  assert.notEqual(await js("'a  b'"), await js("'a b'"));
  assert.notEqual(await js("'// x'"), await js("''"));
});

test('a change to string, template or docstring content always changes the hash', async () => {
  const py = (doc) => hashOf('a.py', `def f():\n    x = ${doc}\n    return x\n`);
  assert.notEqual(await py('"""a\n\nb"""'), await py('"""a\n\n\nb"""'), 'a blank line gained inside a docstring');
  assert.notEqual(await py('"""a\nb"""'), await py('"""a\nb   \n"""'), 'trailing whitespace gained inside a docstring');
  const js = (body) => hashOf('a.js', `function f() {\n  return ${body};\n}\n`);
  assert.notEqual(await js('`a\n\nb`'), await js('`a\n\n\nb`'), 'a blank line gained inside a template');
  assert.notEqual(await js('`a\nb`'), await js('`a  \nb`'), 'trailing spaces added inside a template');
  assert.notEqual(await js('`a ${x}\nb`'), await js('`a ${x}  \nb`'), 'trailing spaces after a substitution, still inside the template');
  assert.notEqual(await js('"a\\\nb"'), await js('"a\\\n\\\nb"'), 'a continued line gained in a string');
  assert.equal(await js('`a\nb ${x/* c */}`'), await js('`a\nb ${x}`'), 'a comment inside a substitution is still a comment');
  assert.equal(await hashOf('a.js', 'function f() {\n\n  return 1;   \n\n}\n'), await hashOf('a.js', 'function f() {\n  return 1;\n}\n'), 'code outside strings is still normalised');
  assert.equal(await hashOf('a.js', 'function f() {\n  return `a\nb`;   \n\n}\n'), await hashOf('a.js', 'function f() {\n  return `a\nb`;\n}\n'), 'and whitespace after the closing quote');
});

test('rows stay right across multi-line comments, joined lines and string content', () => {
  const text = 'a /* two\n lines */ b\n\nc\n`s\n\nt`\nd\n';
  const { lines, rows } = normalize(text, [{ start: 2, end: 18 }], 10, [{ start: text.indexOf('s\n'), end: text.indexOf('t`') + 1 }]);
  assert.deepEqual(lines, ['a b', 'c', '`s', '', 't`', 'd']);
  assert.deepEqual(rows, [10, 13, 14, 15, 16, 17], 'a joined line starts at its first row; later lines count the row the comment spanned, the dropped blank line and the blank line inside the template');
});

test('a whole file with a grammar is hashed whitespace-exact apart from CRLF and trailing blank lines', async () => {
  const h = async (path, text) => (await resolve({ [path]: text }, [[path]]))[0].hash;
  assert.equal(await h('a.js', 'x = 1;\r\ny = `a\r\nb`;\n\n\n'), await h('a.js', 'x = 1;\ny = `a\nb`;\n'));
  assert.notEqual(await h('a.js', 'y = `a\n\nb`;\n'), await h('a.js', 'y = `a\nb`;\n'), 'a blank line inside a template');
  assert.notEqual(await h('a.js', 'x = 1;  \n'), await h('a.js', 'x = 1;\n'));
  assert.equal(await h('notes.md', 'a  \n\nb\n'), await h('notes.md', 'a\nb\n'), 'a file with no grammar has no strings to protect');
});
