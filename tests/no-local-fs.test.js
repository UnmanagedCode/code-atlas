import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// Project trees are reached only through cc's exec (local and remote alike), which is what makes remote Systems
// work: the backend never touches a project path with node:fs and never spawns a process itself.
const SRC = path.join(import.meta.dirname, '..', 'src');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const sources = walk(SRC).filter((f) => f.endsWith('.js'));
const rel = (f) => path.relative(SRC, f).split(path.sep).join('/');
const importsFs = (text) => /from\s+['"](?:node:)?fs(?:\/promises)?['"]|require\(\s*['"](?:node:)?fs/.test(text);

test('only the cross store, the helper loader, the viewer\'s static server and the render files and browser lookup import node:fs', () => {
  assert.deepEqual(sources.filter((f) => importsFs(fs.readFileSync(f, 'utf8'))).map(rel).sort(), ['http/static.js', 'render/browser.js', 'render/files.js', 'store/fsStore.js', 'store/opsScript.js']);
});

test('the static server only reads, and only under the real dist directory', () => {
  const text = fs.readFileSync(path.join(SRC, 'http/static.js'), 'utf8');
  assert.deepEqual([...new Set(text.match(/fs\.\w+\(/g))].sort(), ['fs.readFile(', 'fs.realpath(', 'fs.stat(']);
  assert.match(text, /real\.startsWith\(root \+ path\.sep\)/, 'every served file is confined to realpath(distDir)');
});

test('the helper loader reads exactly one file, relative to its own module URL', () => {
  const text = fs.readFileSync(path.join(SRC, 'store/opsScript.js'), 'utf8');
  assert.deepEqual(text.match(/fs\.\w+\(/g), ['fs.readFileSync(']);
  assert.match(text, /readFileSync\(new URL\('\.\/ops\.sh', import\.meta\.url\)/);
});

test('no module spawns processes', () => {
  for (const f of sources) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /child_process/, rel(f));
});
