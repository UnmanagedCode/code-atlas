import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EXIT_REFUSALS, OPS_SCRIPT, opsInvocation, parseAtlasFrames, parseFileFrames } from '../src/store/opsScript.js';
import { git, mkTmp, write } from './_fixtures.js';
import { makeShim } from './_shim.js';

// The helper run directly with `sh -c`, no HTTP: its framing, its confinement and its exit codes.
// Every spawn goes through opsInvocation, the argv + stdin runOp sends.
const spawnOp = (shell, op, args, payload, options) => {
  const { argv, stdin } = opsInvocation(OPS_SCRIPT, op, args, payload);
  return spawnSync(shell ?? argv[0], argv.slice(1), { ...options, input: stdin });
};
const run = (cwd, op, args = [], input = undefined) => {
  const r = spawnOp(null, op, args, input, { cwd, env: { ...process.env, LC_ALL: 'C' } });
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
  assert.deepEqual(readAtlas(d), { root: d, mode: 'absent', ignored: false, main: null, files: [] });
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

const commitAll = (d, msg = 'x') => { git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', msg); return git(d, 'rev-parse', 'HEAD'); };

/** PATH of a directory holding the tools ops.sh needs, but no git. */
function noGitPath(t) {
  const bin = mkTmp(t, 'bin-');
  for (const tool of ['sh', 'realpath', 'mktemp', 'cat', 'wc', 'rm', 'chmod', 'mv', 'mkdir', 'tr', 'dirname']) {
    const found = spawnSync('sh', ['-c', `command -v ${tool}`]).stdout.toString().trim();
    if (found) fs.symlinkSync(found, path.join(bin, tool));
  }
  return bin;
}

test('head with paths: D for modified, staged and untracked files, C for clean ones, nothing outside git', (t) => {
  const d = mkTmp(t);
  assert.equal(run(d, 'head', ['a.js']).out.toString(), '', 'outside git: nothing');
  write(d, 'a.js', 'x');
  write(d, 'b.js', 'x');
  write(d, 'c.js', 'x');
  git(d, 'init', '-q');
  assert.equal(run(d, 'head', ['a.js']).out.toString(), '', 'no HEAD yet: nothing');
  const sha = commitAll(d);
  assert.equal(run(d, 'head').out.toString(), `${sha}\n`, 'no paths: the sha alone');
  write(d, 'a.js', 'changed');
  write(d, 'b.js', 'staged');
  git(d, 'add', 'b.js');
  write(d, 'new.js', 'untracked');
  write(d, 'dir/deep.js', 'untracked in a directory');
  assert.equal(run(d, 'head', ['a.js', 'b.js', 'c.js', 'new.js', 'dir/deep.js']).out.toString(), `${sha}\nD\nD\nC\nD\nD\n`);
});

test('head treats pathspec magic literally', (t) => {
  const d = mkTmp(t);
  write(d, 'clean.js', 'x');
  git(d, 'init', '-q');
  const sha = commitAll(d);
  write(d, 'dirty.js', 'untracked');
  // `*.js` would match dirty.js as a glob; literally it names a file that does not exist.
  assert.equal(run(d, 'head', ['*.js', ':(top)dirty.js', 'dirty.js']).out.toString(), `${sha}\nC\nC\nD\n`);
});

test('commits: A for an ancestor, U for a commit orphaned by a rebase, M for unknown or malformed, N without git', (t) => {
  const d = mkTmp(t);
  write(d, 'f', '1');
  git(d, 'init', '-q');
  const first = commitAll(d, 'one');
  write(d, 'f', '2');
  const second = commitAll(d, 'two');
  git(d, 'commit', '-q', '--amend', '-m', 'two again', '--date', '2001-01-01T00:00:00');
  const amended = git(d, 'rev-parse', 'HEAD');
  assert.notEqual(second, amended);
  const out = (...a) => run(d, 'commits', a).out.toString();
  assert.equal(out(first, second, amended), 'A\nU\nA\n');
  assert.equal(out('0'.repeat(40), 'zz', first.toUpperCase(), '', 'HEAD', `${first}^{commit}`, '-x'), 'M\nM\nM\nM\nM\nM\nM\n');
  assert.equal(out(git(d, 'rev-parse', 'HEAD^{tree}')), 'M\n', 'a tree is not a commit');
  const blank = run(mkTmp(t), 'commits', [first]);
  assert.equal(blank.out.toString(), 'M\n', 'outside a repository nothing resolves');
  const r = spawnOp(null, 'commits', [first, second], undefined, { cwd: d, env: { PATH: noGitPath(t), LC_ALL: 'C' } });
  assert.equal(r.stdout.toString(), 'N\nN\n');
});

test('read-blobs frames a blob by id; M for unknown, malformed or non-blob; B over max; N without git', (t) => {
  const d = mkTmp(t);
  write(d, 'f.txt', 'hello\nworld');
  write(d, 'big.txt', 'x'.repeat(50));
  git(d, 'init', '-q');
  commitAll(d);
  const f = git(d, 'rev-parse', 'HEAD:f.txt');
  const big = git(d, 'rev-parse', 'HEAD:big.txt');
  const tree = git(d, 'rev-parse', 'HEAD^{tree}');
  const read = (args, cwd = d, env = {}) => {
    const r = spawnOp(null, 'read-blobs', args, undefined, { cwd, env: { ...process.env, LC_ALL: 'C', ...env } });
    return r.stdout;
  };
  const r = parseFileFrames(read(['20', f, big, tree, '0'.repeat(40), 'nothex', f]), 6, { blobs: true });
  assert.equal(r.root, d);
  assert.equal(r.results[0].bytes.toString(), 'hello\nworld');
  assert.deepEqual(r.results.slice(1, 5).map((x) => x.status), ['too-large', 'missing', 'missing', 'missing']);
  assert.equal(r.results[1].size, 50);
  assert.equal(r.results[5].bytes.toString(), 'hello\nworld', 'a blob can be read twice');
  assert.deepEqual(parseFileFrames(read(['20', f], mkTmp(t)), 1, { blobs: true }).results.map((x) => x.status), ['missing'], 'outside a repository nothing resolves');
  const bare = read(['20', f, f], d, { PATH: noGitPath(t) });
  assert.deepEqual(parseFileFrames(bare, 2, { blobs: true }).results.map((x) => x.status), ['no-git', 'no-git']);
});

// The `I` frame: git's verdict on `.atlas`, computed in the target checkout.
const ignoring = (t) => {
  const d = mkTmp(t);
  git(d, 'init', '-q');
  fs.appendFileSync(path.join(d, '.git/info/exclude'), '/.atlas\n');
  return d;
};

test('read-atlas I frame: ignored reads an ignore rule that covers .atlas in the checkout, whether or not .atlas exists', (t) => {
  const plain = mkTmp(t);
  git(plain, 'init', '-q');
  assert.deepEqual(readAtlas(plain), { root: plain, mode: 'absent', ignored: false, main: null, files: [] });
  write(plain, '.atlas/atlas.json', '{"atlas":1}\n');
  assert.equal(readAtlas(plain).ignored, false, 'a committed-style .atlas');

  const d = ignoring(t);
  assert.deepEqual(readAtlas(d), { root: d, mode: 'absent', ignored: true, main: null, files: [] }, 'absent but ignored: the missing-link state');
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
  const noGit = spawnOp('/bin/sh', 'read-atlas', ['1000'], undefined, { cwd: main, env: { PATH: bin, LC_ALL: 'C' } });
  assert.equal(noGit.status, 0);
  assert.equal(parseAtlasFrames(noGit.stdout).ignored, false, 'git unavailable reads as not ignored');
});

// Invariant: the probe catches every real exclusion of .atlas, and the verdict does not flip when the directory appears.
test('read-atlas I frame: every real exclusion of .atlas reads ignored, before and after .atlas exists', (t) => {
  const rows = {
    'info/exclude': (d) => fs.appendFileSync(path.join(d, '.git/info/exclude'), '/.atlas\n/.atlas/\n'),
    '.gitignore .atlas': (d) => write(d, '.gitignore', '.atlas\n'),
    '.gitignore .atlas/': (d) => write(d, '.gitignore', '.atlas/\n'),
    '.gitignore .atlas/*': (d) => write(d, '.gitignore', '.atlas/*\n'),
    'global excludes file': (d) => {
      const file = path.join(mkTmp(t), 'global-ignore');
      fs.writeFileSync(file, '.atlas/\n');
      git(d, 'config', 'core.excludesFile', file);
    },
    'CRLF .gitignore': (d) => fs.writeFileSync(path.join(d, '.gitignore'), 'node_modules/\r\n\r\n.atlas/\r\n\r\n'),
  };
  for (const [label, setup] of Object.entries(rows)) {
    const d = mkTmp(t);
    git(d, 'init', '-q');
    setup(d);
    const r1 = readAtlas(d);
    assert.deepEqual([r1.mode, r1.ignored], ['absent', true], `${label}, .atlas absent`);
    write(d, '.atlas/atlas.json', '{"atlas":1}\n');
    const r2 = readAtlas(d);
    assert.deepEqual([r2.mode, r2.ignored], ['in-tree', true], `${label}, .atlas present`);
  }

  const outer = mkTmp(t);
  git(outer, 'init', '-q');
  write(outer, '.gitignore', 'proj/.atlas/\n');
  const proj = path.join(outer, 'proj');
  fs.mkdirSync(proj);
  assert.deepEqual([readAtlas(proj).mode, readAtlas(proj).ignored], ['absent', true], 'nested checkout, .atlas absent');
  write(proj, '.atlas/atlas.json', '{"atlas":1}\n');
  assert.deepEqual([readAtlas(proj).mode, readAtlas(proj).ignored], ['in-tree', true], 'nested checkout, .atlas present');
});

// Invariant: blank or whitespace-only CRLF lines in a .gitignore never make .atlas read as ignored.
test('read-atlas I frame: blank CRLF lines in a .gitignore never read as ignored', (t) => {
  const d = mkTmp(t);
  git(d, 'init', '-q');
  fs.writeFileSync(path.join(d, '.gitignore'), 'node_modules/\r\n\r\n*.log\r\n   \r\ndist/\r\n');
  assert.deepEqual([readAtlas(d).mode, readAtlas(d).ignored], ['absent', false]);
  write(d, '.atlas/atlas.json', '{"atlas":1}\n');
  assert.deepEqual([readAtlas(d).mode, readAtlas(d).ignored], ['in-tree', false]);
});

// Invariant: git applies no ignore rule to tracked paths, so a committed .atlas reads in-tree and not ignored whatever matches it.
test('read-atlas I frame: a committed .atlas never reads ignored, whatever ignore rule matches it', (t) => {
  const rows = {
    'info/exclude': (d) => fs.appendFileSync(path.join(d, '.git/info/exclude'), '/.atlas/\n'),
    '.gitignore': (d) => write(d, '.gitignore', '.atlas/\n'),
    'global excludes file': (d) => {
      const file = path.join(mkTmp(t), 'global-ignore');
      fs.writeFileSync(file, '.atlas/\n');
      git(d, 'config', 'core.excludesFile', file);
    },
  };
  for (const [label, setup] of Object.entries(rows)) {
    const d = mkTmp(t);
    git(d, 'init', '-q');
    write(d, '.atlas/atlas.json', '{"atlas":1}\n');
    git(d, 'add', '-A');
    git(d, 'commit', '-q', '-m', 'init');
    setup(d);
    const r = readAtlas(d);
    assert.deepEqual([r.mode, r.ignored], ['in-tree', false], label);
  }
});

// Invariant: patterns that match files by extension, not .atlas or its contents, never read as ignoring .atlas.
test('read-atlas I frame: extension patterns that do not cover .atlas never read as ignored', (t) => {
  const d = mkTmp(t);
  git(d, 'init', '-q');
  write(d, '.gitignore', '*.json\n*.tmp\n');
  assert.deepEqual([readAtlas(d).mode, readAtlas(d).ignored], ['absent', false]);
  write(d, '.atlas/atlas.json', '{"atlas":1}\n');
  assert.deepEqual([readAtlas(d).mode, readAtlas(d).ignored], ['in-tree', false]);
});

// The `L` frame: where the main checkout is, for a worktree that lacks its .atlas link.
const withWorktree = (t) => {
  const main = ignoring(t);
  write(main, 'a.txt', 'x\n');
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'init');
  const wt = path.join(mkTmp(t), 'feat');
  git(main, 'worktree', 'add', '-q', wt, '-b', 'feat');
  return { main, wt: fs.realpathSync(wt) };
};

test('read-atlas L frame: an unlinked worktree whose .atlas git ignores names the main checkout and whether its .atlas is a directory', (t) => {
  const { main, wt } = withWorktree(t);
  assert.deepEqual(readAtlas(wt).main, { root: main, hasAtlas: false, windows: false });
  write(main, '.atlas/atlas.json', '{"atlas":1}\n');
  assert.deepEqual(readAtlas(wt).main, { root: main, hasAtlas: true, windows: false });
  fs.rmSync(path.join(main, '.atlas'), { recursive: true });
  fs.symlinkSync(wt, path.join(main, '.atlas'));
  assert.equal(readAtlas(wt).main.hasAtlas, false, 'a link in main is not a directory to link to');
});

test('read-atlas sends no L frame in the main checkout, for a linked worktree, or when .atlas is not ignored', (t) => {
  const { main, wt } = withWorktree(t);
  assert.equal(readAtlas(main).main, null, 'the main checkout');
  write(main, '.atlas/atlas.json', '{"atlas":1}\n');
  fs.symlinkSync(path.join(main, '.atlas'), path.join(wt, '.atlas'));
  assert.equal(readAtlas(wt).main, null, 'a linked worktree');
  fs.rmSync(path.join(wt, '.atlas'));
  fs.writeFileSync(path.join(main, '.git/info/exclude'), '');
  assert.equal(readAtlas(wt).main, null, 'a worktree of a project that does not ignore .atlas');
  const plain = mkTmp(t);
  assert.equal(readAtlas(plain).main, null, 'outside git');
});

test('read-atlas L frame: a main checkout path with spaces and quotes is framed whole and parsed back', (t) => {
  const main = path.join(mkTmp(t), "fr ame's box", "main 'x'");
  fs.mkdirSync(main, { recursive: true });
  git(main, 'init', '-q');
  fs.appendFileSync(path.join(main, '.git/info/exclude'), '/.atlas\n');
  write(main, 'a.txt', 'x\n');
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'init');
  write(main, '.atlas/atlas.json', '{"atlas":1}\n');
  const wt = path.join(path.dirname(main), "wt 'y'");
  git(main, 'worktree', 'add', '-q', wt, '-b', 'feat');
  assert.deepEqual(readAtlas(fs.realpathSync(wt)).main, { root: fs.realpathSync(main), hasAtlas: true, windows: false });
});

