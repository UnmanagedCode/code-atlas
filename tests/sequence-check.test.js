import assert from 'node:assert/strict';
import test from 'node:test';
import { codeFacts } from '../src/anchors/facts.js';
import { callMatches, calleeNames, checkSequenceView, messageKeys } from '../src/anchors/sequenceCheck.js';

// Pure conformance rules of a sequence view over canned CodeFacts (docs/sequence-views.md → Items and statuses). Invariants, one
// per test:
// 9.  name-level matching (decision 5): a callee matches as written or by its last segment, the receiver is ignored, `new X` calls X;
// 10. innermost-definition attribution does not hide a call made inside a local function or closure nested in the caller, and a
//     type declared inside the caller (its methods, whatever sits in it) never lends the caller its calls;
// 11. diverged = the caller resolves without the call: `differs`, the reason naming the symbol, the call and the calls found;
// 12. only checkable messages get items (call + anchor, never a return), and a caller anchor that is gone, invalid, unsupported or
//     unreachable speaks for itself: no item, never ok or differs;
// 13. unknown is never passed off as verified: text fallback, no symbol, a type, a field-like caller, unsupported/unreachable facts;
// 14. the transition rule is per view and by key: planned caller → planned; a differs message is planned only when the same
//     view's base version has no message with its caller anchor and call (a label, endpoint or duplicate edit keeps the key, so a
//     lost call still reads differs); another view's base never counts;
// 15. each item's label is `From → To: call`, with the participant's name, else its id.

const CALLER = { path: 'src/checkout.ts', symbol: 'Checkout.pay' };
const C = (callee, extra = {}) => ({ callee, receiver: null, kind: 'call', line: 5, ...extra });
const M = (symbol, calls, extra = {}) => ({ symbol, name: symbol.split('.').pop(), kind: 'method', visibility: 'public', signature: null, line: 3, endLine: 12, calls, ...extra });
const FACTS = (members, extra = {}) => ({ language: 'typescript', approximate: false, types: [{ symbol: 'Checkout', name: 'Checkout', kind: 'class', declared: true, namespace: null, line: 1, endLine: 20, supertypes: [], members }], declarations: [], imports: null, ...extra });
const PARTS = [{ id: 'api', name: 'Checkout' }, { id: 'gw', type: { view: 'cls', type: 'gateway' } }];
const VIEW = (messages, id = 'seq') => ({ id, title: 'S', tier: 'schema', type: 'sequence', participants: PARTS, messages });
const MSG = (call, extra = {}) => ({ from: 'api', to: 'gw', label: call, call, anchor: CALLER, ...extra });

