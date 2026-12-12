import assert from 'node:assert/strict';
import test from 'node:test';
import { VIEW_BYTES_MAX } from '../src/limits.js';
import { ITEM_HASH_RE } from '../src/model/schema.js';
import { changesOf, composeAfter, conflictsOf, deleteEntry, itemHash, putEntry, validateTransition } from '../src/model/transition.js';
import { validateAtlas } from '../src/model/validate.js';
import { fromFiles, serialize } from '../src/store/files.js';

// The transition model, pure: fingerprints, the after picture, conflicts, entry edits and the document's own rules.

const H = '0123456789abcdef';
const B = '0123456789abcdef0123456789abcdef01234567';
const VA = { commit: null, at: '2026-01-01T00:00:00.000Z' };
const API = { id: 'api', kind: 'module', name: 'API', anchors: [{ path: 'src/api.js', symbol: 'Api' }] };
const DB = { id: 'db', kind: 'store', name: 'DB' };
const MAP = { id: 'main', title: 'Main', tier: 'schema', type: 'map', nodes: ['api', 'db'], edges: [{ from: 'api', to: 'db' }] };

/** A base file set (and its model) holding `elements` and `views` ([doc, source?]). */
function baseOf(elements, views = []) {
  const files = [{ rel: 'atlas.json', text: serialize.meta({ atlas: 1 }) }];
  for (const e of elements) files.push({ rel: `elements/${e.id}.json`, text: serialize.element(e) });
  for (const [v, src] of views) {
    files.push({ rel: `views/${v.id}.json`, text: serialize.view(v) });
    if (src !== undefined) files.push({ rel: `views/${v.id}.${v.tier === 'sketch' ? 'mmd' : 'html'}`, text: src });
  }
  return { files, model: fromFiles(files) };
}
const tdoc = (over = {}) => ({ id: 't', title: 'T', elements: {}, views: {}, ...over });

// Invariant: a fingerprint ignores every stamp field and nothing else, so a re-stamp never causes a conflict.
test('itemHash ignores stamp fields, and changes with any other key or the source', () => {
  const stamped = { ...API, anchors: [{ ...API.anchors[0], hash: H, blob: B }] };
  assert.match(itemHash('element', { doc: API }), ITEM_HASH_RE);
  assert.equal(itemHash('element', { doc: stamped }), itemHash('element', { doc: API }));
  assert.notEqual(itemHash('element', { doc: { ...API, name: 'Api' } }), itemHash('element', { doc: API }));
  assert.notEqual(itemHash('element', { doc: { ...API, tags: ['x'] } }), itemHash('element', { doc: API }));
  const canvas = { id: 'c', title: 'C', tier: 'canvas' };
  const src = '<a data-atlas-anchor="x.js">x</a>';
  const canvasStamped = { ...canvas, verifiedAt: { ...VA, arrangement: 'v1:0123456789abcdef' }, anchorHashes: { 'x.js': H }, anchorBlobs: { 'x.js': B } };
  assert.equal(itemHash('view', { doc: canvasStamped, source: src }), itemHash('view', { doc: canvas, source: src }));
  assert.notEqual(itemHash('view', { doc: canvas, source: `${src} ` }), itemHash('view', { doc: canvas, source: src }));
  const flow = { id: 'f', title: 'F', tier: 'schema', type: 'flow', participants: ['a'], steps: [{ from: 'a', to: 'a', label: 's', anchor: { path: 'x.js', hash: H, blob: B } }] };
  assert.equal(itemHash('view', { doc: flow }), itemHash('view', { doc: { ...flow, steps: [{ from: 'a', to: 'a', label: 's', anchor: { path: 'x.js' } }] } }));
  assert.equal(itemHash('element', undefined), null);
  assert.notEqual(itemHash('element', { doc: null, raw: '{x' }), itemHash('element', { doc: null, raw: '{y' }), 'an unparsable file is fingerprinted by its text');
});

