// What only a stamp writes, and how a put drops it from its input (docs/protocol.md → put_elements, put_view).
import { viewAnchors } from './refs.js';

/** View keys only `check {stamp: true}` writes. */
export const VIEW_STAMP_KEYS = ['verifiedAt', 'anchorHashes', 'anchorBlobs'];
/** Anchor keys only `check {stamp: true}` writes. */
export const ANCHOR_STAMP_KEYS = ['hash', 'blob'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const dropAnchorStamps = (a) => { if (isObj(a)) for (const k of ANCHOR_STAMP_KEYS) delete a[k]; };

/** Drops `hash` and `blob` from every anchor of an element document. Mutates `doc`, which the caller owns. */
export function unstampElement(doc) {
  if (Array.isArray(doc.anchors)) doc.anchors.forEach(dropAnchorStamps);
}

/**
 * Drops a view document's stamp fields: the top-level ones and `hash`/`blob` on each anchor `viewAnchors` finds. Position,
 * never key name: a sketch node may be named `hash` or `blob`. Canvas anchors are parsed strings; their stamps live in the
 * top-level keys. Mutates `doc`, which the caller owns.
 */
export function unstampView(doc, source) {
  for (const k of VIEW_STAMP_KEYS) delete doc[k];
  if (doc.tier === 'canvas') return;
  for (const va of viewAnchors(doc, source)) dropAnchorStamps(va.anchor);
}
