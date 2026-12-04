# Architecture

Internals: components, request lifecycle, on-disk state, test patterns. Contracts are in [protocol.md](protocol.md); the model in [schema.md](schema.md).

## Components

```
server.js                 start(): createServer(...).listen(port, '127.0.0.1'), EADDRINUSE retry
src/config.js             readConfig(): the only reader of process.env (PORT, CONDUCTOR_URL, CONDUCTOR_PLUGIN_DATA_DIR)
src/app.js                createServer({ccUrl, dataDir, now}): GET /api/health, POST /api/mcp
src/mcp/handle.js         envelope → {status, body}
src/mcp/tools.js          tool name → {run, text}
src/mcp/text.js           text views of each reply
src/ops.js                createOps: readAtlas, getView, putElements, putView, remove, check — the one implementation
src/target.js             resolveTarget: which atlas a call means
src/cc/                   fetch (ccFetch), exec (POST /api/exec form A), instances (GET /api/instances)
src/store/ops.sh          target-side helper: read-atlas, read-files, write, delete, head
src/store/opsScript.js    OPS_SCRIPT, runOp, EXIT_REFUSALS, frame parsers
src/store/execStore.js    project atlas over exec
src/store/fsStore.js      cross atlas over node:fs, same interface
src/store/files.js        file set ↔ model (fromFiles), canonical serialisation (serialize), ATLAS_FILE_RE
src/model/schema.js       vocabulary: ID_RE, KINDS, TIERS, CANONICAL_KEYS, …
src/model/validate.js     validateAtlas, PROBLEM_CODES
src/model/refs.js         parseRef, viewRefs, shownRefs, viewAnchors, scanCanvas
src/model/anchorString.js formatAnchor, parseAnchor, anchorKey
src/anchors/languages.js  LANGUAGES, GRAMMARS, DEFINITION_TYPES
src/anchors/parser.js     tree-sitter runtime, one parser per grammar, PARSE_BUDGET_MS abort
src/anchors/symbols.js    definitions (qualified names), bodyHash
src/anchors/resolve.js    resolveLocations: one source batch per checkout
src/anchors/drift.js      STATUS_ORDER, worst, anchorStatus
src/links.js              encodeCcPath, editorLink
src/limits.js             every cap
src/refusals.js           CODES, Refusal
```

## Store interface

Both stores answer the same calls, so `src/ops.js` never knows which it has:

| Method | execStore (project) | fsStore (cross) |
|---|---|---|
| `readAll()` → `{root, mode, files}` | `ops.sh read-atlas` | `node:fs` walk of `ATLAS_FILE_RE` names |
| `write(rel, text)` | `ops.sh write` | temp file + rename |
| `remove(rels)` | `ops.sh delete` | `rm` |
| `head()` | `ops.sh head` | `null` |
| `readSources(paths)` → `{root, results}` | `ops.sh read-files`, batched by `SOURCES_PER_READ_MAX` | refuses: every cross anchor names its project |

## Request lifecycle

1. **Envelope** (`handle`): format check, tool lookup, refusal → 200 `{error, code}`.
2. **Target** (`resolveTarget`): `atlas`/`project`/`worktree` arguments, else the caller's session row.
3. **Store**: `readAll()` once per call → `fromFiles` → `{meta, elements, views, problems}`.
4. **Model**: `validateAtlas`. In the cross atlas, `project:id` refs are first loaded from each project's main checkout (`loadExternal`), one read per project.
5. **Resolver** (check, get_view): every anchor use the views reach is keyed by checkout + path + symbol; `resolveLocations` reads each checkout's sources in one batch, parses each file once, and returns per-location results; statuses are computed per use against its stored hash.
6. **Writes**: puts validate the whole atlas before and after, then write every document supplied in the call (and the view's source); delete removes the named files; a stamp writes the element files whose hashes changed and every targeted view, after size-checking them all. `atlas.json` is written first when the atlas has none.

## On-disk state

| State | Where | Owner |
|---|---|---|
| project atlas | `<checkout>/.atlas/` | the project (in-tree) or the main checkout (linked) |
| cross atlas | `$CONDUCTOR_PLUGIN_DATA_DIR/cross/` | this plugin |

No other state: the backend holds no cache between calls beyond the loaded grammars.

## Format version and migrations

`atlas.json` carries `FORMAT_VERSION`. The code reads the current format only; any other version is `FORMAT_UNSUPPORTED` and refuses writes. A format change adds a one-shot, idempotent migration that upgrades `.atlas` and `cross/` in place before the version check, keyed on the version it finds.

## Tests

`npm test` runs `node --test "tests/*.test.js"`; `npm run typecheck` runs `tsc` with `checkJs` over `server.js` and `src/`.

- **Fake cc** (`tests/_fakeCc.js`, from the code-editor plugin): serves `GET /api/projects`, `/api/projects/:name/worktrees`, `/api/instances` and form-A `POST /api/exec`, running argv for real in temp checkouts. A project with `system` other than `local` is emulated as remote: the path `GET /api/projects` reports does not exist locally, its environment is replaced, and stdin is staged through a file. Exec still runs in the real local directory, and `ops.sh` echoes it as the root, so the fake cannot catch a backend reading that root with `node:fs`: **`tests/no-local-fs.test.js` is the real guard** against local file access.
- **Fixtures** (`tests/_fixtures.js`): temp git repos with JS/TS/TSX/Python sources (`makeRepo`, `addWorktree`), and `startApp`, which builds the app with an explicit `ccUrl`, `dataDir` and a fixed clock.
- **No test** spawns `server.js`, reads `PROJECTS_ROOT`, or uses the real data dir; `tests/config.test.js` pins `process.env` to `src/config.js`.
- **Store contract** (`tests/store.test.js`): one suite over execStore (local and emulated-remote) and fsStore.
- **Output schemas** (`tests/mcp.test.js`): every json reply is validated against its manifest `outputSchema` with `tests/_jsonSchemaSubset.js`, a port of cc's validator.
