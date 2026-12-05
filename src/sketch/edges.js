// A sketch's edges as Mermaid lists them, and how an `edges` mapping picks one. Shared by the backend's parser worker
// and the viewer; imports no Mermaid (the caller injects it), so each side uses its own build.
import { EDGE_FAMILIES, familyOf } from './families.js';

/** An edge's text as mappings and listings compare it: whitespace collapsed, trimmed. */
export const edgeText = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * The edges of `source` from Mermaid's own edge list: `{family, edges: [{id, from, to, label}]}`. Edge ids are
 * resolved here, never parsed from rendered strings. Families outside EDGE_FAMILIES list no edges. A Mermaid whose
 * internals changed throws: a broken lookup must not read as "no edges".
 */
export async function diagramEdges(mermaid, source) {
  const diagram = await mermaid.mermaidAPI.getDiagramFromText(source);
  const family = familyOf(diagram.type);
  if (!EDGE_FAMILIES.includes(family)) return { family, edges: [] };
  const db = diagram.db;
  // The state renderer extracts the root document before it reads the data; so does this, to list what is drawn.
  if (family === 'state') db.extract(db.getRootDocV2());
  const edges = db.getData().edges.map((e) => ({ id: e.id, from: e.start, to: e.end, label: edgeText(e.label) }));
  return { family, edges };
}

/**
 * Picks the edge a mapping `{from, to, label?}` stands for: `{id}`, `{none: true, labels}` or `{many: n, labels}`.
 * `labels` is the labels of the edges between the two nodes, for messages.
 *
 * @param {{from: string, to: string, label?: string}} mapping
 * @param {{id: string, from: string, to: string, label: string}[]} edges
 * @returns {{id?: string, none?: true, many?: number, labels?: string[]}}
 */
export function matchEdge({ from, to, label }, edges) {
  const between = edges.filter((e) => e.from === from && e.to === to);
  const labels = between.map((e) => e.label);
  const hit = label === undefined ? between : between.filter((e) => e.label === edgeText(label));
  if (hit.length === 0) return { none: true, labels };
  if (hit.length > 1) return { many: hit.length, labels };
  return { id: hit[0].id };
}
