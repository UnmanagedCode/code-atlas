# Architecture

Internals: components, request lifecycle, on-disk state, test patterns. Contracts are in [protocol.md](protocol.md); the model in [schema.md](schema.md).

## Components

```
server.js                 start(): createServer(...).listen(port, '127.0.0.1'), EADDRINUSE retry; logs an unbuilt UI
src/config.js             readConfig(): the only reader of process.env (PORT, CONDUCTOR_URL, CONDUCTOR_PLUGIN_DATA_DIR, PATH)
src/app.js                createServer({ccUrl, dataDir, now, distDir, searchPath, capture?}): wiring only; health, MCP, REST/canvas, static, 404; builds the render pool and closes it on server close
src/http/rest.js          restHandler: GET api/atlases, api/atlas, api/view, api/check, canvas
src/http/canvasDoc.js     CANVAS_CSP, composeCanvas, canvasError
src/http/static.js        DEFAULT_DIST, ASSET_RE, serveAsset, uiBuilt: frontend/dist, realpath-confined
src/http/headers.js       VIEWER_CSP, SECURITY_HEADERS (on every response)
src/mcp/handle.js         envelope → {status, body}
src/mcp/tools.js          tool name → {run, text}
src/mcp/text.js           text views of each reply
src/ops.js                createOps: readAtlas, getView, putElements, putView, remove, check, listAtlases, viewSource — the one implementation
src/target.js             resolveTarget: which atlas a call means
src/cc/                   fetch (ccFetch), exec (POST /api/exec form A), instances (GET /api/instances), projects (GET /api/projects)
src/store/ops.sh          target-side helper: read-atlas, read-files, read-blobs, write, delete, head, commits
src/store/opsScript.js    OPS_SCRIPT, BOOTSTRAP, opsInvocation, runOp, EXIT_REFUSALS, frame parsers
src/store/execStore.js    project atlas over exec
src/store/fsStore.js      cross atlas over node:fs, same interface
src/store/files.js        file set ↔ model (fromFiles), canonical serialisation (serialize), ATLAS_FILE_RE
src/model/schema.js       vocabulary: ID_RE, KINDS, TIERS, CANONICAL_KEYS, …
src/model/validate.js     validateAtlas, PROBLEM_CODES
src/transitionOps.js      createTransitionOps: transition mode of read_atlas, get_view, check and the writes; put_transition, import_transition (block replay), check draft, apply_transition, discard_transition; conformance (verdictOf)
src/model/transitionBlock.js  parseBlocks: the atlas-transition block of a plan, pure
src/model/viewDiff.js     diffMap, diffFlow: what a transition does to a schema view, shared with the viewer
src/model/transition.js   a transition, pure: itemHash, validateTransition, composeAfter (the after picture, problem remap), conflictsOf, changesOf, putEntry, deleteEntry
src/model/stamps.js       unstampElement, unstampView, carryElementStamps, carryViewStamps: the puts', the after picture's and apply's stamp rules
src/model/refs.js         parseRef, viewRefs, shownRefs, viewAnchors, scanCanvas
src/model/anchorString.js formatAnchor, parseAnchor, anchorKey
src/anchors/languages.js  LANGUAGES, GRAMMARS, DEFINITION_TYPES, COMMENT_TYPES, LOCAL_DEFINITION_VALUES
src/anchors/parser.js     tree-sitter runtime, one parser per grammar, PARSE_BUDGET_MS abort
src/anchors/symbols.js    definitions (qualified names), normalize, bodyHash, legacyBodyHash
src/anchors/resolve.js    resolveLocations: one source batch per checkout; blobId
src/anchors/change.js     describeChanges: size and hunk of a changed anchor from its stamped blob
src/anchors/lineDiff.js   diffLines, unifiedHunks
src/anchors/drift.js      STATUS_ORDER, worst, anchorStatus, STAMP_CAUSE
src/anchors/suggest.js    nearDefinitions: did-you-mean for a missing symbol
src/sketch/config.js     MERMAID_CONFIG, shared with the viewer
src/sketch/families.js   familyOf, EDGE_FAMILIES, shared with the viewer
src/sketch/edges.js      diagramEdges (Mermaid's edge list), matchEdge, edgeText, shared with the viewer
src/sketch/worker.js     worker thread: happy-dom window, then Mermaid parse and, when asked, the edge list
src/sketch/parse.js      createSketchParser, parseSketch, sketchProblems, sketchEdgeProblems (SKETCH_PARSE_BUDGET_MS in limits)
src/render/renderView.js  createRenderer: validate, one ops.renderSnapshot, view lookup, uiBuilt, capture, write the PNG, reply (RENDER_THEMES, RENDER_VIEWPORTS)
src/render/capture.js     createCapture(pool): one context per call, host-asset routes, goto, settle wait, resize + reload to the picture's renderSize, stage screenshot, canvas overflow; RENDER_TIMEOUT_MS
src/render/snapshot.js    snapshotResponder: the render's one read as the answers to the page's api/atlas, api/view and canvas requests; null for anything else
src/render/budget.js      renderSize, visualTokens, RENDER_MARGIN: the page size that draws a picture whole within the image budget
src/render/browser.js     launchChromium (managed build → PATH_BROWSERS on PATH → RENDER_UNAVAILABLE), resolveOnPath, createBrowserPool (lazy, serialised, closed after RENDER_IDLE_MS)
src/render/hostAssets.js  HOST_ASSET_RE, hostAssetUrl: cc's /pluginTheme.css and /pluginTheme/**
src/render/files.js       RENDER_FILE_RE, writeRender (write, then prune to RENDERS_KEEP)
src/links.js              fileLink
src/linkRemedy.js         shQuote, linkInfo (atlas.link), linkRemedy (the hint's remedy sentences), SCAFFOLD_FILE
conventions/atlas.md      project convention fragment: the upkeep rules (no skill part)
claude/                   Claude Code plugin root (claudePlugin): skills/author-atlas/SKILL.md, the code-atlas:author-atlas skill
scaffolds/atlas.md        one-time setup: in-tree or out-of-tree, hooks, seed
src/limits.js             every cap
src/refusals.js           CODES, Refusal
```

