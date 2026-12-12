import assert from 'node:assert/strict';
import test from 'node:test';
import { arrangementHash } from '../src/model/arrangement.js';
import { isStructuralOwner, ownerLabel, shownRefs, viewAnchors, viewRefs } from '../src/model/refs.js';
import { carryViewStamps, unstampView } from '../src/model/stamps.js';
import { CANONICAL_KEYS, MEMBER_KINDS, TYPE_KINDS } from '../src/model/schema.js';
import { validateAtlas } from '../src/model/validate.js';
import { fromFiles, serialize } from '../src/store/files.js';

// Invariants pinned here (the class view's model, docs/class-views.md): every rule of checkClass yields its own problem code
// at the offending JSON path; a class view shows no elements; its anchors are found at the three positions with the owners
// the structure-only rule keys on; stamps are dropped and carried by position; the arrangement moves with a member edit and
// not with a title edit; the canonical serialisation writes keys in CANONICAL_KEYS order.

const CLASS = {
  id: 'cls', title: 'Classes', tier: 'schema', type: 'class',
  types: [
    { id: 'store', name: 'Store', kind: 'class', anchor: { path: 'src/store.ts', symbol: 'Store' }, members: [{ name: 'get', kind: 'method', visibility: 'public', signature: 'get(id: string): Item', anchor: { path: 'src/store.ts', symbol: 'Store.get' } }] },
    { id: 'repo', name: 'Repo', kind: 'interface', members: [] },
  ],
  relations: [{ from: 'store', to: 'repo', kind: 'implements', anchor: { path: 'src/store.ts', symbol: 'Store' } }],
};

const model = (view) => fromFiles([{ rel: 'atlas.json', text: '{"atlas":1}' }, { rel: 'views/cls.json', text: JSON.stringify(view) }]);
const problems = (view, scope = 'project') => validateAtlas(model(view), { scope });
const mod = (fn) => { const v = structuredClone(CLASS); fn(v); return v; };
function expect(view, code, path) {
  const ps = problems(view);
  assert.ok(ps.some((p) => p.code === code && p.path === path), `expected ${code} ${path}, got ${JSON.stringify(ps.map((p) => `${p.code} ${p.path}`))}`);
}

test('a valid class view has no problems', () => {
  assert.deepEqual(problems(CLASS), []);
});

test('a type needs id, name and kind; ids are kebab; the kind is one of TYPE_KINDS', () => {
  expect(mod((v) => delete v.types[0].id), 'FIELD_REQUIRED', '$.types[0].id');
  expect(mod((v) => { v.types[0].id = 'Bad Id'; }), 'ID_INVALID', '$.types[0].id');
  expect(mod((v) => delete v.types[0].name), 'FIELD_REQUIRED', '$.types[0].name');
  expect(mod((v) => { v.types[0].kind = 'function'; }), 'KIND_UNKNOWN', '$.types[0].kind');
  expect(mod((v) => delete v.types[0].kind), 'FIELD_REQUIRED', '$.types[0].kind');
  expect(mod((v) => { v.types[0].extra = 1; }), 'KEY_UNKNOWN', '$.types[0].extra');
  expect(mod((v) => delete v.types), 'FIELD_REQUIRED', '$.types');
  assert.deepEqual(problems(mod((v) => { v.types = []; delete v.relations; })), []);
});

test('a member needs name and kind from MEMBER_KINDS; visibility is a VISIBILITIES value; a signature is capped', () => {
  expect(mod((v) => delete v.types[0].members[0].name), 'FIELD_REQUIRED', '$.types[0].members[0].name');
  expect(mod((v) => { v.types[0].members[0].kind = 'class'; }), 'KIND_UNKNOWN', '$.types[0].members[0].kind');
  expect(mod((v) => { v.types[0].members[0].kind = 'namespace'; }), 'KIND_UNKNOWN', '$.types[0].members[0].kind');
  expect(mod((v) => { v.types[0].members[0].visibility = 'open'; }), 'FIELD_INVALID', '$.types[0].members[0].visibility');
  expect(mod((v) => { v.types[0].members[0].signature = 'x'.repeat(501); }), 'FIELD_INVALID', '$.types[0].members[0].signature');
  expect(mod((v) => { v.types[0].members[0].anchor = { path: '/abs' }; }), 'ANCHOR_PATH_INVALID', '$.types[0].members[0].anchor.path');
  assert.ok(MEMBER_KINDS.every((k) => !TYPE_KINDS.includes(k)) && MEMBER_KINDS.includes('method') && !MEMBER_KINDS.includes('namespace'));
});

test('a relation names types of this view and a RELATION_KINDS kind', () => {
  expect(mod((v) => { v.relations[0].to = 'nope'; }), 'NOT_IN_VIEW', '$.relations[0].to');
  expect(mod((v) => delete v.relations[0].from), 'FIELD_REQUIRED', '$.relations[0].from');
  expect(mod((v) => { v.relations[0].kind = 'calls'; }), 'FIELD_INVALID', '$.relations[0].kind');
  expect(mod((v) => delete v.relations[0].kind), 'FIELD_REQUIRED', '$.relations[0].kind');
  expect(mod((v) => { v.relations[0].label = 'l'.repeat(501); }), 'FIELD_INVALID', '$.relations[0].label');
});

