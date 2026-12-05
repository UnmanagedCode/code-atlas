import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { fileLink } from '../src/links.js';

// Anchors link to cc's generic `#open/file/` links (docs/anchors.md → File links), so cc opens them in whichever file
// handler the user has. Set CC_CHECKOUT to a code-conductor checkout to also parse every shape with cc's own `fileKind`.
const PREFIX = 'http://cc.internal/#open/file/?';
const ODD = 'a b/c+d#e%f&g=h?é.js';

test('the link form and param order: project, path, line', () => {
  assert.equal(fileLink({ project: 'app', path: 'src/a.js', line: 3 }), `${PREFIX}project=app&path=src%2Fa.js&line=3`);
});

test('worktree only for a worktree checkout', () => {
  assert.equal(fileLink({ project: 'app', worktree: 'feat', path: 'src/a.js', line: 3 }), `${PREFIX}project=app&worktree=feat&path=src%2Fa.js&line=3`);
  assert.equal(fileLink({ project: 'app', worktree: null, path: 'src/a.js', line: 3 }), `${PREFIX}project=app&path=src%2Fa.js&line=3`);
});

test('endLine only for a range', () => {
  assert.equal(fileLink({ project: 'app', path: 'a.js', line: 3, endLine: 3 }), `${PREFIX}project=app&path=a.js&line=3`);
  assert.equal(fileLink({ project: 'app', path: 'a.js', line: 3, endLine: 9 }), `${PREFIX}project=app&path=a.js&line=3&endLine=9`);
});

test('the path is form-urlencoded: it round-trips through URLSearchParams and a literal + is %2B', () => {
  const link = fileLink({ project: 'app', path: ODD, line: 1 });
  const hash = new URL(link).hash;
  assert.ok(hash.startsWith('#open/file/?'), hash);
  assert.equal(new URLSearchParams(hash.slice('#open/file/?'.length)).get('path'), ODD);
  const query = link.slice(PREFIX.length);
  assert.ok(query.includes('%2B') && !query.includes('+d'), query);
});

test('cc\'s own fileKind parser accepts every shape atlas emits (CC_CHECKOUT)', { skip: !process.env.CC_CHECKOUT && 'set CC_CHECKOUT to a code-conductor checkout' }, async () => {
  const { fileKind } = await import(pathToFileURL(path.join(process.env.CC_CHECKOUT, 'shared/linkKinds.ts')).href);
  const shapes = [
    { project: 'app', worktree: null, path: 'src/a.js', line: 3, endLine: null },
    { project: 'app', worktree: 'feat', path: 'src/a.js', line: 3, endLine: null },
    { project: 'app', worktree: null, path: 'src/a.js', line: 3, endLine: 9 },
    { project: 'app', worktree: 'feat', path: ODD, line: 1, endLine: 2 },
  ];
  for (const shape of shapes) {
    const parsed = fileKind.parse(new URLSearchParams(fileLink(shape).slice(PREFIX.length)));
    assert.deepEqual(parsed, { ok: true, params: { ...shape, col: null, endCol: null } }, JSON.stringify(shape));
  }
});
