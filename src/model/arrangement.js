// A view's arrangement: what it shows, hashed when a stamp records it (docs/anchors.md → Arrangement).
import { createHash } from 'node:crypto';
import { normalize } from '../anchors/symbols.js';
import { SOURCE_EXT } from './schema.js';

/** View keys outside the arrangement: naming, a flow's layout switch, and what only a stamp writes. */
export const IMMATERIAL_VIEW_KEYS = ['id', 'title', 'description', 'style', 'verifiedAt', 'anchorHashes', 'anchorBlobs'];
// Below the top level, only a stamp writes these, as strings on an anchor. A string value is the test: a sketch's `nodes`
// are keyed by Mermaid node ids, where `hash` and `blob` are valid ids, and each entry there is an object.
const STAMP_KEYS = ['hash', 'blob'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `v` with object keys sorted and string-valued `drop` keys removed at every depth; array order is kept. */
function canonical(v, drop) {
  if (Array.isArray(v)) return v.map((x) => canonical(x, drop));
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.keys(v).filter((k) => !(drop.includes(k) && typeof v[k] === 'string')).sort().map((k) => [k, canonical(v[k], drop)]));
}

/** `v1:` + 16 hex of the view document's arrangement and, for a sketch or canvas, its normalised source. */
export function arrangementHash(view, source) {
  const doc = Object.fromEntries(Object.entries(canonical(view, STAMP_KEYS)).filter(([k]) => !IMMATERIAL_VIEW_KEYS.includes(k)));
  const src = SOURCE_EXT[view?.tier] && typeof source === 'string' ? normalize(source).lines.join('\n') : null;
  return `v1:${createHash('sha256').update(JSON.stringify([doc, src]), 'utf8').digest('hex').slice(0, 16)}`;
}
