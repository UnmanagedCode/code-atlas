import assert from 'node:assert/strict';
import test from 'node:test';
import { CHANGE_KINDS as SCHEMA_KINDS } from '../src/model/schema.js';
import { CHANGE_KINDS, diffClass, diffFlow, diffMap, diffSequence, pairClass, pairSequence } from '../src/model/viewDiff.js';

const MAP = {
  id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['a', 'b', 'c'],
  groups: [{ id: 'g', label: 'G', kind: 'boundary', members: ['b', 'c'] }],
  edges: [{ from: 'a', to: 'b', label: 'calls' }, { from: 'b', to: 'c', technology: 'http' }],
};
const values = (o) => Object.values(o);

// Invariant: the change vocabulary is the schema's one list.
test('CHANGE_KINDS is the schema list', () => assert.equal(CHANGE_KINDS, SCHEMA_KINDS));

// Invariant: an identity map diff marks nothing, and keeps the document as it is.
test('diffMap of a view against itself marks nothing', () => {
  const d = diffMap(MAP, MAP, {});
  assert.deepEqual(d.doc, MAP);
  assert.ok(values(d.nodes).every((c) => c === null) && d.edges.every((c) => c === null));
});

// Invariant: a map diff shows every node and edge of either side, each with its change, removed ones kept in their group.
test('diffMap: added and removed nodes and edges, element changes, edge identity and technology', () => {
  const after = {
    ...MAP, nodes: ['a', 'b', 'd'],
    groups: [{ id: 'g', label: 'G', kind: 'boundary', members: ['b'] }],
    edges: [{ from: 'a', to: 'b', label: 'calls' }, { from: 'a', to: 'b', label: 'polls' }, { from: 'b', to: 'd' }],
  };
  const d = diffMap(MAP, after, { a: 'changed', d: 'added' });
  assert.deepEqual(d.doc.nodes, ['a', 'b', 'd', 'c'], 'after order, then the removed');
  assert.deepEqual(d.nodes, { a: 'changed', b: null, d: 'added', c: 'removed' });
  assert.deepEqual(d.doc.groups[0].members, ['b', 'c'], 'a removed node sits in its before group');
  assert.deepEqual(d.doc.edges.map((e) => `${e.from}>${e.to}:${e.label ?? ''}`), ['a>b:calls', 'a>b:polls', 'b>d:', 'b>c:']);
  assert.deepEqual(d.edges, [null, 'added', 'added', 'removed'], 'a new label is a new edge; the old one is removed');
  const tech = diffMap(MAP, { ...MAP, edges: [MAP.edges[0], { ...MAP.edges[1], technology: 'grpc' }] }, {});
  assert.deepEqual(tech.edges, [null, 'changed'], 'same identity, other technology');
  const gone = diffMap(MAP, { ...MAP, nodes: ['a', 'b'], groups: [], edges: [MAP.edges[0]] }, {});
  assert.deepEqual(gone.doc.groups, [], 'a removed node whose group is gone stays outside any group');
  assert.deepEqual(diffMap(null, MAP, {}).nodes, { a: 'added', b: 'added', c: 'added' }, 'an added view');
  assert.deepEqual(diffMap(MAP, null, {}).nodes, { a: 'removed', b: 'removed', c: 'removed' }, 'a removed view');
});

const step = (from, to, label, extra = {}) => ({ from, to, label, ...extra });
const FLOW = {
  id: 'f', title: 'F', tier: 'schema', type: 'flow', participants: ['u', 'api', 'db'],
  steps: [step('u', 'api', 'request'), step('api', 'db', 'query'), step('db', 'api', 'rows', { kind: 'reply' }), step('api', 'u', 'response', { kind: 'reply' })],
  fragments: [{ kind: 'loop', label: 'each page', first: 1, last: 2 }],
};

// Invariant: an identity flow diff marks nothing, and maps every step to itself.
test('diffFlow of a flow against itself marks nothing', () => {
  const d = diffFlow(FLOW, FLOW, {});
  assert.deepEqual(d.doc, FLOW);
  assert.ok(d.steps.every((c) => c === null) && values(d.participants).every((c) => c === null));
  assert.deepEqual(d.afterIndex, [0, 1, 2, 3]);
});

