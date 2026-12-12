import assert from 'node:assert/strict';
import test from 'node:test';
import { callMatches, calleeNames, checkSequenceView } from '../src/anchors/sequenceCheck.js';
import { pairSequence } from '../src/model/viewDiff.js';

// Pure conformance rules of a sequence view over canned CodeFacts (docs/sequence-views.md → Items and statuses). Invariants, one
// per test:
// 9.  name-level matching (decision 5): a callee matches as written or by its last segment, the receiver is ignored, `new X` calls X;
// 10. innermost-definition attribution does not hide a call made inside a definition nested in the caller;
// 11. diverged = the caller resolves without the call: `differs`, the reason naming the symbol, the call and the calls found;
// 12. only checkable messages get items (call + anchor, never a return), and a caller anchor that is gone speaks for itself;
// 13. unknown is never passed off as verified: text fallback, no symbol, a type, a field-like caller, unsupported/unreachable facts;
// 14. the transition rule is per view: planned caller → planned; a differs message is planned unless the same view's base version
//     has its paired message with the same caller and call; another view's base never counts;
// 15. each item's label is `From → To: call`, with the participant's name, else its id.

const CALLER = { path: 'src/checkout.ts', symbol: 'Checkout.pay' };
const C = (callee, extra = {}) => ({ callee, receiver: null, kind: 'call', line: 5, ...extra });
const M = (symbol, calls, extra = {}) => ({ symbol, name: symbol.split('.').pop(), kind: 'method', visibility: 'public', signature: null, line: 3, endLine: 12, calls, ...extra });
const FACTS = (members, extra = {}) => ({ language: 'typescript', approximate: false, types: [{ symbol: 'Checkout', name: 'Checkout', kind: 'class', declared: true, namespace: null, line: 1, endLine: 20, supertypes: [], members }], declarations: [], imports: null, ...extra });
const PARTS = [{ id: 'api', name: 'Checkout' }, { id: 'gw', type: { view: 'cls', type: 'gateway' } }];
const VIEW = (messages, id = 'seq') => ({ id, title: 'S', tier: 'schema', type: 'sequence', participants: PARTS, messages });
const MSG = (call, extra = {}) => ({ from: 'api', to: 'gw', label: call, call, anchor: CALLER, ...extra });

