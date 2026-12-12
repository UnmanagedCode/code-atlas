import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execStore } from '../src/store/execStore.js';
import { serialize } from '../src/store/files.js';
import { fsStore } from '../src/store/fsStore.js';
import { fakeCc } from './_fakeCc.js';
import { git, mkTmp } from './_fixtures.js';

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
    assert.deepEqual(await store.readAll(), { root, mode: 'absent', ignored: false, main: null, files: [] }, name);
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

// Invariant: every store reads, writes and removes a transition file like any layout file, listed after the views.
test('a transition file: written, read back after the views, removed, the same on every store', async (t) => {
  for (const { name, store, dir } of await backings(t)) {
    await store.write('views/v.json', '{}');
    await store.write('transitions/t-a.json', '{"id":"t-a"}\n');
    assert.deepEqual((await store.readAll()).files.map((f) => f.rel), ['views/v.json', 'transitions/t-a.json'], name);
    assert.equal((await store.readAll()).files[1].text, '{"id":"t-a"}\n', name);
    assert.equal(fs.readFileSync(path.join(dir, 'transitions/t-a.json'), 'utf8'), '{"id":"t-a"}\n', name);
    await assert.rejects(store.write('transitions/x/y.json', '{}'), { code: 'STORE_FAILED' }, name);
    await store.remove(['transitions/t-a.json']);
    assert.deepEqual((await store.readAll()).files.map((f) => f.rel), ['views/v.json'], name);
  }
});

