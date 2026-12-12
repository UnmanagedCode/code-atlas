import assert from 'node:assert/strict';
import test from 'node:test';
import { VIEW_ITEMS_MAX } from '../src/limits.js';
import { referencesTo } from '../src/ops.js';
import { isStructuralOwner, ownerLabel, participantAnchors, shownRefs, viewAnchors, viewRefs } from '../src/model/refs.js';
import { CANONICAL_KEYS } from '../src/model/schema.js';
import { validateAtlas } from '../src/model/validate.js';
import { fromFiles, serialize } from '../src/store/files.js';

// The sequence view's model (docs/sequence-views.md). Invariants pinned here, one per test:
// 1. the documented shape (element, actor and type participants; sync, async, return and self messages; nested fragments) validates;
// 2. participant refs resolve against this atlas's elements and class views, ids are unique, at most one ref, an actor is named;
// 3. message fields are closed vocabularies, endpoints are participants, and a return names no call;
// 4. fragments index messages through the one analyzeFragments, and the lists are capped at VIEW_ITEMS_MAX;
// 5. cross-atlas ref and anchor rules apply unchanged;
// 6. one serializer orders both participants shapes (sequence objects, flow strings);
// 7. what a sequence view references and owns: only element participants are shown, message anchors and type-participant
//    anchors carry their owners, and those owners are structural;
// 8. a class view a type participant names cannot be deleted silently (referencesTo).

const CLASS = {
  id: 'cls', title: 'Classes', tier: 'schema', type: 'class',
  types: [{ id: 'gateway', name: 'Gateway', kind: 'class', anchor: { path: 'src/gw.ts', symbol: 'Gateway' } }, { id: 'receipt', name: 'Receipt', kind: 'class' }],
};
const SEQ = {
  id: 'seq', title: 'Checkout calls', tier: 'schema', type: 'sequence',
  participants: [
    { id: 'user', name: 'Shopper' },
    { id: 'api', element: 'api' },
    { id: 'gw', name: 'Gateway', type: { view: 'cls', type: 'gateway' } },
    { id: 'gw2', type: { view: 'cls', type: 'gateway' } },
  ],
  messages: [
    { from: 'user', to: 'api', label: 'checkout', kind: 'sync' },
    { from: 'api', to: 'gw', label: 'charge', kind: 'sync', call: 'charge', anchor: { path: 'src/api.ts', symbol: 'Api.checkout' } },
    { from: 'gw', to: 'gw', label: 'validate', call: 'validate', anchor: { path: 'src/gw.ts', symbol: 'Gateway.charge' } },
    { from: 'gw', to: 'gw2', label: 'audit', kind: 'async', call: 'audit', note: 'fire and forget', anchor: { path: 'src/gw.ts', symbol: 'Gateway.charge' } },
    { from: 'gw', to: 'api', label: 'receipt', kind: 'return' },
    { from: 'api', to: 'user', label: 'done', kind: 'return' },
  ],
  fragments: [
    { kind: 'alt', label: 'card', first: 1, last: 4, else: [{ at: 3, label: 'voucher' }] },
    { kind: 'loop', label: 'retries', first: 1, last: 2 },
  ],
};
const API = { id: 'api', kind: 'service', name: 'API', anchors: [{ path: 'src/api.ts' }] };

function model(views, elements = [API]) {
  return fromFiles([
    { rel: 'atlas.json', text: '{"atlas":1}' },
    ...elements.map((e) => ({ rel: `elements/${e.id}.json`, text: JSON.stringify(e) })),
    ...views.map((v) => ({ rel: `views/${v.id}.json`, text: JSON.stringify(v) })),
  ]);
}
const problems = (view, { views = [CLASS], scope = 'project', elements, external } = {}) => validateAtlas(model([...views, view], elements), { scope, external }).filter((p) => p.file === `views/${view.id}.json`);
const mod = (fn) => { const v = structuredClone(SEQ); fn(v); return v; };
function expect(view, code, path, opts) {
  const ps = problems(view, opts);
  assert.ok(ps.some((p) => p.code === code && p.path === path), `expected ${code} ${path}, got ${JSON.stringify(ps.map((p) => `${p.code} ${p.path}`))}`);
  return ps.find((p) => p.code === code && p.path === path);
}

test('a full valid sequence view has no problems', () => {
  assert.deepEqual(problems(SEQ), []);
});

