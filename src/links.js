// cc's generic file links (code-conductor docs/plugin-ui.md → Open links): cc opens them in the user's file handler.

/** The `#open/file/` link to 1-based `line` (`endLine` only when past it) of `path`, relative to `project`'s checkout `worktree` (null = main). */
export function fileLink({ project, worktree = null, path, line, endLine = null }) {
  const q = new URLSearchParams({ project });
  if (worktree) q.set('worktree', worktree);
  q.set('path', path);
  q.set('line', String(line));
  if (endLine && endLine > line) q.set('endLine', String(endLine));
  return `http://cc.internal/#open/file/?${q}`;
}
