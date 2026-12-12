# code-atlas

A code-conductor (cc) plugin where agents describe a codebase as architecture views: an element catalogue with map (logical structure) and flow (functional steps) views, Mermaid sketches, and free-HTML canvases on a shared toolkit. Every view gets one consistent look, every element is anchored to real code (file + symbol), with links into the code, and checked for drift.

**Status:** the backend, the MCP tools, the viewer page, the project convention and transitions are built; nothing further is planned ([docs/roadmap.md](docs/roadmap.md)).

## What it does

- Agents call `code-atlas__put_elements` / `put_view` to describe what they built, and `code-atlas__check` (with `stamp: true`) to record that the views match the code.
- Each element's anchors name code by path and qualified symbol (`src/api.js#Store.get`). `check` re-resolves them with tree-sitter and reports `changed`, `missing` or `ambiguous` when the description has drifted.
- Projects can opt in to the **Code Atlas** convention, under which every worker keeps the atlas current ([docs/features.md](docs/features.md#project-convention)).
- Every cc session gets the `code-atlas:author-atlas` skill (`claude/`), so any project can have a one-off atlas without the convention ([docs/features.md](docs/features.md#project-convention)).
- An atlas lives in a project checkout (`.atlas/`, so it travels with the branch) or in one cross-project atlas.
- **Transitions** describe an atlas as a planned change will leave it: a planner proposes one in its plan (an `atlas-transition` block), humans review its after picture with change marks in the viewer, `check` reports which anchors are built, still to build or diverged, and `apply_transition` lands it once the code is built. Opt-in per task through the conductor convention `transitions` and the `code-atlas:transition` skill ([docs/protocol.md → Transitions](docs/protocol.md#transitions), [docs/features.md](docs/features.md#atlas-transitions-convention-opt-in-per-task)).
- **Class views** (`type: "class"`) describe a component's types, members and relations, are checked against the code's structure (`differs`, `missing`, `planned` per item) and can be drafted from code with `draft_class_view` ([docs/class-views.md](docs/class-views.md)).
- **Sequence views** (`type: "sequence"`) describe calls between elements, class-view types and actors, in order; `check` says per message whether the calling method still makes that call (`differs`, `planned` in a transition) ([docs/sequence-views.md](docs/sequence-views.md)).
- Humans browse every atlas on the **Code Atlas** page in cc: maps, flows, sketches and canvases in one look, stale badges, drill-down and links into the code ([docs/features.md → The viewer page](docs/features.md#the-viewer-page-for-humans)).

## Quick start

```sh
npm install        # dependencies, then `prepare` builds the viewer into frontend/dist (no native builds: tests/deps.test.js)
npm test           # node --test "tests/*.test.js", then the viewer's vitest suite
npm run typecheck  # tsc over server.js and src/ (checkJs), then over frontend/
npm run harness    # Playwright screenshots, light and dark (needs CC_PROJECTS_ROOT; docs/architecture.md → Visual harness)
```

As a cc plugin: add this repo as a cc project, Rescan in Settings → Plugins, enable **Code Atlas**: its tools appear to every session as `code-atlas__<tool>`, and its page in the app switcher and in each project's and worktree's ⋮ menu (**Atlas**). Standalone: `node server.js` (cc normally starts it).

## Key defaults

| Setting | Default |
|---|---|
| Listen address | `127.0.0.1` only, port `$PORT` (cc injects it), else `DEFAULT_PORT` (`src/config.js`) |
| cc URL | `$CONDUCTOR_URL` |
| Cross-project atlas | `$CONDUCTOR_PLUGIN_DATA_DIR/cross/` |
| Project atlas | `<checkout>/.atlas/` of the caller's own checkout (worktree included) |
| Caps | `src/limits.js` |

## Known limitations

- Symbols resolve exactly in the grammar languages listed by `LANGUAGES`; other code files resolve by approximate text match (replies say `approximate`), and prose and data files anchor at file level only ([docs/languages.md](docs/languages.md)).
- Sketch nodes are clickable only in flowchart, state, class and ER diagrams, and sketch edges only in flowchart and state diagrams; an edge from or to `[*]` can't be anchored ([docs/canvas.md → Sketches](docs/canvas.md#sketches-mermaid)).
- The viewer re-checks on demand (Re-check, or a link from cc); it does not watch the code.
- An out-of-tree (untracked) `.atlas` is shared by every worktree, so its views do not travel with a branch.
- `read_atlas` does not check the cross atlas's `project:id` refs; `get_view`, the puts and `check` do.
- `render_view` needs a Chromium on the host running the backend (`RENDER_UNAVAILABLE` names the install command), and the PNG it returns is readable only by sessions on that host.
- `render_view` sizes map, flow and sketch images to Claude's image budget (`RENDER_MAX_EDGE`, `RENDER_MAX_TOKENS` in `src/limits.js`): a view too large to draw at `RENDER_MIN_SCALE` within it comes back with smaller labels and a warning to split it; a model on the standard vision tier (1568 px) sees the image downscaled; a map, flow or sketch needing a zoom below the viewer's minimum (`MIN_ZOOM` in `MapView.tsx`, `MIN` in `ZoomStage.tsx`) is drawn at that minimum, so the image may show only part of it (the reply says so with `overflow`).
- Elements shown in the cross atlas are stamped from their own project's atlas, not by a cross-atlas stamp.
- A sequence view's calls are matched by name, not type-resolved: a call to any member of that name verifies; calls in a file read by text match (no grammar) are `unsupported` ([docs/sequence-views.md](docs/sequence-views.md#name-matching)).

## Stack

Node (version in `package.json` `engines`), ES modules, `node:http`, no framework. tree-sitter runs in the backend as WASM (`@vscode/tree-sitter-wasm`). Project trees are read and written only through cc's `POST /api/exec`, so remote projects work like local ones.

The viewer (`frontend/`) is React, Vite, Tailwind and radix-ui, as in cc's other plugins, with React Flow and elkjs for maps and Mermaid for sketches; the viewer's libraries are bundled at build time. Mermaid also runs in a backend worker thread (over happy-dom) to validate sketch sources, so `mermaid` and `happy-dom` are runtime dependencies, as is `playwright-core`, which drives a headless Chromium for `render_view`; the rest of the viewer's libraries are devDependencies.

## Docs

| Doc | Covers |
|---|---|
| [docs/features.md](docs/features.md) | what agents and humans get: tiers, tools, the viewer page, what stale means |
| [docs/class-views.md](docs/class-views.md) | class views: document, item statuses, the structure-only rule, the draft tool, the viewer |
| [docs/sequence-views.md](docs/sequence-views.md) | sequence views: participants, messages, the name-level call check, transitions, the viewer |
| [docs/schema.md](docs/schema.md) | the model: elements, anchors, views per tier, refs, problems |
| [docs/storage.md](docs/storage.md) | where atlases live, layout, target resolution |
| [docs/anchors.md](docs/anchors.md) | symbol resolution, hashes, statuses, stamping, file links |
| [docs/languages.md](docs/languages.md) | the language registry, definitions queries, per-family naming rules, the text fallback, adding a language |
| [docs/code-facts.md](docs/code-facts.md) | the code-facts API: types, members, supertypes, imports and calls of a file, and what is unknown per language |
| [docs/protocol.md](docs/protocol.md) | MCP tools, refusal codes, the `ops.sh` contract, REST and static serving, deep links |
| [docs/canvas.md](docs/canvas.md) | canvas toolkit, viewer host API, Mermaid sketch rendering |
| [docs/security.md](docs/security.md) | the trusted stance and the defences that remain |
| [docs/architecture.md](docs/architecture.md) | components, the viewer's layout, lifecycle, on-disk state, tests, the visual harness |
| [docs/roadmap.md](docs/roadmap.md) | units still to build (none planned) |