test('participants: unique kebab ids, at most one of element and type, an actor needs a name, refs resolve', () => {
  expect(mod((v) => { v.participants[3].id = 'gw'; }), 'PARTICIPANT_DUPLICATE', '$.participants[3].id');
  expect(mod((v) => { v.participants[1].type = { view: 'cls', type: 'gateway' }; }), 'FIELD_INVALID', '$.participants[1]');
  expect(mod((v) => { delete v.participants[0].name; }), 'FIELD_REQUIRED', '$.participants[0].name');
  expect(mod((v) => { v.participants[0].id = 'Shopper'; }), 'ID_INVALID', '$.participants[0].id');
  expect(mod((v) => { v.participants[1].element = 'nope'; }), 'REF_DANGLING', '$.participants[1].element');
  assert.match(expect(mod((v) => { v.participants[2].type.view = 'nope'; }), 'REF_DANGLING', '$.participants[2].type.view').message, /no class view 'nope'/);
  const map = { id: 'mp', title: 'M', tier: 'schema', type: 'map', nodes: ['api'] };
  expect(mod((v) => { v.participants[2].type.view = 'mp'; }), 'REF_DANGLING', '$.participants[2].type.view', { views: [CLASS, map] });
  assert.match(expect(mod((v) => { v.participants[2].type.type = 'cart'; }), 'REF_DANGLING', '$.participants[2].type.type').message, /class view 'cls' has no type 'cart'/);
  expect(mod((v) => { v.participants[0].kind = 'actor'; }), 'KEY_UNKNOWN', '$.participants[0].kind');
  expect(mod((v) => { v.participants[2].type.member = 0; }), 'KEY_UNKNOWN', '$.participants[2].type.member');
  expect(mod((v) => { v.participants[0] = 'user'; }), 'FIELD_INVALID', '$.participants[0]');
  expect(mod((v) => { delete v.participants; }), 'FIELD_REQUIRED', '$.participants');
  // an element or type participant needs no name; two participants may name one type (two instances)
  assert.deepEqual(problems(mod((v) => { delete v.participants[2].name; })), []);
});

test('messages: endpoints are participants, kind is a MESSAGE_KINDS value, call is one name segment and never on a return, label required', () => {
  expect(mod((v) => { v.messages[0].to = 'shop'; }), 'NOT_IN_VIEW', '$.messages[0].to');
  expect(mod((v) => { delete v.messages[0].from; }), 'FIELD_REQUIRED', '$.messages[0].from');
  expect(mod((v) => { v.messages[0].kind = 'reply'; }), 'FIELD_INVALID', '$.messages[0].kind');
  expect(mod((v) => { v.messages[1].call = 'gw.charge'; }), 'FIELD_INVALID', '$.messages[1].call');
  expect(mod((v) => { v.messages[1].call = 'charge()'; }), 'FIELD_INVALID', '$.messages[1].call');
  assert.match(expect(mod((v) => { v.messages[4].call = 'receipt'; }), 'FIELD_INVALID', '$.messages[4].call').message, /a return names no call/);
  expect(mod((v) => { delete v.messages[0].label; }), 'FIELD_REQUIRED', '$.messages[0].label');
  expect(mod((v) => { v.messages[0].step = 1; }), 'KEY_UNKNOWN', '$.messages[0].step');
  expect(mod((v) => { v.messages[1].anchor = { path: '/abs' }; }), 'ANCHOR_PATH_INVALID', '$.messages[1].anchor.path');
  expect(mod((v) => { delete v.messages; }), 'FIELD_REQUIRED', '$.messages');
  // a call segment may be scoped as a symbol segment allows (lib::build)
  assert.deepEqual(problems(mod((v) => { v.messages[1].call = 'lib::build'; })), []);
});

test('fragments index messages through analyzeFragments; participants and messages are capped at VIEW_ITEMS_MAX', () => {
  const range = expect(mod((v) => { v.fragments[1].last = 6; }), 'FIELD_INVALID', '$.fragments[1].last');
  assert.match(range.message, /message indexes/);
  expect(mod((v) => { v.fragments[1] = { kind: 'opt', label: 'x', first: 3, last: 5 }; }), 'FRAGMENT_OVERLAP', '$.fragments[1]');
  const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
  expect(mod((v) => { v.participants = many(VIEW_ITEMS_MAX + 1, (i) => ({ id: `p${i}`, name: `P${i}` })); v.messages = []; delete v.fragments; }), 'COUNT_EXCEEDED', '$.participants');
  expect(mod((v) => { v.messages = many(VIEW_ITEMS_MAX + 1, () => ({ from: 'user', to: 'api', label: 'x' })); delete v.fragments; }), 'COUNT_EXCEEDED', '$.messages');
});

