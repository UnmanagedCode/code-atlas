// Neighbourhood focus: the map reduced to one element and the elements it shares an edge with. Pure.
import type { Edge, MapDoc } from '@/lib/types';
import { mapNodes } from './toElkGraph';

/**
 * `doc` showing only `ref` and its neighbours (its nodes, in the map's order), without groups, and only the edges to
 * and from `ref`. The edge list keeps its length: the other edges become holes, which `toElkGraph` drops while keeping
 * stored indices, so every label still maps back by index. `doc` itself when `ref` is not one of its nodes.
 */
export function focusDoc(doc: MapDoc, ref: string): MapDoc {
  const nodes = mapNodes(doc);
  if (!nodes.includes(ref)) return doc;
  const keep = new Set([ref]);
  for (const e of Array.isArray(doc.edges) ? doc.edges : []) {
    if (!e || typeof e !== 'object') continue;
    if (e.from === ref) keep.add(e.to);
    else if (e.to === ref) keep.add(e.from);
  }
  const edges = (Array.isArray(doc.edges) ? doc.edges : []).map((e) => (e && typeof e === 'object' && (e.from === ref || e.to === ref) ? e : (null as unknown as Edge)));
  return { ...doc, nodes: nodes.filter((n) => keep.has(n)), groups: [], edges };
}
