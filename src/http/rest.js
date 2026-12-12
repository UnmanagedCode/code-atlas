// The viewer's read-only REST routes (docs/protocol.md → REST surface): each answers from src/ops.js, as the MCP tools
// do. Refusals answer with their CODES status and the MCP refusal body.
import { CODES, Refusal, refusalBody } from '../refusals.js';
import { CANVAS_CSP, canvasError, composeCanvas } from './canvasDoc.js';

const COMMON = ['atlas', 'project', 'worktree'];
/** Every backend route that answers atlas data; a render page's requests for these are all served from its snapshot (src/render/snapshot.js). */
export const DATA_ROUTES = new Set(['/api/atlases', '/api/atlas', '/api/view', '/api/check', '/canvas']);

/** The common arguments (and `view`) from the query: an absent key stays undefined; any other key is ignored. */
function argsOf(params, keys) {
  const out = {};
  for (const k of keys) if (params.has(k)) out[k] = params.get(k);
  return out;
}

/** A reply as `{status, headers, body}`: what the handler sends and the render snapshot serves. */
export const jsonReply = (obj, status = 200) => ({ status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(obj) });
const htmlReply = (status, text) => ({ status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': CANVAS_CSP }, body: text });
/** The canvas document for `viewSource`'s result: 200, or 404 when it has no readable source. */
export const canvasReply = (v) => (v.source === null ? htmlReply(404, canvasError(`The canvas '${v.id}' has no readable source file.`)) : htmlReply(200, composeCanvas(v)));

/**
 * `handle(req, res, url)` for the REST routes → true when it answered. `send(res, status, headers, body)` writes a
 * response with the security headers; `ops` is createOps's.
 */
export function restHandler(ops, send) {
  const reply = (res, r) => send(res, r.status, r.headers, r.body);
  const json = (res, status, obj) => reply(res, jsonReply(obj, status));
  const html = (res, status, text) => reply(res, htmlReply(status, text));

  async function answer(pathname, params) {
    switch (pathname) {
      case '/api/atlases': return ops.listAtlases();
      case '/api/atlas': return ops.readAtlas(argsOf(params, [...COMMON, 'transition']), {});
      case '/api/view': return ops.getView(argsOf(params, [...COMMON, 'view', 'transition']), {});
      case '/api/check': {
        // Read-only by construction: `stamp` is refused, and the arguments are built from an allow-list (no `draft`).
        if (params.has('stamp')) throw new Refusal('INVALID_ARGUMENT', 'api/check is read-only; stamp through code-atlas__check');
        return ops.check({ ...argsOf(params, [...COMMON, 'transition']), ...(params.has('view') ? { views: params.getAll('view') } : {}) }, {});
      }
      default: throw new Error(`no route ${pathname}`);
    }
  }

  return async function handle(req, res, url) {
    if (!DATA_ROUTES.has(url.pathname)) return false;
    req.resume();
    const isCanvas = url.pathname === '/canvas';
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('allow', 'GET, HEAD');
      if (isCanvas) html(res, 405, canvasError('method not allowed'));
      else json(res, 405, { error: 'method not allowed' });
      return true;
    }
    try {
      if (isCanvas) {
        const v = await ops.viewSource(argsOf(url.searchParams, [...COMMON, 'view', 'transition', 'side']));
        reply(res, canvasReply(v));
      } else {
        json(res, 200, await answer(url.pathname, url.searchParams));
      }
    } catch (e) {
      const r = e instanceof Refusal ? e : null;
      if (!r) console.error(`code-atlas: GET ${url.pathname} failed:`, e);
      const status = r ? CODES[r.code] : 500;
      const body = r ? refusalBody(r) : { error: 'internal error', code: 'INTERNAL' };
      if (isCanvas) html(res, status, canvasError(body.error));
      else json(res, status, body);
    }
    return true;
  };
}
