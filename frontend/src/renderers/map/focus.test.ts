import { describe, expect, it } from 'vitest';
import type { MapDoc } from '@/lib/types';
import { focusDoc } from './focus';
import { edgeIdOf, mapNodes, toElkGraph } from './toElkGraph';

const doc: MapDoc = {
  id: 'm', title: 'M', tier: 'schema', type: 'map',
  nodes: ['a', 'b', 'c', 'd', 'e', 'lone'],
  groups: [{ id: 'g', label: 'G', kind: 'boundary', members: ['a', 'b'] }],
  edges: [
    { from: 'a', to: 'b', label: 'ab' },
    { from: 'c', to: 'a', label: 'ca' },
    { from: 'b', to: 'c', label: 'bc' },
    { from: 'd', to: 'e', label: 'de' },
    { from: 'a', to: 'ghost', label: 'dropped' },
  ],
} as MapDoc;

describe('focusDoc', () => {
  it('keeps the node, its neighbours and only the node\'s own edges, at their stored indices', () => {
    const f = focusDoc(doc, 'a');
    expect(mapNodes(f)).toEqual(['a', 'b', 'c']);
    expect(f.groups).toEqual([]);
    const elk = toElkGraph(f, () => undefined);
    // The stored indices survive: ab=0 and ca=1 touch a; bc (between neighbours), de and the dangling edge are gone.
    expect(elk.edges?.map((e) => e.id)).toEqual([edgeIdOf(0), edgeIdOf(1)]);
    expect(elk.children?.map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });

  it('a node with no edges focuses alone; an unknown ref yields the whole map unchanged', () => {
    expect(mapNodes(focusDoc(doc, 'lone'))).toEqual(['lone']);
    expect(focusDoc(doc, 'nope')).toBe(doc);
  });
});
