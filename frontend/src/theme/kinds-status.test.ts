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

  it('isStale is exactly STALE', () => {
    for (const s of VIEW_STATUSES) expect(isStale(s)).toBe((STALE as string[]).includes(s));
  });
});
