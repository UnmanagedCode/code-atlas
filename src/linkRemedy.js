// What an agent is told when a worktree of an out-of-tree project lacks its `.atlas` link (docs/storage.md → Modes):
// the manual link command and the sentences that carry it. Used by ops.js (the refusal and `atlas.link`) and mcp/text.js (the read hint).

// The scaffold the Code Atlas convention ships (conductor.plugin.json conventions[atlas].scaffold.file); this backend reads no files.
export const SCAFFOLD_FILE = 'scaffolds/atlas.md';

/** `s` as one POSIX shell word. */
export const shQuote = (s) => `'${s.replaceAll("'", "'\\''")}'`;

/**
 * `{main, command}` for the worktree at `root`: `main` is the main checkout's path (null when git cannot name it), `command` the
 * shell command that links `.atlas` here (null while the main checkout has no `.atlas` directory). `main` is the `L` frame
 * of ops.sh read-atlas (src/store/opsScript.js parseAtlasFrames), or null.
 */
export function linkInfo(root, main) {
  if (!main?.hasAtlas) return { main: main?.root ?? null, command: null };
  const record = '&& echo .atlas >> "$(git rev-parse --git-dir)/cc-linked-paths"';
  const target = `${main.root}/.atlas`;
  const command = main.windows
    ? `cd ${shQuote(root)} && cmd //c mklink //J .atlas "$(cygpath -w ${shQuote(target)})" ${record}`
    : `cd ${shQuote(root)} && ln -s ${shQuote(target)} .atlas ${record}`;
  return { main: main.root, command };
}

/** The sentences that follow the hook instruction, each starting with a space; empty when the main checkout is unknown. */
export function linkRemedy(link) {
  if (link.command) return ` If that hook does not link .atlas yet, link it from this worktree instead: ${link.command}`;
  if (link.main) return ` The main checkout (${link.main}) has no .atlas directory yet: set the atlas up there first, with the Code Atlas convention's scaffold (${SCAFFOLD_FILE} in the code-atlas plugin).`;
  return '';
}
