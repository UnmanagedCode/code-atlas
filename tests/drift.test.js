import assert from 'node:assert/strict';
import test from 'node:test';
import { STALE, STAMP_CAUSE, STATUS_ORDER, UNSTAMPABLE, anchorStatus, worst } from '../src/anchors/drift.js';

// The status table and the "worst of" aggregation that elements and views use.

const resolved = { state: 'resolved', hash: 'aaaaaaaaaaaaaaaa', line: 1, endLine: 2 };

test('an anchor’s status from its location and stored hash', () => {
  assert.equal(anchorStatus(resolved, 'aaaaaaaaaaaaaaaa'), 'ok');
  assert.equal(anchorStatus(resolved, 'bbbbbbbbbbbbbbbb'), 'changed');
  assert.equal(anchorStatus(resolved, undefined), 'unverified');
  for (const state of ['missing', 'ambiguous', 'unreachable', 'unsupported']) assert.equal(anchorStatus({ state, reason: 'x' }, 'aaaaaaaaaaaaaaaa'), state);
});

test('worst picks the earliest in STATUS_ORDER; nothing anchored is ok', () => {
  assert.equal(worst([]), 'ok');
  assert.equal(worst(['ok', 'unverified']), 'unverified');
  assert.equal(worst(['unsupported', 'changed', 'unreachable']), 'changed');
  assert.equal(worst(['ok', 'missing', 'ambiguous']), 'missing');
  assert.deepEqual(STATUS_ORDER.slice(0, STALE.length), STALE, 'the stale statuses are the worst ones');
});

test('every UNSTAMPABLE status has a stamp-cause wording, and only those', () => {
  assert.deepEqual(Object.keys(STAMP_CAUSE).sort(), [...UNSTAMPABLE].sort());
  for (const status of UNSTAMPABLE) assert.ok(STAMP_CAUSE[status].length > 0, status);
});