// Invariant: the merged flow keeps each removed step at its before place, remaps fragments over it, and maps only after steps to an index.
test('diffFlow: LCS merge, ghosts in place, fragments enclosing them, afterIndex, participants', () => {
  const after = {
    ...FLOW, participants: ['u', 'api', 'retry'],
    steps: [step('u', 'api', 'request'), step('api', 'retry', 'enqueue', { kind: 'async' }), step('api', 'u', 'response', { kind: 'reply', note: 'now 202' })],
    fragments: [{ kind: 'loop', label: 'each page', first: 0, last: 1 }],
  };
  const d = diffFlow(FLOW, after, { api: 'changed', retry: 'added' });
  assert.deepEqual(d.doc.steps.map((s) => s.label), ['request', 'query', 'rows', 'enqueue', 'response']);
  assert.deepEqual(d.steps, [null, 'removed', 'removed', 'added', 'changed'], 'removed before added in a gap; a new note is a change');
  assert.deepEqual(d.afterIndex, [0, null, null, 1, 2]);
  assert.deepEqual(d.doc.fragments, [{ kind: 'loop', label: 'each page', first: 0, last: 3 }], 'the range spans the ghosts inside it');
  assert.deepEqual(d.doc.participants, ['u', 'api', 'db', 'retry'], 'the removed participant at its before place');
  assert.deepEqual(d.participants, { u: null, api: 'changed', db: 'removed', retry: 'added' });
  const alt = diffFlow(FLOW, { ...FLOW, steps: [FLOW.steps[0], FLOW.steps[3]], fragments: [{ kind: 'alt', label: 'ok', first: 0, last: 1, else: [{ at: 1, label: 'error' }] }] }, {});
  assert.deepEqual(alt.doc.fragments[0], { kind: 'alt', label: 'ok', first: 0, last: 3, else: [{ at: 3, label: 'error' }] }, 'else boundaries remap too');
  const anchored = diffFlow(FLOW, { ...FLOW, steps: FLOW.steps.map((s, i) => (i === 0 ? { ...s, anchor: { path: 'a.js', symbol: 'f' } } : s)) }, {});
  assert.deepEqual(anchored.steps, ['changed', null, null, null], 'a new anchor is a change');
  const restamped = diffFlow({ ...FLOW, steps: [{ ...FLOW.steps[0], anchor: { path: 'a.js', hash: 'x' } }] }, { ...FLOW, steps: [{ ...FLOW.steps[0], anchor: { path: 'a.js' } }] }, {});
  assert.deepEqual(restamped.steps, [null], 'stamps are not a change');
});

// Invariant: edges sharing one from|to|label pair by content first: an after edge identical to a later before edge
// is that edge, unchanged, and only the edges left over pair by key (a change) or stand alone (added, removed).
test('diffMap pairs repeated edge keys by content before position', () => {
  const ab = (technology) => ({ from: 'a', to: 'b', label: 'calls', technology });
  const before = { ...MAP, edges: [ab('http'), ab('grpc')] };
  const kept = diffMap(before, { ...MAP, edges: [ab('grpc')] }, {});
  assert.deepEqual(kept.doc.edges.map((e) => `${e.technology} ${kept.edges[kept.doc.edges.indexOf(e)]}`), ['grpc null', 'http removed']);
  const swapped = diffMap(before, { ...MAP, edges: [ab('grpc'), ab('ws')] }, {});
  assert.deepEqual(swapped.edges, [null, 'changed'], 'grpc is unchanged; ws replaces http');
  assert.equal(swapped.doc.edges.length, 2, 'nothing is left over as removed');
});

// Invariant: steps sharing one from|to|label merge in order: a before step whose key recurs later pairs with the
// occurrence that keeps the sequence, so an identical later step is unchanged and the earlier one is removed.
test('diffFlow pairs repeated step keys by sequence, not by first occurrence', () => {
  const ping = (note) => step('x', 'y', 'ping', note ? { note } : {});
  const before = { ...FLOW, participants: ['x', 'y', 'z'], steps: [ping(), step('y', 'z', 'fwd'), ping('retry')], fragments: [] };
  const after = { ...before, steps: [step('y', 'z', 'fwd'), ping('retry')] };
  const d = diffFlow(before, after, {});
  assert.deepEqual(d.doc.steps.map((s) => `${s.label}${s.note ? `/${s.note}` : ''}`), ['ping', 'fwd', 'ping/retry']);
  assert.deepEqual(d.steps, ['removed', null, null], 'a first-occurrence pairing would call the retry ping changed');
  assert.deepEqual(d.afterIndex, [null, 0, 1]);
});