test('CLASS_ITEM_DUPLICATE: a type id twice, a member twice with one normalised signature, a relation twice', () => {
  expect(mod((v) => { v.types[1].id = 'store'; }), 'CLASS_ITEM_DUPLICATE', '$.types[1].id');
  expect(mod((v) => { v.types[0].members.push({ name: 'get', kind: 'method', signature: 'get( id : string ) : Item' }); }), 'CLASS_ITEM_DUPLICATE', '$.types[0].members[1]');
  expect(mod((v) => { v.types[0].members = [{ name: 'a', kind: 'method' }, { name: 'a', kind: 'field' }]; }), 'CLASS_ITEM_DUPLICATE', '$.types[0].members[1]');
  expect(mod((v) => { v.relations.push({ ...v.relations[0], label: 'again' }); }), 'CLASS_ITEM_DUPLICATE', '$.relations[1]');
  // overloads with different signatures are two members; a different relation kind is another relation
  assert.deepEqual(problems(mod((v) => { v.types[0].members.push({ name: 'get', kind: 'method', signature: 'get(): Item' }); v.relations.push({ from: 'store', to: 'repo', kind: 'uses' }); })), []);
});

test('a class view shows no elements and carries its anchors at the three positions with their owners', () => {
  assert.deepEqual(viewRefs(CLASS), []);
  assert.deepEqual(shownRefs(CLASS), []);
  const got = viewAnchors(CLASS).map((a) => [a.path, a.owner]);
  assert.deepEqual(got, [
    ['$.types[0].anchor', { view: 'cls', type: 'store' }],
    ['$.types[0].members[0].anchor', { view: 'cls', type: 'store', member: 0 }],
    ['$.relations[0].anchor', { view: 'cls', relation: 0 }],
  ]);
  assert.deepEqual(got.map(([, o]) => ownerLabel(o)), ['type store of cls', 'member 0 of type store in cls', 'relation 0 of cls']);
  assert.ok(got.every(([, o]) => isStructuralOwner(o)));
  assert.equal(isStructuralOwner({ view: 'v', step: 1 }), false);
  assert.equal(isStructuralOwner({ element: 'x' }), false);
});

test('unstampView drops class anchor stamps and carryViewStamps restores them by anchor key', () => {
  const H = 'v2:0123456789abcdef';
  const stored = structuredClone(CLASS);
  stored.verifiedAt = { commit: null, at: '2026-01-01T00:00:00Z', arrangement: arrangementHash(CLASS) };
  for (const a of viewAnchors(stored)) a.anchor.hash = H;
  const next = structuredClone(stored);
  unstampView(next);
  assert.ok(viewAnchors(next).every((a) => a.anchor.hash === undefined) && next.verifiedAt === undefined);
  carryViewStamps(next, { doc: stored, source: null }, null);
  assert.ok(viewAnchors(next).every((a) => a.anchor.hash === H));
  assert.equal(next.verifiedAt.at, '2026-01-01T00:00:00Z');
});

test('the arrangement changes with a member edit and not with a title edit', () => {
  const base = arrangementHash(CLASS);
  assert.notEqual(arrangementHash(mod((v) => { v.types[0].members[0].signature = 'get(id: number): Item'; })), base);
  assert.notEqual(arrangementHash(mod((v) => { v.relations[0].kind = 'inherits'; })), base);
  assert.equal(arrangementHash(mod((v) => { v.title = 'Renamed'; })), base);
});

test('the canonical serialisation writes class keys in CANONICAL_KEYS order', () => {
  const shuffled = {
    relations: [{ kind: 'implements', to: 'repo', from: 'store', anchor: { symbol: 'Store', path: 'src/store.ts' } }],
    types: [{ members: [{ signature: 's', kind: 'method', name: 'm', anchor: { symbol: 'S.m', path: 'a' } }], kind: 'class', name: 'S', id: 's' }],
    type: 'class', tier: 'schema', title: 'T', id: 'cls',
  };
  const out = JSON.parse(serialize.view(shuffled));
  assert.deepEqual(Object.keys(out), ['id', 'title', 'tier', 'type', 'types', 'relations']);
  assert.deepEqual(Object.keys(out.types[0]), ['id', 'name', 'kind', 'members']);
  assert.deepEqual(Object.keys(out.types[0].members[0]), ['name', 'kind', 'signature', 'anchor']);
  assert.deepEqual(Object.keys(out.types[0].members[0].anchor), ['path', 'symbol']);
  assert.deepEqual(Object.keys(out.relations[0]), ['from', 'to', 'kind', 'anchor']);
  assert.deepEqual(CANONICAL_KEYS.view.slice(CANONICAL_KEYS.view.indexOf('fragments'), CANONICAL_KEYS.view.indexOf('fragments') + 3), ['fragments', 'types', 'relations']);
});
