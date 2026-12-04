# Protocol: interface contracts

The MCP tools, the target-side helper, the REST surface the viewer will use, and deep links. Model: [schema.md](schema.md). Statuses: [anchors.md](anchors.md#statuses).

## MCP tools

- Namespaced `code-atlas__<name>` by cc. Declared in `conductor.plugin.json`; served by `createTools` (`src/mcp/tools.js`) over the one implementation in `src/ops.js`.
- Envelope: cc POSTs `{tool, arguments, caller: {sessionId, project}, format}` to `/api/mcp` (`handle`, `src/mcp/handle.js`).
- Every tool is typed (has an `outputSchema`). Replies: `{structured}` for `format: "json"`, `{text}` for `"text"`. Never truncated in json.
- Refusals: HTTP 200 `{error, code, details?}`. Transport faults: 400 (malformed envelope, unknown format, invalid JSON body), 413 (body over `MCP_BODY_MAX_BYTES`).
- No authorisation: see [security.md](security.md).

### Common inputs (every tool, all optional)

| Argument | Rule |
|---|---|
| `atlas` | one of `ATLAS_SCOPES`: `project` (default) or `cross` |
| `project` | `PROJECT_RE`, ≤ `PROJECT_NAME_MAX` |
| `worktree` | non-empty string |

Resolution: [storage.md → Target resolution](storage.md#target-resolution--resolvetarget-srctargetjs). Every reply carries `atlas: {scope, project, worktree, root, mode}`; `root` is the checkout's absolute path on its System (or the cross directory), `mode` one of `MODES`.

### Tools

| Tool | Inputs | Output (`structured`) |
|---|---|---|
| `read_atlas` | common | `{atlas, elements: Element[], views: [{id, title, tier, type?, verifiedAt?}], problems}`. One exec; no anchor resolution; `project:id` refs are not checked |
| `get_view` | `view`, common | `{atlas, view, source: string\|null, elements: Element[], status: ViewStatus}`. `elements` are those the view shows; a `project:id` element carries that ref as its `id` and its project on every anchor |
| `put_elements` | `elements: object[]`, common | `{atlas, created: id[], updated: id[]}`. Whole documents; validate all, then write |
| `put_view` | `view: object`, `source?: string`, common | `{atlas, view: id, created: boolean}`. `source` required for sketch and canvas, refused for schema; a tier change removes the old source file |
| `delete` | `elements?: id[]`, `views?: id[]`, common | `{atlas, deleted: {elements, views}}` |
| `check` | `views?: id[]` (default all), `stamp?: boolean`, common | `{atlas, valid, problems, views: ViewStatus[], stamped: null \| {views, anchors, commit, at}}` |

**Write rules:**

- `put_elements` refuses an anchor carrying `hash`; `put_view` refuses `verifiedAt`, `anchorHashes`, and a `hash` on a step or sketch anchor (`INVALID_ARGUMENT`). Stored ones carry over: an anchor keeps its hash while its `(project, path, symbol)` is unchanged; a view keeps `verifiedAt`.
- Puts refuse `ATLAS_INVALID` (details: `problems`) only for **new** error problems: the atlas is validated before and after the change and compared by `(code, file, path)` (`problemKey`). A pre-existing problem elsewhere does not block work; a put may fix one.
- Every write is refused `ATLAS_INVALID` while `atlas.json` is `FORMAT_UNSUPPORTED`.
- `delete` refuses `REFERENCED` (details: `references: [{from: "view:<id>"|"element:<id>", file, ref}]`) while a view or element outside the call still refers to an item: a view showing a deleted element, an element drilling into a deleted view. Unknown ids: `ELEMENT_UNKNOWN`, `VIEW_UNKNOWN`.
- `check {stamp: true}`: [anchors.md → Stamp](anchors.md#stamp--check-stamp-true).

### Shapes

- **`ViewStatus`** = `{id, status, verifiedAt: {commit, at} | null, elements: [{ref, status}], anchors: AnchorStatus[], problems}`. `status` is one of `VIEW_STATUSES`; `anchors` lists the shown elements' anchors, then the view's own; `problems` are those of the view's own files.
- **`AnchorStatus`** = `{ref, owner: {element?, view?, step?, node?}, status, line, endLine, editorLink, reason}`. `ref` is the anchor string form; `line`, `endLine`, `editorLink` are null unless resolved; `reason` is null when resolved.
- **Element and view documents** are `{type: object, additionalProperties: true}` in the `outputSchema`s; `src/model/validate.js` is the single source of their shape.
- The manifest's status, scope and mode enums are pinned to `STATUS_ORDER`, `VIEW_STATUSES`, `ATLAS_SCOPES` and `MODES` by `tests/manifest.test.js`.

### Refusal codes

Owned by `CODES` (`src/refusals.js`).

| Code | When |
|---|---|
| `INVALID_ARGUMENT` | bad arguments; hash/verifiedAt input; `project`/`worktree` with `atlas: "cross"` |
| `PROJECT_REQUIRED` | no project could be resolved (a conductor must name one) |
| `PROJECT_UNKNOWN`, `WORKTREE_UNKNOWN` | cc does not know the project or worktree |
| `SYSTEM_UNREACHABLE` | the project's System cannot be asked |
| `CONDUCTOR_UNAVAILABLE` | cc itself did not answer |
| `STORE_UNCONFIGURED` | the cross atlas without an absolute `CONDUCTOR_PLUGIN_DATA_DIR` |
| `STORE_FAILED` | the store refused or failed: `.atlas` not a directory, a confinement refusal, permission denied, a tool missing on the System |
| `ATLAS_INVALID` | a write would add error problems, or the atlas format is unsupported |
| `ATLAS_TOO_LARGE` | a read reply over `ATLAS_MAX_BYTES` (or cc's exec cap) |
| `VIEW_UNKNOWN`, `ELEMENT_UNKNOWN` | no such id |
| `REFERENCED` | delete would leave a dangling reference |
| `STAMP_REFUSED` | stamp with an invalid view or a missing/ambiguous anchor |
| `TIMEOUT` | the exec did not finish within `EXEC_TIMEOUT_MS` |
| `TOOL_UNKNOWN` | no such tool |
| `INTERNAL` | a bug; logged |

## ops.sh contract

The helper every project-tree operation runs on the target System (`src/store/ops.sh`, loaded by `src/store/opsScript.js`). Confinement follows the code-editor plugin's `ops.sh`.

- **Invocation:** cc `POST /api/exec` form A (`project`, `worktree?`) with `argv = ["sh", "-c", <script>, "code-atlas", <op>, <args…>]`, `env: {LC_ALL: "C"}`, cwd = the target checkout.
- **Ops:**

| Op | Arguments | Output |
|---|---|---|
| `read-atlas` | `<max bytes>` | `R <root>`, `M <mode>`, then per layout file: `F <size> <rel>\n<bytes>\n` \| `B <size> <rel>` (over max) \| `X <rel>` (resolves outside the atlas) |
| `read-files` | `<max bytes> <rel>…` | `R <root>`, then per argument in order: `F <size>\n<bytes>\n` \| `M` (missing) \| `X` (outside the checkout, or in `.git`) \| `B <size>` (over max) \| `N` (not a regular file) |
| `write` | `<rel>`; stdin = the bytes | nothing. Creates `.atlas`, `elements/`, `views/` as needed; temp file + `mv` |
| `delete` | `<rel>…` | nothing; missing files skipped |
| `head` | — | the checkout's HEAD sha, or nothing outside git |

- Each file is copied to a temp file before framing, so its size and bytes are one snapshot.
- **Exit codes** map through `EXIT_REFUSALS` (`src/store/opsScript.js`); 64 is a usage error.
- **Confinement:**
  - the checkout root is `pwd -P`; a root of `/` is refused;
  - source reads resolve with `realpath` and must stay inside the root, with no `.git` component in any letter case;
  - atlas paths must match the layout (`check_rel`) and resolve inside `realpath .atlas`, which may be outside the checkout (linked mode) but never `/` or inside `.git`;
  - a symlinked `elements/` or `views/`, or a symlink at a destination file, is refused for writes; a link inside `.atlas` pointing out of it is reported `X` on reads.

## REST surface (built in the viewer unit)

Read-only `GET`s, all calling `src/ops.js`. There is no second implementation.

| Route | Answers |
|---|---|
| `GET api/atlases` | the cc projects plus the cross atlas, each probed lazily |
| `GET api/atlas?project=&worktree=` or `?atlas=cross` | as `read_atlas` |
| `GET api/view?…&view=` | as `get_view` |
| `GET canvas?…&view=` | the composed canvas document ([canvas.md](canvas.md)) |

## Deep links

- `http://cc.internal/#plugin/code-atlas/?project=<p>[&worktree=<w>]&view=<id>[&el=<id>]`, or `?atlas=cross&view=<id>[&el=<ref>]`.
- Query values are percent-encoded.
- The viewer reads them on load and on `popstate`, and writes them with `pushState` (cc's bridge demotes it to `replaceState`).
