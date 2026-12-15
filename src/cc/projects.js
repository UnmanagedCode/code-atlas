import { CC_FETCH_TIMEOUT_MS } from '../limits.js';
import { isProjectName } from '../model/schema.js';
import { Refusal } from '../refusals.js';
import { ccFetch, parseJson } from './fetch.js';

/**
 * cc's projects from `GET /api/projects`: `[{name, system, unreachable, worktrees}]`. `unreachable` is why cc could not
 * reach the project's System or read its record (null when it could); `worktrees` are worktree names. cc's `gitRefusal`
 * (git refused the repo, the System answered) is deliberately not unreachable: reading an atlas needs no git. A name that is not
 * a project name, or starts with `.` (a conductor's `.conduct`), is dropped.
 */
export async function listProjects(ccUrl) {
  const { res, text } = await ccFetch(ccUrl, '/api/projects', {}, { timeoutMs: CC_FETCH_TIMEOUT_MS, retry: true });
  const rows = parseJson(text);
  if (res.status !== 200 || !Array.isArray(rows)) throw new Refusal('CONDUCTOR_UNAVAILABLE', `code-conductor GET /api/projects: HTTP ${res.status}`);
  const str = (v) => (typeof v === 'string' && v !== '' ? v : null);
  return rows
    .filter((r) => r && isProjectName(r.name) && !r.name.startsWith('.'))
    .map((r) => ({
      name: r.name,
      system: str(r.system) ?? 'local',
      unreachable: str(r.systemUnreachable) ?? str(r.degraded),
      worktrees: (Array.isArray(r.worktrees) ? r.worktrees : []).map((w) => w?.worktreeName).filter((w) => typeof w === 'string' && w !== ''),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
