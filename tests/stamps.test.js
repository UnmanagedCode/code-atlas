import assert from 'node:assert/strict';
import test from 'node:test';
import { unstampElement, unstampView } from '../src/model/stamps.js';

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
