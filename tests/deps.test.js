import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// `npm install` must never fall back to a native build: no installed package may carry an install script
// (grammar packages that ship native bindings run node-gyp when no prebuild matches the platform).
const ROOT = path.join(import.meta.dirname, '..');

test('no package in the lockfile has an install script', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const scripted = Object.entries(lock.packages).filter(([, p]) => p.hasInstallScript).map(([k]) => k);
  assert.deepEqual(scripted, []);
});

test('the runtime dependency is the wasm-only grammar bundle', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies), ['@vscode/tree-sitter-wasm']);
});