// ── class views ─────────────────────────────────────────────────────────────────────────────────────────────────
// Invariants (diffClass): identity marks nothing; types, members and relations are marked added, removed or changed with removed
// members at their before place; overloads pair by signature; a whitespace-only signature edit is unmarked.
const CLS = {
  id: 'c', title: 'C', tier: 'schema', type: 'class',
  types: [
    { id: 'a', name: 'A', kind: 'class', anchor: { path: 'a.ts', symbol: 'A' }, members: [{ name: 'f', kind: 'method', signature: 'f(x: string): void' }, { name: 'f', kind: 'method', signature: 'f(x: number): void' }, { name: 'g', kind: 'method' }] },
    { id: 'b', name: 'B', kind: 'interface', members: [] },
  ],
  relations: [{ from: 'a', to: 'b', kind: 'implements' }],
};
const clone = (v) => structuredClone(v);

test('diffClass of a view against itself marks nothing and keeps the document', () => {
  const d = diffClass(CLS, CLS);
  assert.deepEqual(d.doc, CLS);
  assert.ok(values(d.types).every((c) => c === null) && d.relations.every((c) => c === null) && values(d.members).flat().every((c) => c === null));
});

test('diffClass: added, removed and changed types, members and relations', () => {
  const after = clone(CLS);
  after.types[0].members = [after.types[0].members[0], { name: 'h', kind: 'method' }, { ...after.types[0].members[2], visibility: 'private' }];
  after.types[0].members[0] = { ...after.types[0].members[0] };
  after.types.splice(1, 1, { id: 'n', name: 'N', kind: 'class', members: [{ name: 'x', kind: 'field' }] });
  after.relations = [{ from: 'a', to: 'n', kind: 'uses' }];
  const d = diffClass(CLS, after);
  assert.deepEqual(d.types, { a: 'changed', n: 'added', b: 'removed' });
  assert.deepEqual(d.doc.types.map((t) => t.id), ['a', 'n', 'b']);
  assert.deepEqual(d.doc.types[0].members.map((m) => `${m.name}:${m.signature ?? ''}`), ['f:f(x: string): void', 'f:f(x: number): void', 'h:', 'g:']);
  assert.deepEqual(d.members.a, [null, 'removed', 'added', 'changed'], 'the removed overload keeps its place, g changed visibility');
  assert.deepEqual(d.members.n, [null], 'an added type carries the change itself');
  assert.deepEqual(d.relations, ['added', 'removed']);
  assert.deepEqual(d.doc.relations.map((r) => r.kind), ['uses', 'implements']);
  const label = clone(CLS);
  label.relations[0].label = 'x';
  assert.deepEqual(diffClass(CLS, label).relations, ['changed']);
  assert.deepEqual(diffClass(null, CLS).types, { a: 'added', b: 'added' });
  assert.deepEqual(diffClass(CLS, null).types, { a: 'removed', b: 'removed' });
});

test('diffClass pairs overloads by signature and ignores whitespace-only edits', () => {
  const after = clone(CLS);
  after.types[0].members = [{ name: 'f', kind: 'method', signature: 'f( x : number ) : void' }, { name: 'f', kind: 'method', signature: 'f(x: string): void' }, { name: 'g', kind: 'method' }];
  const d = diffClass(CLS, after);
  assert.deepEqual(d.members.a, [null, null, null]);
  assert.equal(d.types.a, null);
  after.types[0].members[1].signature = 'f(x: boolean): void';
  assert.deepEqual(diffClass(CLS, after).members.a, [null, 'changed', null], 'the unmatched overload pairs in order and reads changed');
});

