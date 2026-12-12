import { describe, expect, it } from 'vitest';
import { STALE, VIEW_STATUSES } from '@shared/anchors/drift.js';
import { KINDS } from '@shared/model/schema.js';
import { KIND_INFO } from './kinds';
import { STATUS_INFO, isStale } from './status';

describe('display vocabularies', () => {
  it('has a display entry for exactly the backend\'s kinds and statuses', () => {
    expect(Object.keys(KIND_INFO).sort()).toEqual([...KINDS].sort());
    expect(Object.keys(STATUS_INFO).sort()).toEqual([...VIEW_STATUSES].sort());
  });

  // Invariant: the statuses that mean the description no longer matches the code are exactly these four, `differs` (a class item the
  // code contradicts) among them; a calm status is never stale.
  it('isStale is exactly missing, ambiguous, differs and changed', () => {
    expect([...STALE].sort()).toEqual(['ambiguous', 'changed', 'differs', 'missing']);
    expect(VIEW_STATUSES.filter((s) => isStale(s)).sort()).toEqual(['ambiguous', 'changed', 'differs', 'missing']);
    for (const s of ['planned', 'unverified', 'ok', 'unsupported', 'unreachable', 'invalid']) expect(isStale(s)).toBe(false);
  });
});
