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
```

- Only names matching `ATLAS_FILE_RE` (`src/store/files.js`, mirrored by `check_rel`/`safe_base` in `src/store/ops.sh`) are read or written. Other names in the directory are skipped silently.
- One file per element and per view, so parallel worktrees adding different elements touch different files and do not conflict on merge.
- **Canonical form** (`serialize`, `src/store/files.js`): keys in `CANONICAL_KEYS` order (unknown keys after, sorted), maps (sketch `nodes`, `anchorHashes`, `anchorBlobs`) sorted by key, arrays in their given order, 2-space indent, trailing newline. The same document always writes the same bytes.
- **Writes** are atomic: a temp file (`.code-atlas-*`) in the same directory, then a rename. Concurrent writers: last writer wins per file.

## Project atlas — `<checkout>/.atlas/`

| Mode (reported as `atlas.mode`) | What `.atlas` is | Tracked? |
|---|---|---|
| `in-tree` | a directory in the checkout | committed with the code |
| `out-of-tree` | a link to the main checkout's `.atlas` | untracked; `/.atlas` in `info/exclude` |
| `absent` | nothing yet | — |

`atlas.mode` is only what `.atlas` physically is. The reply also carries `ignored` (git ignores `.atlas` here) and a derived `shared` (writes reach other checkouts at once, never through a diff):

| `mode` | `ignored` | `shared` | Meaning |
|---|---|---|---|
| `in-tree` | false | false | a committed atlas |
| `in-tree` | true | true | the main checkout of an out-of-tree project: the real directory every worktree links to |
| `out-of-tree` | — | true | a worktree's link to that directory |
| `absent` | false | false | no atlas yet; the first write creates an in-tree one |
| `absent` | true | false | an out-of-tree project's checkout that lacks its link: project-atlas writes are refused `LINK_MISSING` until the create hook has run |

- **Out-of-tree mode** relies on cc worktree hooks in the **target project** (the one whose atlas it is): its `.code-conductor/post-worktree-create.sh` links every name in its `LINKS` list from the parent checkout and adds it to `info/exclude`, and `pre-worktree-delete.sh` removes the links. code-atlas does not ship these hooks; the scaffold (`scaffolds/atlas.md`) adds `.atlas` to `LINKS` and installs the delete hook when the project picks out-of-tree mode.
- **Known limitation:** in out-of-tree mode every worktree shares one atlas, so views do not travel with a branch.
- **Absent** degrades gracefully: the first write creates a real `.atlas` directory (in-tree), unless `.atlas` is ignored (`LINK_MISSING`, above).
- Reads and writes go through cc's `POST /api/exec` on the project's own System, so remote projects work like local ones.

## Cross-project atlas — `$CONDUCTOR_PLUGIN_DATA_DIR/cross/`

- One per cc install, on cc's machine, read and written with `node:fs` (`src/store/fsStore.js`).
- May hold its own elements (a third-party system, a shared queue) and refers to project elements as `<project>:<id>`, never copying them. Those resolve against the project's **main checkout** atlas.
- Every anchor in it names its `project`.
- Unset or relative data dir → `STORE_UNCONFIGURED`. The directory is created on first write, private to the user (`fsStore.write`, `src/store/fsStore.js`). `mode` is `in-tree` once it exists.
- Reads are capped like a project atlas's. The total is checked first: past `ATLAS_MAX_BYTES` the read is refused `ATLAS_TOO_LARGE` before any file is read. A file over `ATLAS_FILE_BYTES_MAX` is not read at all; the per-kind caps (`TOO_LARGE`) are applied to the files read, by `fromFiles`.
- Writes refuse a symlinked `elements/` or `views/` and a symlink at the destination, as `ops.sh` does (`STORE_FAILED`).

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

**Consequence:** an agent working in a worktree writes the `.atlas` of its own checkout, so in-tree views land on its branch with the change they describe.

## Which checkout an anchor reads

| Anchor | Reads |
|---|---|
| no `project`, or the atlas's own project (project atlas) | the target checkout (the worktree, if any) |
| another `project` | that project's main checkout |
| an element shown via `<project>:<id>` (cross atlas) | that project's main checkout, unless the anchor names another project |