// Invariant: the after picture is the base with each entry applied, put documents carrying the base stamps.
test('composeAfter adds, replaces and deletes, carrying base stamps into put documents', () => {
  const stampedApi = { ...API, anchors: [{ ...API.anchors[0], hash: H, blob: B }] };
  const { files, model } = baseOf([stampedApi, DB], [[{ ...MAP, verifiedAt: VA }]]);
  const doc = tdoc();
  putEntry(doc, 'element', 'api', { ...API, name: 'The API' }, undefined, model.elements.get('api'));
  putEntry(doc, 'element', 'queue', { id: 'queue', kind: 'queue', name: 'Q' }, undefined, undefined);
  putEntry(doc, 'view', 'main', { ...MAP, nodes: ['api', 'queue'], edges: [{ from: 'api', to: 'queue' }] }, undefined, model.views.get('main'));
  assert.equal(deleteEntry(doc, 'element', 'db', model.elements.get('db')), 'deleted');
  const after = composeAfter(files, model, doc, 't');
  assert.deepEqual([...after.model.elements.keys()].sort(), ['api', 'queue']);
  assert.equal(after.model.elements.get('api').doc.name, 'The API');
  assert.deepEqual(after.model.elements.get('api').doc.anchors[0], { path: 'src/api.js', symbol: 'Api', hash: H, blob: B }, 'stamps carried over');
  assert.equal(after.model.views.get('main').doc.verifiedAt.at, VA.at, 'the view keeps its stamp');
  assert.deepEqual(after.model.views.get('main').doc.nodes, ['api', 'queue']);
  assert.deepEqual(after.removes, ['elements/db.json']);
  assert.deepEqual(validateAtlas(after.model, { scope: 'project' }), []);
  assert.deepEqual(doc.elements.api.put.anchors[0], { path: 'src/api.js', symbol: 'Api' }, 'the stored put stays unstamped');
  assert.deepEqual(changesOf(model, doc).counts, { elements: { added: 1, changed: 1, removed: 1 }, views: { added: 0, changed: 1, removed: 0 } });
});

// Invariant: a problem in a document a transition puts points into the transition file, at the entry's path.
test('composeAfter remaps problems of embedded documents and sources into the transition file', () => {
  const { files, model } = baseOf([API, DB], [[MAP]]);
  const doc = tdoc();
  putEntry(doc, 'element', 'bad', { id: 'bad', kind: 'nope', name: 'Bad' }, undefined, undefined);
  putEntry(doc, 'view', 'sk', { id: 'sk', title: 'S', tier: 'sketch', nodes: { Z: { element: 'api' } } }, 'flowchart LR\n  A --> B\nclick A x\n', undefined);
  putEntry(doc, 'view', 'cv', { id: 'cv', title: 'C', tier: 'canvas' }, undefined, undefined);
  const after = composeAfter(files, model, doc, 't');
  const problems = after.remap(validateAtlas(after.model, { scope: 'project' }));
  const at = (code) => problems.filter((p) => p.code === code).map((p) => `${p.file} ${p.path}`);
  assert.deepEqual(at('KIND_UNKNOWN'), ['transitions/t.json $.elements.bad.put.kind']);
  assert.deepEqual(at('SKETCH_NODE_ABSENT'), ['transitions/t.json $.views.sk.put.nodes.Z']);
  assert.deepEqual(at('SKETCH_CLICK_DIRECTIVE'), ['transitions/t.json $.views.sk.source line 3']);
  assert.deepEqual(at('SOURCE_MISSING'), ['transitions/t.json $.views.cv.put'], 'a canvas without its source');
});

// Invariant: an entry's key is the id it writes: a `put.id` that differs from its key is ID_MISMATCH at that entry.
test('composeAfter: a put.id other than its entry key is ID_MISMATCH in the transition file', () => {
  const { files, model } = baseOf([API, DB], [[MAP]]);
  const doc = { ...tdoc(), elements: { api: { base: itemHash('element', API), put: { ...API, id: 'apx' } } }, views: { fresh: { base: null, put: { ...MAP, id: 'other' } } } };
  const after = composeAfter(files, model, doc, 't');
  const problems = after.remap(validateAtlas(after.model, { scope: 'project' }));
  assert.deepEqual(problems.filter((p) => p.code === 'ID_MISMATCH').map((p) => `${p.file} ${p.path}`).sort(), ['transitions/t.json $.elements.api.put.id', 'transitions/t.json $.views.fresh.put.id']);
});