// --- read-atlas: a constant process count, and the same bytes as the per-file read ---

// The op with PATH = the shim dir only, so a tool outside the shim set fails the run.
const runShimmed = (cwd, shim, args, op = 'read-atlas') => {
  const r = spawnOp('/bin/sh', op, args, undefined, { cwd, env: { PATH: shim.dir, LC_ALL: 'C' } });
  return { code: r.status, out: r.stdout, err: r.stderr.toString() };
};

// The frame contract written out from the fixture files, independent of ops.sh.
const frameOf = (root, rel, bytes, max) => (bytes.length > max
  ? Buffer.from(`B ${bytes.length} ${rel}\n`)
  : Buffer.concat([Buffer.from(`F ${bytes.length} ${rel}\n`), bytes, Buffer.from('\n')]));
const expectedReply = (root, mode, entries, max) => Buffer.concat([
  Buffer.from(`R ${root}\nM ${mode}\nI 0\n`),
  ...entries.map((e) => (e.x ? Buffer.from(`X ${e.rel}\n`) : frameOf(root, e.rel, e.bytes, max))),
]);

const gitRepoWithAtlas = (t, elementCount) => {
  const d = mkTmp(t);
  git(d, 'init', '-q');
  write(d, '.atlas/atlas.json', '{"atlas":1}\n');
  for (let i = 0; i < elementCount; i++) write(d, `.atlas/elements/e${i}.json`, `{"id":"e${i}"}\n`);
  write(d, '.atlas/views/v.json', '{}');
  write(d, '.atlas/views/s.mmd', 'flowchart LR\n  A\n');
  return d;
};

