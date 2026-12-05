import assert from 'node:assert/strict';
import test from 'node:test';
import { edgeText, matchEdge } from '../src/sketch/edges.js';

// matchEdge picks the edge a mapping stands for out of a canned edge list (no Mermaid).
const edge = (id, from, to, label = '') => ({ id, from, to, label });

test('the only edge between two nodes matches without a label', () => {
  assert.deepEqual(matchEdge({ from: 'A', to: 'B' }, [edge('e1', 'A', 'B', 'go'), edge('e2', 'B', 'C')]), { id: 'e1' });
});

test('several edges between two nodes need a label, matched after collapsing whitespace', () => {
  const edges = [edge('e1', 'A', 'B', 'read'), edge('e2', 'A', 'B', 'two words')];
  assert.deepEqual(matchEdge({ from: 'A', to: 'B' }, edges), { many: 2, labels: ['read', 'two words'] });
  assert.deepEqual(matchEdge({ from: 'A', to: 'B', label: '  two \n words ' }, edges), { id: 'e2' });
  assert.equal(edgeText(' a \t b\n'), 'a b');
});

test('no edge, the reverse direction, or a wrong label is none, with the pair\'s labels', () => {
  const edges = [edge('e1', 'A', 'B', 'go')];
  assert.deepEqual(matchEdge({ from: 'B', to: 'A' }, edges), { none: true, labels: [] });
  assert.deepEqual(matchEdge({ from: 'A', to: 'B', label: 'stop' }, edges), { none: true, labels: ['go'] });
});

test('edges with equal labels stay ambiguous', () => {
  const edges = [edge('e1', 'A', 'B', 'x'), edge('e2', 'A', 'B', 'x')];
  assert.deepEqual(matchEdge({ from: 'A', to: 'B', label: 'x' }, edges), { many: 2, labels: ['x', 'x'] });
});
