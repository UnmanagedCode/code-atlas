import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EXIT_REFUSALS, OPS_SCRIPT, parseAtlasFrames, parseFileFrames } from '../src/store/opsScript.js';
import { git, mkTmp, write } from './_fixtures.js';

// The helper run directly with `sh -c`, no HTTP: its framing, its confinement and its exit codes.
const run = (cwd, op, args = [], input = undefined) => {
  const r = spawnSync('sh', ['-c', OPS_SCRIPT, 'code-atlas', op, ...args], { cwd, input, env: { ...process.env, LC_ALL: 'C' } });
  return { code: r.status, out: r.stdout, err: r.stderr.toString() };
};
const readAtlas = (cwd, max = 1000) => parseAtlasFrames(run(cwd, 'read-atlas', [String(max)]).out);

test('usage errors exit 64; every refusal exit is mapped', (t) => {
  const d = mkTmp(t);
  assert.equal(run(d, '').code, 64);
  assert.equal(run(d, 'bogus').code, 64);
  assert.equal(run(d, 'read-atlas').code, 64);
  for (const code of [65, 66, 67, 68, 69]) assert.ok(EXIT_REFUSALS[code], `${code} is mapped`);
  assert.equal(run('/', 'read-atlas', ['10']).code, 67, 'a root of / is refused');
});

test('read-atlas: absent, then in-tree with every layout file framed, unsafe names skipped', (t) => {
  const d = mkTmp(t);
  assert.deepEqual(readAtlas(d), { root: d, mode: 'absent', ignored: false, files: [] });
  write(d, '.atlas/atlas.json', '{"atlas":1}\n');
  write(d, '.atlas/elements/a.json', '{"id":"a"}\n');
  write(d, '.atlas/views/v.json', '{}');
  write(d, '.atlas/views/v.mmd', 'flowchart LR\n  A\n\n');
  write(d, '.atlas/views/Bad.json', '{}');
  write(d, '.atlas/views/x y.json', '{}');
  write(d, '.atlas/views/notes.txt', 'x');
  write(d, '.atlas/elements/.code-atlas-abc', 'tmp');
  const r = readAtlas(d);
  assert.equal(r.mode, 'in-tree');
  assert.deepEqual(r.files.map((f) => f.rel), ['atlas.json', 'elements/a.json', 'views/v.json', 'views/v.mmd']);
  assert.equal(r.files[3].text, 'flowchart LR\n  A\n\n', 'bytes survive exactly, trailing newlines included');
});

test('read-atlas: an .atlas link reports out-of-tree; an over-cap file and an escaping link are flagged, not read', (t) => {
  const base = mkTmp(t);
  const main = path.join(base, 'main');
  const wt = path.join(base, 'wt');
  write(main, '.atlas/elements/a.json', '{"id":"a"}');
  write(main, '.atlas/elements/big.json', 'x'.repeat(50));
  write(base, 'secret.json', '{"secret":1}');
  fs.symlinkSync(path.join(base, 'secret.json'), path.join(main, '.atlas/elements/leak.json'));
  fs.mkdirSync(wt);
  fs.symlinkSync(path.join(main, '.atlas'), path.join(wt, '.atlas'));
  const r = readAtlas(wt, 20);
  assert.equal(r.mode, 'out-of-tree');
  assert.deepEqual(r.files.map((f) => [f.rel, f.text !== undefined, !!f.tooLarge, !!f.escaped]), [
    ['elements/a.json', true, false, false],
    ['elements/big.json', false, true, false],
    ['elements/leak.json', false, false, true],
  ]);
  assert.ok(!JSON.stringify(r).includes('secret'));
});

test('read-atlas: .atlas that is a file, or a dangling link, exits 65', (t) => {
  const d = mkTmp(t);
  write(d, '.atlas', 'not a dir');
  assert.equal(run(d, 'read-atlas', ['10']).code, 65);
  const e = mkTmp(t);
  fs.symlinkSync(path.join(e, 'nowhere'), path.join(e, '.atlas'));
  assert.equal(run(e, 'read-atlas', ['10']).code, 65);
});

