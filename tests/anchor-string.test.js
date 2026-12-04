import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAnchor, parseAnchor } from '../src/model/anchorString.js';

// The string form round-trips every anchor the model allows, so canvas attributes and status refs name exactly one anchor.

const CASES = [
  [{ path: 'src/a.js' }, 'src/a.js'],
  [{ path: 'src/a.js', symbol: 'Store.get' }, 'src/a.js#Store.get'],
  [{ path: 'src/a.js', symbol: 'Store.#secret' }, 'src/a.js#Store.#secret'],
  [{ path: 'docs/c#/x.md' }, 'docs/c%23/x.md'],
  [{ path: '100%.txt' }, '100%25.txt'],
  [{ path: '@scope/pkg.js' }, '%40scope/pkg.js'],
  [{ path: 'a/@b.js' }, 'a/@b.js'],
  [{ project: 'other-app', path: 'lib/x.py', symbol: 'run' }, '@other-app/lib/x.py#run'],
  [{ project: 'p', path: '@x#y%z', symbol: 'A.#b' }, '@p/%40x%23y%25z#A.#b'],
];

test('format and parse are inverse', () => {
  for (const [anchor, s] of CASES) {
    assert.equal(formatAnchor(anchor), s);
    assert.deepEqual(parseAnchor(s), anchor);
  }
});

test('the first raw # ends the path', () => {
  assert.deepEqual(parseAnchor('a.js#X.#y'), { path: 'a.js', symbol: 'X.#y' });
});

test('malformed strings are refused with a reason', () => {
  for (const bad of ['', '@/x.js', '@p', 'a%41.js', 'a.js#']) assert.ok(parseAnchor(bad).error, bad);
});
