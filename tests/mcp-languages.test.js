import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { makeRepo, startApp } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';

// Symbol anchors across languages through the tools: a grammar language stamps `v2:`, an uncovered code file stamps `t1:` and
// every reply about it says approximate; a parsed file's replies carry no such key.

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));
const OUTPUT = Object.fromEntries(manifest.mcp.tools.map((t) => [t.name, t.outputSchema]));

const GO = 'package store\n\nfunc (s *Store) Get(id int) int {\n\treturn id\n}\n\ntype Store struct{}\n';
const KT = 'class Store {\n    fun get(id: Int): Int {\n        return id\n    }\n}\n';
const GOEL = { id: 'gostore', kind: 'module', name: 'Go store', anchors: [{ path: 'lib/store.go', symbol: 'Store.Get' }] };
const KTEL = { id: 'kstore', kind: 'module', name: 'Kotlin store', anchors: [{ path: 'lib/Store.kt', symbol: 'Store.get' }] };
const MAP = { id: 'main', title: 'Main', tier: 'schema', type: 'map', nodes: ['gostore', 'kstore', 'api'], edges: [] };
const API = { id: 'api', kind: 'module', name: 'API', anchors: [{ path: 'src/api.js', symbol: 'listItems' }] };

async function setup(t, extra = {}) {
  const repo = makeRepo(t, { extra: { 'lib/store.go': GO, 'lib/Store.kt': KT, ...extra } });
  const app = await startApp(t, { projects: { app: { dir: repo } } });
  const call = async (tool, args = {}, format = 'json') => {
    const body = await app.call(tool, args, { caller: { project: 'app' }, format });
    if (body.structured) {
      assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${tool} reply matches its outputSchema`);
      return body.structured;
    }
    return format === 'text' && body.text !== undefined ? body.text : body;
  };
  return { repo, app, call };
}

test('a .go symbol anchor resolves, stamps v2:, then an edit reads changed with a diff and no approximate mark', async (t) => {
  const { repo, call } = await setup(t);
  const put = await call('put_elements', { elements: [GOEL] });
  assert.equal(put.anchors[0].status, 'unverified');
  assert.deepEqual([put.anchors[0].line, put.anchors[0].endLine], [3, 5]);
  assert.ok(!('approximate' in put.anchors[0]));
  await call('put_view', { view: { ...MAP, nodes: ['gostore'] } });
  assert.ok((await call('check', { stamp: true })).stamped);
  const stored = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/elements/gostore.json'), 'utf8'));
  assert.match(stored.anchors[0].hash, /^v2:[0-9a-f]{16}$/);
  fs.writeFileSync(path.join(repo, 'lib/store.go'), GO.replace('return id', 'return id + 1'));
  const c = await call('check');
  const anchor = c.views[0].anchors[0];
  assert.equal(anchor.status, 'changed');
  assert.ok(anchor.change.diff.includes('+') && anchor.change.diff.includes('id + 1'), anchor.change.diff);
  assert.ok(!('approximate' in anchor));
});

test('a .kt symbol anchor stamps t1:, its AnchorStatus says approximate and its text line carries the marker', async (t) => {
  const { repo, call } = await setup(t);
  const put = await call('put_elements', { elements: [KTEL] });
  assert.equal(put.anchors[0].approximate, true);
  await call('put_view', { view: { ...MAP, nodes: ['kstore'] } });
  assert.ok((await call('check', { stamp: true })).stamped);
  const stored = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/elements/kstore.json'), 'utf8'));
  assert.match(stored.anchors[0].hash, /^t1:[0-9a-f]{16}$/);
  assert.equal((await call('check')).views[0].status, 'ok', 'a t1: stamp compares as a plain string');

  fs.writeFileSync(path.join(repo, 'lib/Store.kt'), KT.replace('return id', 'return id + 1'));
  const text = await call('check', {}, 'text');
  assert.match(text, /changed\s+lib\/Store\.kt#Store\.get:2-4 — element kstore \(in main\) — approximate \(text match\) — \+1 −1/);
  assert.match(text, /anchors \(1\): changed 1, approximate 1/);
  const json = await call('check');
  assert.equal(json.views[0].anchors[0].approximate, true);
  assert.ok(json.views[0].anchors[0].change.diff.includes('id + 1'), 'the stamped blob is read through the same scan');
  const putText = await call('put_elements', { elements: [KTEL] }, 'text');
  assert.match(putText, /approximate \(text match\)/);
});

test('a JS anchor’s replies have no approximate key anywhere', async (t) => {
  const { call } = await setup(t);
  const put = await call('put_elements', { elements: [API] });
  await call('put_view', { view: { ...MAP, nodes: ['api'] } });
  const checked = await call('check', { stamp: true });
  assert.ok(!JSON.stringify([put, checked]).includes('approximate'));
  assert.ok(!(await call('check', {}, 'text')).includes('approximate'));
});

test('a fallback anchor new to a transition and naming nothing yet reads planned, with the approximate mark', async (t) => {
  const { call } = await setup(t);
  await call('put_elements', { elements: [API] });
  await call('put_view', { view: { ...MAP, nodes: ['api'] } });
  await call('check', { stamp: true });
  await call('put_transition', { id: 'port', title: 'Port' });
  const put = await call('put_elements', { elements: [{ id: 'later', kind: 'module', name: 'Later', anchors: [{ path: 'lib/Later.kt', symbol: 'Later.run' }] }], transition: 'port' });
  assert.deepEqual(put.anchors.map((a) => `${a.ref} ${a.status}`), ['lib/Later.kt#Later.run planned']);
  const checked = await call('check', { transition: 'port' });
  assert.equal(checked.transition.anchors[0].verdict, 'pending');
  assert.equal(checked.transition.anchors[0].approximate, undefined, 'a file that does not exist is not read by text match');
});

test('a fallback anchor in a transition whose file exists but whose symbol is missing or ambiguous says approximate in JSON and text', async (t) => {
  // Invariant: a text-match verdict on an existing file is approximate wherever it is reported: transition conformance (JSON and
  // text) and the reply's own schema, which declares the key. (A symbol no base anchor names reads planned, so the base names both.)
  const DUP = 'class Dup {\n    fun run() {}\n    fun run(x: Int) {}\n}\n';
  const { call } = await setup(t, { 'lib/Dup.kt': DUP });
  const anchors = [{ path: 'lib/Store.kt', symbol: 'Store.gone' }, { path: 'lib/Dup.kt', symbol: 'Dup.run' }];
  await call('put_elements', { elements: [{ id: 'later', kind: 'module', name: 'Later', anchors }] });
  await call('put_view', { view: { ...MAP, nodes: ['later'] } });
  await call('put_transition', { id: 'port', title: 'Port' });
  await call('put_elements', { elements: [{ id: 'later', kind: 'module', name: 'Later again', anchors }], transition: 'port' });
  const checked = await call('check', { transition: 'port' });
  const byRef = Object.fromEntries(checked.transition.anchors.map((a) => [a.ref, a]));
  for (const ref of ['lib/Store.kt#Store.gone', 'lib/Dup.kt#Dup.run']) {
    assert.equal(byRef[ref].verdict, 'diverged', ref);
    assert.equal(byRef[ref].approximate, true, ref);
  }
  const text = await call('check', { transition: 'port' }, 'text');
  const conformance = text.slice(text.indexOf('conformance:'));
  assert.ok(conformance.startsWith('conformance:'), 'the reply has a conformance block');
  assert.match(conformance, /lib\/Store\.kt#Store\.gone[^\n]*approximate \(text match\)/);
  assert.match(conformance, /lib\/Dup\.kt#Dup\.run[^\n]*approximate \(text match\)/);
  assert.equal(OUTPUT.check.properties.transition.properties.anchors.items.properties.approximate.type, 'boolean', 'the conformance item schema declares approximate');
});