test('read-atlas: processes per read do not grow with the atlas\'s file count', (t) => {
  const small = gitRepoWithAtlas(t, 4);
  const large = gitRepoWithAtlas(t, 49);
  const shimSmall = makeShim(t);
  const shimLarge = makeShim(t);
  assert.equal(runShimmed(small, shimSmall, ['1000']).code, 0);
  assert.equal(runShimmed(large, shimLarge, ['1000']).code, 0);
  assert.deepEqual(shimLarge.counts(), shimSmall.counts(), 'the same tools run the same number of times');
  assert.ok(Object.values(shimSmall.counts()).reduce((a, b) => a + b, 0) <= 14, 'a handful of processes in all');
});

test('read-atlas: output equals the frame contract byte for byte, links and special files included', (t) => {
  const base = mkTmp(t);
  const d = path.join(base, 'repo');
  const files = {
    'atlas.json': Buffer.from('{"atlas":1}\n'),
    'elements/a-empty.json': Buffer.alloc(0),
    'elements/b-nonl.json': Buffer.from('{"id":"b"}'),
    'elements/c-crlf.json': Buffer.from('{\r\n"id":"c"\r\n}\r\n'),
    'elements/d-nul.json': Buffer.from([0x7b, 0x00, 0x7d, 0x00]),
    'elements/e-utf8.json': Buffer.from('{"id":"é → ✓"}\n', 'utf8'),
    'elements/f-big.json': Buffer.from('x'.repeat(64)),
    'elements/h-tail.json': Buffer.from('{"id":"h"}\n'),
    'elements/i-max.json': Buffer.from('m'.repeat(40)),
    'elements/i-over.json': Buffer.from('o'.repeat(41)),
    'views/v.json': Buffer.from('{}'),
    'views/s.mmd': Buffer.from('flowchart LR\n  A\n'),
    'views/c.html': Buffer.from('<p>hi</p>\n'),
  };
  for (const [rel, bytes] of Object.entries(files)) write(d, `.atlas/${rel}`, bytes);
  write(base, 'secret.json', '{"secret":1}');
  fs.symlinkSync(path.join(d, '.atlas/elements/h-tail.json'), path.join(d, '.atlas/elements/g-inlink.json'));
  fs.symlinkSync(path.join(base, 'secret.json'), path.join(d, '.atlas/elements/g-leak.json'));
  fs.mkdirSync(path.join(d, '.atlas/elements/g-dir.json'));
  execFileSync('mkfifo', [path.join(d, '.atlas/elements/g-fifo.json')]);
  write(d, '.atlas/elements/Bad.json', '{}');
  write(d, '.atlas/views/x y.json', '{}');
  write(d, '.atlas/views/notes.txt', 'x');
  const max = 40;
  const rels = [
    'atlas.json',
    'elements/a-empty.json', 'elements/b-nonl.json', 'elements/c-crlf.json', 'elements/d-nul.json', 'elements/e-utf8.json',
    'elements/f-big.json', 'elements/g-inlink.json', 'elements/g-leak.json', 'elements/h-tail.json',
    'elements/i-max.json', 'elements/i-over.json',
    'views/v.json', 'views/s.mmd', 'views/c.html',
  ];
  const entries = rels.map((rel) => {
    if (rel === 'elements/g-leak.json') return { rel, x: true };
    if (rel === 'elements/g-inlink.json') return { rel, bytes: files['elements/h-tail.json'] };
    return { rel, bytes: files[rel] };
  });
  const got = run(d, 'read-atlas', [String(max)]).out;
  assert.equal(got.toString('latin1'), expectedReply(d, 'in-tree', entries, max).toString('latin1'));

  // A symlinked elements/ sends every element through the per-entry path; the bytes do not change.
  const e = path.join(base, 'repo2');
  write(e, '.atlas/atlas.json', '{"atlas":1}\n');
  write(e, '.atlas/real/a.json', '{"id":"a"}\n');
  write(e, '.atlas/real/b.json', '{"id":"b"}');
  fs.symlinkSync(path.join(e, '.atlas/real'), path.join(e, '.atlas/elements'));
  write(e, '.atlas/views/v.json', '{}');
  const linked = [
    { rel: 'atlas.json', bytes: Buffer.from('{"atlas":1}\n') },
    { rel: 'elements/a.json', bytes: Buffer.from('{"id":"a"}\n') },
    { rel: 'elements/b.json', bytes: Buffer.from('{"id":"b"}') },
    { rel: 'views/v.json', bytes: Buffer.from('{}') },
  ];
  assert.equal(run(e, 'read-atlas', [String(max)]).out.toString('latin1'), expectedReply(e, 'in-tree', linked, max).toString('latin1'));
});

