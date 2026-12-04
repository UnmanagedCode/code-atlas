import assert from 'node:assert/strict';
import test from 'node:test';
import { describeChanges } from '../src/anchors/change.js';
import { diffLines, unifiedHunks } from '../src/anchors/lineDiff.js';
import { blobId, resolveLocations } from '../src/anchors/resolve.js';
import { CHANGE_DIFF_BYTES_MAX, CHANGE_DIFF_LINES_MAX } from '../src/limits.js';

// The size and place of a change come from diffing the stamped body (read back by blob id) against the current one.

const lines = (n, f = (i) => `line ${i}`) => Array.from({ length: n }, (_, i) => f(i));

test('+a −b counts with common prefix and suffix trimmed', () => {
  const a = ['x', 'y', 'z', 'w'];
  assert.deepEqual(diffLines(a, ['x', 'y', 'q', 'z', 'w']).added, 1);
  const d = diffLines(['a', 'b', 'c', 'd', 'e'], ['a', 'B', 'c', 'e', 'f']);
  assert.deepEqual([d.added, d.removed], [2, 2], 'b→B and d dropped, f added: the LCS keeps a, c, e');
  const e = diffLines(['a', 'b', 'c'], ['a', 'c']);
  assert.deepEqual([e.added, e.removed], [0, 1]);
  assert.deepEqual(diffLines(a, a), { added: 0, removed: 0, ops: a.map((_, i) => ({ t: ' ', ai: i, bi: i })) });
});

test('a middle over CHANGE_DIFF_LINES_MAX counts wholesale', () => {
  const a = ['top', ...lines(CHANGE_DIFF_LINES_MAX + 1), 'end'];
  const b = ['top', ...lines(CHANGE_DIFF_LINES_MAX + 1, (i) => (i === 0 || i === CHANGE_DIFF_LINES_MAX ? 'changed' : `line ${i}`)), 'end'];
  const d = diffLines(a, b);
  assert.deepEqual([d.added, d.removed], [CHANGE_DIFF_LINES_MAX + 1, CHANGE_DIFF_LINES_MAX + 1], 'two edits at the ends of the middle are not found line by line');
  const small = diffLines(['top', ...lines(10), 'end'], ['top', ...lines(10, (i) => (i === 0 || i === 9 ? 'changed' : `line ${i}`)), 'end']);
  assert.deepEqual([small.added, small.removed], [2, 2], 'the same edits under the cap are');
});

test('hunk headers carry source line numbers', () => {
  const a = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const b = ['a', 'b', 'c', 'D', 'e', 'f', 'g'];
  const rows = [10, 11, 12, 14, 15, 16, 20]; // blank and comment lines were dropped between some
  const { ops } = diffLines(a, b);
  const text = unifiedHunks(ops, a, b, rows, rows.map((r) => r + 2), 1);
  assert.equal(text.split('\n')[0], '@@ -12,3 +14,3 @@');
  assert.deepEqual(text.split('\n').slice(1), [' c', '-d', '+D', ' e']);
});

const reader = (files) => async (_s, paths) => ({ root: '/w', results: new Map(paths.map((p) => [p, { status: 'ok', bytes: Buffer.from(files[p]) }])) });

/** The change of `symbol` going from `before` to `after`, the stamped bytes served by blob id. */
async function change(before, after, symbol = 'Store', { path = 'a.js', blobs = null } = {}) {
  const now = (await resolveLocations(new Map([['k', { source: 'self', path, symbol }]]), reader({ [path]: after }))).get('k');
  const served = blobs ?? { [blobId(Buffer.from(before))]: before };
  const readBlobs = async (_s, ids) => ({ results: new Map(ids.map((id) => [id, id in served ? { status: 'ok', bytes: Buffer.from(served[id]) } : { status: 'missing' }])) });
  const out = await describeChanges([{ key: 'k', source: 'self', path, symbol, blob: blobId(Buffer.from(before)), now }], readBlobs);
  return out.get('k');
}

const CLASS = (body) => `class Store {\n  get(id) {\n    return ${body};\n  }\n  put(id, v) {\n    return v;\n  }\n}\n`;

test('an edit inside a method reports that method as in', async () => {
  const r = await change(CLASS('1'), CLASS('2'));
  assert.deepEqual([r.change.added, r.change.removed, r.change.lines, r.change.in], [1, 1, 8, ['Store.get']]);
  assert.match(r.change.diff, /^@@ -1,5 \+1,5 @@/);
  assert.equal(r.change.truncated, false);
});

test('an edit outside every member reports the symbol itself; edits in two methods report both in order', async () => {
  const before = 'class Store {\n  x = 1;\n  get(id) {\n    return 1;\n  }\n  put(id, v) {\n    return v;\n  }\n}\n';
  const header = (await change(before, before.replace('class Store {', 'class Store extends B {')));
  assert.deepEqual(header.change.in, ['Store']);
  const both = await change(before, before.replace('return 1', 'return 2').replace('return v', 'return id'));
  assert.deepEqual(both.change.in, ['Store.get', 'Store.put']);
});

test('a pure deletion maps to the next kept line’s member', async () => {
  const before = 'class Store {\n  get(id) {\n    log(id);\n    return 1;\n  }\n  put(id, v) {\n    return v;\n  }\n}\n';
  const r = await change(before, before.replace('    log(id);\n', ''));
  assert.deepEqual([r.change.added, r.change.removed, r.change.in], [0, 1, ['Store.get']]);
});

test('a comment-free diff: the size counts only code lines', async () => {
  const r = await change(CLASS('1'), CLASS('2').replace('get(id) {', '// note\n  get(id) {'));
  assert.deepEqual([r.change.added, r.change.removed], [1, 1]);
});

