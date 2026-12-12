// What only a stamp writes, how a put drops it from its input, and how the stored stamps carry over (docs/protocol.md →
// Write rules). The puts, a transition's after picture and apply_transition share these.
import { anchorKey } from './anchorString.js';
import { arrangementHash } from './arrangement.js';
import { viewAnchors } from './refs.js';
import { BLOB_RE, HASH_RE, cleanVerifiedAt } from './schema.js';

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

/**
 * Carries the stamps of `stored` (the stored element document, or undefined) over to `doc`, an unstamped element: an
 * anchor keeps its hash and blob id while its `(project, path, symbol)` is unchanged. Mutates `doc`.
 */
export function carryElementStamps(doc, stored) {
  if (!Array.isArray(doc.anchors) || !Array.isArray(stored?.anchors)) return;
  const stamps = new Map(stored.anchors.filter((a) => isObj(a) && typeof a.path === 'string' && HASH_RE.test(a.hash ?? '')).map((a) => [anchorKey(a), a]));
  for (const a of doc.anchors) {
    if (!isObj(a) || typeof a.path !== 'string' || !stamps.has(anchorKey(a))) continue;
    const old = stamps.get(anchorKey(a));
    a.hash = old.hash;
    if (BLOB_RE.test(old.blob ?? '')) a.blob = old.blob;
  }
}

/**
 * Carries the stamps of `stored` (`{doc, source}` of the stored view, or undefined) over to `doc`, an unstamped view whose
 * source is `source`: a valid `verifiedAt` (recording the stored arrangement when the stamp predates arrangement hashes,
 * so a change made now reads rearranged) and each view anchor's hash and blob id while its key is unchanged. Mutates `doc`.
 */
export function carryViewStamps(doc, stored, source) {
  if (!stored?.doc) return;
  const va = cleanVerifiedAt(stored.doc.verifiedAt);
  if (va) doc.verifiedAt = va.arrangement ? va : { ...va, arrangement: arrangementHash(stored.doc, stored.source) };
  const old = new Map();
  for (const was of viewAnchors(stored.doc, stored.source)) if (was.anchor && HASH_RE.test(was.hash ?? '') && typeof was.anchor.path === 'string') old.set(anchorKey(was.anchor), was);
  for (const now of viewAnchors(doc, source)) {
    if (!now.anchor || typeof now.anchor.path !== 'string' || !old.has(anchorKey(now.anchor))) continue;
    const was = old.get(anchorKey(now.anchor));
    const hasBlob = BLOB_RE.test(was.blob ?? '');
    if (doc.tier === 'canvas') {
      (doc.anchorHashes ??= {})[anchorKey(now.anchor)] = was.hash;
      if (hasBlob) (doc.anchorBlobs ??= {})[anchorKey(now.anchor)] = was.blob;
    } else {
      now.anchor.hash = was.hash;
      if (hasBlob) now.anchor.blob = was.blob;
    }
  }
}