test('read-atlas: a failing batch step falls back to the per-file path with the same bytes', (t) => {
  const d = gitRepoWithAtlas(t, 3);
  const entries = [
    { rel: 'atlas.json', bytes: Buffer.from('{"atlas":1}\n') },
    ...[0, 1, 2].map((i) => ({ rel: `elements/e${i}.json`, bytes: Buffer.from(`{"id":"e${i}"}\n`) })),
    { rel: 'views/v.json', bytes: Buffer.from('{}') },
    { rel: 'views/s.mmd', bytes: Buffer.from('flowchart LR\n  A\n') },
  ];
  const want = expectedReply(d, 'in-tree', entries, 1000).toString('latin1');

  // cp missing: the batch cannot copy.
  const noCp = makeShim(t, ['realpath', 'cat', 'wc', 'mktemp', 'rm', 'mkdir', 'git']);
  const r = runShimmed(d, noCp, ['1000']);
  assert.equal(r.code, 0);
  assert.equal(r.out.toString('latin1'), want);
  assert.ok((noCp.counts().realpath ?? 0) > entries.length, 'the per-file path ran (a realpath per file)');

  // An unreadable file: the batch's cp fails; the per-file read reports it X, as it always has.
  if (process.getuid?.() !== 0) {
    fs.chmodSync(path.join(d, '.atlas/elements/e1.json'), 0);
    const got = run(d, 'read-atlas', ['1000']).out.toString('latin1');
    assert.equal(got, expectedReply(d, 'in-tree', entries.map((e) => (e.rel === 'elements/e1.json' ? { rel: e.rel, x: true } : e)), 1000).toString('latin1'));
  }
});