## The viewer (`frontend/`)

A React page (Vite, Tailwind 4, radix-ui, lucide), built into `frontend/dist` and served by the backend. It imports the backend's pure model modules through the `@shared` alias (`src/model/schema.js`, `src/model/anchorString.js`, `src/anchors/drift.js`, `src/model/viewDiff.js`, `src/sketch/config.js`, `src/sketch/families.js`, `src/sketch/edges.js`), so kinds, statuses and the anchor string form have one source.

```
frontend/
  index.html                bridge → host theme → theme-init.js → entry
  vite.config.ts            the page; vite.toolkit.config.ts the canvas toolkit (IIFE into dist/toolkit/)
  public/theme-init.js      standalone only: the OS theme
  src/
    App.tsx, main.tsx, index.css
    theme/                  cc-theme-fallback.css (cc's tokens, @layer base), atlas.css (the shared look), kinds, status, change, mermaidTheme
    lib/                    route (query-string state and the drill-trail rule: `visit`, `drillTo`), trail (the header's crumbs and their collapse), api (relative REST URLs), context (viewContext), activate (the click rule),
                            host (window.codeAtlasHost), derive (counts and lists), types
    state/                  atlasStore (atlas list, per-session probes, check and view loads, re-check), appContext
    components/             AppShell, Header, TransitionBar, ChangeChip, AtlasTree, AtlasTabs, Inspector, Legend, NodeBox, ZoomStage, StatusBadge, EmptyState,
                            ViewProblems (the shown view's schema problems), ui/*
    pages/                  Landing, AtlasOverview, ViewPage, ElementPage
    renderers/              map (React Flow over elkjs in a worker), flow (layoutFlow, deterministic), sketch (Mermaid), canvas (iframe)
    toolkit/                atlas.ts + atlas.css → dist/toolkit/atlas.js, atlas.css
```

