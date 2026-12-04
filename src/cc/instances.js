import { CC_FETCH_TIMEOUT_MS } from '../limits.js';
import { Refusal } from '../refusals.js';
import { ccFetch, parseJson } from './fetch.js';

/**
 * The live session `sessionId` names, from cc's `GET /api/instances`: `{project, worktree}` (worktree = its
 * `worktreeName`, null in the main checkout), or null when no row matches.
 */
export async function findSession(ccUrl, sessionId) {
  const { res, text } = await ccFetch(ccUrl, '/api/instances', {}, { timeoutMs: CC_FETCH_TIMEOUT_MS, retry: true });
  const rows = parseJson(text);
  if (res.status !== 200 || !Array.isArray(rows)) throw new Refusal('CONDUCTOR_UNAVAILABLE', `code-conductor GET /api/instances: HTTP ${res.status}`);
  const row = rows.find((r) => r && (r.sessionId === sessionId || r.id === sessionId) && typeof r.project === 'string');
  if (!row) return null;
  const wt = row.worktree?.worktreeName;
  return { project: row.project, worktree: typeof wt === 'string' && wt ? wt : null };
}
