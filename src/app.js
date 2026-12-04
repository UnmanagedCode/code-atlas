// The HTTP surface: GET /api/health and POST /api/mcp. The viewer unit adds its routes here.
import http from 'node:http';
import { handle } from './mcp/handle.js';
import { createTools } from './mcp/tools.js';
import { MCP_BODY_MAX_BYTES } from './limits.js';
import { createOps } from './ops.js';

function send(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': buf.length, 'x-content-type-options': 'nosniff' });
  res.end(buf);
}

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

/** The backend server (not yet listening) for cc at `ccUrl`, the plugin data dir `dataDir`, and the clock `now`. */
export function createServer({ ccUrl, dataDir, now = () => new Date() }) {
  const tools = createTools(createOps({ ccUrl, dataDir, now }));
  return http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname === '/api/health') {
        req.resume();
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('allow', 'GET, HEAD'); return send(res, 405, { error: 'method not allowed' }); }
        return send(res, 200, { ok: true });
      }
      if (pathname === '/api/mcp') {
        if (req.method !== 'POST') { req.resume(); res.setHeader('allow', 'POST'); return send(res, 405, { error: 'method not allowed' }); }
        let raw;
        try { raw = await readBody(req, MCP_BODY_MAX_BYTES); } catch (e) { return send(res, e.tooLarge ? 413 : 400, { error: e.message }); }
        let envelope;
        try { envelope = JSON.parse(raw); } catch { return send(res, 400, { error: 'invalid JSON body' }); }
        const { status, body } = await handle(tools, envelope);
        return send(res, status, body);
      }
      req.resume();
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      console.error('code-atlas: request failed:', e);
      if (!res.headersSent) send(res, 500, { error: 'internal error', code: 'INTERNAL' });
      else res.end();
    }
  });
}
