// Statuses (docs/anchors.md → Statuses): one anchor's, then the worst over an element or a view.
import { isLegacyHash } from '../model/schema.js';

/**
 * Worst first. An element is the worst of its anchors; a view the worst over its elements and its own anchors. `planned`
 * occurs only inside a transition (docs/anchors.md → Planned anchors): calm, so it never reads stale or blocks a stamp.
 */
export const STATUS_ORDER = ['missing', 'ambiguous', 'changed', 'unreachable', 'unsupported', 'planned', 'unverified', 'ok'];
/** A view's status: `invalid` (it has error problems) or one of STATUS_ORDER. */
export const VIEW_STATUSES = ['invalid', ...STATUS_ORDER];
/** The statuses that mean the description no longer matches the code. */
export const STALE = ['missing', 'ambiguous', 'changed'];
/** The statuses stamping refuses: nothing to hash. */
export const UNSTAMPABLE = ['missing', 'ambiguous'];
/** Why stamping refuses each UNSTAMPABLE status, as the STAMP_REFUSED cause says it. */
export const STAMP_CAUSE = {
  missing: 'anchors that name no file or definition: re-anchor them to what exists now, or delete the element if its component is gone',
  ambiguous: 'anchors whose name matches more than one definition: anchor a name only one definition has',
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
