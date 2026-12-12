// What a render page's data requests are answered with: the render's own read of the atlas, served through the browser context's routes.
import { SECURITY_HEADERS } from '../http/headers.js';
import { canvasReply, jsonReply } from '../http/rest.js';

const TARGET_KEYS = ['atlas', 'project', 'worktree', 'transition'];

/**
 * `snapshotResponder({query, view, snapshot})` → `(url) => {status, headers, body} | null`. `query` is the shown atlas's target
 * params (with its `transition`, if any), `view` the shown view, `snapshot` is `ops.renderSnapshot`'s result. Answers
 * `api/atlas`, `api/view` and (a canvas) `canvas` when the request names exactly that target and transition (and view;
 * and for a canvas the side drawn); null for anything else, which the caller aborts.
 */
export function snapshotResponder({ query, view, snapshot }) {
  const sameTarget = (params) => TARGET_KEYS.every((k) => (params.get(k) ?? null) === (query.get(k) ?? null));
  const secured = (r) => ({ status: r.status, headers: { ...SECURITY_HEADERS, ...r.headers }, body: r.body });
  return (url) => {
    const u = new URL(url);
    if (!sameTarget(u.searchParams)) return null;
    switch (u.pathname) {
      case '/api/atlas': return secured(jsonReply(snapshot.atlas));
      case '/api/view': return u.searchParams.get('view') === view ? secured(jsonReply(snapshot.view)) : null;
      case '/canvas': {
        const side = u.searchParams.get('side') ?? 'after';
        return u.searchParams.get('view') === view && snapshot.canvas && side === (snapshot.side ?? 'after') ? secured(canvasReply(snapshot.canvas)) : null;
      }
      default: return null;
    }
  };
}
