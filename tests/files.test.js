import assert from 'node:assert/strict';
import test from 'node:test';
import { ATLAS_FILE_BYTES_MAX, TRANSITION_BYTES_MAX } from '../src/limits.js';
import { ATLAS_FILE_RE, capFor, fromFiles, serialize } from '../src/store/files.js';

// Canonical serialisation: the same document always writes the same bytes, whatever order its keys arrived in.

const VIEW = {
  id: 'v', title: 'V', tier: 'schema', type: 'flow', style: 'swimlane',
  verifiedAt: { commit: null, at: '2026-01-01T00:00:00.000Z' },
  participants: ['a', 'b'],
  steps: [{ from: 'a', to: 'b', label: 'x', kind: 'async', anchor: { path: 'a.js', symbol: 'f', hash: '0123456789abcdef' } }],
};

function shuffle(v) {
  if (Array.isArray(v)) return v.map(shuffle);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).reverse().map((k) => [k, shuffle(v[k])]));
  return v;
}

test('key order, indent and trailing newline', () => {
  const text = serialize.element({ name: 'A', id: 'a', anchors: [{ symbol: 's', path: 'p.js' }], kind: 'module' });
  assert.equal(text, '{\n  "id": "a",\n  "kind": "module",\n  "name": "A",\n  "anchors": [\n    {\n      "path": "p.js",\n      "symbol": "s"\n    }\n  ]\n}\n');
});

test('reordered input gives byte-identical output', () => {
  assert.equal(serialize.view(shuffle(VIEW)), serialize.view(VIEW));
  const sketch = { id: 's', title: 'S', tier: 'sketch', nodes: { B: { element: 'b' }, A: { anchor: { symbol: 'x', path: 'y.js' } } } };
  assert.equal(serialize.view(shuffle(sketch)), serialize.view(sketch));
  const canvas = { id: 'c', title: 'C', tier: 'canvas', anchorHashes: { 'b.js': '1111111111111111', 'a.js': '2222222222222222' } };
  assert.equal(serialize.view(shuffle(canvas)), serialize.view(canvas));
  const stamped = { id: 'c', title: 'C', tier: 'canvas', verifiedAt: { arrangement: 'v1:0123456789abcdef', worktree: 'w', dirty: true, at: '2026-01-01T00:00:00Z', commit: 'abc' }, anchorBlobs: { 'b.js': 'b'.repeat(40), 'a.js': 'a'.repeat(40) }, anchorHashes: canvas.anchorHashes };
  assert.equal(serialize.view(shuffle(stamped)), serialize.view(stamped));
  assert.deepEqual(Object.keys(JSON.parse(serialize.view(stamped)).anchorBlobs), ['a.js', 'b.js'], 'anchorBlobs are written sorted');
  assert.deepEqual(Object.keys(JSON.parse(serialize.view(stamped)).verifiedAt), ['commit', 'at', 'dirty', 'worktree', 'arrangement']);
  const map = { id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['b', 'a'], groups: [{ members: ['a'], kind: 'layer', label: 'L', id: 'g', groups: [{ members: ['b'], kind: 'layer', label: 'K', id: 'h' }] }], edges: [{ to: 'a', from: 'b' }] };
  assert.equal(serialize.view(shuffle(map)), serialize.view(map));
});

test('parse(serialise(x)) is x, and arrays keep their order', () => {
  assert.deepEqual(JSON.parse(serialize.view(VIEW)), VIEW);
  const m = fromFiles([{ rel: 'views/v.json', text: serialize.view(VIEW) }]);
  assert.deepEqual(m.views.get('v').doc, VIEW);
});

test('only layout names are atlas files', () => {
  for (const ok of ['atlas.json', 'elements/a-b.json', 'views/x1.mmd', 'views/x.html']) assert.match(ok, ATLAS_FILE_RE);
  for (const bad of ['elements/A.json', 'views/x.txt', 'elements/../x.json', 'other/x.json', 'views/.x.json', 'views/-x.json']) assert.doesNotMatch(bad, ATLAS_FILE_RE);
});

test('a file over its cap is a problem and is not parsed', () => {
  const m = fromFiles([{ rel: 'elements/big.json', size: 10 ** 7, tooLarge: true }]);
  assert.equal(m.elements.get('big').doc, null);
  assert.equal(m.problems[0].code, 'TOO_LARGE');
});

