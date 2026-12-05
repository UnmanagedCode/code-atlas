import assert from 'node:assert/strict';
import test from 'node:test';
import { IMMATERIAL_VIEW_KEYS, arrangementHash } from '../src/model/arrangement.js';
import { ARRANGEMENT_RE } from '../src/model/schema.js';

// arrangementHash: what a view shows, as a stamp records it (docs/anchors.md → Arrangement).

const HASH = 'a'.repeat(16);
const BLOB = 'b'.repeat(40);
const MAP = { id: 'm', title: 'M', description: 'd', tier: 'schema', type: 'map', nodes: ['a', 'b'], edges: [{ from: 'a', to: 'b', label: 'x' }] };
const FLOW = { id: 'f', title: 'F', tier: 'schema', type: 'flow', participants: ['a', 'b'], steps: [{ from: 'a', to: 'b', label: 'go', anchor: { path: 'src/a.js', symbol: 'go' } }] };
const SKETCH = { id: 's', title: 'S', tier: 'sketch', nodes: { A: { element: 'a' }, B: { anchor: { path: 'src/b.js', symbol: 'b' } } } };
const SRC = 'flowchart LR\n  A --> B\n';
const h = (v, source) => arrangementHash(v, source);

test('a hash matches ARRANGEMENT_RE', () => {
  for (const [v, s] of [[MAP], [FLOW], [SKETCH, SRC]]) assert.match(h(v, s), ARRANGEMENT_RE);
});

test('fragments are material: adding or changing one changes the hash', () => {
  const frag = { kind: 'opt', label: 'x', first: 0, last: 0 };
  const withFrag = { ...FLOW, fragments: [frag] };
  assert.notEqual(h(withFrag), h(FLOW));
  assert.notEqual(h({ ...FLOW, fragments: [{ ...frag, label: 'y' }] }), h(withFrag));
  assert.notEqual(h({ ...FLOW, fragments: [{ ...frag, kind: 'loop' }] }), h(withFrag));
});

test('each IMMATERIAL_VIEW_KEYS key is ignored', () => {
  const extra = { id: 'other', title: 'T', description: 'D', style: 'swimlane', verifiedAt: { commit: null, at: '2026-01-01T00:00:00Z' }, anchorHashes: { 'x.js': HASH }, anchorBlobs: { 'x.js': BLOB } };
  assert.deepEqual([...IMMATERIAL_VIEW_KEYS].sort(), Object.keys(extra).sort());
  for (const [k, value] of Object.entries(extra)) assert.equal(h({ ...FLOW, [k]: value }), h(FLOW), k);
  assert.equal(h({ ...FLOW, style: undefined }), h(FLOW));
});

test('anchor hash and blob are ignored on a step and on a sketch node; the anchor itself is not', () => {
  const step = (a) => ({ ...FLOW, steps: [{ ...FLOW.steps[0], anchor: a }] });
  assert.equal(h(step({ path: 'src/a.js', symbol: 'go', hash: HASH, blob: BLOB })), h(FLOW));
  assert.notEqual(h(step({ path: 'src/a.js', symbol: 'other' })), h(FLOW));
  const node = (a) => ({ ...SKETCH, nodes: { ...SKETCH.nodes, B: { anchor: a } } });
  assert.equal(h(node({ path: 'src/b.js', symbol: 'b', hash: HASH, blob: BLOB }), SRC), h(SKETCH, SRC));
  assert.notEqual(h(node({ path: 'src/c.js', symbol: 'b' }), SRC), h(SKETCH, SRC));
});

test('object key order is ignored; array order is not', () => {
  const shuffled = { edges: [{ label: 'x', to: 'b', from: 'a' }], nodes: ['a', 'b'], type: 'map', tier: 'schema', title: 'M', id: 'm' };
  assert.equal(h(shuffled), h(MAP));
  assert.notEqual(h({ ...MAP, nodes: ['b', 'a'] }), h(MAP));
  assert.notEqual(h({ ...FLOW, participants: ['b', 'a'] }), h(FLOW));
});

test('a material field changes the hash', () => {
  assert.notEqual(h({ ...MAP, edges: [...MAP.edges, { from: 'b', to: 'a' }] }), h(MAP));
  assert.notEqual(h({ ...FLOW, steps: [{ ...FLOW.steps[0], label: 'other' }] }), h(FLOW));
  assert.notEqual(h({ ...SKETCH, nodes: { ...SKETCH.nodes, A: { element: 'b' } } }, SRC), h(SKETCH, SRC));
});

test('source: CRLF, trailing whitespace and blank lines are ignored; indentation and text are not', () => {
  const base = h(SKETCH, SRC);
  assert.equal(h(SKETCH, 'flowchart LR\r\n  A --> B   \r\n\r\n\r\n'), base);
  assert.notEqual(h(SKETCH, 'flowchart LR\n    A --> B\n'), base);
  assert.notEqual(h(SKETCH, 'flowchart LR\n  A --> C\n'), base);
  const canvas = { id: 'c', title: 'C', tier: 'canvas' };
  assert.notEqual(h(canvas, '<div>a</div>'), h(canvas, '<div>b</div>'));
});

test('a schema view ignores a stray source', () => {
  assert.equal(h(MAP, 'anything'), h(MAP));
});

test('a sketch node named hash or blob is material: remapping it changes the hash', () => {
  for (const id of ['hash', 'blob']) {
    const sketch = (element) => ({ ...SKETCH, nodes: { ...SKETCH.nodes, [id]: { element } } });
    assert.notEqual(h(sketch('b'), SRC), h(sketch('a'), SRC), id);
  }
});

test('sketch edges are material; an edge anchor\'s hash and blob are not', () => {
  const edge = (a) => ({ ...SKETCH, edges: [{ from: 'A', to: 'B', anchor: a }] });
  const base = edge({ path: 'src/b.js', symbol: 'go' });
  assert.notEqual(h(base, SRC), h(SKETCH, SRC), 'mapping an edge changes the arrangement');
  assert.equal(h(edge({ path: 'src/b.js', symbol: 'go', hash: HASH, blob: BLOB }), SRC), h(base, SRC));
  assert.notEqual(h(edge({ path: 'src/b.js', symbol: 'other' }), SRC), h(base, SRC));
  assert.notEqual(h({ ...base, edges: [{ ...base.edges[0], label: 'x' }] }, SRC), h(base, SRC));
});