test('diff text is capped at CHANGE_DIFF_BYTES_MAX and marked truncated', async () => {
  const body = (f) => `function big() {\n${lines(400, (i) => `  work(${f(i)});`).join('\n')}\n}\n`;
  const r = await change(body((i) => i), body((i) => i + 1000), 'big');
  assert.equal(r.change.truncated, true);
  assert.ok(Buffer.byteLength(r.change.diff) <= CHANGE_DIFF_BYTES_MAX);
  assert.equal(r.change.added, 400);
});

test('a file-level anchor diffs the whole file', async () => {
  const r = await change('a\nb\nc\n', 'a\nB\nc\n', null, { path: 'notes.md' });
  assert.deepEqual([r.change.added, r.change.removed, r.change.lines, r.change.in], [1, 1, 3, []]);
});

test('a file-level anchor reports the file’s line count, trailing blank lines included', async () => {
  const r = await change('a\nb\nc\n\n\n', 'a\nB\nc\n\n\n', null, { path: 'notes.md' });
  assert.equal(r.change.lines, 5);
  const noNewline = await change('a\nb', 'a\nB', null, { path: 'notes.md' });
  assert.equal(noNewline.change.lines, 2);
});

test('an edit after a multi-line comment and a template is placed on its source row', async () => {
  const code = (tail) => `class Store {\n  /* two\n     lines */\n  get(id) {\n    const s = \`a\n\n  b\`;\n    return ${tail};\n  }\n}\n`;
  const r = await change(code('1'), code('2'));
  assert.deepEqual(r.change.in, ['Store.get']);
  assert.match(r.change.diff, /^@@ -6,5 \+6,5 @@/m, 'the hunk header names the real source line');
  assert.match(r.change.diff, /^\+    return 2;$/m);
});

test('a change after a multi-line comment that splits a line is attributed to its own source row', async () => {
  // Repro A: the changed `+ 2` is on source row 3; the joined line starts on row 2. Pinned through the hunk header, which names the changed line's row.
  const a = (tail) => `const x = a /* one\n   two */ + ${tail};\n`;
  const ra = await change(a('2'), a('3'), 'x');
  assert.match(ra.change.diff, /^@@ -2,1 \+2,1 @@/, 'the hunk starts at the source row of the changed text');
  // Repro B: the changed m2 shares a joined line with m1 (row 2) but is on row 3, so it is m2 that changed.
  const b = (v) => `class C {\n  m1() { return 1; } /* one\n  two */ m2() { return ${v}; }\n}\n`;
  const rb = await change(b('1'), b('2'), 'C');
  assert.deepEqual(rb.change.in, ['C.m2']);
  const rb1 = await change(b('1'), b('1').replace('m1() { return 1; }', 'm1() { return 9; }'), 'C');
  assert.deepEqual(rb1.change.in, ['C.m1'], 'a change in the first part of the same line is still m1');
});

test('an inserted or deleted line that starts with a multi-line comment is placed on the row of its first content', async () => {
  const base = 'class C {\n  m1() { return 1; }\n}\n';
  const withM2 = 'class C {\n  m1() { return 1; }\n  /* note\n     continued */ m2() { return 2; }\n}\n';
  const ins = await change(base, withM2, 'C');
  assert.deepEqual(ins.change.in, ['C.m2'], 'inserted: m2 is on row 4, not on the comment’s row 3');
  assert.match(ins.change.diff, /^\+  m2\(\) \{ return 2; \}$/m);
  const del = await change(withM2, base, 'C');
  assert.deepEqual(del.change.in, ['C'], 'deleted: the next kept line is the closing brace, a member of no method');
  assert.match(del.change.diff, /^@@ -1,4 \+1,3 @@\n class C \{\n   m1\(\) \{ return 1; \}\n-  m2\(\) \{ return 2; \}\n \}$/, 'the deleted joined line is one line of the old side');
});

test('the size is unknown, with the reason, when the stamped bytes are not recoverable', async () => {
  const gone = await change(CLASS('1'), CLASS('2'), 'Store', { blobs: {} });
  assert.equal(gone.why, 'size unknown: the stamped file is not in git');
  const now = (await resolveLocations(new Map([['k', { source: 'self', path: 'a.js', symbol: 'Store' }]]), reader({ 'a.js': CLASS('2') }))).get('k');
  const none = await describeChanges([{ key: 'k', source: 'self', path: 'a.js', symbol: 'Store', blob: undefined, now }], async () => assert.fail('no blob, no read'));
  assert.equal(none.get('k').why, 'size unknown: the stamp predates blob ids');
  const renamed = await change('class Other {\n  m() {}\n}\n', CLASS('2'));
  assert.equal(renamed.why, 'size unknown: the stamped file has no definition named Store');
  const huge = await describeChanges([{ key: 'k', source: 'self', path: 'a.js', symbol: 'Store', blob: 'a'.repeat(40), now }], async () => ({ results: new Map([['a'.repeat(40), { status: 'too-large', size: 9 }]]) }));
  assert.equal(huge.get('k').why, 'size unknown: the stamped file is larger than SOURCE_MAX_BYTES');
});

test('a refused blob read gives the refusal’s message as the reason', async () => {
  const { Refusal } = await import('../src/refusals.js');
  const now = (await resolveLocations(new Map([['k', { source: 'self', path: 'a.js', symbol: 'Store' }]]), reader({ 'a.js': CLASS('2') }))).get('k');
  const out = await describeChanges([{ key: 'k', source: 'self', path: 'a.js', symbol: 'Store', blob: 'a'.repeat(40), now }], async () => { throw new Refusal('SYSTEM_UNREACHABLE', 'down'); });
  assert.equal(out.get('k').why, 'size unknown: down');
});