test('read-files: F / M / X / B / N per argument, in order', (t) => {
  const base = mkTmp(t);
  const d = path.join(base, 'repo');
  write(d, 'a.js', 'abc\n');
  write(d, 'big.js', 'x'.repeat(100));
  write(d, 'dir/x', '');
  write(base, 'outside.js', 'secret');
  fs.symlinkSync(path.join(base, 'outside.js'), path.join(d, 'out.js'));
  write(d, '.git/config', 'x');
  const r = run(d, 'read-files', ['10', 'a.js', 'nope.js', 'out.js', 'big.js', 'dir', '.git/config', '-dash']);
  assert.equal(r.code, 0);
  const { root, results } = parseFileFrames(r.out, 7);
  assert.equal(root, d);
  assert.deepEqual(results.map((x) => x.status), ['ok', 'missing', 'outside', 'too-large', 'not-file', 'outside', 'missing']);
  assert.equal(results[0].bytes.toString(), 'abc\n');
  assert.equal(results[3].size, 100);
});

test('write: creates .atlas and its directories, atomically, leaving no temp file', (t) => {
  const d = mkTmp(t);
  assert.equal(run(d, 'write', ['elements/a.json'], '{"id":"a"}\n').code, 0);
  assert.equal(run(d, 'write', ['views/v.html'], '<p>x</p>').code, 0);
  assert.equal(run(d, 'write', ['atlas.json'], '{"atlas":1}\n').code, 0);
  assert.equal(fs.readFileSync(path.join(d, '.atlas/elements/a.json'), 'utf8'), '{"id":"a"}\n');
  assert.equal(run(d, 'write', ['elements/a.json'], 'v2').code, 0);
  assert.equal(fs.readFileSync(path.join(d, '.atlas/elements/a.json'), 'utf8'), 'v2');
  assert.deepEqual(fs.readdirSync(path.join(d, '.atlas')).sort(), ['atlas.json', 'elements', 'views']);
  assert.deepEqual(fs.readdirSync(path.join(d, '.atlas/elements')), ['a.json']);
  assert.deepEqual(fs.readdirSync(path.join(d, '.atlas/views')), ['v.html']);
  assert.ok(fs.lstatSync(path.join(d, '.atlas')).isDirectory());
});

test('write: confined to the atlas layout and directory', (t) => {
  const base = mkTmp(t);
  const d = path.join(base, 'repo');
  fs.mkdirSync(d);
  for (const rel of ['../x.json', 'elements/../../x.json', '.git/config', 'elements/A.json', 'other/x.json', 'views/x.txt', 'elements/x y.json']) {
    assert.equal(run(d, 'write', [rel], 'x').code, 67, rel);
  }
  write(d, '.atlas/atlas.json', '{}');
  fs.mkdirSync(path.join(base, 'elsewhere'));
  fs.symlinkSync(path.join(base, 'elsewhere'), path.join(d, '.atlas/elements'));
  assert.equal(run(d, 'write', ['elements/a.json'], 'x').code, 66, 'a symlinked elements/ is refused');
  write(base, 'target.json', 'orig');
  fs.mkdirSync(path.join(d, '.atlas/views'));
  fs.symlinkSync(path.join(base, 'target.json'), path.join(d, '.atlas/views/v.json'));
  assert.equal(run(d, 'write', ['views/v.json'], 'x').code, 66, 'a symlinked file inside .atlas is refused');
  assert.equal(fs.readFileSync(path.join(base, 'target.json'), 'utf8'), 'orig');
  assert.deepEqual(fs.readdirSync(path.join(base, 'elsewhere')), []);
});

test('write through an out-of-tree .atlas lands in the link target', (t) => {
  const base = mkTmp(t);
  write(base, 'main/.atlas/atlas.json', '{"atlas":1}');
  fs.mkdirSync(path.join(base, 'wt'));
  fs.symlinkSync(path.join(base, 'main/.atlas'), path.join(base, 'wt/.atlas'));
  assert.equal(run(path.join(base, 'wt'), 'write', ['elements/a.json'], 'x').code, 0);
  assert.equal(fs.readFileSync(path.join(base, 'main/.atlas/elements/a.json'), 'utf8'), 'x');
});

