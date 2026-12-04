import assert from 'node:assert/strict';
import test from 'node:test';
import { linkInfo, linkRemedy, shQuote } from '../src/linkRemedy.js';

// The manual link command a worktree is given: POSIX and Windows (Git Bash) forms, quoting, and when there is none.

test('the POSIX command links main’s .atlas and records the link for the delete hook', () => {
  const { command } = linkInfo('/w/wt', { root: '/w/main', hasAtlas: true, windows: false });
  assert.equal(command, `cd '/w/wt' && ln -s '/w/main/.atlas' .atlas && echo .atlas >> "$(git rev-parse --git-dir)/cc-linked-paths"`);
});

test('the Windows command makes a junction to the converted path and records the link for the delete hook', () => {
  const { command } = linkInfo('/c/wt', { root: '/c/main', hasAtlas: true, windows: true });
  assert.equal(command, `cd '/c/wt' && cmd //c mklink //J .atlas "$(cygpath -w '/c/main/.atlas')" && echo .atlas >> "$(git rev-parse --git-dir)/cc-linked-paths"`);
});

test('shQuote keeps a path with spaces and single quotes one shell word', () => {
  assert.equal(shQuote("a b's"), `'a b'\\''s'`);
  assert.ok(linkInfo("/w/it's", { root: '/m', hasAtlas: true, windows: false }).command.startsWith(`cd '/w/it'\\''s' && `));
});

test('without an .atlas directory in main there is no command, and the remedy names main or nothing', () => {
  assert.deepEqual(linkInfo('/w/wt', { root: '/w/main', hasAtlas: false, windows: false }), { main: '/w/main', command: null });
  assert.deepEqual(linkInfo('/w/wt', null), { main: null, command: null });
  assert.match(linkRemedy({ main: '/w/main', command: null }), /\(\/w\/main\) has no \.atlas directory yet/);
  assert.equal(linkRemedy({ main: null, command: null }), '');
});