// Invariant (diffClass): a change of an anchor (path or symbol) on a type, a member or a relation, and of a type's description,
// each reads `changed`, and the type carries a changed member.
test('diffClass: an anchor change on a type, member or relation, and a description change, each read changed', () => {
  const base = { id: 'c', title: 'C', tier: 'schema', type: 'class', types: [{ id: 'a', name: 'A', kind: 'class', description: 'one', anchor: { path: 'a.ts', symbol: 'A' }, members: [{ name: 'f', kind: 'method', anchor: { path: 'a.ts', symbol: 'A.f' } }] }, { id: 'b', name: 'B', kind: 'class' }], relations: [{ from: 'a', to: 'b', kind: 'uses', anchor: { path: 'a.ts', symbol: 'A' } }] };
  const mod = (fn) => { const x = clone(base); fn(x); return diffClass(base, x); };
  assert.equal(mod((x) => { x.types[0].anchor.symbol = 'A2'; }).types.a, 'changed', 'type anchor symbol');
  assert.equal(mod((x) => { x.types[0].anchor.path = 'b.ts'; }).types.a, 'changed', 'type anchor path');
  assert.equal(mod((x) => { x.types[0].description = 'two'; }).types.a, 'changed', 'type description');
  const m = mod((x) => { x.types[0].members[0].anchor.path = 'c.ts'; });
  assert.deepEqual(m.members.a, ['changed'], 'member anchor');
  assert.equal(m.types.a, 'changed', 'the type carries its changed member');
  assert.deepEqual(mod((x) => { x.relations[0].anchor.symbol = 'A2'; }).relations, ['changed'], 'relation anchor');
  assert.equal(mod(() => {}).types.a, null);
});

// Invariant (pairClass): the pairing diffClass marks from, exposed: a member pairs by name (an equal normalised signature first, then in
// order), a relation by from|to|kind, a type by id; null ⇔ diffClass marks the item added; an added type's members are all unpaired;
// unpaired base relations come back in diffClass's order; the fallback never re-takes a base member the exact pass took.
test('pairClass is diffClass\'s pairing', () => {
  const m = (name, signature) => ({ name, kind: 'method', signature });
  const before = {
    id: 'c', title: 'C', tier: 'schema', type: 'class',
    types: [{ id: 'a', name: 'A', kind: 'class', members: [m('f', 'f(x)'), m('f', 'f(y)'), m('g', 'g()'), m('gone', 'gone()')] }, { id: 'x', name: 'X', kind: 'class' }, { id: 'o', name: 'O', kind: 'class', members: [m('f', 'f(a)'), m('f', 'f(b)')] }],
    relations: [{ from: 'a', to: 'x', kind: 'uses', label: 'one' }, { from: 'a', to: 'x', kind: 'uses', label: 'two' }, { from: 'x', to: 'a', kind: 'uses' }],
  };
  const after = {
    ...before,
    types: [{ id: 'a', name: 'A', kind: 'class', members: [m('f', 'f(y)'), m('f', 'f(z)'), m('g', 'g()'), m('fresh', 'fresh()')] }, { id: 'n', name: 'N', kind: 'class', members: [m('k', 'k()')] }, { id: 'o', name: 'O', kind: 'class', members: [m('f', 'f(a)'), m('f', 'f(c)')] }],
    relations: [{ from: 'a', to: 'x', kind: 'uses' }, { from: 'a', to: 'n', kind: 'uses' }],
  };
  const p = pairClass(before, after);
  const bm = before.types[0].members;
  assert.deepEqual(p.members.a, [bm[1], bm[0], bm[2], null], 'exact signature first, then the rest in order');
  assert.equal(p.members.a[0], bm[1]);
  assert.deepEqual(p.members.n, [null]);
  const bo = before.types[2].members;
  assert.deepEqual(p.members.o, [bo[0], bo[1]], 'the fallback takes the base member the exact pass left, not the one it took');
  assert.equal(p.types.a, before.types[0]);
  assert.equal(p.types.n, null);
  assert.deepEqual(p.relations, [before.relations[0], null]);
  assert.equal(p.relations[0], before.relations[0], 'the first base relation of a repeated key is taken first');
  assert.deepEqual(p.removedRelations, [before.relations[1], before.relations[2]]);
  const d = diffClass(before, after);
  assert.deepEqual(p.relations.map((r) => r === null), d.relations.slice(0, 2).map((c) => c === 'added'));
  assert.deepEqual(d.relations.slice(2), ['removed', 'removed']);
  assert.equal(d.members.n[0], null, 'the added type carries the change');
  assert.equal(d.members.a.filter((c) => c === 'added').length, 1, 'the one unpaired member is added');
  const none = pairClass(null, after);
  assert.equal(none.types.a, null);
  assert.deepEqual(none.members.a, [null, null, null, null]);
  assert.deepEqual(none.relations, [null, null]);
});