test('the cross store refuses to write through a symlinked transitions/', async (t) => {
  const data = mkTmp(t);
  const outside = mkTmp(t);
  fs.mkdirSync(path.join(data, 'cross'), { recursive: true });
  fs.symlinkSync(outside, path.join(data, 'cross/transitions'));
  await assert.rejects(fsStore(data).write('transitions/t.json', '{}'), { code: 'STORE_FAILED' });
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('every store refuses a name outside the layout', async (t) => {
  for (const { name, store } of await backings(t)) {
    await assert.rejects(store.write('../escape.json', '{}'), { code: 'STORE_FAILED' }, name);
  }
});

test('head(paths), commitStates and readBlobs follow the store contract', async (t) => {
  const [local, remote, cross] = await backings(t);
  for (const { name, store, root } of [local, remote]) {
    fs.writeFileSync(path.join(root, 'a.js'), 'x');
    const { root: r, results } = await store.readSources(['a.js', 'b.js']);
    assert.equal(r, root, name);
    assert.equal(results.get('a.js').bytes.toString(), 'x', name);
    assert.equal(results.get('b.js').status, 'missing', name);
    assert.deepEqual(await store.head(['a.js']), { commit: null, dirty: null }, `${name}: not a git checkout`);
    git(root, 'init', '-q');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'x');
    const sha = git(root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, 'b.js'), 'new');
    assert.deepEqual(await store.head(['a.js', 'b.js']), { commit: sha, dirty: ['b.js'] }, name);
    assert.deepEqual([...(await store.commitStates([sha, '1'.repeat(40)]))], [[sha, 'reachable'], ['1'.repeat(40), 'unreachable']], name);
    assert.deepEqual([...(await store.commitStates([]))], [], name);
    const blob = git(root, 'rev-parse', 'HEAD:a.js');
    const got = await store.readBlobs([blob, '2'.repeat(40)]);
    assert.equal(got.root, root, name);
    assert.equal(got.results.get(blob).bytes.toString(), 'x', name);
    assert.equal(got.results.get('2'.repeat(40)).status, 'missing', name);
  }
  assert.deepEqual(await cross.store.head(['a.js']), { commit: null, dirty: null });
  assert.deepEqual([...(await cross.store.commitStates(['a'.repeat(40)]))], [['a'.repeat(40), null]]);
  await assert.rejects(cross.store.readBlobs(['a'.repeat(40)]), { code: 'INTERNAL' });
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

test('the cross store refuses a read past ATLAS_MAX_BYTES before reading any file', async (t) => {
  const { ATLAS_FILE_BYTES_MAX, ATLAS_MAX_BYTES } = await import('../src/limits.js');
  const data = mkTmp(t);
  const views = path.join(data, 'cross/views');
  fs.mkdirSync(views, { recursive: true });
  // Sparse files: their sizes count, but they take no disk space.
  const n = Math.floor(ATLAS_MAX_BYTES / ATLAS_FILE_BYTES_MAX) + 1;
  for (let i = 0; i < n; i++) {
    const f = path.join(views, `v${i}.html`);
    fs.writeFileSync(f, '');
    fs.truncateSync(f, ATLAS_FILE_BYTES_MAX);
  }
  // Any read before the refusal fails the test.
  const reads = t.mock.method(fs, 'readFileSync', () => { throw new Error('readFileSync called before the total was checked'); });
  await assert.rejects(fsStore(data).readAll(), { code: 'ATLAS_TOO_LARGE' });
  assert.equal(reads.mock.callCount(), 0);
});

test('the cross store refuses to write through a symlinked elements/ or views/, or onto a symlink', async (t) => {
  const data = mkTmp(t);
  const outside = mkTmp(t);
  const cross = path.join(data, 'cross');
  fs.mkdirSync(cross, { recursive: true });
  fs.symlinkSync(outside, path.join(cross, 'elements'));
  await assert.rejects(fsStore(data).write('elements/a.json', '{}'), { code: 'STORE_FAILED' });
  fs.mkdirSync(path.join(cross, 'views'));
  fs.writeFileSync(path.join(outside, 'target.json'), 'orig');
  fs.symlinkSync(path.join(outside, 'target.json'), path.join(cross, 'views/v.json'));
  await assert.rejects(fsStore(data).write('views/v.json', '{}'), { code: 'STORE_FAILED' });
  assert.deepEqual(fs.readdirSync(outside), ['target.json']);
  assert.equal(fs.readFileSync(path.join(outside, 'target.json'), 'utf8'), 'orig');
});

test('the cross store refuses to remove through a symlinked elements/ or views/', async (t) => {
  const data = mkTmp(t);
  const outside = mkTmp(t);
  fs.mkdirSync(path.join(data, 'cross'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'a.json'), 'keep');
  fs.symlinkSync(outside, path.join(data, 'cross/elements'));
  await assert.rejects(fsStore(data).remove(['elements/a.json']), { code: 'STORE_FAILED' });
  assert.equal(fs.readFileSync(path.join(outside, 'a.json'), 'utf8'), 'keep');
});

// Invariant: readBlobs gives the parser the ids it asked for, so a blob git can no longer read comes back `missing`, not as a malformed frame.
test('readBlobs: a blob that vanishes between the check and the read comes back missing', async (t) => {
  const root = mkTmp(t);
  fs.writeFileSync(path.join(root, 'a.js'), 'one');
  fs.writeFileSync(path.join(root, 'b.js'), 'two22');
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'x');
  const [a, b] = ['a', 'b'].map((n) => git(root, 'rev-parse', `HEAD:${n}.js`));
  const real = execFileSync('sh', ['-c', 'command -v git']).toString().trim();
  const bin = mkTmp(t);
  // --batch answers `<id> missing` (exit 0, as git does) for b; everything else is the real git.
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh
case "$*" in *--batch=*) while read -r id; do
  if [ "$id" = ${b} ]; then printf '%s missing\\n' "$id"; else printf '%s\\n' "$id" | '${real}' cat-file --batch='%(objectsize)'; fi
done; exit 0 ;; esac
exec '${real}' "$@"
`, { mode: 0o755 });
  const savedPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${savedPath}`;
  t.after(() => { process.env.PATH = savedPath; });
  const fake = await fakeCc({ projects: { loc: { dir: root } } });
  t.after(() => fake.close());
  const got = await execStore(fake.url, { project: 'loc', worktree: null }).readBlobs([a, b]);
  assert.equal(got.results.get(a).bytes.toString(), 'one');
  assert.equal(got.results.get(b).status, 'missing');
});
