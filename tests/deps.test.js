import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// `npm install` must never fall back to a native build: no installed package may carry an install script
// (grammar packages that ship native bindings run node-gyp when no prebuild matches the platform).
const ROOT = path.join(import.meta.dirname, '..');

// The one exception: fsevents, an optional macOS-only dependency of the viewer build (Vite), which npm never installs on
// Linux and which builds nothing on macOS (it ships a prebuilt binary).
const ALLOWED_SCRIPTED = { 'node_modules/fsevents': { optional: true, os: ['darwin'] } };

test('no package in the lockfile has an install script, except optional macOS-only fsevents', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  for (const [k, p] of Object.entries(lock.packages)) {
    if (!p.hasInstallScript) continue;
    const allowed = ALLOWED_SCRIPTED[k];
    assert.ok(allowed, `${k} has an install script`);
    assert.equal(p.optional, allowed.optional, `${k} must be optional`);
    assert.deepEqual(p.os, allowed.os, `${k} must be limited to ${allowed.os}`);
  }
});

test('the runtime dependencies are the wasm grammar bundle, the sketch parser (mermaid, happy-dom) and the render driver (playwright-core)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@vscode/tree-sitter-wasm', 'happy-dom', 'mermaid', 'playwright-core']);
});