- **Data flow:** `api/atlases` once; then each reachable project's main checkout and the cross atlas are probed with `api/atlas`, `PROBE_CONCURRENCY` at a time (worktrees when their project row is expanded), cached for the session. Selecting an atlas loads its `api/check`; selecting a view its `api/view`. In snapshot mode (`snapshot=1`, render_view's pages) the page skips `api/atlases`, the probes and `api/check`: it requests only the shown atlas's `api/atlas` and `api/view`, and a canvas also loads its `/canvas` document, all answered from the render's snapshot. Nothing polls: Re-check (and a `popstate` from cc) reloads the atlas, its check and the shown view, then fires the host's `onUpdate`.
  - **Foreground first:** `Main` waits for the list only on the landing page; with a target it renders from the target's own read and view. `AtlasStore` counts the foreground loads (`loadRead`, `loadView`, not `loadCheck`) and `pump` starts no background probe until they have settled, so probes never compete with the shown view.
  - **Shared atlases:** when a read lands with `atlas.shared` for a project, the project's other cached checkouts that share it are refreshed (`refreshSiblings`): the checkout the route shows (`select`/`ensureView` track it; the route can move while the read is in flight) is reloaded in place, read, check and view; the others drop their check and views and are re-probed, so the tree's counts follow a write made through another checkout. A load of theirs still in flight when that happens is discarded, not cached (a per-atlas epoch checked beside the store's generation).
- **Transition mode** (`route.transition`): `AtlasStore` caches a transition's read, check and views under `dataKey` = `<targetKey>~<transition>`, apart from the base; epochs stay per atlas, and `refreshSiblings` drops every `<sibling>~…` entry except the one the route shows. `select` also probes the base read (the titles of removed views). `ViewPage`'s `sideOf` picks the side: after, a map or flow becomes its `diffMap`/`diffFlow` union document (removed nodes' element documents come from `transition.before.elements`) and `RendererProps.marks` carries the changes (`elements`, `edge(e)` by `from|to|label`, `steps`, `afterIndex` for step anchors); before, the base reply (`transition.before`), plain. `NodeBox` and the renderers write `data-change` and the `.atlas-change-tag` text pill; the rules are in `theme/atlas.css` (shared) and `index.css` (map edge paths, flow arrows and cards). `atlasRoute` keeps `transition` and `side` for lists and drills within the atlas. The marks take no layout room except the ghosts, which go through ELK and `layoutFlow` like any node or step.
- **Render marker:** `ViewPage`'s `.atlas-view-stage` carries `data-atlas-render` = `pending`, `ready` or `error` (`RenderState`, `renderers/renderState.ts`). Once drawn, a map (`.atlas-map`, its `MapLayout` size) and a flow or sketch (`ZoomStage`'s root, the size its fit uses) carry `data-atlas-picture="<w>x<h>"`, the picture's natural size, which `render_view` sizes its image from; `data-atlas-zoom`, the zoom their last fit drew at (set by the fit: `Controls` in `MapView.tsx`, `fit` in `ZoomStage.tsx`), which `render_view` reports as `scale`; and `data-atlas-cropped` when that fit could not show the whole picture (`runsPast`: clamped at the minimum zoom). A canvas, an error and an empty map carry none. A renderer reports through `RendererProps.onRenderState` using `useReportRender`, which reports `ready` two animation frames after the render that produced it. `ViewPage` keeps the report with the view, source and theme it was made for; a report for another reads `pending`, and a view whose file does not parse reads `error`.

  | Renderer | `ready` when | `error` when |
  |---|---|---|
  | map | fonts loaded, ELK layout rendered, viewport fitted; or a valid map with no nodes (its empty state is the intended drawing) | layout failed, or no nodes together with schema problems |
  | flow | the label font loaded and the flow was laid out in it | never |
  | sketch | the label font loaded and the SVG of the current theme and source is inserted and bound | Mermaid could not render |
  | canvas | the frame's `load` (the toolkit decorates at `DOMContentLoaded`) | never |
- **Map layout** runs ELK in a web worker (`renderers/map/elk.ts`) with fixed options (`LAYOUT_OPTIONS`), after the page's fonts load: edge labels are measured in the rendered font (`edgeTextMeasurer`, a canvas `measureText`). Results are cached by view id and a hash of the view, so a re-check never re-lays out. The first view fits the whole map (`fitted`, down to `MIN_ZOOM`).
  - **Options:** `LAYOUT_OPTIONS` turns off `considerModelOrder` (it capped crossing minimisation), raises `thoroughness`, adds a two-sided greedy switch and enables `mergeEdges`. Measured on the harness's 26-node, 36-edge `conductor` map (stage 1152×779): crossings 31 → 27, shop and cross maps unchanged. Alternatives tried and not taken: `considerModelOrder: NONE` alone (28, smaller fit), wider edge channels (27, smaller fit), Brandes-Köpf placement (27, smaller fit).
  - **Edge labels** render only at zoom ≥ `EDGE_LABEL_MIN_ZOOM` or on an active edge (`edgeLabelShown`); their layout space is always reserved.
  - **Edge label wrap:** `wrapLabel` (`labelWrap.ts`) breaks a label for `labelSize`; the whole map uses `LABEL_WRAP` (`LABEL_MAX_LINES` lines at `LABEL_MAX_W`), focus uses `FOCUS_LABEL_WRAP`. Break order: spaces, then after an inner `/` or `.`, then inside a token only when nothing else fits `maxLines`; text past the last line stays in it and ellipsizes (`clamped`). The measured `lines` ride on the ELK label into `LaidEdge.label.lines`, and `AtlasEdge` draws exactly those lines, one `truncate` span each, never CSS wrapping, so the box ELK reserved (`LABEL_LINE_H`, `TECH_LINE_H`, `LABEL_PAD_H`) is the box that renders. Map and flow layouts measure text only after `loadFonts` (on `textMeasurer`'s `fonts`) has loaded the fonts: `document.fonts.ready` alone resolves without them in a frame that is hidden at boot. A font that fails to load falls back, not errors. A non-string label or technology (a schema-invalid view) lays out as none.
  - **Focus** (`focusDoc`, `FOCUS_LAYOUT_OPTIONS`): the selected node, its neighbours and its own edges, laid out left to right (a neighbourhood is shallow and wide; nodes are 224×60) with labels wrapped by `FOCUS_LABEL_WRAP`; cached apart from the whole map. The fit subtracts the Inspector's measured width and the banner's measured height plus `BANNER_GAP` (`fitted`'s `cover` and `top`), each ignored when it would leave under `MIN_UNCOVERED` of the stage.
  - **Focus gate:** `ViewPage` measures the view stage; below `FOCUS_MIN_STAGE` (`focusFits`) the Focus control is hidden (`RendererProps.focusAvailable`) and a requested focus is dropped with `replaceRoute`, so Back never returns to it. `useSize` ignores a 0×0 measurement (cc hiding the keep-alive frame with `display:none`) and keeps the last size, so a hide never re-evaluates focus while a real resize below the minimum still leaves it. The constant is the smallest stage at which every focused node of the `conductor` map keeps names at 10px or more with the Inspector and banner clear.
  - **Flow labels** wrap at the column (`wrapLines`, `layoutFlow`'s measurer from `lib/measureText.ts`); rows reserve one `SEQ.LINE` per line.
- **Build:** `npm install` runs `prepare`, which builds the page and then the toolkit. Unbuilt, the backend still serves the tools and health; the page answers 503.

## Store interface

Both stores answer the same calls, so `src/ops.js` never knows which it has:

| Method | execStore (project) | fsStore (cross) |
|---|---|---|
| `readAll()` → `{root, mode, ignored, main, files}` (`main`: `{root, hasAtlas, windows}` from the `L` frame, else null; always null for fsStore) | `ops.sh read-atlas` | `node:fs` walk of `ATLAS_FILE_RE` names |
| `write(rel, text)` | `ops.sh write` | temp file + rename |
| `remove(rels)` | `ops.sh delete` | `rm` |
| `head(paths)` → `{commit, dirty}` | `ops.sh head <rel>…` | `{commit: null, dirty: null}` |
| `commitStates(shas)` → `Map<sha, 'reachable' \| 'unreachable' \| null>` | `ops.sh commits` | all `null` |
| `readSources(paths)` → `{root, results}` | `ops.sh read-files`, batched by `SOURCES_PER_READ_MAX` | refuses: every cross anchor names its project |
| `readBlobs(ids)` → `{root, results}` | `ops.sh read-blobs`, batched by `SOURCES_PER_READ_MAX` | refuses, as `readSources` |

## Request lifecycle

0. **Routing** (`createServer`): `/api/health`, `/api/mcp`, the REST and canvas routes (`restHandler`: query → arguments, refusal → `CODES` status), then static files (`serveAsset`), else 404. Every response gets `SECURITY_HEADERS`.
1. **Envelope** (`handle`, MCP only): format check, tool lookup, refusal → 200 `{error, code}`.
2. **Target** (`resolveTarget`): `atlas`/`project`/`worktree` arguments, else the caller's session row.
3. **Store**: `readAll()` once per call → `fromFiles` → `{meta, elements, views, problems}`.
4. **Model**: `validateAtlas`. In the cross atlas, `project:id` refs are first loaded from each project's main checkout (`loadExternal`), one read per project.
5. **Resolver** (check, get_view): every anchor use the views reach is keyed by checkout + path + symbol; `resolveLocations` reads each checkout's sources in one batch, parses each file once, and returns per-location results; statuses are computed per use against its stored hash. A `changed` use then gets its change description: the stamped blobs are read back once per checkout (`describeChanges`). `check` and `get_view` also ask the store once whether the views' stamp commits are reachable (`commitStates`), when any view has one.
6. **Writes**: puts validate the whole atlas before and after, then write every document supplied in the call (and the view's source); delete removes the named files; a stamp writes the element files whose hashes or blob ids changed and every targeted view, after size-checking them all; its one `head(paths)` call supplies HEAD and the `dirty` flag. `atlas.json` is written first when the atlas has none.

## On-disk state

| State | Where | Owner |
|---|---|---|
| project atlas | `<checkout>/.atlas/` | the project (in-tree) or the main checkout (out-of-tree) |
| cross atlas | `$CONDUCTOR_PLUGIN_DATA_DIR/cross/` | this plugin |

| render PNGs | `$CONDUCTOR_PLUGIN_DATA_DIR/renders/<epoch-ms>-<4 hex>-<view>-<theme>.png` | this plugin; after each write only the newest `RENDERS_KEEP` names matching `RENDER_FILE_RE` are kept, other files are never touched |

No other state: the backend holds no cache between calls beyond the loaded grammars, the Mermaid parser worker and the pooled headless Chromium (launched on the first `render_view`, closed after `RENDER_IDLE_MS` idle or on server close).

## Rendering (`render_view`)

- **What renders:** a headless Chromium (`playwright-core`, in `dependencies`, loaded by dynamic import on the first render) opens this backend's own viewer page, `http://127.0.0.1:<own port>/?project=…[&worktree=…]|atlas=cross&view=<id>`, so the build and data are those of the checkout serving the call, whatever cc's `/plugins/code-atlas/` mount points at. The port is read per call (`createServer`'s `origin`).
- **cc's theme:** the page's two host URLs, `/pluginTheme.css` and `/pluginTheme/**`, are fulfilled from cc (`context.route`, `hostAssetUrl`), when cc answers the sheet with 200 (`fonts: "cc"`); responses are same-origin, so `VIEWER_CSP` and `CANVAS_CSP` allow them. Otherwise the page's own 404 stands, the viewer uses `cc-theme-fallback.css` and the system font (`fonts: "fallback"`). `pluginBridge.js` is left to 404: it does nothing in a top-level window.
- **Browser:** `launchChromium` tries playwright-core's managed `chromium-headless-shell` (the same revision code-browser uses, `~/.cache/ms-playwright`), then the first of `PATH_BROWSERS` on `searchPath` (`readConfig`'s `PATH`), else `RENDER_UNAVAILABLE`. One browser is pooled (`createBrowserPool`): launched on first use, closed after `RENDER_IDLE_MS`, on `disconnected` (the next call relaunches) and on server close. Renders run one at a time, and a run whose budget ran out frees the queue at once (the abandoned render closes its own context when it ends). Each render uses a fresh context (viewport, `colorScheme`, `reducedMotion: 'reduce'`, routes), closed in the render's own `finally`. Requests to cc for its theme wait at most `CC_FETCH_TIMEOUT_MS`; a slow or silent cc means `fonts: "fallback"`.
- **Per call:** `createRenderer` validates, reads the atlas once (`ops.renderSnapshot`: one `open`, projected into the `read_atlas` reply, the `get_view` reply and, for a canvas, its document), refuses `VIEW_UNKNOWN`, `RENDER_UNAVAILABLE` (unbuilt viewer), then `createCapture` routes every `DATA_ROUTES` request of its browser context through `snapshotResponder` (fulfilled from the read, or aborted and logged when the read does not hold it), so no page request reaches a fresh read; it waits for the stage's `data-atlas-render` to be `ready` or `error`, then `document.fonts.ready` in the page and in a canvas frame, then screenshots `.atlas-view-stage`. All of it shares one `RENDER_TIMEOUT_MS` budget (queue included; for a diagram, the first load and every resize-and-reload pass, up to `RESIZES_MAX`, too); running out is `RENDER_FAILED` with the phase it stopped in.
- **Diagrams (map, flow, sketch):** the URL carries `render=1` (render mode: `App` draws `Main` without `AppShell`, `LoadedView` draws only the stage, filling the window, and renderers get `RendererProps.chrome: false`, so no Legend, zoom controls or sketch notice). The first pass loads at `RENDER_VIEWPORTS[0]`. Once `ready`, capture reads the stage's `data-atlas-picture` (the picture's natural size), sets the page to `renderSize` of it (picture × scale + `RENDER_MARGIN` on each side, the largest scale ≤ 1 within `RENDER_MAX_EDGE` and `RENDER_MAX_TOKENS`; `RENDER_MARGIN` ≥ every renderer's fit padding, so the fit shows the picture whole at that scale or slightly above) and reloads, so the first fit happens at the final size, then waits for the marker again and re-reads the picture: a changed size (a font that fell back between loads) is resized for once more (`RESIZES_MAX` passes in all), and one still changing is `RENDER_FAILED` (`settle`). Capture then reads the stage's `data-atlas-zoom` as `scale`, the zoom actually drawn (above the planned one where a renderer's padding is under `RENDER_MARGIN`, or at the renderer's minimum zoom for a picture too large for it), and `data-atlas-cropped` as `overflow`. A picture too large for the smallest grid scale gets a smaller one by bisection, so the size always fits both caps at a positive planned scale. In render mode the stage is the window, so the image is that size. The reply carries `scale`, and `viewport: null`.
- **Canvas:** no `render=1` and no resize: a canvas reflows at the display's real view area inside the viewer, so it renders in the full page at the requested `viewport`. A canvas frame's `scrollHeight`/`scrollWidth` against its window is `overflow`.
- **Files:** `writeRender` (see On-disk state) writes `<name>.partial` and renames it, so a failed write never leaves a file matching `RENDER_FILE_RE`. `createServer` takes an optional `capture` (the test seam) in place of the real one.

## Format version and migrations

`atlas.json` carries `FORMAT_VERSION`. The code reads the current format only; any other version is `FORMAT_UNSUPPORTED` and refuses writes. A format change adds a one-shot, idempotent migration that upgrades `.atlas` and `cross/` in place before the version check, keyed on the version it finds.

Two read-time exceptions, for the same reason (stamps travel with branches, so no startup migration can reach them): the unmarked body hash, compared through the old-scheme hash ([anchors.md → Old-scheme hashes](anchors.md#old-scheme-hashes)), and a `verifiedAt` without `arrangement`, trusted ([anchors.md → Arrangement](anchors.md#arrangement)).

## Tests

`npm test` runs `node --test "tests/*.test.js"`, then the viewer's vitest suite (`frontend/src/**/*.test.ts(x)`, happy-dom); `npm run test:web` runs only the latter. `npm run typecheck` runs `tsc` with `checkJs` over `server.js` and `src/`, then over `frontend/`.

- **Fake cc** (`tests/_fakeCc.js`, from the code-editor plugin): serves `GET /api/projects`, `/api/projects/:name/worktrees`, `/api/instances` and form-A `POST /api/exec`, running argv for real in temp checkouts. A project with `system` other than `local` is emulated as remote: the path `GET /api/projects` reports does not exist locally, its environment is replaced, and stdin is staged through a file. Exec still runs in the real local directory, and `ops.sh` echoes it as the root, so the fake cannot catch a backend reading that root with `node:fs`: **`tests/no-local-fs.test.js` is the real guard** against local file access.
- **Render** (`tests/render.test.js`): `render_view` through the app with an injected fake `capture` and no browser: the contract, refusals before capture, passthrough of capture refusals. `tests/render-units.test.js`: browser lookup order, the pool (fake timers, serialisation, relaunch, idle close), `writeRender` pruning, `hostAssetUrl`, `renderSize` (within both caps at a positive scale for any picture, extremes below the 0.005 grid included; never upscaling; maximal), and `createCapture` over a fake page: resize and reload before the screenshot only when the stage publishes a picture; the picture re-read after each reload, a changed size resized for once more and one still changing `RENDER_FAILED`, bounded by `RESIZES_MAX`; `scale` is the page's `data-atlas-zoom` (the drawn zoom, not the planned one) and `overflow` its `data-atlas-cropped`. `tests/render-real.test.js`: a real Chromium and the built viewer, gated by `RUN_REAL_RENDER=1` (skipped otherwise): every tier ready, no chrome in render mode and chrome without it, a generated map drawn within the budget at a legible scale, a small one at 100%, the split warning for a map too large, a flow's drawn labels and headers inside its reported picture, the reported `scale` equal to the zoom measured in the page (a map, a flow, and a flow clamped at the viewer's minimum zoom with `overflow` true). A fake capture that plays the page pins one `read-atlas` per render and that the snapshot's answers equal the live routes' (`tests/render.test.js`); `snapshotResponder`'s matching and `createCapture`'s fulfil-or-abort routes are in `tests/render-units.test.js`; the real-Chromium run counts the backend's reads per tier (the shown atlas once, no other project, no project list). Render mode and snapshot mode in the viewer: `route.test.ts`, `ViewPage.render.test.tsx`, `FlowView.test.tsx`, `SketchView.test.tsx`.
- **Fixtures** (`tests/_fixtures.js`): temp git repos with JS/TS/TSX/Python sources (`makeRepo`, `addWorktree`), and `startApp`, which builds the app with an explicit `ccUrl`, `dataDir`, a fixed clock, and optionally `capture` and `pluginTheme` (the fake cc then serves a stub `/pluginTheme.css` and font).
- **No test** spawns `server.js`, reads `PROJECTS_ROOT`, or uses the real data dir; `tests/config.test.js` pins `process.env` to `src/config.js`.
- **Sketch edges** (`tests/sketch-edges.test.js`): `matchEdge` over canned edge lists, no Mermaid.
- **Sketch parser** (`tests/sketch-parse.test.js`): the real worker, which also pins Mermaid's edge list (ids, labels, `[*]` nodes, the state counter reset), plus fake workers (`tests/_sketchWorkerHang.js`, `tests/_sketchWorkerCrash.js`) for the budget and crash paths.
- **Store contract** (`tests/store.test.js`): one suite over execStore (local and emulated-remote) and fsStore, including `head(paths)`, `commitStates`, `readBlobs` and a transition file's write, read and remove.
- **Ops transport:** `tests/ops-script.test.js` runs the helper through `opsInvocation` (the same argv + stdin as `runOp`); `tests/ops-transport.test.js` pins that the script rides stdin, whatever its size, and a short stream exits 70. `tests/ops-script.test.js` also runs `read-atlas` with a `PATH` of call-logging shims (`tests/_shim.js`): the per-tool process counts for a small and a large atlas are equal, the reply equals a frame oracle written in the test (links, special files, odd bytes), and a failing batch step falls back to the same bytes; transition files are framed after the views on both paths, with equal counts for 1 and 20 transitions. The same file runs `read-files` and `read-blobs` under the shims (equal counts for 5 and 50 paths or blobs), checks `read-files` against a layout oracle (every verdict, link, special file and odd byte, under dash and bash), the newline-path fallback, the `read-blobs` layout, a size change between the two sizings (same total) falling back, a blob vanishing between the check and the read answering `M`, and that `parseFileFrames` refuses a byte run or a header count that disagrees with the arguments.
- **Ignore probe:** `tests/ops-script.test.js` pins the `I` frame against real temp repos: every real exclusion form reads ignored before and after `.atlas` exists, and blank CRLF lines in a `.gitignore` never do.
- **Change description** (`tests/change.test.js`): `lineDiff` and `describeChanges` over in-memory sources, the stamped bytes served by blob id. `tests/ops-script.test.js` runs `head`, `commits` and `read-blobs` against real temp repos, and with a `PATH` that has no git.
- **Convention text** (`tests/convention.test.js`): pins that the skill carries no stamp-stripping helper, and pins the convention fragment, the skill and the scaffold to the manifest tools; the skill's plugin root (tracked, named for the manifest id, frontmatter) and that the fragment carries no skill marker; the status lists, the `atlas.shared` field the shared-write rule keys on, the worktree-hooks sample labels, the scaffold's hook wrapper run under `bash`, and every `cc.code_atlas.<tool>` the skill calls; `tests/mcp.test.js` pins the read-then-put round trip against the real app (every tier, including a sketch whose node ids are stamp-field names); `tests/manifest.test.js` pins the description vocabularies and toolkit CSS classes of `put_elements` and `put_view`, that no description names a repo path, the `conventions` entry to cc's rules and the mode, `ignored`, `shared` and `link` fields of every output schema, `verifiedAt.worktree` and `verifiedAt.arrangement`, `ViewStatus.rearranged` and the required `stamped.notice`.
- **Transition tools** (`tests/mcp-transition.test.js`, through `startApp` and the MCP envelope): transition-mode writes leave the base byte-identical; `planned` only inside a transition and only for an anchor new to it, a misspelt one keeping its did-you-mean; conformance moving from pending to resolved as the code lands and reading `diverged` for an ambiguous anchor; the conflict rule end to end; every `apply_transition` refusal writing nothing, and an apply equal to the same direct puts; discard; the `@main`, `LINK_MISSING` and stamp-with-transition refusals; a corrupt transition file. `check {draft}` making no write exec; `import_transition` replaying in order, writing one file, replacing an existing id, and writing nothing on any refusal. `tests/rest.test.js` pins the REST transition replies equal to the tools'.
- **Cross transitions** (`tests/mcp-transition-cross.test.js`, a project with a worktree and a cross atlas): a ref to an element only a linked transition adds validates with the link alone; its anchors read `planned`, then resolve in the linked worktree once built there; an unknown linked worktree falls back to main with a notice; apply is refused until the project transition is applied and merged, then lands.
- **View diff** (`tests/view-diff.test.js`): identity diffs mark nothing; a map's added, removed and changed nodes and edges, removed nodes kept in their before group; a flow's LCS merge with removed steps in place, fragments remapped over them, `afterIndex`, participants.
- **Transition blocks** (`tests/transition-block.test.js`): which fences are blocks, and every shape `parseBlocks` refuses, with the ids found.
- **Viewer, transition mode** (vitest): `lib/route.test.ts` (`transition` and `side` parse, order, guards, round-trip; `atlasRoute`), `lib/activate.test.ts` (drills keep the mode within the atlas, drop it across), `state/atlasStore.test.ts` (transition caches keyed apart; a shared sibling's transition entries dropped), `renderers/map/MapView.transition.test.tsx` and `renderers/flow/FlowView.transition.test.tsx` (`data-change` on exactly the diffed nodes, participants and steps, ghosts drawn, step anchors through `afterIndex`, no marks before; React Flow draws no edges under happy-dom, so map edge marks are pinned on `sideOf`'s mapping and drawn edges in the harness), `pages/ViewPage.transition.test.tsx` (the Picture toggle, the added and removed empty states, the bar's counts from the check, Exit, the Conformance and Transitions tabs). `tests/style-guard.test.js` pins a token and a rule per `CHANGE_KINDS`.
- **Transition model** (`tests/transition-model.test.js`): `itemHash` ignores exactly the stamp fields; `composeAfter` adds, replaces and deletes with stamps carried over, remaps problems of written files into the transition file and applies the per-kind caps to them; the conflict rule (a base change *and* a base unequal to the target); `putEntry` dropping an entry equal to the base; `deleteEntry`; `validateTransition`; canonical `serialize.transition`.
- **Text views** (`tests/text.test.js`): `src/mcp/text.js` over hand-built replies, no app: compact and verbose `check`, put blocks, headers, the scaffold line.
- **Output schemas** (`tests/mcp.test.js`): every json reply is validated against its manifest `outputSchema` with `tests/_jsonSchemaSubset.js`, a port of cc's validator.
- **REST** (`tests/rest.test.js`): every REST reply deep-equals the MCP tool's for the same target; `api/check` refuses `stamp` and leaves the atlas byte-identical; `api/atlases` makes no exec call.
- **Guards by inspection:** `tests/style-guard.test.js` (the fallback tokens are complete, every kind and status has its token and rule, no literal colour in `frontend/src`; with `CC_CHECKOUT` set to a code-conductor checkout, the fallback equals cc's `web/src/themeTokens.css`), `tests/frontend-guard.test.js` (head order, relative URLs, the Mermaid SVG as the only injected markup, no hash writes, an unsandboxed canvas frame).

## Visual harness (`harness/playwright/`)

Drives the built viewer in headless Chromium through code-playwright's helpers, against a seeded fixture world.

| File | Role |
|---|---|
| `resolve.mjs` | finds code-playwright under `$CC_PROJECTS_ROOT/.plugins/` |
| `seed.mjs` | `seedWorld(dir)`: temp git repos (`shop` with a worktree, `samples` (out-of-tree: git ignores its real `.atlas`, its `wip` worktree links to it and stamps one view, `STAMPED_FROM_WIP`), `billing` without an atlas, `drift` (a large class with one edited line, a stamp whose commit is amended away, a stamp over an untracked file), `ledger` whose machine is down, `conductor` from `fixtures/conductor.mjs`, `deep` from `fixtures/trail.mjs`) behind the fake cc, atlases written through `createOps`, stamped, then drifted (one symbol edited, one deleted), plus a cross atlas |
| `fixtures/trail.mjs` | the `deep` project: seven chained map views (`level-1`…`level-7`, one title longer than a crumb's cap) and a `loop` element drilling back to `level-3`, stamped so its views read ok |
| `fixtures/conductor.mjs` | the `conductor` project: a 26-node, 36-edge `system-map` (nested groups, hubs, 8 technologies) and a 22-step `session-flow` with long self-step labels, stamped so its views read ok |
| `measure.mjs` | in-page layout measurements: map scale, node-name px, visible edge labels, label overlaps, edge crossings, edges through nodes, flow label clipping and overlap, horizontal overflow, flow fit |
| `serve.mjs` | the child `bootServer` spawns: seeds `$ATLAS_HARNESS_DIR`, starts `server.js` on `$PORT` |
| `host.mjs` | a stand-in cc page for embedded scenarios: cc's real `pluginBridge.js`, a `/pluginTheme.css` composed from cc's tokens and Geist fonts, a proxy to the backend under `/plugins/code-atlas/`; records the bridge's `openLink` and `route` messages; with `dock=<px>` in its URL it frames the plugin in cc's split layout (column bar, bordered section, frame filling the host; `hidden=1` starts the frame hidden), `setDock(page, 'split'\|'full'\|'rail'\|'hidden', width, railWidth)` puts that page in each of cc's column states, and `dockConstants()` reads the widths from cc's `dockLayout.ts` and `index.css` |
| `scenarios/render.mjs` | standalone; POSTs `render_view` to the harness backend in the run's theme: the `samples` sketches and the `conductor` map and flow once each (no viewport), asserting `state: ready`, sides ≤ `RENDER_MAX_EDGE`, `visualTokens` ≤ `RENDER_MAX_TOKENS` and a reported `scale`, copied to `out/render-<view>-<theme>.png`; the `shop` canvas at 1920×1080 and 3440×1440, asserting `state: ready`, copied to `out/render-<view>-<viewport>-<theme>.png` |
| `run.mjs` | runs each `scenarios/*.mjs` (or those named) in light and in dark |
| `scenarios/` | `edge-labels` (embedded, so in cc's Geist: `conductor` at 2560×1440 and 3440×1440, fit and mid zoom: fit at least `EDGE_LABEL_MIN_ZOOM` with every label shown, every label whole on at most `LABEL_MAX_LINES` lines, the `CC_LONG_LABEL` label on two lines unclamped, no overlaps), `widescreen` (standalone, `conductor` at 1920×1080, 2560×1440 and 3440×1440: map fit and mid zoom, focus on the hub, the flow; prints how much of the stage the picture fills), `readability` (standalone, on `conductor`: fit and mid-zoom edge labels, crossings no worse than the recorded baseline, every node's focus view legible (`FOCUS_MIN_PX`) with all its labels shown, flow labels whole, the map rendered while `api/atlases` is held, the shop map's fit; prints a `metrics` line per step), `golden` (the whole page, embedded), `drift-detail` (standalone: a changed anchor's size line and diff in the Inspector and the Drift tab, `+ uncommitted`, `(not on this branch)`, `in worktree` and `Rearranged since verified` in the view header, and the legend's `unverified` meaning), `deeplink` (menu keys, deep links, cross drill and its trail crumbs, cc `navigate`, phone width), `trail` (standalone, `deep` at 1920×1080 and 2560×1440: seven drills, the collapsed breadcrumb and its `…` menu, no overflow, only the long title ellipsized, a crumb click cutting the trail, the loop cutting back to an ancestor, a reload and a copied link restoring it), `docked` (embedded, 1920×1080: the map, the flow and the atlas tree at cc's default and minimum dock widths, the focus gate, then hide→show round trips: booted hidden, zoomed, focused, flow, full view → rail → split; a flow booted hidden has a never-hidden open's fit and label widths; checks named in its `KNOWN` object print as known failures, and a `KNOWN` check that passes fails the run), `sketch-ids` (standalone: every mapped node and edge of each sample sketch binds exactly once, edges between their own nodes and with their own labels) and `sketch-edges` (standalone, `shop` at 1920×1080 and 2560×1440: the state diagram's and the flowchart's linked edges, badges visible and clear of every node, a click and Enter opening the code; prints a `metrics` line per step), `fragments` (standalone, `shop` at 1920×1080 and 2560×1440: the sequence and swimlane flows with a loop, an alt with else and an opt; each box encloses exactly its steps, nested boxes sit inside their outer box, tabs and guards overlap nothing, and the flow's label invariants still hold), `sizes` (standalone, so in the wider fallback font: no horizontal overflow at 320, 375 and 768 on the overview, map and canvas routes, no overlapping canvas cards at 375, the whole map inside the stage at 1280×300, the legend inside the window, the zoom controls clear of the Inspector, the tabs inside their list) |

- **Run:** `npm run prepare`, then `CC_PROJECTS_ROOT=<projects root> npm run harness [scenario…]`. Embedded scenarios also need a code-conductor checkout with its `node_modules` (`CC_CHECKOUT`, else `$CC_PROJECTS_ROOT/code-conductor`).
- A scenario fails on a CSP violation, a page or console error, a request to another origin, or a response ≥ 400 it does not expect (the downed `ledger`'s 502s are expected; standalone, so are the two host URLs' 404s).
- Screenshots: `harness/playwright/out/<scenario>-<NN>-<step>-<light|dark>.png` (ignored by git; `run.mjs` empties `out/` on every run). Before/after comparisons are copied to `harness/playwright/compare/` (ignored).
