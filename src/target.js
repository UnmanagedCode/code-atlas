// Which atlas a call means (docs/storage.md → Target resolution).
import { findSession } from './cc/instances.js';
import { Refusal } from './refusals.js';

const usable = (p) => typeof p === 'string' && p !== '' && !p.startsWith('.');
const required = () => new Refusal('PROJECT_REQUIRED', 'name the project: this caller is not in a project session (a conductor names it with `project`)');

/**
 * `{scope: 'cross', project: null, worktree: null}` or `{scope: 'project', project, worktree}` (worktree null = the
 * main checkout), from the tool's common arguments and cc's `caller`.
 */
export async function resolveTarget(args, caller, { ccUrl }) {
  if (args.atlas === 'cross') {
    if (args.project !== undefined || args.worktree !== undefined) throw new Refusal('INVALID_ARGUMENT', 'project and worktree do not apply to the cross-project atlas');
    return { scope: 'cross', project: null, worktree: null };
  }
  const explicit = args.project !== undefined && args.worktree !== undefined;
  const session = caller?.sessionId && !explicit ? await findSession(ccUrl, caller.sessionId) : null;
  let project = args.project;
  let worktree = args.worktree ?? null;
  if (project === undefined) {
    project = session?.project ?? caller?.project;
    if (worktree === null && session && session.project === project) worktree = session.worktree;
  } else if (worktree === null && session && session.project === project) {
    worktree = session.worktree;
  }
  if (!usable(project)) throw required();
  return { scope: 'project', project, worktree };
}