const msg = (from, to, label, extra = {}) => ({ from, to, label, ...extra });
const SEQ = {
  id: 's', title: 'S', tier: 'schema', type: 'sequence',
  participants: [{ id: 'u', name: 'User' }, { id: 'api', element: 'api' }, { id: 'gw', type: { view: 'cls', type: 'gateway' } }],
  messages: [
    msg('u', 'api', 'pay'),
    msg('api', 'gw', 'charge', { call: 'charge', anchor: { path: 'a.ts', symbol: 'Api.pay' } }),
    msg('gw', 'api', 'ok', { kind: 'return' }),
    msg('api', 'u', 'done', { kind: 'return' }),
  ],
  fragments: [{ kind: 'opt', label: 'card', first: 1, last: 2 }],
};

// Invariant: one sequence diff, shared by the backend and the viewer: messages merge by LCS on from|to|label with removed ones at
// their before place, a pair is changed by kind, call, note or anchor, participants pair by id, fragments enclose removed messages.
test('diffSequence: LCS merge, changes by kind, call, note or anchor, participants by id, fragments, afterIndex, null sides', () => {
  const same = diffSequence(SEQ, SEQ, {});
  assert.deepEqual(same.doc, SEQ);
  assert.ok(same.messages.every((c) => c === null) && values(same.participants).every((c) => c === null));
  assert.deepEqual(same.afterIndex, [0, 1, 2, 3]);

  const after = {
    ...SEQ,
    participants: [SEQ.participants[0], { id: 'api', element: 'api', name: 'API' }, { id: 'log', name: 'Log' }],
    messages: [
      SEQ.messages[0],
      msg('api', 'log', 'audit', { kind: 'async' }),
      { ...SEQ.messages[3] },
    ],
    fragments: [{ kind: 'opt', label: 'card', first: 1, last: 1 }],
  };
  const d = diffSequence(SEQ, after, {});
  assert.deepEqual(d.doc.messages.map((m) => m.label), ['pay', 'charge', 'ok', 'audit', 'done'], 'removed messages at their before place, before the added ones of the gap');
  assert.deepEqual(d.messages, [null, 'removed', 'removed', 'added', null]);
  assert.deepEqual(d.afterIndex, [0, null, null, 1, 2]);
  assert.deepEqual(d.doc.fragments, [{ kind: 'opt', label: 'card', first: 3, last: 3 }], 'remapped onto the merged messages');
  assert.deepEqual(d.doc.participants.map((p) => p.id), ['u', 'api', 'gw', 'log'], 'a removed participant at its before place');
  assert.deepEqual(d.participants, { u: null, api: 'changed', gw: 'removed', log: 'added' });

  for (const [field, value] of [['kind', 'async'], ['call', 'settle'], ['note', 'n'], ['anchor', { path: 'a.ts', symbol: 'Api.other' }]]) {
    const changed = diffSequence(SEQ, { ...SEQ, messages: SEQ.messages.map((m, i) => (i === 1 ? { ...m, [field]: value } : m)) }, {});
    assert.deepEqual(changed.messages, [null, 'changed', null, null], field);
  }
  const typed = diffSequence(SEQ, { ...SEQ, participants: SEQ.participants.map((p) => (p.id === 'gw' ? { ...p, type: { view: 'cls', type: 'other' } } : p)) }, {});
  assert.equal(typed.participants.gw, 'changed', 'another type is a changed participant');
  assert.equal(diffSequence(SEQ, SEQ, { api: 'changed' }).participants.api, 'changed', 'an element the transition changes');
  // A removed message inside a fragment stays enclosed by it.
  const wide = diffSequence(SEQ, { ...SEQ, messages: [SEQ.messages[0], SEQ.messages[1], SEQ.messages[3]], fragments: [{ kind: 'opt', label: 'card', first: 1, last: 2 }] }, {});
  assert.deepEqual(wide.doc.fragments, [{ kind: 'opt', label: 'card', first: 1, last: 3 }], 'the removed reply sits inside the box');

  const added = diffSequence(null, SEQ, {});
  assert.ok(added.messages.every((c) => c === 'added') && values(added.participants).every((c) => c === 'added'));
  const removed = diffSequence(SEQ, null, {});
  assert.ok(removed.messages.every((c) => c === 'removed') && values(removed.participants).every((c) => c === 'removed'));
  assert.deepEqual(removed.afterIndex, [null, null, null, null]);

  // pairSequence pairs as the diff does: each after message with its before message.
  const pairs = pairSequence(SEQ, after);
  assert.deepEqual([...pairs].map(([j, m]) => [j, m.label]), [[0, 'pay'], [2, 'done']]);
  assert.equal(pairSequence(null, SEQ).size, 0);
});
