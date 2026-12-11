# Set up the code atlas

Set up this project's code atlas: elements anchored to code and views of them, written through the `code-atlas__*` tools and, in a project with the Code Atlas convention, kept current by every worker.

Call `code-atlas__read_atlas` first. If its `atlas.mode` is not `absent`, the project already has an atlas: keep its mode and go to step 3 only if it holds no views.

## 1. Ask where it lives

Ask the user with `AskUserQuestion`; don't choose for them. Put the tradeoff in the options:

- **In-tree (Recommended)** — `.atlas/` is committed: views are reviewed and merged with the code they describe, and each branch carries its own.
- **Out-of-tree** — `.atlas/` is untracked, excluded through `.git/info/exclude`, and lives in the main checkout. Every worktree sees that one live copy through a link. A write from any worktree lands in it immediately, never reviewed in a diff, and views don't travel with a branch. Drift is judged against the code of the checkout that runs the check, and a stamp from a worktree makes that branch's code the baseline for every checkout: until the branch merges, the main checkout reads the branch's changes as drift.

## 2a. In-tree

Nothing to set up: the first write creates `.atlas/` in your checkout. Seed it (step 3) and commit it.

## 2b. Out-of-tree

The main checkout is the first path `git worktree list` prints. The `code-conductor:worktree-hooks` skill's samples do the linking: invoke the skill and use them as written.

1. Add `/.atlas` to the exclude file `git rev-parse --git-path info/exclude` names, unless it is already there. The create sample writes it too, but only when it runs.
2. Create `<main checkout>/.atlas/` as a real, empty directory. Never `git add` it.
3. Create hook: if `.code-conductor/post-worktree-create.sh` already holds the skill's `create-link-from-parent` sample ("Create: link other untracked or ignored files"), add `.atlas` to its `LINKS`. Otherwise add the sample with `LINKS=".atlas"`. If the hook also links paths from the main checkout with its own commands, move each of those paths into `LINKS` and remove its commands, so the delete hook detaches every link. Leave in place a link the sample cannot make as written, and name it in your hand-off: the delete hook does not detach it.
4. Delete hook: unless `.code-conductor/pre-worktree-delete.sh` already holds the skill's `delete-unlink-links` sample ("Delete: detach links before removal"), add it. It is required on Windows, where the link is a junction and a worktree delete would otherwise wipe the main checkout's atlas. Install it on every platform, because the committed create hook runs on any clone.
5. For both hooks: create the file, or append to it if it exists, and never overwrite it. A new hook file holds the sample as written. In a file that already has content, put the sample before any top-level `exit`, as its own subshell statement: `( cd "${CC_WORKTREE_PATH:-.}" || exit 1; <sample> )`, then `rc=$?; [ "$rc" -eq 0 ] || exit "$rc"`. If the project has tests that run or read its hooks, run them, and update any expectation the sample changes, such as an exclude file's exact contents. Commit both hooks together. A hook written in a worktree takes effect once merged.
6. The create hook runs only when a worktree is created, so existing worktrees, yours included, have no link. Run the create hook by hand from each one (argv in the skill's "How it runs"). On Windows, do that only after both hooks are in the main checkout. If the hook does not link `.atlas` yet (a hook change takes effect once merged), `code-atlas__read_atlas` from that worktree gives the command that links it by hand (`atlas.link.command`).

## 3. Seed

Invoke the `code-atlas:author-atlas` skill, then write:

- one `map` view of the project's top-level components and the external systems it talks to, each an element anchored to the code that implements it;
- a `flow` for the project's main request or job path, if it has one.

Review both against the code, then stamp them with `code-atlas__check` (`stamp: true`, `views` naming them). In out-of-tree mode, seed only once `code-atlas__read_atlas` reports `atlas.mode` `out-of-tree` in your checkout. Otherwise leave the seed and say so in your hand-off.
