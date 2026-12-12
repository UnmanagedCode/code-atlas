# Storage: scopes, layout, targeting

Where an atlas lives and which one a call means. Model: [schema.md](schema.md). The helper that touches project trees: [protocol.md → ops.sh contract](protocol.md#opssh-contract).

## Layout (both scopes)

```
<atlas dir>/
  atlas.json            format marker {"atlas": FORMAT_VERSION, "title"?}
  elements/<id>.json    one file per element
  views/<id>.json       one file per view
  views/<id>.mmd        sketch source
  views/<id>.html       canvas source
  transitions/<id>.json one file per transition: a named change set on this atlas (schema.md → Transition document)
```

- Only names matching `ATLAS_FILE_RE` (`src/store/files.js`, mirrored by `check_rel`/`safe_base` in `src/store/ops.sh`) are read or written. Other names in the directory are skipped silently. `transitions/` is flat: `transitions/<id>.json` only.
- `fromFiles` keeps transition files apart (`transitions: Map<id, {file, doc, problems}>`): a transition file's own `PARSE_ERROR`, `TOO_LARGE` (over `TRANSITION_BYTES_MAX`) or `FILE_UNEXPECTED` never enters the atlas's problems, so a broken transition never makes the base invalid. An element or view file that does not parse keeps its text as `raw` (a transition fingerprints it).
- One file per element and per view, so parallel worktrees adding different elements touch different files and do not conflict on merge.
- **Canonical form** (`serialize`, `src/store/files.js`): keys in `CANONICAL_KEYS` order (unknown keys after, sorted), maps (sketch `nodes`, `anchorHashes`, `anchorBlobs`) sorted by key, arrays in their given order, 2-space indent, trailing newline. The same document always writes the same bytes.
- **Writes** are atomic: a temp file (`.code-atlas-*`) in the same directory, then a rename. Concurrent writers: last writer wins per file.

## Project atlas — `<checkout>/.atlas/`

| Mode (reported as `atlas.mode`) | What `.atlas` is | Tracked? |
|---|---|---|
| `in-tree` | a directory in the checkout | committed with the code |
| `out-of-tree` | the project's one untracked atlas: the real `.atlas` directory in the main checkout (git ignores it there), or a worktree's link to it | untracked; `/.atlas` in `info/exclude` |
| `absent` | nothing yet | — |

`atlas.mode` is how the project keeps its atlas (`atlasMode`, `src/ops.js`): `ops.sh` reports what `.atlas` physically is (`M`), and a project checkout's real directory that git ignores is mapped to `out-of-tree`. The reply also carries `ignored` (git ignores `.atlas` here), a `shared` derived from `mode` (writes reach other checkouts at once, never through a diff) and `link`:

| `mode` | `ignored` | `shared` | Meaning |
|---|---|---|---|
| `in-tree` | false | false | a committed atlas |
| `out-of-tree` | true | true | the main checkout of an out-of-tree project: the real directory every worktree links to |
| `out-of-tree` | false | true | a worktree's link to that directory |
| `absent` | false | false | no atlas yet; the first write creates an in-tree one |
| `absent` | true | false | in the **main checkout**: the out-of-tree project is not set up yet; the first write creates the shared directory (reported `out-of-tree`) |
| `absent` | true | false | in a **worktree**: the checkout lacks its link; `atlas.link` is set, reads carry a hint and project-atlas writes are refused `LINK_MISSING` until the link exists |

- **`atlas.link`** (`{main, command}`, else null) is set only for the last row: `main` is the main checkout's path (the `L` frame of `ops.sh read-atlas`; null when git cannot name it), `command` the shell command that links `.atlas` there (`linkInfo`, `src/linkRemedy.js`; null while the main checkout has no `.atlas` directory). The command also records `.atlas` in the worktree's `cc-linked-paths`, so the scaffold's delete hook detaches the link; on Windows (Git Bash) it makes a junction.

- **Out-of-tree mode** relies on cc worktree hooks in the **target project** (the one whose atlas it is): its `.code-conductor/post-worktree-create.sh` links every name in its `LINKS` list from the parent checkout and adds it to `info/exclude`, and `pre-worktree-delete.sh` removes the links. code-atlas does not ship these hooks; the scaffold (`scaffolds/atlas.md`) adds `.atlas` to `LINKS` and installs the delete hook when the project picks out-of-tree mode.
- **Known limitation:** in out-of-tree mode every worktree shares one atlas, so views do not travel with a branch.
- **Absent** degrades gracefully: the first write creates a real `.atlas` directory (in-tree, or the shared one of an out-of-tree project's main checkout), except in a worktree whose `.atlas` is ignored (`LINK_MISSING`, above).
- Reads and writes go through cc's `POST /api/exec` on the project's own System, so remote projects work like local ones.

## Drift in a shared atlas

An out-of-tree atlas has one baseline: every checkout reads and stamps the same `.atlas`, but each hashes its own code, so the last stamp wins.

- A stamp from a worktree succeeds. Each stamped view records `verifiedAt.worktree` and the reply carries `stamped.notice` (`stampNotice`, `src/ops.js`); `check` text and the viewer show `in worktree <name>`.
- Until that branch merges, the main checkout reads the branch's code as `changed` wherever it differs.
- A stamp from the main checkout, by `worktree: "@main"` included, writes no `worktree` and so clears the recorded one.
- To baseline the main checkout instead: `check {worktree: "@main", stamp: true, views}`.
- There are no per-checkout hashes.
- A view's arrangement does not depend on a checkout's code: a `put_view` from any checkout makes a stamped view `rearranged` in every checkout, and a stamp from any checkout clears it ([anchors.md → Arrangement](anchors.md#arrangement)).

## Transitions

A transition (`transitions/<id>.json`) is a named change set on its atlas: the base files stay as they are until it is applied. Tools: [protocol.md → Transitions](protocol.md#transitions).

| Step | Tool | Files touched |
|---|---|---|
| create, retitle | `put_transition` | `transitions/<id>.json` |
| create or replace from a plan's block | `import_transition` | `transitions/<id>.json` |
| describe the change | `put_elements`, `put_view`, `delete` with `transition` | `transitions/<id>.json` only |
| read the after picture | `read_atlas`, `get_view`, `check` with `transition` | none |
| land it | `apply_transition` | the base element and view files it changes, then `transitions/<id>.json` removed |
| drop it | `discard_transition` | `transitions/<id>.json` removed |

- A transition lives in its atlas's storage, so it follows the atlas's mode: in-tree it is committed with the branch; out-of-tree every checkout sees it at once.
- A transition read in a checkout resolves its anchors against that checkout's code, so `planned` turns `resolved` as the code is written there.
- At most `TRANSITIONS_MAX` per atlas; each file at most `TRANSITION_BYTES_MAX` (`src/limits.js`).

## Cross transitions

A feature spanning projects is one project transition per project it builds in, plus one cross transition (`cross/transitions/<id>.json`) showing the landscape. The cross transition's `links: {<project>: {worktree?, transition?}}` points at them (`loadExternal`, `src/ops.js`):

- **Refs:** a `<project>:<id>` ref of the after picture reads that project's atlas in `links[p].worktree`, with `links[p].transition` overlaid, so it can show an element only that project transition adds.
- **Anchors:** a linked project's anchors (the cross atlas's own and its elements') resolve in the linked worktree. The anchors of each element a linked transition puts that the after picture shows are part of the conformance; they read `planned` until built in the worktree.
- **Fallback:** a worktree cc does not know (merged and deleted, the normal end of a branch) reads the main checkout; the conformance's `notices` say so. A linked transition missing from the worktree it names is read without, also with a notice.
- **Base picture:** `planned` is judged against the main checkouts, links or not.
- **Apply ignores `links`:** it reads main checkouts only, so it is refused (`ATLAS_INVALID`, `REF_DANGLING`; or `TRANSITION_UNBUILT`) until each project transition is applied and its branch merged. Order: apply each project transition on its branch, merge, then apply the cross transition.
- Cross elements of the form `<project>:<id>` keep being stamped from their own project's atlas.

## Cross-project atlas — `$CONDUCTOR_PLUGIN_DATA_DIR/cross/`

- One per cc install, on cc's machine, read and written with `node:fs` (`src/store/fsStore.js`).
- May hold its own elements (a third-party system, a shared queue) and refers to project elements as `<project>:<id>`, never copying them. Those resolve against the project's **main checkout** atlas.
- Every anchor in it names its `project`.
- Unset or relative data dir → `STORE_UNCONFIGURED`. The directory is created on first write, private to the user (`fsStore.write`, `src/store/fsStore.js`). `mode` is `in-tree` once it exists.
- Reads are capped like a project atlas's. The total is checked first: past `ATLAS_MAX_BYTES` the read is refused `ATLAS_TOO_LARGE` before any file is read. A file over `ATLAS_FILE_BYTES_MAX` is not read at all; the per-kind caps (`TOO_LARGE`) are applied to the files read, by `fromFiles`.
- Writes refuse a symlinked `elements/`, `views/` or `transitions/` and a symlink at the destination, as `ops.sh` does (`STORE_FAILED`).

## Target resolution — `resolveTarget` (`src/target.js`)

In order:

1. `atlas: "cross"` → the cross atlas. `project`/`worktree` with it → `INVALID_ARGUMENT`.
2. Explicit `project`:
   - with `worktree` → that worktree;
   - without, when the caller's live session is in the same project → the caller's worktree (or main checkout);
   - otherwise → the main checkout.
3. Otherwise the caller's session (`caller.sessionId` → the `GET /api/instances` row) → its `project` and `worktree.worktreeName`.
4. Otherwise `caller.project`.
5. No project, or one starting with `.` (a conductor's `.conduct`) → `PROJECT_REQUIRED`.

A `worktree` given without `project` applies to the project steps 3–4 find.

`worktree: "@main"` (`MAIN_CHECKOUT`) selects the project's main checkout even from a worktree session; the project is found as above. `read_atlas`, `get_view` and `check` take it (stamp included); `put_elements`, `put_view` and `delete` refuse it `INVALID_ARGUMENT`, before any read. With `atlas: "cross"` it is `INVALID_ARGUMENT` like any `worktree`.

**Consequence:** an agent working in a worktree writes the `.atlas` of its own checkout, so in-tree views land on its branch with the change they describe.

## Which checkout an anchor reads

| Anchor | Reads |
|---|---|
| no `project`, or the atlas's own project (project atlas) | the target checkout (the worktree, if any) |
| another `project` | that project's main checkout |
| an element shown via `<project>:<id>` (cross atlas) | that project's main checkout, unless the anchor names another project |