test('read-atlas: a layout directory linked outside the atlas is never batched; each entry reads X', (t) => {
  const base = mkTmp(t);
  const d = path.join(base, 'repo');
  write(d, '.atlas/atlas.json', '{"atlas":1}\n');
  write(base, 'outside/elements/a.json', 'TOP-SECRET');
  write(base, 'outside/elements/b.json', 'TOP-SECRET');
  write(base, 'outside/views/v.json', 'TOP-SECRET');
  write(base, 'outside/views/s.mmd', 'TOP-SECRET');
  fs.symlinkSync(path.join(base, 'outside/elements'), path.join(d, '.atlas/elements'));
  fs.symlinkSync(path.join(base, 'outside/views'), path.join(d, '.atlas/views'));
  const out = run(d, 'read-atlas', ['1000']).out;
  assert.ok(!out.toString().includes('TOP-SECRET'), 'no byte from outside the atlas is emitted');
  const entries = [
    { rel: 'atlas.json', bytes: Buffer.from('{"atlas":1}\n') },
    { rel: 'elements/a.json', x: true }, { rel: 'elements/b.json', x: true },
    { rel: 'views/v.json', x: true }, { rel: 'views/s.mmd', x: true },
  ];
  assert.equal(out.toString('latin1'), expectedReply(d, 'in-tree', entries, 1000).toString('latin1'));
});

// --- read-files / read-blobs: every header first, then the bytes; a constant process count ---

const fileCountRepo = (t, n) => {
  const d = mkTmp(t);
  for (let i = 0; i < n; i++) write(d, `src/f${i}.js`, `// ${i}\n`);
  return d;
};

// Invariant: the processes a read-files call spawns do not grow with its path count.
test('read-files: processes per call do not grow with the path count', (t) => {
  const small = fileCountRepo(t, 5);
  const large = fileCountRepo(t, 50);
  const shimSmall = makeShim(t);
  const shimLarge = makeShim(t);
  const paths = (n) => Array.from({ length: n }, (_, i) => `src/f${i}.js`);
  assert.equal(runShimmed(small, shimSmall, ['1000', ...paths(5)], 'read-files').code, 0);
  assert.equal(runShimmed(large, shimLarge, ['1000', ...paths(50)], 'read-files').code, 0);
  assert.deepEqual(shimLarge.counts(), shimSmall.counts(), 'the same tools run the same number of times');
  assert.ok(Object.values(shimSmall.counts()).reduce((a, b) => a + b, 0) <= 8, 'a handful of processes in all');
});

// Invariant: a read-blobs call spawns the same processes for 5 blobs as for 50.
test('read-blobs: processes per call do not grow with the blob count', (t) => {
  const mk = (n) => {
    const d = fileCountRepo(t, n);
    git(d, 'init', '-q');
    commitAll(d);
    return { d, ids: Array.from({ length: n }, (_, i) => git(d, 'rev-parse', `HEAD:src/f${i}.js`)) };
  };
  const small = mk(5);
  const large = mk(50);
  const shimSmall = makeShim(t);
  const shimLarge = makeShim(t);
  assert.equal(runShimmed(small.d, shimSmall, ['1000', ...small.ids], 'read-blobs').code, 0);
  assert.equal(runShimmed(large.d, shimLarge, ['1000', ...large.ids], 'read-blobs').code, 0);
  assert.deepEqual(shimLarge.counts(), shimSmall.counts(), 'the same tools run the same number of times');
  assert.equal(shimSmall.counts().git, 2, 'one batch-check and one batch read');
});

// The read-files layout written out from the fixture, independent of ops.sh: R, one header per argument, then the F bytes in order.
const filesReply = (root, entries) => Buffer.concat([
  Buffer.from(`R ${root}\n${entries.map((e) => `${e.h}\n`).join('')}`),
  ...entries.filter((e) => e.bytes).map((e) => e.bytes),
]);

