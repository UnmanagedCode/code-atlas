import assert from 'node:assert/strict';
import test from 'node:test';
import { MCP_BODY_MAX_BYTES } from '../src/limits.js';
import { start } from '../server.js';
import { startApp } from './_fixtures.js';

// The HTTP surface: health, the MCP route's transport errors, and a server that listens only on loopback.

test('health answers 200; other routes 404; wrong methods 405', async (t) => {
  const app = await startApp(t);
  const health = await app.raw('GET', '/api/health');
  assert.deepEqual([health.status, health.body], [200, { ok: true }]);
  assert.equal((await app.raw('POST', '/api/health')).status, 405);
  assert.equal((await app.raw('GET', '/api/mcp')).status, 405);
  assert.equal((await app.raw('GET', '/nope')).status, 404);
});

test('an MCP body over the cap is 413; invalid JSON is 400', async (t) => {
  const app = await startApp(t);
  const big = await app.raw('POST', '/api/mcp', { headers: { 'content-type': 'application/json' }, body: 'x'.repeat(MCP_BODY_MAX_BYTES + 1) });
  assert.equal(big.status, 413);
  assert.equal((await app.raw('POST', '/api/mcp', { body: '{nope' })).status, 400);
});

test('start binds 127.0.0.1 only', async (t) => {
  const server = await start({ port: 0, ccUrl: null, dataDir: null });
  t.after(() => new Promise((r) => server.close(r)));
  const addr = server.address();
  assert.equal(typeof addr === 'object' && addr.address, '127.0.0.1');
});
