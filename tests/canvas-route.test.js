import assert from 'node:assert/strict';
import test from 'node:test';
import { makeRepo, startApp } from './_fixtures.js';

// GET canvas?…&view= (docs/canvas.md → The composed document).

const CANVAS_CSP = "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-ancestors 'self'";
const FRAGMENT = '<style>.x{color:red}</style><div data-atlas-el="svc" class="atlas-node" data-kind="service">svc &amp; co</div><script>window.ran = 1;</script>';

async function setup(t) {
  const repo = makeRepo(t);
  const app = await startApp(t, { projects: { app: { dir: repo } } });
  const mcp = async (tool, args) => (await app.call(tool, { project: 'app', ...args }, { caller: {} })).structured;
  await mcp('put_elements', { elements: [{ id: 'svc', kind: 'service', name: 'Service' }] });
  await mcp('put_view', { view: { id: 'cv', title: 'Board <script>alert(1)</script>', tier: 'canvas' }, source: FRAGMENT });
  await mcp('put_view', { view: { id: 'main', title: 'Main', tier: 'schema', type: 'map', nodes: ['svc'] } });
  return app;
}

test('the composed document: host theme, toolkit css, toolkit script, then the fragment verbatim', async (t) => {
  const app = await setup(t);
  const r = await app.raw('GET', '/canvas?project=app&view=cv');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const doc = r.body;
  const at = (s) => doc.indexOf(s);
  const theme = at('<link rel="stylesheet" href="../../pluginTheme.css">');
  const css = at('<link rel="stylesheet" href="toolkit/atlas.css">');
  const js = at('<script src="toolkit/atlas.js"></script>');
  const body = at(`<body class="atlas-canvas">${FRAGMENT}</body>`);
  assert.ok(theme > 0 && css > theme && js > css && body > js, 'in canvas.md order, fragment unescaped');
});

test('the canvas response carries canvas.md\'s CSP exactly', async (t) => {
  const app = await setup(t);
  const r = await app.raw('GET', '/canvas?project=app&view=cv');
  assert.equal(r.headers.get('content-security-policy'), CANVAS_CSP);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

test('only canvas views compose; errors are HTML pages under the same CSP', async (t) => {
  const app = await setup(t);
  for (const [q, status] of [['project=app&view=main', 400], ['project=app&view=nope', 404], ['view=cv', 400], ['project=app', 400]]) {
    const r = await app.raw('GET', `/canvas?${q}`);
    assert.equal(r.status, status, q);
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8', q);
    assert.equal(r.headers.get('content-security-policy'), CANVAS_CSP, q);
    assert.match(r.body, /<p class="atlas-empty">[^<]+<\/p>/, q);
  }
});

test('the title is escaped: text stays text outside the fragment', async (t) => {
  const app = await setup(t);
  const r = await app.raw('GET', '/canvas?project=app&view=cv');
  assert.match(r.body, /<title>Board &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/title>/);
});