test('a flow\'s fragments and their else entries are written in schema key order', () => {
  const flow = { ...VIEW, fragments: [{ else: [{ label: 'no', at: 1 }], last: 1, first: 0, label: 'ok', kind: 'alt' }] };
  const out = JSON.parse(serialize.view(shuffle(flow)));
  assert.deepEqual(Object.keys(out.fragments[0]), ['kind', 'label', 'first', 'last', 'else']);
  assert.deepEqual(Object.keys(out.fragments[0].else[0]), ['at', 'label']);
  assert.equal(serialize.view(shuffle(flow)), serialize.view(flow));
});

test('a sketch edge is written in sketchEdge order with its anchor canonical, whatever the input key order', () => {
  const edge = { anchor: { symbol: 'f', hash: '0123456789abcdef', path: 'a.js' }, label: 'go', to: 'B', from: 'A' };
  const sketch = { id: 's', title: 'S', tier: 'sketch', nodes: {}, edges: [edge] };
  const written = JSON.parse(serialize.view(sketch)).edges[0];
  assert.deepEqual(Object.keys(written), ['from', 'to', 'label', 'anchor']);
  assert.deepEqual(Object.keys(written.anchor), ['path', 'symbol', 'hash']);
  const reordered = { edges: [{ from: 'A', label: 'go', to: 'B', anchor: { hash: '0123456789abcdef', path: 'a.js', symbol: 'f' } }], nodes: {}, tier: 'sketch', title: 'S', id: 's' };
  assert.equal(serialize.view(reordered), serialize.view(sketch));
  // A map's edges keep their own shape.
  const map = { id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['a', 'b'], edges: [{ technology: 't', to: 'b', from: 'a', label: 'l' }] };
  assert.deepEqual(Object.keys(JSON.parse(serialize.view(map)).edges[0]), ['from', 'to', 'label', 'technology']);
});

test('only flat, id-named transition JSON files are atlas files', () => {
  // Invariant: a transition file is `transitions/<id>.json` and nothing deeper, upper-case or of another extension.
  for (const ok of ['transitions/a-b.json', 'transitions/x1.json']) assert.match(ok, ATLAS_FILE_RE);
  for (const bad of ['transitions/x/y.json', 'transitions/A.json', 'transitions/x.mmd', 'transitions/.x.json', 'transition/x.json']) assert.doesNotMatch(bad, ATLAS_FILE_RE);
});

test('a transition file’s own problems stay out of the atlas’s problems', () => {
  // Invariant: a broken transition never makes the base atlas invalid: its TOO_LARGE or PARSE_ERROR lives on the transition.
  const m = fromFiles([
    { rel: 'transitions/big.json', size: TRANSITION_BYTES_MAX + 1, tooLarge: true },
    { rel: 'transitions/bad.json', text: '{nope' },
    { rel: 'transitions/ok.json', text: '{"id":"ok","title":"T"}' },
    { rel: 'transitions/esc.json', escaped: true },
  ]);
  assert.deepEqual(m.problems, []);
  assert.deepEqual([...m.transitions.keys()], ['big', 'bad', 'ok', 'esc']);
  assert.equal(m.transitions.get('big').doc, null);
  assert.equal(m.transitions.get('big').problems[0].code, 'TOO_LARGE');
  assert.equal(m.transitions.get('bad').problems[0].code, 'PARSE_ERROR');
  assert.equal(m.transitions.get('esc').problems[0].code, 'FILE_UNEXPECTED');
  assert.deepEqual(m.transitions.get('ok'), { file: 'transitions/ok.json', doc: { id: 'ok', title: 'T' }, problems: [] });
  assert.equal(capFor('transitions/ok.json'), TRANSITION_BYTES_MAX);
  assert.ok(ATLAS_FILE_BYTES_MAX >= TRANSITION_BYTES_MAX, 'read-atlas frames a transition up to its cap in full');
});

test('an element or view file that does not parse keeps its raw text', () => {
  // Invariant: an unparsable item still has bytes to fingerprint (a transition's base of it).
  const m = fromFiles([{ rel: 'elements/a.json', text: '{x' }, { rel: 'views/v.json', text: '[1]' }]);
  assert.equal(m.elements.get('a').raw, '{x');
  assert.equal(m.views.get('v').raw, '[1]');
  assert.ok(!('raw' in fromFiles([{ rel: 'elements/b.json', text: '{}' }]).elements.get('b')), 'a parsed document carries no raw text');
});
