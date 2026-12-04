import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// Only src/config.js reads the environment, so a test that passes explicit settings cannot reach real cc state
// (the projects root, the plugin data dir) through ambient env.
const ROOT = path.join(import.meta.dirname, '..');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('process.env appears only in src/config.js', () => {
  const files = [path.join(ROOT, 'server.js'), ...walk(path.join(ROOT, 'src')).filter((f) => f.endsWith('.js'))];
  const readers = files.filter((f) => fs.readFileSync(f, 'utf8').includes('process.env')).map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
  assert.deepEqual(readers, ['src/config.js']);
});

test('the server takes its settings from readConfig', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), /readConfig\(\)/);
});
