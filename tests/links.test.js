import assert from 'node:assert/strict';
import test from 'node:test';
import { editorLink, encodeCcPath } from '../src/links.js';

// Editor links follow code-editor's code-links encoding, so they open the right file.

test('/ . _ - and alphanumerics stay raw; everything else is %XX of its UTF-8 bytes', () => {
  assert.equal(encodeCcPath('/w/app-1/src/a_b.c.js'), '/w/app-1/src/a_b.c.js');
  assert.equal(encodeCcPath('/w/a b#c+d%e(f)é&=?'), '/w/a%20b%23c%2Bd%25e%28f%29%C3%A9%26%3D%3F');
});

test('ccEndLine only for a range', () => {
  assert.equal(editorLink('/w/a.js', 3), 'http://cc.internal/#plugin/code-editor/?ccPath=/w/a.js&ccLine=3');
  assert.equal(editorLink('/w/a.js', 3, 3), 'http://cc.internal/#plugin/code-editor/?ccPath=/w/a.js&ccLine=3');
  assert.equal(editorLink('/w/a.js', 3, 9), 'http://cc.internal/#plugin/code-editor/?ccPath=/w/a.js&ccLine=3&ccEndLine=9');
});