// Invariant: every per-argument verdict, its confinement and its bytes survive the headers-first layout, in argument order and with duplicates.
test('read-files: every per-argument verdict and every byte, headers first', (t) => {
  const base = mkTmp(t);
  const d = path.join(base, 'repo');
  const max = 40;
  const body = {
    nul: Buffer.from([0x61, 0x00, 0x62, 0x00]),
    crlf: Buffer.from('a\r\nb\r\n'),
    nonl: Buffer.from('no newline'),
    utf8: Buffer.from('é → ✓\n', 'utf8'),
    atMax: Buffer.from('m'.repeat(max)),
  };
  write(d, 'real/a.txt', 'abc\n');
  write(d, 'nul.bin', body.nul);
  write(d, 'crlf.txt', body.crlf);
  write(d, 'nonl.txt', body.nonl);
  write(d, 'utf8.txt', body.utf8);
  write(d, 'empty.txt', '');
  write(d, 'at-max.txt', body.atMax);
  write(d, 'over.txt', 'o'.repeat(max + 1));
  write(d, 'with space.txt', 'sp\n');
  write(d, 'dir/x', '');
  write(d, '.git/config', 'x');
  write(d, '.git/objects/x', 'x');
  write(d, 'noperm.txt', 'hidden');
  write(base, 'outside.js', 'secret');
  fs.symlinkSync(path.join(d, 'real'), path.join(d, 'ldir'));
  fs.symlinkSync(path.join(base, 'outside.js'), path.join(d, 'out.js'));
  execFileSync('mkfifo', [path.join(d, 'pipe')]);
  fs.mkdirSync(path.join(base, 'outdir'));
  fs.symlinkSync(path.join(base, 'outdir'), path.join(d, 'outdirlink'));
  const unreadable = process.getuid?.() !== 0;
  if (unreadable) fs.chmodSync(path.join(d, 'noperm.txt'), 0);
  const e = (arg, h, bytes) => ({ arg, h, bytes });
  const entries = [
    e('ldir/a.txt', 'F 4', Buffer.from('abc\n')),
    e('out.js', 'X'),
    e('nope.js', 'M'),
    e('nul.bin', 'F 4', body.nul),
    e('.git/config', 'X'),
    e('dir', 'N'),
    e('pipe', 'N'),
    e('crlf.txt', `F ${body.crlf.length}`, body.crlf),
    e('over.txt', `B ${max + 1}`),
    e('at-max.txt', `F ${max}`, body.atMax),
    e('ldir/a.txt', 'F 4', Buffer.from('abc\n')),
    e('nonl.txt', `F ${body.nonl.length}`, body.nonl),
    e('with space.txt', 'F 3', Buffer.from('sp\n')),
    e('-dash', 'M'),
    e('empty.txt', 'F 0'),
    e('utf8.txt', `F ${body.utf8.length}`, body.utf8),
    e('../outside.js', 'X'),
    // Outside the root or in .git wins over not-a-regular-file: X, never N.
    e('.git/objects', 'X'),
    e('..', 'X'),
    e('outdirlink', 'X'),
  ];
  if (unreadable) entries.push(e('noperm.txt', 'N'));
  const r = run(d, 'read-files', [String(max), ...entries.map((x) => x.arg)]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out, filesReply(d, entries.map((x) => ({ ...x, bytes: x.h.startsWith('F') && x.h !== 'F 0' ? x.bytes : undefined }))));
  const parsed = parseFileFrames(r.out, entries.length);
  assert.deepEqual(parsed.results.map((x) => x.status), entries.map((x) => ({ F: 'ok', X: 'outside', M: 'missing', N: 'not-file', B: 'too-large' })[x.h[0]]));
  // The same bytes under dash and under bash as sh.
  for (const shell of ['/bin/sh', '/bin/bash']) {
    if (!fs.existsSync(shell)) continue;
    const o = spawnOp(shell, 'read-files', [String(max), ...entries.map((x) => x.arg)], undefined, { cwd: d, env: { ...process.env, LC_ALL: 'C' } });
    assert.deepEqual(o.stdout, r.out, shell);
  }
});

// Invariant: a read the batch cannot frame (a resolved path holding a newline) is answered by the per-entry path with the same frames.
test('read-files: a resolved path with a newline falls back and still frames correctly', (t) => {
  const d = mkTmp(t);
  write(d, 'a\nb.txt', 'odd\n');
  write(d, 'plain.txt', 'ok\n');
  fs.symlinkSync(path.join(d, 'a\nb.txt'), path.join(d, 'link'));
  const r = run(d, 'read-files', ['100', 'plain.txt', 'link', 'gone', 'plain.txt']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out, filesReply(d, [
    { h: 'F 3', bytes: Buffer.from('ok\n') }, { h: 'F 4', bytes: Buffer.from('odd\n') }, { h: 'M' }, { h: 'F 3', bytes: Buffer.from('ok\n') },
  ]));
});

// Invariant: read-blobs lays out one header per argument, then each F blob as git's `<size>\n<bytes>\n` record, in order.
test('read-blobs: headers first, then one size-prefixed record per F', (t) => {
  const d = mkTmp(t);
  write(d, 'f.txt', 'hello\nworld');
  write(d, 'e.txt', '');
  write(d, 'big.txt', 'x'.repeat(50));
  git(d, 'init', '-q');
  commitAll(d);
  const f = git(d, 'rev-parse', 'HEAD:f.txt');
  const e = git(d, 'rev-parse', 'HEAD:e.txt');
  const big = git(d, 'rev-parse', 'HEAD:big.txt');
  const tree = git(d, 'rev-parse', 'HEAD^{tree}');
  const r = run(d, 'read-blobs', ['20', f, tree, big, 'nothex', f, '0'.repeat(40), e]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out, Buffer.from(`R ${d}\nF 11\nM\nB 50\nM\nF 11\nM\nF 0\n11\nhello\nworld\n11\nhello\nworld\n0\n\n`));
});

