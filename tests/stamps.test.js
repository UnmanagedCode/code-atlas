import assert from 'node:assert/strict';
import test from 'node:test';
import { carryElementStamps, carryViewStamps, unstampElement, unstampView } from '../src/model/stamps.js';

const H = '0123456789abcdef';
const B = '0123456789abcdef0123456789abcdef01234567';

test('unstampElement drops hash and blob from every anchor', () => {
  const doc = { id: 'a', anchors: [{ path: 'x.js', symbol: 'f', hash: H, blob: B }, { path: 'y.js', hash: H }] };
  unstampElement(doc);
  assert.deepEqual(doc.anchors, [{ path: 'x.js', symbol: 'f' }, { path: 'y.js' }]);
});

test('unstampView drops stamps by position (an edge anchor\'s too), never a sketch node named hash or blob', () => {
  const sketch = {
    id: 'sk', tier: 'sketch', verifiedAt: { commit: null, at: '2026-01-01T00:00:00Z' },
    nodes: { A: { anchor: { path: 'x.js', hash: H, blob: B } }, hash: { element: 'e' }, blob: { anchor: { path: 'y.js', hash: H } } },
    edges: [{ from: 'A', to: 'hash', anchor: { path: 'z.js', hash: H, blob: B } }],
  };
  unstampView(sketch, 'flowchart LR\n A --> hash --> blob\n');
  assert.deepEqual(sketch, { id: 'sk', tier: 'sketch', nodes: { A: { anchor: { path: 'x.js' } }, hash: { element: 'e' }, blob: { anchor: { path: 'y.js' } } }, edges: [{ from: 'A', to: 'hash', anchor: { path: 'z.js' } }] });

  const flow = { id: 'f', tier: 'schema', type: 'flow', participants: ['a'], steps: [{ from: 'a', to: 'a', label: 's', anchor: { path: 'x.js', hash: H } }] };
  unstampView(flow, undefined);
  assert.deepEqual(flow.steps[0].anchor, { path: 'x.js' });

  const canvas = { id: 'c', tier: 'canvas', anchorHashes: { 'x.js': H }, anchorBlobs: { 'x.js': B } };
  unstampView(canvas, '<a data-atlas-anchor="x.js">x</a>');
  assert.deepEqual(canvas, { id: 'c', tier: 'canvas' });
});

// Invariant: an anchor keeps its stored hash and blob id while its (project, path, symbol) is unchanged, and only then.
test('carryElementStamps keeps the stored stamps of unchanged anchors only', () => {
  const stored = { id: 'a', anchors: [{ path: 'x.js', symbol: 'f', hash: H, blob: B }, { path: 'y.js', hash: 'bad' }] };
  const doc = { id: 'a', anchors: [{ path: 'x.js', symbol: 'f' }, { path: 'x.js', symbol: 'g' }, { path: 'y.js' }] };
  carryElementStamps(doc, stored);
  assert.deepEqual(doc.anchors, [{ path: 'x.js', symbol: 'f', hash: H, blob: B }, { path: 'x.js', symbol: 'g' }, { path: 'y.js' }]);
  const fresh = { id: 'a', anchors: [{ path: 'x.js', symbol: 'f' }] };
  carryElementStamps(fresh, undefined);
  assert.deepEqual(fresh.anchors, [{ path: 'x.js', symbol: 'f' }]);
});

// Invariant: a view keeps a valid verifiedAt (with the stored arrangement recorded) and its anchors' stamps by key, canvas in its maps.
test('carryViewStamps keeps verifiedAt, records the stored arrangement, and carries anchor stamps by key', () => {
  const va = { commit: null, at: '2026-01-01T00:00:00.000Z' };
  const flow = { id: 'f', title: 'F', tier: 'schema', type: 'flow', participants: ['a'], verifiedAt: va, steps: [{ from: 'a', to: 'a', label: 's', anchor: { path: 'x.js', hash: H, blob: B } }] };
  const next = { id: 'f', title: 'F', tier: 'schema', type: 'flow', participants: ['a'], steps: [{ from: 'a', to: 'a', label: 's', anchor: { path: 'x.js' } }, { from: 'a', to: 'a', label: 't', anchor: { path: 'z.js' } }] };
  carryViewStamps(next, { doc: flow, source: null }, undefined);
  assert.deepEqual(next.steps.map((s) => s.anchor), [{ path: 'x.js', hash: H, blob: B }, { path: 'z.js' }]);
  assert.match(next.verifiedAt.arrangement, /^v1:/);
  assert.equal(next.verifiedAt.at, va.at);

  const canvas = { id: 'c', title: 'C', tier: 'canvas', anchorHashes: { 'x.js': H }, anchorBlobs: { 'x.js': B } };
  const cnext = { id: 'c', title: 'C', tier: 'canvas' };
  carryViewStamps(cnext, { doc: canvas, source: '<a data-atlas-anchor="x.js">x</a>' }, '<a data-atlas-anchor="x.js">x</a><b data-atlas-anchor="w.js">w</b>');
  assert.deepEqual([cnext.anchorHashes, cnext.anchorBlobs, cnext.verifiedAt], [{ 'x.js': H }, { 'x.js': B }, undefined]);
});