const keyOf = (a) => (a?.path ? `self\0${a.path}${a.symbol ? `#${a.symbol}` : ''}` : null);
function run(view, facts, { state = 'resolved', planned = false, base, location } = {}) {
  return checkSequenceView(view, {
    locationOf: location ?? (() => ({ state, planned })),
    factsOf: (a) => (typeof facts === 'function' ? facts(a) : facts),
    sourceOf: () => 'self', keyOf, baseCalls: base === undefined ? null : messageKeys(base, keyOf),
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

test('a method of a type declared inside the caller is not the caller: TypeScript and Python local classes, a Java local class', async () => {
  const cases = [
    ['src/checkout.ts', 'export class Checkout {\n  pay(): void {\n    class Inner {\n      run() { this.charge(); }\n    }\n    const helper = () => { this.audit(); };\n    new Inner().run();\n  }\n}\n'],
    ['src/checkout.py', 'class Checkout:\n    def pay(self):\n        class Inner:\n            def run(self):\n                self.charge()\n        def helper():\n            self.audit()\n        Inner().run()\n'],
    ['src/Checkout.java', 'class Checkout {\n  void pay() {\n    class Inner {\n      void run() { charge(); }\n      Runnable r = () -> { charge(); };\n    }\n    new Inner().run();\n  }\n  void charge() {}\n}\n'],
  ];
  for (const [path, text] of cases) {
    const facts = await codeFacts(text, path);
    const caller = { path, symbol: 'Checkout.pay' };
    const view = VIEW([MSG('charge', { anchor: caller }), MSG('run', { anchor: caller }), ...(path.endsWith('.java') ? [] : [MSG('audit', { anchor: caller })])]);
    const r = run(view, facts);
    assert.equal(r.length, path.endsWith('.java') ? 2 : 3, `${path}: one item per checked message`);
    assert.equal(r[0].status, 'differs', `${path}: charge is called only by Inner's method, never by pay`);
    assert.equal(r[1].status, 'ok', `${path}: pay's own call to run counts`);
    if (!path.endsWith('.java')) assert.equal(r[2].status, 'ok', `${path}: a local function or closure still lends pay its calls`);
  }
});

// Invariant (documented limit, docs/sequence-views.md → Name matching): a member of a type code facts cannot name (a JS/TS anonymous
// class expression, an object-literal method, a Java anonymous class body) counts for the nearest named definition around it, so its
// calls verify the caller's message. A facts change that names these containers flips this test.
test('documented limit: members of a type code facts cannot name count for the caller: a TS anonymous class and object-literal method, a Java anonymous class', async () => {
  const ts = ['src/checkout.ts', 'export class Checkout {\n  pay(): void {\n    const r = new (class {\n      run() { this.charge(); }\n    })();\n    const o = {\n      m() { this.refund(); },\n    };\n  }\n}\n'];
  const java = ['src/Checkout.java', 'class Checkout {\n  void pay() {\n    Runnable r = new Runnable() { public void run() { charge(); } };\n  }\n  void charge() {}\n}\n'];
  const caller = (path) => ({ path, symbol: 'Checkout.pay' });
  const t = run(VIEW([MSG('charge', { anchor: caller(ts[0]) }), MSG('refund', { anchor: caller(ts[0]) })]), await codeFacts(ts[1], ts[0]));
  assert.deepEqual(t.map((i) => i.status), ['ok', 'ok'], 'the anonymous class\'s run and the object literal\'s m lend pay their calls');
  const j = run(VIEW([MSG('charge', { anchor: caller(java[0]) })]), await codeFacts(java[1], java[0]));
  assert.deepEqual(j.map((i) => i.status), ['ok'], 'the anonymous Runnable\'s run lends pay its call');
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

test('a caller location that is invalid (null), unsupported or unreachable yields no item, never ok or differs', () => {
  const facts = FACTS([M('Checkout.pay', [C('charge')])]);
  const view = VIEW([MSG('charge'), MSG('refund', { label: 'refund' })]);
  assert.deepEqual(run(view, facts, { location: () => null }), []);
  assert.deepEqual(run(view, facts, { state: 'unsupported' }), []);
  assert.deepEqual(run(view, facts, { state: 'unreachable' }), []);
  assert.deepEqual(run(view, facts, { state: 'unreachable', base: VIEW([]) }), [], 'nor planned in a transition');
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

test('in a transition: a planned caller is planned; a differs message is planned only when the same view\'s base has no message with its caller and call', () => {
  const facts = FACTS([M('Checkout.pay', [C('log')])]);
  const planned = run(VIEW([MSG('charge')]), facts, { planned: true })[0];
  assert.deepEqual([planned.status, planned.reason], ['planned', 'caller Checkout.pay is not built yet']);

  const after = VIEW([MSG('charge'), MSG('refund', { label: 'refund' })]);
  // The base claimed charge from this caller: it was built, and is no longer → diverged.
  const same = run(after, facts, { base: VIEW([MSG('charge')]) });
  assert.deepEqual(same.map((i) => i.status), ['differs', 'planned']);
  assert.equal(same[1].reason, 'not built yet');
  // The call changed in the transition: not built yet.
  assert.deepEqual(run(after, facts, { base: VIEW([MSG('settle', { label: 'charge' })]) }).map((i) => i.status), ['planned', 'planned']);
  // The caller changed: not built yet.
  assert.equal(run(after, facts, { base: VIEW([MSG('charge', { anchor: { path: 'src/old.ts', symbol: 'Old.pay' } })]) })[0].status, 'planned');
  // A base that lacks the view: every message is new.
  assert.deepEqual(run(after, facts, { base: null }).map((i) => i.status), ['planned', 'planned']);
  // Built in the code: ok whatever the base.
  assert.equal(run(after, FACTS([M('Checkout.pay', [C('charge')])]), { base: null })[0].status, 'ok');
  // A base return carrying a call claims nothing.
  assert.equal(run(after, facts, { base: VIEW([MSG('charge', { kind: 'return' })]) })[0].status, 'planned');

  // Two views: A's base claims charge from this caller and the code lacks it; the transition adds the same message to B.
  const viewA = VIEW([MSG('charge')], 'a');
  const baseB = VIEW([MSG('log', { label: 'log' })], 'b');
  const viewB = VIEW([MSG('log', { label: 'log' }), MSG('charge')], 'b');
  assert.equal(run(viewA, facts, { base: viewA })[0].status, 'differs');
  assert.deepEqual(run(viewB, facts, { base: baseB }).map((i) => i.status), ['ok', 'planned']);
});

test('in a transition, a message whose label, endpoints, kind, note or duplicate count changed keeps its key: a lost call reads differs', () => {
  const facts = FACTS([M('Checkout.pay', [C('log')])]);
  const base = VIEW([MSG('charge')]);
  const status = (after) => run(after, facts, { base }).map((i) => i.status);
  assert.deepEqual(status(VIEW([MSG('charge', { label: 'charge the card' })])), ['differs'], 'a label-only edit');
  assert.deepEqual(status(VIEW([MSG('charge', { from: 'gw', to: 'api' })])), ['differs'], 'a from/to edit');
  assert.deepEqual(status(VIEW([MSG('charge', { kind: 'async' })])), ['differs'], 'a kind-only edit (sync → async)');
  assert.deepEqual(status(VIEW([MSG('charge', { note: 'with an idempotency key' })])), ['differs'], 'a note-only edit');
  assert.deepEqual(status(VIEW([MSG('charge'), MSG('charge')])), ['differs', 'differs'], 'the message duplicated');
  assert.deepEqual(status(VIEW([MSG('charge', { label: 'first' }), MSG('charge', { label: 'second' })])), ['differs', 'differs'], 'two messages with one key, each relabelled');
});

test('each item\'s label is From → To: call, with the participant\'s name or else its id', () => {
  const r = run(VIEW([MSG('charge'), MSG('charge', { from: 'gw', to: 'api' })]), FACTS([M('Checkout.pay', [C('charge')])]));
  assert.deepEqual(r.map((i) => i.label), ['Checkout → gw: charge', 'gw → Checkout: charge']);
  assert.equal(r[0].ref, 'src/checkout.ts#Checkout.pay');
});
