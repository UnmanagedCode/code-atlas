import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execStore } from '../src/store/execStore.js';
import { serialize } from '../src/store/files.js';
import { fsStore } from '../src/store/fsStore.js';
import { fakeCc } from './_fakeCc.js';
import { mkTmp } from './_fixtures.js';

// One contract, three backings: the project store over cc exec (a local and an emulated-remote project) and the
// cross store over the data dir behave the same for write, read and remove.

const ELEMENT = { id: 'a', kind: 'module', name: 'A' };

async function backings(t) {
  const local = mkTmp(t);
  const remote = mkTmp(t);
  const fake = await fakeCc({ projects: { loc: { dir: local }, rem: { dir: remote, system: 'box' } } });
  t.after(() => fake.close());
  const data = mkTmp(t);
  return [
    { name: 'exec local', store: execStore(fake.url, { project: 'loc', worktree: null }), dir: path.join(local, '.atlas'), root: local },
    { name: 'exec remote', store: execStore(fake.url, { project: 'rem', worktree: null }), dir: path.join(remote, '.atlas'), root: remote },
    { name: 'fs', store: fsStore(data), dir: path.join(data, 'cross'), root: path.join(data, 'cross') },
  ];
}

test('write, read back, remove: the same on every store', async (t) => {
  for (const { name, store, dir, root } of await backings(t)) {
    assert.deepEqual(await store.readAll(), { root, mode: 'absent', files: [] }, name);
    const text = serialize.element(ELEMENT);
    await store.write('atlas.json', serialize.meta({ atlas: 1 }));
    await store.write('elements/a.json', text);
    await store.write('views/v.mmd', 'flowchart LR\n');
    const all = await store.readAll();
    assert.equal(all.mode, 'in-tree', name);
    assert.deepEqual(all.files, [
      { rel: 'atlas.json', text: '{\n  "atlas": 1\n}\n' },
      { rel: 'elements/a.json', text },
      { rel: 'views/v.mmd', text: 'flowchart LR\n' },
    ], name);
    assert.equal(fs.readFileSync(path.join(dir, 'elements/a.json'), 'utf8'), text, `${name}: canonical bytes on disk`);
    await store.remove(['views/v.mmd', 'views/missing.json']);
    assert.deepEqual((await store.readAll()).files.map((f) => f.rel), ['atlas.json', 'elements/a.json'], name);
    assert.ok(fs.readdirSync(path.join(dir, 'elements')).every((n) => !n.startsWith('.code-atlas-')), `${name}: no temp file left`);
  }
});

test('every store refuses a name outside the layout', async (t) => {
  for (const { name, store } of await backings(t)) {
    await assert.rejects(store.write('../escape.json', '{}'), { code: 'STORE_FAILED' }, name);
  }
});

test('the exec store reads sources and the HEAD of its checkout', async (t) => {
  const [local, remote] = await backings(t);
  for (const { store, root } of [local, remote]) {
    fs.writeFileSync(path.join(root, 'a.js'), 'x');
    const { root: r, results } = await store.readSources(['a.js', 'b.js']);
    assert.equal(r, root);
    assert.equal(results.get('a.js').bytes.toString(), 'x');
    assert.equal(results.get('b.js').status, 'missing');
    assert.equal(await store.head(), null, 'not a git checkout');
  }
});

test('the cross store needs an absolute data dir', async () => {
  for (const dir of [null, '', 'relative/dir']) {
    await assert.rejects(fsStore(dir).readAll(), { code: 'STORE_UNCONFIGURED' });
    await assert.rejects(fsStore(dir).write('atlas.json', '{}'), { code: 'STORE_UNCONFIGURED' });
  }
});

test('the cross store creates its directory private to the user', async (t) => {
  const data = mkTmp(t);
  await fsStore(data).write('elements/a.json', '{}');
  assert.equal(fs.statSync(path.join(data, 'cross')).mode & 0o777, 0o700);
});