test('cross atlas: a project:id element participant is accepted, a message anchor must name its project', () => {
  const cross = (fn) => mod((v) => {
    v.participants = [{ id: 'user', name: 'Shopper' }, { id: 'api', element: 'shop:api' }];
    v.messages = [{ from: 'user', to: 'api', label: 'go', call: 'go', anchor: { project: 'shop', path: 'src/api.ts', symbol: 'Api.go' } }];
    delete v.fragments;
    fn(v);
  });
  const external = new Map([['shop:api', API]]);
  assert.deepEqual(problems(cross(() => {}), { scope: 'cross', views: [], elements: [], external }), []);
  expect(cross((v) => { delete v.messages[0].anchor.project; }), 'ANCHOR_PROJECT_REQUIRED', '$.messages[0].anchor.project', { scope: 'cross', views: [], elements: [], external });
  expect(cross(() => {}), 'REF_SCOPE', '$.participants[1].element');
});

test('serialize.view orders participant objects, type refs and messages canonically, and keeps a flow\'s string participants', () => {
  const shuffled = mod((v) => {
    v.participants[2] = { type: { type: 'gateway', view: 'cls' }, name: 'Gateway', id: 'gw' };
    v.messages[1] = { anchor: { symbol: 'Api.checkout', path: 'src/api.ts' }, call: 'charge', kind: 'sync', label: 'charge', to: 'gw', from: 'api' };
  });
  const out = JSON.parse(serialize.view(shuffled));
  assert.deepEqual(Object.keys(out.participants[2]), CANONICAL_KEYS.participant.filter((k) => k !== 'element'));
  assert.deepEqual(Object.keys(out.participants[2].type), CANONICAL_KEYS.typeRef);
  assert.deepEqual(Object.keys(out.messages[1]), CANONICAL_KEYS.message.filter((k) => k !== 'note'));
  assert.deepEqual(Object.keys(out.messages[1].anchor), ['path', 'symbol']);
  assert.equal(serialize.view(out), serialize.view(SEQ), 'the round trip is the canonical text');
  const flow = { id: 'f', title: 'F', tier: 'schema', type: 'flow', participants: ['api', 'db'], steps: [{ to: 'db', from: 'api', label: 'read' }] };
  const back = JSON.parse(serialize.view(flow));
  assert.deepEqual(back.participants, ['api', 'db']);
  assert.deepEqual(Object.keys(back.steps[0]), ['from', 'to', 'label']);
});

test('a sequence view shows only its element participants, owns its message anchors and its type participants\' anchors', () => {
  assert.deepEqual(viewRefs(SEQ), [{ ref: 'api', path: '$.participants[1].element', role: 'shown' }]);
  assert.deepEqual(shownRefs(SEQ), ['api']);
  assert.deepEqual(viewAnchors(SEQ).map((a) => [a.path, a.owner]), [
    ['$.messages[1].anchor', { view: 'seq', message: 1 }],
    ['$.messages[2].anchor', { view: 'seq', message: 2 }],
    ['$.messages[3].anchor', { view: 'seq', message: 3 }],
  ]);
  const m = model([CLASS, SEQ]);
  assert.deepEqual(participantAnchors(SEQ, m), [
    { anchor: CLASS.types[0].anchor, owner: { view: 'seq', participant: 'gw' } },
    { anchor: CLASS.types[0].anchor, owner: { view: 'seq', participant: 'gw2' } },
  ]);
  // an unanchored type, or a class view that is gone, gives no participant anchor
  assert.deepEqual(participantAnchors(mod((v) => { v.participants[2].type.type = 'receipt'; v.participants.pop(); }), m), []);
  assert.deepEqual(participantAnchors(SEQ, model([SEQ])), []);
  for (const o of [{ view: 'seq', message: 0 }, { view: 'seq', participant: 'gw' }, { view: 'c', type: 't' }, { view: 'c', relation: 0 }]) assert.equal(isStructuralOwner(o), true, JSON.stringify(o));
  for (const o of [{ view: 'f', step: 0 }, { element: 'api' }, { view: 's', node: 'A' }, { view: 'c' }]) assert.equal(isStructuralOwner(o), false, JSON.stringify(o));
  assert.equal(ownerLabel({ view: 'seq', message: 3 }), 'message 3 of seq');
  assert.equal(ownerLabel({ view: 'seq', participant: 'gw' }), 'participant gw of seq');
});

test('referencesTo lists a sequence view whose type participant names a class view being deleted', () => {
  const m = model([CLASS, SEQ]);
  assert.deepEqual(referencesTo(m, [], ['cls']), [{ from: 'view:seq', file: 'views/seq.json', ref: 'cls' }]);
  assert.deepEqual(referencesTo(m, [], ['cls', 'seq']), [], 'deleting both together is no dangling reference');
  assert.deepEqual(referencesTo(m, ['api'], []), [{ from: 'view:seq', file: 'views/seq.json', ref: 'api' }]);
});
