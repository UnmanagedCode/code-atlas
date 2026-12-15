// The atlas list the viewer's dashboard shows (GET api/atlases): cc's reachable projects, cut to the checkouts that
// have an atlas, so the list is final when it arrives (docs/protocol.md → REST surface).
import path from 'node:path';
import { listProjects } from './cc/projects.js';
import { PRESENCE_CONCURRENCY, PRESENCE_TIMEOUT_MS } from './limits.js';
import { Refusal } from './refusals.js';
import { execStore } from './store/execStore.js';
import { fsStore } from './store/fsStore.js';

// A probe refused with one of these could not ask the checkout now: it is left out, and the reason logged.
const LEFT_OUT = new Set(['SYSTEM_UNREACHABLE', 'TIMEOUT', 'PROJECT_UNKNOWN', 'WORKTREE_UNKNOWN']);

/** Runs `jobs` (functions returning promises) at most `limit` at a time; resolves their results in order. */
async function pooled(jobs, limit) {
  const results = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return results;
}

/**
 * Whether checkout `target` has an atlas (`.atlas` exists, as a directory or a link). Unknown is not absent: a probe
 * refused for any reason but LEFT_OUT counts as present, so the viewer's read shows that error. cc's exec being
 * unavailable refuses the whole list.
 */
async function hasAtlas(ccUrl, target, timeoutMs) {
  try {
    return (await execStore(ccUrl, target).presence(timeoutMs)) !== 'absent';
  } catch (e) {
    if (!(e instanceof Refusal) || e.code === 'CONDUCTOR_UNAVAILABLE') throw e;
    if (!LEFT_OUT.has(e.code)) return true;
    console.error(`code-atlas: api/atlases leaves out ${target.worktree ? `${target.project}/${target.worktree}` : target.project}: ${e.code}: ${e.message}`);
    return false;
  }
}

/**
 * `{projects: [{name, system, atlas, worktrees}], cross: {available, atlas}}`, projects in listProjects order. A project
 * is listed when its main checkout (`atlas`) or a worktree has an atlas; `worktrees` names only those that do. Projects cc
 * marks unreachable are left out unprobed; the rest are probed PRESENCE_CONCURRENCY at a time, each under
 * `presenceTimeoutMs`.
 */
export async function listAtlases({ ccUrl, dataDir, presenceTimeoutMs = PRESENCE_TIMEOUT_MS }) {
  const reachable = (await listProjects(ccUrl)).filter((p) => !p.unreachable);
  const targets = reachable.flatMap((p) => [null, ...p.worktrees].map((worktree) => ({ project: p.name, worktree })));
  const found = await pooled(targets.map((t) => () => hasAtlas(ccUrl, t, presenceTimeoutMs)), PRESENCE_CONCURRENCY);
  const has = new Map(targets.map((t, i) => [`${t.project}\u0000${t.worktree ?? ''}`, found[i]]));
  const projects = reachable
    .map((p) => ({ name: p.name, system: p.system, atlas: has.get(`${p.name}\u0000`), worktrees: p.worktrees.filter((w) => has.get(`${p.name}\u0000${w}`)) }))
    .filter((p) => p.atlas || p.worktrees.length);
  const available = typeof dataDir === 'string' && path.isAbsolute(dataDir);
  return { projects, cross: { available, atlas: available && (await fsStore(dataDir).presence()) !== 'absent' } };
}
