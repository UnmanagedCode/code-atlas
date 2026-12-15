// The HTTP surface: health, MCP, the viewer's REST and canvas routes, and the built viewer. Wiring only.
import http from 'node:http';
import { restHandler } from './http/rest.js';
import { SECURITY_HEADERS } from './http/headers.js';
import { DEFAULT_DIST, serveAsset } from './http/static.js';
import { handle } from './mcp/handle.js';
import { createTools } from './mcp/tools.js';
import { MCP_BODY_MAX_BYTES } from './limits.js';
import { createOps } from './ops.js';
import { createBrowserPool, launchChromium } from './render/browser.js';
import { createCapture } from './render/capture.js';
import { createRenderer } from './render/renderView.js';

/** Writes one response; every response carries SECURITY_HEADERS (`headers` may override the CSP). HEAD gets no body. */
function send(res, status, headers, body) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers, 'content-length': buf.length });
  res.end(res.req?.method === 'HEAD' ? undefined : buf);
}
const sendJson = (res, status, obj) => send(res, status, { 'content-type': 'application/json' }, JSON.stringify(obj));

// Stops accumulating past the cap but keeps draining, so the client can still read the 413.
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    let over = false;
    req.on('data', (c) => {
      if (over) return;
      n += c.length;
      if (n > max) {
        over = true;
        chunks.length = 0;
        reject(Object.assign(new Error('request body too large'), { tooLarge: true }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * The backend server (not yet listening) for cc at `ccUrl`, the plugin data dir `dataDir`, the clock `now`, and the
 * built viewer in `distDir`. `searchPath` is the PATH render_view searches for a Chromium. `capture` is the screenshot step of render_view: by default a pooled headless Chromium
 * (closed when the server closes); tests inject a fake. `presenceTimeoutMs` overrides api/atlases' probe deadline
 * (`PRESENCE_TIMEOUT_MS`), for tests.
 */
export function createServer({ ccUrl, dataDir, now = () => new Date(), distDir = DEFAULT_DIST, searchPath = '', capture = undefined, presenceTimeoutMs = undefined }) {
  const ops = createOps({ ccUrl, dataDir, now, presenceTimeoutMs });
  const pool = capture ? null : createBrowserPool({ launch: () => launchChromium({ pathVar: searchPath }) });
  const renderer = createRenderer({
    ops, ccUrl, dataDir, distDir, capture: capture ?? createCapture({ pool }),
    origin: () => `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`,
  });
  const tools = createTools(ops, renderer);
  const rest = restHandler(ops, send);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;
      if (pathname === '/api/health') {
        req.resume();
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('allow', 'GET, HEAD'); return sendJson(res, 405, { error: 'method not allowed' }); }
        return sendJson(res, 200, { ok: true });
      }
      if (pathname === '/api/mcp') {
        if (req.method !== 'POST') { req.resume(); res.setHeader('allow', 'POST'); return sendJson(res, 405, { error: 'method not allowed' }); }
        let raw;
        try { raw = await readBody(req, MCP_BODY_MAX_BYTES); } catch (e) { return sendJson(res, e.tooLarge ? 413 : 400, { error: e.message }); }
        let envelope;
        try { envelope = JSON.parse(raw); } catch { return sendJson(res, 400, { error: 'invalid JSON body' }); }
        const { status, body } = await handle(tools, envelope);
        return sendJson(res, status, body);
      }
      if (await rest(req, res, url)) return;
      req.resume();
      if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' });
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('allow', 'GET, HEAD'); return sendJson(res, 405, { error: 'method not allowed' }); }
      const asset = await serveAsset(distDir, pathname);
      return send(res, asset.status, { 'content-type': asset.type, 'cache-control': 'no-cache' }, asset.body);
    } catch (e) {
      console.error('code-atlas: request failed:', e);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error', code: 'INTERNAL' });
      else res.end();
    }
  });
  server.on('close', () => { void pool?.close(); });
  return server;
}
