import assert from 'node:assert/strict';
import test from 'node:test';
import { STALE, STAMP_CAUSE, STATUS_ORDER, UNSTAMPABLE, anchorStatus, worst } from '../src/anchors/drift.js';

// The status table and the "worst of" aggregation that elements and views use.

const resolved = { state: 'resolved', hash: 'v2:aaaaaaaaaaaaaaaa', line: 1, endLine: 2 };

test('an anchor’s status from its location and stored hash', () => {
  assert.equal(anchorStatus(resolved, 'v2:aaaaaaaaaaaaaaaa'), 'ok');
  assert.equal(anchorStatus(resolved, 'v2:bbbbbbbbbbbbbbbb'), 'changed');
  assert.equal(anchorStatus(resolved, undefined), 'unverified');
  for (const state of ['missing', 'ambiguous', 'unreachable', 'unsupported']) assert.equal(anchorStatus({ state, reason: 'x' }, 'v2:aaaaaaaaaaaaaaaa'), state);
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

test('a v2 stored hash is compared only with the v2 hash', () => {
  // The old-scheme digits equal the stored digits: still `changed`, because the marker puts the stored hash in the v2 scheme.
  const loc = { ...resolved, hash: 'v2:bbbbbbbbbbbbbbbb', legacyHash: 'aaaaaaaaaaaaaaaa' };
  assert.equal(anchorStatus(loc, 'v2:aaaaaaaaaaaaaaaa'), 'changed');
  assert.equal(anchorStatus(loc, 'v2:bbbbbbbbbbbbbbbb'), 'ok');
});

test('a legacy stored hash is ok only when it equals the old-scheme hash of the current body, never via the v2 hash', () => {
  const loc = { ...resolved, hash: 'v2:bbbbbbbbbbbbbbbb', legacyHash: 'aaaaaaaaaaaaaaaa' };
  assert.equal(anchorStatus(loc, 'aaaaaaaaaaaaaaaa'), 'ok');
  assert.equal(anchorStatus(loc, 'bbbbbbbbbbbbbbbb'), 'changed', 'the v2 digits do not match an unmarked hash');
  assert.equal(anchorStatus({ ...resolved, hash: 'v2:aaaaaaaaaaaaaaaa' }, 'aaaaaaaaaaaaaaaa'), 'changed', 'no legacyHash computed: never ok');
});

test('planned is calm: after unsupported, before unverified, never stale or unstampable', () => {
  // Invariant: a `planned` anchor never blocks a stamp, never reads stale, and loses to every non-calm status in `worst`.
  assert.equal(STATUS_ORDER.indexOf('planned'), STATUS_ORDER.indexOf('unsupported') + 1);
  assert.equal(STATUS_ORDER.indexOf('planned') + 1, STATUS_ORDER.indexOf('unverified'));
  assert.ok(!STALE.includes('planned') && !UNSTAMPABLE.includes('planned'));
  assert.equal(worst(['planned', 'unsupported']), 'unsupported');
  assert.equal(worst(['ok', 'unverified', 'planned']), 'planned');
  assert.equal(anchorStatus({ state: 'planned', reason: 'x' }, undefined), 'planned');
});