// Invariant: a reply whose byte run disagrees with its headers is refused, never misread.
test('parseFileFrames: refuses bytes shorter or longer than the F sizes, and a blob record that disagrees with its header', () => {
  const ok = Buffer.from('R /r\nF 3\nM\nF 2\nabcde');
  assert.deepEqual(parseFileFrames(ok, 3).results.map((x) => x.bytes?.toString() ?? x.status), ['abc', 'missing', 'de']);
  for (const bad of ['R /r\nF 3\nM\nF 2\nabcd', 'R /r\nF 3\nM\nF 2\nabcdef']) {
    assert.throws(() => parseFileFrames(Buffer.from(bad), 3), { code: 'INTERNAL' });
  }
  const blobs = (tail) => Buffer.from(`R /r\nF 3\nB 9\n${tail}`);
  assert.equal(parseFileFrames(blobs('3\nabc\n'), 2, { blobs: true }).results[0].bytes.toString(), 'abc');
  for (const bad of ['4\nabc\n', '3\nabcd\n', '3\nabc', '3\nabc\nextra']) {
    assert.throws(() => parseFileFrames(blobs(bad), 2, { blobs: true }), { code: 'INTERNAL' }, JSON.stringify(bad));
  }
});

// A shim for one tool that replaces its wrapper in a makeShim dir; `body` is the sh text, `REAL` the real binary's path.
const overrideShim = (shim, tool, body) => {
  const real = execFileSync('sh', ['-c', `command -v ${tool}`]).toString().trim();
  fs.writeFileSync(path.join(shim.dir, tool), `#!/bin/sh\n${body.replaceAll('REAL', `'${real}'`)}`, { mode: 0o755 });
};

// Invariant: a file that changes between the two sizings never frames wrongly, even when the total stays the same.
test('read-files: sizes that change between the two sizings fall back to correct frames', (t) => {
  const d = mkTmp(t);
  write(d, 'a.txt', 'AAAA');
  write(d, 'b.txt', 'BBBB');
  const shim = makeShim(t);
  const first = path.join(shim.dir, 'wc-first');
  // The first sizing reports the files as they were (3 and 5 bytes); every later wc runs for real. The files now hold 4 and 4: same sum.
  overrideShim(shim, 'wc', `if [ ! -e '${first}' ]; then : > '${first}'; printf '3 a\\n5 b\\n8 total\\n'; exit 0; fi\nexec REAL "$@"\n`);
  const r = runShimmed(d, shim, ['100', 'a.txt', 'b.txt'], 'read-files');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out, filesReply(d, [{ h: 'F 4', bytes: Buffer.from('AAAA') }, { h: 'F 4', bytes: Buffer.from('BBBB') }]));
});

// Invariant: a blob git found but can no longer read is `M`, as before; its neighbours keep their bytes; a real git failure still exits 64.
test('read-blobs: a blob that vanishes between the check and the read is M', (t) => {
  const d = mkTmp(t);
  write(d, 'a.txt', 'one');
  write(d, 'b.txt', 'two22');
  write(d, 'c.txt', 'three');
  git(d, 'init', '-q');
  commitAll(d);
  const [a, b, c] = ['a', 'b', 'c'].map((n) => git(d, 'rev-parse', `HEAD:${n}.txt`));
  const shim = makeShim(t);
  // --batch answers `<id> missing` (and exits 0, as git does) for b, and for real otherwise, one id at a time.
  const answer = (id) => `if [ "$id" = ${b} ]; then printf '%s missing\\n' "$id"; else printf '%s\\n' "$id" | REAL cat-file --batch='%(objectsize)'; fi`;
  overrideShim(shim, 'git', `case "$*" in *--batch=*) while read -r id; do ${answer()}; done; exit 0 ;; esac\nexec REAL "$@"\n`);
  const r = runShimmed(d, shim, ['100', a, b, c, b], 'read-blobs');
  assert.equal(r.code, 0, r.err);
  const parsed = parseFileFrames(r.out, 4, { blobs: true, ids: [a, b, c, b] });
  assert.deepEqual(parsed.results.map((x) => x.bytes?.toString() ?? x.status), ['one', 'missing', 'three', 'missing']);
  const failing = makeShim(t);
  overrideShim(failing, 'git', 'case "$*" in *--batch=*) exit 128 ;; esac\nexec REAL "$@"\n');
  assert.equal(runShimmed(d, failing, ['100', a], 'read-blobs').code, 64);
});

// Invariant: a reply with more or fewer headers than arguments is refused, never misparsed.
test('parseFileFrames: refuses a header count that disagrees with the argument count, both ways', () => {
  for (const blobs of [false, true]) {
    assert.throws(() => parseFileFrames(Buffer.from('R /r\nM\nM\n'), 3, { blobs }), { code: 'INTERNAL' }, `fewer headers (blobs ${blobs})`);
    assert.throws(() => parseFileFrames(Buffer.from('R /r\nM\nM\nM\n'), 2, { blobs }), { code: 'INTERNAL' }, `more headers (blobs ${blobs})`);
  }
  assert.throws(() => parseFileFrames(Buffer.from('R /r\nF 2\nM\nab'), 3), { code: 'INTERNAL' });
  assert.throws(() => parseFileFrames(Buffer.from('R /r\nF 2\nM\nM\nab'), 2), { code: 'INTERNAL' });
});

// Invariant: only git's own `<that argument's id> missing` line reads as a vanished blob; any other disagreement is a malformed frame.
test('parseFileFrames: a missing line is accepted only for its own id, exactly', () => {
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  const parse = (tail, opts) => parseFileFrames(Buffer.from(`R /r\nF 5\nF 3\n${tail}`), 2, { blobs: true, ...opts });
  assert.deepEqual(parse(`${a} missing\n3\nabc\n`, { ids: [a, b] }).results.map((x) => x.bytes?.toString() ?? x.status), ['missing', 'abc'], 'its own id reads as missing');
  assert.throws(() => parse(`${b} missing\n3\nabc\n`, { ids: [a, b] }), { code: 'INTERNAL' }, 'another argument\'s id');
  assert.throws(() => parse(`${a} missing \n3\nabc\n`, { ids: [a, b] }), { code: 'INTERNAL' }, 'a trailing space');
  assert.throws(() => parse(`${a} missing\n3\nabc\n`), { code: 'INTERNAL' }, 'no ids passed');
});