function run(view, facts, { state = 'resolved', planned = false, pairing = null } = {}) {
  const keyOf = (a) => (a?.path ? `self\0${a.path}${a.symbol ? `#${a.symbol}` : ''}` : null);
  return checkSequenceView(view, {
    locationOf: () => ({ state, planned }),
    factsOf: (a) => (typeof facts === 'function' ? facts(a) : facts),
    sourceOf: () => 'self', keyOf, pairing,
  });
}
const one = (calls, call, opts) => run(VIEW([MSG(call)]), FACTS([M('Checkout.pay', calls)]), opts)[0];

test('a call matches by its callee as written or by the last segment, whatever the receiver; new X is a call to X', () => {
  const ok = one([C('log', { line: 4 }), C('charge', { receiver: 'this.gateway', line: 7 })], 'charge');
  assert.deepEqual([ok.status, ok.line, ok.endLine, ok.reason], ['ok', 7, 7, null]);
  assert.equal(one([C('lib::build')], 'build').status, 'ok');
  assert.equal(one([C('lib::build')], 'lib::build').status, 'ok');
  assert.equal(one([C('\\strlen')], 'strlen').status, 'ok');
  assert.equal(one([C('a.b.charge')], 'charge').status, 'ok');
  assert.equal(one([C('$x->charge')], 'charge').status, 'ok');
  assert.equal(one([C('\\Foo\\Receipt', { kind: 'new' })], 'Receipt').status, 'ok');
  assert.equal(one([C('Receipt', { kind: 'new' })], 'Receipt').status, 'ok');
  assert.equal(one([C('charged')], 'charge').status, 'differs', 'a name is matched whole, never as a prefix');
  assert.deepEqual(calleeNames('\\Foo\\Bar'), ['Foo\\Bar', 'Bar']);
  assert.deepEqual(calleeNames('charge'), ['charge']);
  assert.equal(callMatches(C('a . b'), 'a.b'), true, 'whitespace in a callee is collapsed');
});

test('a call made inside a definition nested in the caller\'s line range counts for the caller', () => {
  const facts = FACTS([M('Checkout.pay', [C('log')])], { declarations: [M('Checkout.pay.inner', [C('notify', { line: 6 })], { kind: 'function', line: 5, endLine: 7 }), M('elsewhere', [C('refund', { line: 30 })], { kind: 'function', line: 30, endLine: 31 })] });
  const r = run(VIEW([MSG('notify'), MSG('refund')]), facts);
  assert.deepEqual([r[0].status, r[0].line], ['ok', 6]);
  assert.equal(r[1].status, 'differs', 'a definition outside the caller does not lend it its calls');
});

test('a caller that resolves without the call differs; the reason names the symbol, the call and the calls found', () => {
  const r = one([C('log', { receiver: 'audit' }), C('a.b.save'), C('log')], 'charge');
  assert.equal(r.status, 'differs');
  assert.equal(r.reason, 'Checkout.pay does not call charge (it calls log, save)');
  assert.deepEqual([r.line, r.endLine], [3, 12], 'the caller\'s range');
  const many = one(Array.from({ length: 10 }, (_, i) => C(`f${i}`)), 'charge');
  assert.match(many.reason, /\(it calls f0, f1, f2, f3, f4, f5, f6, f7…\)$/);
  assert.match(one([], 'charge').reason, /\(it makes no call\)$/);
});

test('no item without a call or an anchor, for a return, or when the caller anchor reads missing or ambiguous', () => {
  const facts = FACTS([M('Checkout.pay', [C('charge')])]);
  assert.deepEqual(run(VIEW([MSG('charge', { call: undefined }), { from: 'gw', to: 'api', label: 'r', kind: 'return', anchor: CALLER }, MSG('charge', { anchor: undefined })]), facts), []);
  assert.deepEqual(run(VIEW([MSG('charge', { kind: 'return' })]), facts), [], 'a return is never checked, even carrying a call');
  assert.deepEqual(run(VIEW([MSG('charge')]), facts, { state: 'missing' }), []);
  assert.deepEqual(run(VIEW([MSG('charge')]), facts, { state: 'ambiguous' }), []);
  assert.deepEqual(run(VIEW([MSG('charge'), MSG('charge', { kind: 'async' })]), facts).map((i) => [i.owner, i.status]), [[{ view: 'seq', message: 0 }, 'ok'], [{ view: 'seq', message: 1 }, 'ok']]);
});

test('unknown is unsupported: text fallback (approximate), no symbol, a type, a field-like caller; unsupported and unreachable facts pass through', () => {
  const approx = run(VIEW([MSG('charge')]), FACTS([M('Checkout.pay', null)], { language: 'text', approximate: true }))[0];
  assert.deepEqual([approx.status, approx.approximate], ['unsupported', true]);
  assert.match(approx.reason, /text match/);
  const nosym = run(VIEW([MSG('charge', { anchor: { path: CALLER.path } })]), FACTS([]))[0];
  assert.deepEqual([nosym.status, nosym.approximate], ['unsupported', false]);
  assert.match(nosym.reason, /anchor the calling method/);
  const type = run(VIEW([MSG('charge', { anchor: { path: CALLER.path, symbol: 'Checkout' } })]), FACTS([M('Checkout.pay', [C('charge')])]))[0];
  assert.equal(type.status, 'unsupported');
  assert.match(type.reason, /anchor the calling method/);
  const field = run(VIEW([MSG('charge', { anchor: { path: CALLER.path, symbol: 'Checkout.handler' } })]), FACTS([M('Checkout.handler', [], { kind: 'property' })]))[0];
  assert.equal(field.status, 'unsupported');
  assert.match(field.reason, /field, property, constant or event/);
  assert.equal(run(VIEW([MSG('charge')]), FACTS([M('Checkout.other', [])]))[0].status, 'unsupported', 'no definition of that name');
  assert.equal(run(VIEW([MSG('charge')]), FACTS([M('Checkout.pay', null)]))[0].status, 'unsupported', 'calls not known for the language');
  assert.deepEqual(['status', 'reason'].map((k) => run(VIEW([MSG('charge')]), { unsupported: 'too big' })[0][k]), ['unsupported', 'too big']);
  assert.deepEqual(['status', 'reason'].map((k) => run(VIEW([MSG('charge')]), { unreachable: 'cc is down' })[0][k]), ['unreachable', 'cc is down']);
});

test('in a transition: a planned caller is planned; a differs message is planned unless its paired base message has the same caller and call, per view', () => {
  const facts = FACTS([M('Checkout.pay', [C('log')])]);
  const planned = run(VIEW([MSG('charge')]), facts, { planned: true })[0];
  assert.deepEqual([planned.status, planned.reason], ['planned', 'caller Checkout.pay is not built yet']);

  const after = VIEW([MSG('charge'), MSG('refund', { label: 'refund' })]);
  // The base claimed charge from this caller: it was built, and is no longer → diverged.
  const same = run(after, facts, { pairing: pairSequence(VIEW([MSG('charge')]), after) });
  assert.deepEqual(same.map((i) => i.status), ['differs', 'planned']);
  assert.equal(same[1].reason, 'not built yet');
  // The pair's call changed in the transition: not built yet.
  const changed = run(after, facts, { pairing: pairSequence(VIEW([MSG('settle', { label: 'charge' })]), after) });
  assert.deepEqual(changed.map((i) => i.status), ['planned', 'planned']);
  // The pair's caller changed: not built yet.
  const moved = run(after, facts, { pairing: pairSequence(VIEW([MSG('charge', { anchor: { path: 'src/old.ts', symbol: 'Old.pay' } })]), after) });
  assert.equal(moved[0].status, 'planned');
  // A base that lacks the view: every message is new.
  assert.deepEqual(run(after, facts, { pairing: pairSequence(null, after) }).map((i) => i.status), ['planned', 'planned']);
  // Built in the code: ok whatever the base.
  assert.equal(run(after, FACTS([M('Checkout.pay', [C('charge')])]), { pairing: pairSequence(null, after) })[0].status, 'ok');

  // Two views: A's base claims charge from this caller and the code lacks it; the transition adds the same message to B.
  const viewA = VIEW([MSG('charge')], 'a');
  const baseB = VIEW([MSG('log', { label: 'log' })], 'b');
  const viewB = VIEW([MSG('log', { label: 'log' }), MSG('charge')], 'b');
  assert.equal(run(viewA, facts, { pairing: pairSequence(viewA, viewA) })[0].status, 'differs');
  assert.deepEqual(run(viewB, facts, { pairing: pairSequence(baseB, viewB) }).map((i) => i.status), ['ok', 'planned']);
});

test('each item\'s label is From → To: call, with the participant\'s name or else its id', () => {
  const r = run(VIEW([MSG('charge'), MSG('charge', { from: 'gw', to: 'api' })]), FACTS([M('Checkout.pay', [C('charge')])]));
  assert.deepEqual(r.map((i) => i.label), ['Checkout → gw: charge', 'gw → Checkout: charge']);
  assert.equal(r[0].ref, 'src/checkout.ts#Checkout.pay');
});
