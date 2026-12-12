// Statuses (docs/anchors.md → Statuses): one anchor's, then the worst over an element or a view.
import { isStructuralOwner } from '../model/refs.js';
import { isLegacyHash } from '../model/schema.js';

/**
 * Worst first. An element is the worst of its anchors; a view the worst over its elements and its own anchors. `planned`
 * occurs only inside a transition (docs/anchors.md → Planned anchors): calm, so it never reads stale or blocks a stamp.
 */
export const STATUS_ORDER = ['missing', 'ambiguous', 'differs', 'changed', 'unreachable', 'unsupported', 'planned', 'unverified', 'ok'];
/** A view's status: `invalid` (it has error problems) or one of STATUS_ORDER. */
export const VIEW_STATUSES = ['invalid', ...STATUS_ORDER];
/** The statuses that mean the description no longer matches the code. `differs` is only ever a class-view or sequence-view item's: the code has it, but not as the view says. */
export const STALE = ['missing', 'ambiguous', 'differs', 'changed'];
/** The statuses stamping refuses: nothing to hash. */
export const UNSTAMPABLE = ['missing', 'ambiguous', 'differs'];
/** Why stamping refuses each UNSTAMPABLE status, as the STAMP_REFUSED cause says it. */
export const STAMP_CAUSE = {
  missing: 'anchors that name no file or definition, and class-view items the code lacks: re-anchor or fix them to what exists now, or delete the element if its component is gone',
  ambiguous: 'anchors whose name matches more than one definition: anchor a name only one definition has',
  differs: 'class-view or sequence-view items the code contradicts (kind, visibility, signature, relation, or a call the caller does not make): fix the view, or draft it again',
};

/** The worst of `statuses`; `ok` for none (nothing anchored cannot drift). */
export function worst(statuses) {
  let i = STATUS_ORDER.length - 1;
  for (const s of statuses) i = Math.min(i, STATUS_ORDER.indexOf(s));
  return STATUS_ORDER[i];
}

/**
 * One anchor's status from its resolved location and the hash stored with it. A stored hash is compared only within its
 * own scheme: an unmarked (old-scheme) one with the location's `legacyHash`, a `v2:` one with its `hash`.
 */
export function anchorStatus(location, stored) {
  if (location.state !== 'resolved') return location.state;
  if (!stored) return 'unverified';
  const current = isLegacyHash(stored) ? location.legacyHash : location.hash;
  return stored === current ? 'ok' : 'changed';
}

/**
 * The status of one anchor use by its owner. A class-view anchor (type, member or relation) and a sequence-view anchor (message or
 * participant) are structural: when one resolves it reads `ok`, never `changed`; its drift is its conformance to the code facts,
 * never a body hash (docs/anchors.md → Statuses).
 */
export function useStatus(location, stored, owner) {
  if (isStructuralOwner(owner) && location.state === 'resolved') return 'ok';
  return anchorStatus(location, stored);
}