// --- transitions/ in the layout ---

// Invariant: read-atlas frames transitions/*.json after the views, with the same bytes on the batch and the per-file path.
test('read-atlas: transition files are framed after the views, batch and per-file alike', (t) => {
  const d = gitRepoWithAtlas(t, 2);
  write(d, '.atlas/transitions/t-one.json', '{"id":"t-one"}\n');
  write(d, '.atlas/transitions/two.json', '{"id":"two"}');
  write(d, '.atlas/transitions/Bad.json', '{}');
  write(d, '.atlas/transitions/x.mmd', 'x');
  write(d, '.atlas/transitions/deep/y.json', '{}');
  const entries = [
    { rel: 'atlas.json', bytes: Buffer.from('{"atlas":1}\n') },
    { rel: 'elements/e0.json', bytes: Buffer.from('{"id":"e0"}\n') },
    { rel: 'elements/e1.json', bytes: Buffer.from('{"id":"e1"}\n') },
    { rel: 'views/v.json', bytes: Buffer.from('{}') },
    { rel: 'views/s.mmd', bytes: Buffer.from('flowchart LR\n  A\n') },
    { rel: 'transitions/t-one.json', bytes: Buffer.from('{"id":"t-one"}\n') },
    { rel: 'transitions/two.json', bytes: Buffer.from('{"id":"two"}') },
  ];
  const want = expectedReply(d, 'in-tree', entries, 1000).toString('latin1');
  assert.equal(run(d, 'read-atlas', ['1000']).out.toString('latin1'), want, 'batch');
  const noCp = makeShim(t, ['realpath', 'cat', 'wc', 'mktemp', 'rm', 'mkdir', 'git']);
  const r = runShimmed(d, noCp, ['1000']);
  assert.equal(r.out.toString('latin1'), want, 'per-file');
  assert.ok((noCp.counts().realpath ?? 0) > entries.length, 'the per-file path ran');
});

// Invariant: the processes a read spawns do not grow with the transition count; at most four cp (one per layout group).
test('read-atlas: processes per read do not grow with the transition count', (t) => {
  const one = gitRepoWithAtlas(t, 3);
  const many = gitRepoWithAtlas(t, 3);
  write(one, '.atlas/transitions/t0.json', '{}');
  for (let i = 0; i < 20; i++) write(many, `.atlas/transitions/t${i}.json`, `{"i":${i}}`);
  const shimOne = makeShim(t);
  const shimMany = makeShim(t);
  assert.equal(runShimmed(one, shimOne, ['1000']).code, 0);
  assert.equal(runShimmed(many, shimMany, ['1000']).code, 0);
  assert.deepEqual(shimMany.counts(), shimOne.counts());
  assert.ok((shimMany.counts().cp ?? 0) <= 4);
});

// Invariant: writes and deletes reach transitions/<id>.json only: no deeper path, no symlinked transitions/ directory.
test('write and delete: transitions/ is confined like elements/ and views/', (t) => {
  const base = mkTmp(t);
  const d = path.join(base, 'repo');
  fs.mkdirSync(d);
  assert.equal(run(d, 'write', ['transitions/t.json'], '{"id":"t"}').code, 0);
  assert.equal(fs.readFileSync(path.join(d, '.atlas/transitions/t.json'), 'utf8'), '{"id":"t"}');
  for (const rel of ['transitions/x/y.json', 'transitions/A.json', 'transitions/t.mmd', 'transitions/../x.json']) assert.equal(run(d, 'write', [rel], 'x').code, 67, rel);
  assert.equal(run(d, 'delete', ['transitions/x/y.json']).code, 67);
  assert.equal(run(d, 'delete', ['transitions/t.json']).code, 0);
  assert.deepEqual(fs.readdirSync(path.join(d, '.atlas/transitions')), []);
  fs.rmdirSync(path.join(d, '.atlas/transitions'));
  fs.mkdirSync(path.join(base, 'elsewhere'));
  fs.symlinkSync(path.join(base, 'elsewhere'), path.join(d, '.atlas/transitions'));
  assert.equal(run(d, 'write', ['transitions/t.json'], 'x').code, 66, 'a symlinked transitions/ is refused');
  assert.deepEqual(fs.readdirSync(path.join(base, 'elsewhere')), []);
});

// Invariant: `presence` answers what `.atlas` is (absent, a real directory: in-tree, a link: out-of-tree) and never
// resolves it, so a dangling link still reads out-of-tree with exit 0.
test('presence reports absent, a real directory and a link (dangling included) without resolving', (t) => {
  const presence = (cwd) => {
    const r = run(cwd, 'presence');
    return [r.code, r.out.toString()];
  };
  const d = mkTmp(t);
  assert.deepEqual(presence(d), [0, 'M absent\n']);
  write(d, '.atlas/atlas.json', '{}');
  assert.deepEqual(presence(d), [0, 'M in-tree\n']);
  const w = mkTmp(t);
  fs.symlinkSync(path.join(d, '.atlas'), path.join(w, '.atlas'));
  assert.deepEqual(presence(w), [0, 'M out-of-tree\n']);
  const e = mkTmp(t);
  fs.symlinkSync(path.join(e, 'nowhere'), path.join(e, '.atlas'));
  assert.deepEqual(presence(e), [0, 'M out-of-tree\n']);
});