test('delete: removes named files, skips missing ones, refuses non-layout names', (t) => {
  const d = mkTmp(t);
  write(d, '.atlas/views/v.json', '{}');
  write(d, '.atlas/views/v.mmd', 'x');
  assert.equal(run(d, 'delete', ['views/v.json', 'views/v.mmd', 'views/v.html']).code, 0);
  assert.deepEqual(fs.readdirSync(path.join(d, '.atlas/views')), []);
  assert.equal(run(d, 'delete', ['../x']).code, 67);
  assert.equal(run(mkTmp(t), 'delete', ['views/v.json']).code, 0, 'no atlas: nothing to delete');
});

test('head: the commit sha in git, nothing outside', (t) => {
  const d = mkTmp(t);
  assert.equal(run(d, 'head').out.toString(), '');
  write(d, 'f', 'x');
  git(d, 'init', '-q');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'x');
  assert.match(run(d, 'head').out.toString().trim(), /^[0-9a-f]{40}$/);
});

// The `I` frame: git's verdict on `.atlas`, computed in the target checkout.
const ignoring = (t) => {
  const d = mkTmp(t);
  git(d, 'init', '-q');
  fs.appendFileSync(path.join(d, '.git/info/exclude'), '/.atlas\n');
  return d;
};

test('read-atlas I frame: ignored is git check-ignore of .atlas in the checkout, whether or not .atlas exists', (t) => {
  const plain = mkTmp(t);
  git(plain, 'init', '-q');
  assert.deepEqual(readAtlas(plain), { root: plain, mode: 'absent', ignored: false, files: [] });
  write(plain, '.atlas/atlas.json', '{"atlas":1}\n');
  assert.equal(readAtlas(plain).ignored, false, 'a committed-style .atlas');

  const d = ignoring(t);
  assert.deepEqual(readAtlas(d), { root: d, mode: 'absent', ignored: true, files: [] }, 'absent but ignored: the missing-link state');
  write(d, '.atlas/atlas.json', '{"atlas":1}\n');
  const r = readAtlas(d);
  assert.deepEqual([r.mode, r.ignored], ['in-tree', true], 'an out-of-tree project’s main checkout');
});

test('read-atlas I frame: an out-of-tree .atlas and a checkout without git report 0', (t) => {
  const main = ignoring(t);
  write(main, '.atlas/atlas.json', '{"atlas":1}\n');
  const wt = mkTmp(t);
  git(wt, 'init', '-q');
  fs.appendFileSync(path.join(wt, '.git/info/exclude'), '/.atlas\n');
  fs.symlinkSync(path.join(main, '.atlas'), path.join(wt, '.atlas'));
  const r = readAtlas(wt);
  assert.deepEqual([r.mode, r.ignored], ['out-of-tree', false], 'ignored is 0 for a link even though git ignores it');

  const bin = mkTmp(t);
  for (const tool of ['realpath', 'mktemp', 'wc', 'cat', 'rm']) {
    fs.symlinkSync(spawnSync('sh', ['-c', `command -v ${tool}`]).stdout.toString().trim(), path.join(bin, tool));
  }
  const noGit = spawnSync('/bin/sh', ['-c', OPS_SCRIPT, 'code-atlas', 'read-atlas', '1000'], { cwd: main, env: { PATH: bin, LC_ALL: 'C' } });
  assert.equal(noGit.status, 0);
  assert.equal(parseAtlasFrames(noGit.stdout).ignored, false, 'git unavailable reads as not ignored');
});

test('read-atlas I frame: a directory-only pattern is ignored before and after .atlas exists', (t) => {
  const d = mkTmp(t);
  git(d, 'init', '-q');
  fs.appendFileSync(path.join(d, '.git/info/exclude'), '.atlas/\n');
  assert.deepEqual([readAtlas(d).mode, readAtlas(d).ignored], ['absent', true]);
  write(d, '.atlas/atlas.json', '{"atlas":1}\n');
  assert.deepEqual([readAtlas(d).mode, readAtlas(d).ignored], ['in-tree', true], 'the verdict does not flip when the directory appears');
});
