import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { VIEWER_CSP } from '../src/http/headers.js';
import { mkTmp, startApp, write } from './_fixtures.js';

// The built viewer: asset-shaped names only, confined to the real dist directory, no SPA fallback.

function dist(t) {
  const dir = mkTmp(t);
  write(dir, 'index.html', '<!doctype html><title>Code Atlas</title>');
  write(dir, 'theme-init.js', '(function () {})();');
  write(dir, 'assets/a-1.js', 'console.log(1)');
  write(dir, 'assets/elk-worker.min-AbC1.js', 'x');
  write(dir, 'assets/a-1.js.map', '{}');
  write(dir, 'assets/a-1.css', 'a{}');
  write(dir, 'toolkit/atlas.js', 'x');
  write(dir, 'toolkit/atlas.css', 'x');
  return dir;
}

test('/ is index.html under the viewer CSP; root files such as theme-init.js and assets get their MIME types', async (t) => {
  const app = await startApp(t, { distDir: dist(t) });
  const home = await app.raw('GET', '/');
  assert.equal(home.status, 200);
  assert.equal(home.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(home.headers.get('content-security-policy'), VIEWER_CSP);
  assert.equal(home.headers.get('cache-control'), 'no-cache');
  for (const [p, type] of [['/theme-init.js', 'text/javascript; charset=utf-8'], ['/assets/a-1.js', 'text/javascript; charset=utf-8'], ['/assets/elk-worker.min-AbC1.js', 'text/javascript; charset=utf-8'], ['/assets/a-1.css', 'text/css; charset=utf-8'], ['/toolkit/atlas.js', 'text/javascript; charset=utf-8'], ['/toolkit/atlas.css', 'text/css; charset=utf-8']]) {
    const r = await app.raw('GET', p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('content-type'), type, p);
  }
});

test('nothing outside the dist directory, no source maps, no SPA fallback', async (t) => {
  const d = dist(t);
  const outside = mkTmp(t);
  write(outside, 'secret.js', 'secret');
  fs.symlinkSync(path.join(outside, 'secret.js'), path.join(d, 'assets', 'link.js'));
  const app = await startApp(t, { distDir: d });
  for (const p of ['/../server.js', '/assets/%2e%2e/x.js', '/assets/..%2fsecret.js', '/assets/a-1.js.map', '/assets/link.js', '/view/x', '/pluginBridge.js', '/pluginTheme.css', '/.env', '/assets/']) {
    const r = await app.raw('GET', p);
    assert.equal(r.status, 404, p);
    assert.equal(r.headers.get('content-security-policy'), VIEWER_CSP, p);
  }
});

test('an unbuilt UI answers the page with a readable 503; other assets 404', async (t) => {
  const app = await startApp(t, { distDir: path.join(mkTmp(t), 'dist') });
  const r = await app.raw('GET', '/');
  assert.equal(r.status, 503);
  assert.match(r.body, /not built/);
  assert.equal((await app.raw('GET', '/assets/a-1.js')).status, 404);
  assert.equal((await app.raw('GET', '/api/health')).status, 200, 'the API stays up');
});
