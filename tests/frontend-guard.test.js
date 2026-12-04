import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// The viewer's host contract and trust rules, by inspection of its sources (docs/security.md, cc's plugin-ui contract).
const FRONTEND = path.join(import.meta.dirname, '..', 'frontend');
const SRC = path.join(FRONTEND, 'src');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
// The viewer's own code: tests and their support files (src/test/) are not shipped.
const sources = walk(SRC).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith(path.join(SRC, 'test') + path.sep));
const rel = (f) => path.relative(SRC, f).split(path.sep).join('/');
const text = (f) => fs.readFileSync(f, 'utf8');

test('index.html loads the bridge, the host theme, theme-init, then the entry; nothing inline', () => {
  const html = fs.readFileSync(path.join(FRONTEND, 'index.html'), 'utf8');
  const order = [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['../../pluginBridge.js', '../../pluginTheme.css', 'theme-init.js', './src/main.tsx']);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline script');
  assert.doesNotMatch(html, /<style\b|\bstyle="/, 'no inline style');
});

test('every URL the viewer requests is relative: no root-relative path', () => {
  for (const f of sources) assert.doesNotMatch(text(f), /['"`]\/(?:api|canvas|toolkit|assets|plugins|pluginBridge|pluginTheme)\b/, rel(f));
});

test('the Mermaid SVG is the only markup the viewer injects', () => {
  const injectors = sources.filter((f) => /\binnerHTML\b|dangerouslySetInnerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(text(f))).map(rel);
  assert.deepEqual(injectors, ['renderers/sketch/SketchView.tsx']);
});

test('the viewer never writes the location hash', () => {
  for (const f of sources) assert.doesNotMatch(text(f), /location\.hash\s*=|\.hash\s*=\s*['"`]/, rel(f));
});

test('the canvas frame is same-origin and unsandboxed', () => {
  const canvas = text(path.join(SRC, 'renderers/canvas/CanvasView.tsx'));
  assert.match(canvas, /<iframe/);
  assert.doesNotMatch(canvas, /\bsandbox\s*=/);
});
