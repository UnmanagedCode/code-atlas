# code-atlas

A code-conductor (cc) plugin where agents describe a codebase as architecture views: an element catalogue with map (logical structure) and flow (functional steps) views, Mermaid sketches, and free-HTML canvases on a shared toolkit. Every view gets one consistent look, every element is anchored to real code (file + symbol), clickable into the code editor, and checked for drift.

**Status:** the backend and MCP tools are built; the viewer page and the project convention are not yet ([docs/roadmap.md](docs/roadmap.md)).

## What it does

- Agents call `code-atlas__put_elements` / `put_view` to describe what they built, and `code-atlas__check` (with `stamp: true`) to record that the views match the code.
- Each element's anchors name code by path and qualified symbol (`src/api.js#Store.get`). `check` re-resolves them with tree-sitter and reports `changed`, `missing` or `ambiguous` when the description has drifted.
- An atlas lives in a project checkout (`.atlas/`, so it travels with the branch) or in one cross-project atlas.

## Quick start

```sh
npm install        # dependencies in package.json; none has an install script (tests/deps.test.js)
npm test           # node --test "tests/*.test.js"
npm run typecheck  # tsc --checkJs over server.js and src/
```

As a cc plugin: add this repo as a cc project, Rescan in Settings → Plugins, enable **Code Atlas**, and its tools appear to every session as `code-atlas__<tool>`. Standalone: `node server.js` (cc normally starts it).

## Key defaults

| Setting | Default |
|---|---|
| Listen address | `127.0.0.1` only, port `$PORT` (cc injects it), else `DEFAULT_PORT` (`src/config.js`) |
| cc URL | `$CONDUCTOR_URL` |
| Cross-project atlas | `$CONDUCTOR_PLUGIN_DATA_DIR/cross/` |
| Project atlas | `<checkout>/.atlas/` of the caller's own checkout (worktree included) |
| Caps | `src/limits.js` |

## Known limitations

- No viewer yet: atlases are read through the tools.
- Symbols resolve in JavaScript, TypeScript, TSX and Python only (`LANGUAGES`); other files anchor at file level.
- A linked (untracked) `.atlas` is shared by every worktree, so its views do not travel with a branch.
- `read_atlas` does not check the cross atlas's `project:id` refs; `get_view`, the puts and `check` do.
- Elements shown in the cross atlas are stamped from their own project's atlas, not by a cross-atlas stamp.

## Stack

Node (version in `package.json` `engines`), ES modules, `node:http`, no framework. tree-sitter runs in the backend as WASM (`@vscode/tree-sitter-wasm`). Project trees are read and written only through cc's `POST /api/exec`, so remote projects work like local ones.

## Docs

| Doc | Covers |
|---|---|
| [docs/features.md](docs/features.md) | what agents and humans get: tiers, tools, what stale means |
| [docs/schema.md](docs/schema.md) | the model: elements, anchors, views per tier, refs, problems |
| [docs/storage.md](docs/storage.md) | where atlases live, layout, target resolution |
| [docs/anchors.md](docs/anchors.md) | symbol resolution, hashes, statuses, stamping, editor links |
| [docs/protocol.md](docs/protocol.md) | MCP tools, refusal codes, the `ops.sh` contract, REST, deep links |
| [docs/canvas.md](docs/canvas.md) | canvas toolkit and viewer host API (viewer unit) |
| [docs/security.md](docs/security.md) | the trusted stance and the defences that remain |
| [docs/architecture.md](docs/architecture.md) | components, lifecycle, on-disk state, tests |
| [docs/roadmap.md](docs/roadmap.md) | the v1 units not yet built |