// Invariant: the per-kind caps apply to the files a transition writes, so apply never writes an oversized file.
test('composeAfter applies the per-kind size caps to the written files', () => {
  const { files, model } = baseOf([API]);
  const doc = tdoc();
  putEntry(doc, 'view', 'big', { id: 'big', title: 'B', tier: 'schema', type: 'map', nodes: ['api'], description: 'x'.repeat(VIEW_BYTES_MAX) }, undefined, undefined);
  const after = composeAfter(files, model, doc, 't');
  const problems = after.remap(validateAtlas(after.model, { scope: 'project' }));
  assert.ok(problems.some((p) => p.code === 'TOO_LARGE' && p.file === 'transitions/t.json' && p.path === '$.views.big.put'), JSON.stringify(problems));
});

// Invariant: a conflict needs a base change since the entry *and* a base that differs from the entry's target.
test('conflictsOf: a base change conflicts, unless the base already equals the target', () => {
  const { files, model } = baseOf([API, DB], [[MAP]]);
  const doc = tdoc();
  putEntry(doc, 'element', 'api', { ...API, name: 'New' }, undefined, model.elements.get('api'));
  assert.equal(deleteEntry(doc, 'element', 'db', model.elements.get('db')), 'deleted');
  putEntry(doc, 'element', 'queue', { id: 'queue', kind: 'queue', name: 'Q' }, undefined, undefined);
  assert.deepEqual(conflictsOf(model, doc), [], 'nothing moved');

  const moved = fromFiles(files.map((f) => (f.rel === 'elements/api.json' ? { rel: f.rel, text: serialize.element({ ...API, name: 'Other' }) } : f)));
  assert.deepEqual(conflictsOf(moved, doc).map((c) => `${c.kind} ${c.id} ${c.change}`), ['element api replace']);

  const restamped = fromFiles(files.map((f) => (f.rel === 'elements/api.json' ? { rel: f.rel, text: serialize.element({ ...API, anchors: [{ ...API.anchors[0], hash: H }] }) } : f)));
  assert.deepEqual(conflictsOf(restamped, doc), [], 'a re-stamp is not a change');

  // Half applied: the base already holds what the entries make it.
  const half = composeAfter(files, model, doc, 't').model;
  assert.deepEqual(conflictsOf(half, doc), [], 'a base equal to the target never conflicts');

  const gained = fromFiles([...files, { rel: 'elements/queue.json', text: serialize.element({ id: 'queue', kind: 'queue', name: 'Other Q' }) }]);
  assert.deepEqual(conflictsOf(gained, doc).map((c) => `${c.id} ${c.change}`), ['queue add']);
  const lost = fromFiles(files.filter((f) => f.rel !== 'elements/api.json'));
  assert.deepEqual(conflictsOf(lost, doc).map((c) => `${c.id} ${c.change}`), ['api replace']);
});

// Invariant: re-putting the base document drops the entry; a re-put re-records the base, acknowledging a conflict.
test('putEntry drops an entry equal to the base and re-records the base on every put', () => {
  const { model } = baseOf([API]);
  const doc = tdoc();
  putEntry(doc, 'element', 'api', { ...API, name: 'X' }, undefined, model.elements.get('api'));
  assert.ok(doc.elements.api);
  putEntry(doc, 'element', 'api', { ...API, anchors: [{ ...API.anchors[0], hash: H }] }, undefined, model.elements.get('api'));
  assert.deepEqual(doc.elements, {}, 'the base document back (stamps aside) is no change');
  putEntry(doc, 'element', 'api', { ...API, name: 'X' }, undefined, { doc: { ...API, name: 'Moved' } });
  assert.equal(doc.elements.api.base, itemHash('element', { doc: { ...API, name: 'Moved' } }));
});

// Invariant: deleting an item the transition added drops the add; a base item records a delete, and deleting it again
// re-records the base it was written against (acknowledging a conflict); only an item neither side has is unknown.
test('deleteEntry: a base item is recorded and re-recorded, an added one dropped, an absent one unknown', () => {
  const { model } = baseOf([API]);
  const doc = tdoc();
  putEntry(doc, 'element', 'new', { id: 'new', kind: 'module', name: 'N' }, undefined, undefined);
  assert.equal(deleteEntry(doc, 'element', 'new', undefined), 'dropped');
  assert.deepEqual(doc.elements, {});
  assert.equal(deleteEntry(doc, 'element', 'api', model.elements.get('api')), 'deleted');
  assert.deepEqual(doc.elements.api, { base: itemHash('element', model.elements.get('api')), delete: true });
  const moved = { doc: { ...API, name: 'Moved' } };
  assert.equal(deleteEntry(doc, 'element', 'api', moved), 'deleted', 'a re-delete of a base item');
  assert.deepEqual(doc.elements.api, { base: itemHash('element', moved), delete: true }, 'the base is re-recorded');
  assert.equal(deleteEntry(doc, 'element', 'ghost', undefined), 'unknown');
  doc.elements.gone = { base: itemHash('element', model.elements.get('api')), delete: true };
  assert.equal(deleteEntry(doc, 'element', 'gone', undefined), 'unknown', 'a delete entry whose base item is gone');
});

// Invariant: the transition document's own rules (keys, id, title, links per scope, entry shapes).
test('validateTransition: links only in the cross atlas, one of put or delete, a delete names its base', () => {
  const codes = (doc, scope = 'project', tid = 't') => validateTransition(doc, { tid, scope }).map((p) => `${p.code} ${p.path}`);
  assert.deepEqual(codes(tdoc()), []);
  assert.deepEqual(codes(tdoc({ links: {} })), ['KEY_UNKNOWN $.links']);
  assert.deepEqual(codes(tdoc({ links: { shop: { worktree: 'w', transition: 'x' } } }), 'cross'), []);
  assert.deepEqual(codes(tdoc({ links: { shop: { worktree: '@main', transition: 'X', other: 1 } } }), 'cross'), ['KEY_UNKNOWN $.links.shop.other', 'FIELD_INVALID $.links.shop.worktree', 'FIELD_INVALID $.links.shop.transition']);
  assert.deepEqual(codes(tdoc(), 'project', 'other'), ['ID_MISMATCH $.id']);
  assert.deepEqual(codes({ id: 't' }), ['FIELD_REQUIRED $.title']);
  assert.deepEqual(codes(tdoc({ elements: { a: { base: null, put: API, delete: true } } })), ['FIELD_INVALID $.elements.a']);
  assert.deepEqual(codes(tdoc({ elements: { a: { base: null, delete: true } } })), ['FIELD_INVALID $.elements.a.base']);
  assert.deepEqual(codes(tdoc({ elements: { a: { base: 'nope', put: API } } })), ['FIELD_INVALID $.elements.a.base']);
  assert.deepEqual(codes(tdoc({ elements: { a: { put: API } } })), ['FIELD_REQUIRED $.elements.a.base']);
  assert.deepEqual(codes(tdoc({ elements: { a: { base: null, put: API, source: 'x' } } })), ['KEY_UNKNOWN $.elements.a.source']);
  assert.deepEqual(codes(tdoc({ views: { m: { base: null, put: MAP, source: 'x' } } })), ['FIELD_INVALID $.views.m.source']);
  assert.deepEqual(codes(tdoc({ bogus: 1 })), ['KEY_UNKNOWN $.bogus']);
});

// Invariant: a transition document always serialises to the same bytes, entries and their documents in canonical order.
test('serialize.transition is canonical', () => {
  const a = { views: { m: { put: MAP, base: null } }, elements: { z: { delete: true, base: `v1:${H}` }, api: { put: { name: 'API', kind: 'module', id: 'api' }, base: null } }, title: 'T', id: 't' };
  const text = serialize.transition(a);
  assert.deepEqual(Object.keys(JSON.parse(text)), ['id', 'title', 'elements', 'views']);
  assert.deepEqual(Object.keys(JSON.parse(text).elements), ['api', 'z']);
  assert.deepEqual(Object.keys(JSON.parse(text).elements.api.put), ['id', 'kind', 'name']);
  assert.equal(serialize.transition(JSON.parse(text)), text);
});
