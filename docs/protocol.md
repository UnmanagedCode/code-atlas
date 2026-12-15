# Protocol: interface contracts

The MCP tools, the target-side helper, the viewer's REST surface, and deep links. Model: [schema.md](schema.md). Statuses: [anchors.md](anchors.md#statuses).

## MCP tools

- Namespaced `code-atlas__<name>` by cc. Declared in `conductor.plugin.json`; served by `createTools` (`src/mcp/tools.js`) over the one implementation in `src/ops.js`.
- Envelope: cc POSTs `{tool, arguments, caller: {sessionId, project}, format}` to `/api/mcp` (`handle`, `src/mcp/handle.js`).
- Every tool is typed (has an `outputSchema`). Replies: `{structured}` for `format: "json"`, `{text}` for `"text"`. Never truncated in json.
- Refusals: HTTP 200 `{error, code, details?}`. Transport faults: 400 (malformed envelope, unknown format, invalid JSON body), 413 (body over `MCP_BODY_MAX_BYTES`).
- No authorisation: see [security.md](security.md).
- Descriptions are self-contained, since a worker cannot read this repo. `put_elements`' `elements` and `put_view`'s `view` and `source` property descriptions carry the document shapes, the vocabulary lists (pinned to `KINDS`, `GROUP_KINDS`, `STEP_KINDS`, `FLOW_STYLES`, `TIERS`, `VIEW_TYPES`) and the canvas classes (pinned to the toolkit CSS). No description names a repo path (`tests/manifest.test.js`).

### Common inputs (every tool, all optional)

| Argument | Rule |
|---|---|
| `atlas` | one of `ATLAS_SCOPES`: `project` (default) or `cross` |
| `project` | `PROJECT_RE`, ≤ `PROJECT_NAME_MAX` |
| `worktree` | non-empty string, or `"@main"` (the main checkout, even from a worktree session): `read_atlas`, `get_view` and `check` only; the write tools refuse it `INVALID_ARGUMENT` |

Resolution: [storage.md → Target resolution](storage.md#target-resolution--resolvetarget-srctargetjs). Every reply carries `atlas: {scope, project, worktree, root, mode, ignored, shared, link}`; `root` is the checkout's absolute path on its System (or the cross directory). `mode` is one of `MODES` and says how the project keeps its atlas (`atlasMode`, `src/ops.js`): `out-of-tree` for the main checkout's ignored real `.atlas` and for a worktree's link to it. `ignored` is whether git ignores `.atlas` in that checkout (`ops.sh` runs `git check-ignore -q` there; false for the cross atlas and a link). `shared` is derived from `mode` (`isShared`): the cross atlas, or `out-of-tree`; a shared write reaches other checkouts at once and never enters a diff. `link` is `{main, command}` in a worktree that lacks its `.atlas` link (`absent`, `ignored`), else null ([storage.md → Project atlas](storage.md#project-atlas--checkoutatlas)).

### Tools

| Tool | Inputs | Output (`structured`) |
|---|---|---|
| `read_atlas` | `transition?`, common | `{atlas, elements: Element[], views: [{id, title, tier, type?, verifiedAt?}], problems, transitions: TransitionSummary[], transition?: TransitionDetail}`. One store read (one exec for a project atlas, none for the cross atlas); no anchor resolution; `project:id` refs are not checked |
| `get_view` | `view`, `transition?`, common | `{atlas, view: object\|null, source: string\|null, elements: Element[], status: ViewStatus, transition?: ViewTransition}` |
| `put_elements` | `elements: object[]`, `transition?`, common | `{atlas, created: id[], updated: id[], anchors: AnchorStatus[], transition?: id}`. Whole documents; validate all, then write. `anchors` is every anchor of every written element, in input order, resolved against the code before anything is written |
| `put_view` | `view: object`, `source?: string`, `transition?`, common | `{atlas, view: id, created: boolean, anchors: AnchorStatus[], transition?: id}`. `source` required for sketch and canvas, refused for schema; a tier change removes the old source file. `anchors` is the view's own anchors only (flow steps, sketch nodes and edges, canvas attributes), resolved as in `put_elements`; its elements' anchors were reported when they were put |
| `delete` | `elements?: id[]`, `views?: id[]`, `transition?`, common | `{atlas, deleted: {elements, views}, transition?: id}` |
| `check` | `views?: id[]` (default all), `stamp?: boolean`, `verbose?: boolean` (text replies only; a non-boolean is `INVALID_ARGUMENT`), `transition?` (not with `stamp`: `INVALID_ARGUMENT`), `draft?: string` and `id?` (a block not imported yet, [The block](#the-block); not with `transition` or `stamp`, and `id` only with `draft`: `INVALID_ARGUMENT`), common | `{atlas, valid, problems, views: ViewStatus[], stamped: null \| {views, anchors, commit, at, notice: string \| null}, transition?: Conformance}` |
| `draft_class_view` | `view`, `title?`, `paths?: string[]`, `element?`, `types?: string[]` (at least one of `paths`, `element`), common | `{atlas, view: object, files: [{path, language, approximate, skipped}], notes: string[]}`. Read-only: drafts a class view document from code facts; put it with `put_view` ([class-views.md → The draft tool](class-views.md#the-draft-tool)) |
| `render_view` | `view` (a view id), `transition?`, `side?: "before" \| "after"` (`RENDER_SIDES`; default `after`; only with `transition`, else `INVALID_ARGUMENT`), `theme?: "light" \| "dark"` (default `light`), `viewport?: "1920x1080" \| "2560x1440" \| "3440x1440"` (default `1920x1080`; `RENDER_THEMES`, `RENDER_VIEWPORTS` in `src/render/renderView.js`; applies to a canvas only, validated for every tier), common (`worktree: "@main"` allowed: a read tool) | `{atlas, view, tier, path, width, height, bytes, theme, viewport: {width, height} \| null, state: "ready" \| "error", fonts: "cc" \| "fallback", overflow: boolean \| null, scale: number \| null}`. `path` is the absolute path of a PNG of the view's stage alone (no header, sidebar, title, legend or zoom controls) under `$CONDUCTOR_PLUGIN_DATA_DIR/renders/`, on the host running the backend; the agent opens it with Read (cc has no image channel). `state: error`: the viewer could not draw the view and the image shows its error. `fonts: fallback`: cc did not answer its theme sheet, so text uses the system font. `overflow`: the image shows only part of the view: a canvas larger than its frame (its top-left part), or a map, flow or sketch too large for the viewer to draw whole even at its minimum zoom (`MIN_ZOOM` in `MapView.tsx`, `MIN` in `ZoomStage.tsx`); null for a view drawn without either (its error, an empty map). `viewport` is the page size a canvas was drawn at; null for a map, flow or sketch, which is drawn whole, sized to its picture (`renderSize`, `src/render/budget.js`) at the largest zoom ≤ 1 within `RENDER_MAX_EDGE` and `RENDER_MAX_TOKENS` (`src/limits.js`). `scale` is the zoom the viewer drew the picture at, as its stage reports it (`data-atlas-zoom`): at least the planned one, and the minimum zoom for a picture too large for it (then `overflow` is true); below `RENDER_MIN_SCALE` its labels are too small to judge. `scale` is null for a canvas and for a view drawn without a picture (its error, a map with no nodes). The render reads the atlas once (`ops.renderSnapshot`), and the page's data requests (`DATA_ROUTES` in `src/http/rest.js`) are answered from that read by the browser context's routes; a request the read does not hold is aborted and logged (in transition mode the read holds only that transition's requests, of that side for the canvas). With `transition`, the page is the viewer's transition mode on that side (`transition`, and `side=before` when asked, in the URL), so the after side shows the change marks; a side the view does not exist on (an added view's before, a removed view's after) is `VIEW_UNKNOWN`; a store failure while that read computes the view (`STORE_FAILED`, `TIMEOUT`) refuses the call instead of returning a `state: error` image; refusals as for `get_view`, plus `RENDER_UNAVAILABLE` and `RENDER_FAILED` |

| `put_transition` | `id`, `title`, `description?`, `links?` (`atlas: "cross"` only), common | `{atlas, transition: id, created: boolean}`. Creates the transition, or replaces its `title` and `description` as given (an omitted `description` is removed) and keeps its entries; `links` are kept when omitted, replaced when given, and removed by `links: {}` |
| `import_transition` | `text` (a plan or a bare block, at most `MCP_BODY_MAX_BYTES`), `id?` (the block to import when `text` holds several), common | `{atlas, transition: id, created: boolean, changes: {elements, views}, anchors: AnchorStatus[]}`. Replays the block's calls in memory ([The block](#the-block)), validates the result whole, then writes the one transition file. An existing transition with the block's id is **replaced** (`created: false`). `anchors`: every anchor of its put entries, resolved in its after picture |
| `apply_transition` | `transition`, common | `{atlas, transition: id, applied: {elements, views}}` (each `{added, changed, removed}`). Writes the after picture into the base, then removes the transition file |
| `discard_transition` | `transition`, common | `{atlas, discarded: id}`. Removes the transition file; the base is untouched |

**Write rules:**

- The puts ignore stamp fields in their input: `hash` and `blob` on an anchor (`unstampElement`, `unstampView` in `src/model/stamps.js`), and a view's `verifiedAt`, `anchorHashes` and `anchorBlobs`; a document read back can be put as it is. Stored ones carry over (`carryElementStamps`, `carryViewStamps`, the one implementation a transition's after picture and `apply_transition` use too): an anchor keeps its hash and blob id while its `(project, path, symbol)` is unchanged; a view keeps a valid `verifiedAt` (one `cleanVerifiedAt` accepts); a put that changes its arrangement leaves it `rearranged` ([anchors.md → Arrangement](anchors.md#arrangement)).
- `put_view` always refuses `SKETCH_EDGE_ABSENT`, `SKETCH_EDGE_AMBIGUOUS`, `SKETCH_EDGE_UNSUPPORTED` and a duplicate edge's `REF_DUPLICATE` as `ATLAS_INVALID` (details: `problems`), even when the stored view already has them: the same put writes the source and the mapping. They need the parse, so `validateAtlas` never holds them.
- `put_view` refuses `SKETCH_PARSE_ERROR` when a sketch's source does not parse with Mermaid, before any read and even if the stored source is already broken; nothing is written.
- Puts refuse `ATLAS_INVALID` (details: `problems`) only for **new** error problems: the atlas is validated before and after the change and compared by `(code, file, path)` (`problemKey`). A pre-existing problem elsewhere does not block work; a put may fix one.
- Every write is refused `ATLAS_INVALID` while `atlas.json` is `FORMAT_UNSUPPORTED`.
- `delete` refuses `REFERENCED` (details: `references: [{from: "view:<id>"|"element:<id>", file, ref}]`) while a view or element outside the call still refers to an item: a view showing a deleted element, an element drilling into a deleted view. Unknown ids: `ELEMENT_UNKNOWN`, `VIEW_UNKNOWN`.
- `check {stamp: true}`: [anchors.md → Stamp](anchors.md#stamp--check-stamp-true).

### Transitions

A transition is a named change set stored beside the base picture (`transitions/<id>.json`, [storage.md → Transitions](storage.md#transitions); document: [schema.md → Transition document](schema.md#transition-document--transitionsidjson)). `transition` (an id, `ID_RE`) puts a tool in **transition mode**:

- **Reads** (`read_atlas`, `get_view`, `check`) answer the **after picture**: the current base with the transition's entries composed over it (`composeAfter`, `src/model/transition.js`). Problems of a put entry point into the transition file (`$.elements.<id>.put…`, `$.views.<id>.put…`, `$.views.<id>.source`). `worktree: "@main"` is allowed.
- **Writes** (`put_elements`, `put_view`, `delete`) write an entry into the transition file and never touch the base. A put equal to the base item drops its entry; deleting an item the transition adds drops the add. The base problems are compared with the after picture's as for a direct write (new errors only). `put_view`'s sketch-edge refusals apply as for a direct put. `delete` refuses `REFERENCED` against the after picture. A transition file over `TRANSITION_BYTES_MAX` is refused `ATLAS_INVALID` (`TOO_LARGE`).
- **Anchors** in the after picture read `planned` where the code does not exist yet ([anchors.md → Planned anchors](anchors.md#planned-anchors)). The base picture never reads `planned`.
- An entry records the base item's fingerprint (`itemHash`, `v1:` + 16 hex; `null` for an add). An entry **conflicts** when the base item's current fingerprint differs from `entry.base` and from what the entry makes it (`conflictsOf`); a re-put of the entry, or a re-delete of an item it deletes, records the current fingerprint and clears it. A re-stamp of the base is not a conflict (stamps are outside the fingerprint).
- **`apply_transition`** refuses, in order: the transition's own errors (`ATLAS_INVALID`), a conflict (`TRANSITION_CONFLICT`), an anchor whose verdict is not `resolved` (`TRANSITION_UNBUILT`), new errors against the base (`ATLAS_INVALID`). Nothing is written on a refusal. It then writes sources before view JSON, removes deleted items, and removes the transition file last, so a failed apply can be run again. Stamps carry over from the base item (`carryElementStamps`, `carryViewStamps`); stamp the touched views afterwards.
- **Write-mode refusals** (the puts, `delete`, `put_transition`, `import_transition`, `apply_transition`, `discard_transition`): `worktree: "@main"` is `INVALID_ARGUMENT`, then `LINK_MISSING`, then `TRANSITION_UNKNOWN` for the tools that name an existing transition (the puts and `delete` with `transition`, `apply_transition`, `discard_transition`; `put_transition` and `import_transition` create one). A transition write to a file that does not parse is `ATLAS_INVALID`, except `import_transition`, which replaces the file.
- **Cross transitions** carry `links` (`put_transition`, cross only): reads resolve the linked projects' refs and anchors in their linked worktrees with their transitions overlaid, and `Conformance.notices` names each fallback to a main checkout; `apply_transition` ignores links ([storage.md → Cross transitions](storage.md#cross-transitions)).
- At most `TRANSITIONS_MAX` transitions per atlas: creating one more is `ATLAS_INVALID` with a `COUNT_EXCEEDED` problem (file `transitions`).
- **An absent atlas** (`atlas.mode: "absent"`, a main checkout or an in-tree worktree) takes a transition like any other: its base is empty, so every entry is `added`; the first transition write creates `.atlas/` with only its marker (`atlas.json`) and the transition file, and `apply_transition` fills the base. An unlinked out-of-tree worktree is still refused `LINK_MISSING`.

### The block

A planner hands a transition over as a fenced block in its plan: info string `atlas-transition` (`BLOCK_INFO`, `src/model/transitionBlock.js`), JSON body:

```json
{"id": "payment-retry", "title": "Retry failed payments", "description": "…", "atlas": "cross",
 "links": {"shop": {"worktree": "payment-retry", "transition": "payment-retry"}},
 "calls": [
   {"tool": "put_elements", "elements": [ … ]},
   {"tool": "put_view", "view": { … }, "source": "…"},
   {"tool": "delete", "elements": ["…"], "views": ["…"]}]}
```

- `parseBlocks(text, id?)` finds the blocks: CommonMark fences of backticks or tildes, closed by a run of the same character at least as long; a text with no such fence that is a JSON object is one bare block.
- **Shape** (`TRANSITION_BLOCK_INVALID`, `details: {blocks}`: the ids of the blocks found, null for one whose id cannot be read): no block; several blocks without `id`; an `id` no block has; invalid JSON; a key outside `id`, `title`, `description`, `atlas`, `links`, `calls`; a missing `id` or `title`; `links` without `"atlas": "cross"`; a call whose `tool` is not in `BLOCK_TOOLS`, that names a target (`atlas`, `project`, `worktree`, `transition`), or that passes an argument its tool does not take; a block `atlas` (default `project`) other than the call's.
- **Replay** (`import_transition`, `check {draft}`): the calls run in order on an empty transition with the entry functions and argument checks the tools use, so a later put of an item replaces an earlier one and a `delete` of an item an earlier call added drops it. A call's refusal is that tool's code, its message prefixed `calls[<i>] (<tool>): `. New error problems are judged once, on the result, against the base (`ATLAS_INVALID`), as are the transition's own problems.
- `check {draft}` answers as `check {transition}` would for the imported block, and writes nothing.

### What the replies include

- `read_atlas`, `get_view` and `check` problems include `SKETCH_PARSE_ERROR` for each stored sketch source that does not parse and `SKETCH_EDGE_*` for each stored `edges` mapping that no longer matches its source; that view is `invalid` and `check.valid` is false. `put_elements` does not parse sketches.
- `read_atlas.elements`: every element document that parses. An element file that does not parse is absent here; its `PARSE_ERROR` (or `TOO_LARGE`) is in `problems`.
- `read_atlas.views`: every view file, parsed or not; `title` and `tier` are null when the file does not parse, is over its cap, or lacks them (`problems` holds the `PARSE_ERROR` or `TOO_LARGE`).
- `get_view.view`: the stored document, or **null when its file does not parse or is over its cap** (`status.problems` holds the `PARSE_ERROR` or `TOO_LARGE`; `status.status` is `invalid`).
- `get_view.elements`: the element documents the view shows **that could be read** (parseable, and for `project:id`, from a reachable project). A `project:id` element carries that ref as its `id` and its project on every anchor. `status.elements` lists **every** ref the view shows, including those absent from `elements`, with `missing` or `unreachable`.
- `verifiedAt` appears (and `ViewStatus.verifiedAt` is non-null) only when the stored value is exactly `{commit: string|null, at: <ISO 8601 date-time>, dirty?: true, worktree?: non-empty string, arrangement?: <ARRANGEMENT_RE>}` (`cleanVerifiedAt`, `src/model/schema.js`); any other stored value reads as absent and is a `FIELD_INVALID` problem.

### Text replies

`format: text` replies (`src/mcp/text.js`); the json replies are unaffected by everything here.

- **Header** (first line of every reply): `<project>[/<worktree>] atlas (mode: <mode>, shared: <bool>[, ignored: true])`, or `cross-project atlas (mode: <mode>, shared: <bool>)`. `ignored: true` is printed only when true.
- **Anchor line:** `<status> <ref>[:<line>[-<endLine>]] — <owner>[ (in <views>)][ — approximate (text match)][ — <reason>]`, the marker present only for an `approximate` anchor, `<owner>` being `element <id>`, `step <index> of <view>`, `node <id> of <view>`, `edge <index> of <view>`, `type <id> of <view>`, `member <index> of type <id> in <view>`, `relation <index> of <view>`, `message <index> of <view>`, `participant <id> of <view>` or `view <id>` (canvas) (`ownerLabel`, `src/model/refs.js`). **`editorLink` is JSON-only**: no text reply prints it.
- **Compact `check`** (default): `views (<n>): <histogram>`, one line per view that is not `ok` (worst first, with when it was verified, as `rearranged since verified` when `rearranged`; ` in worktree <name>` after the commit when `verifiedAt.worktree` is set, then ` + uncommitted` and `, not reachable from HEAD` follow when `verifiedAt.dirty` or `commitReachable: false`), `anchors (<n>): <histogram>`, then one line per anchor whose status is not in `QUIET_ANCHOR_STATUSES` (`src/mcp/text.js`; those are counted, not listed), then the problems.
  - A histogram lists `<status> <count>` in `VIEW_STATUSES` order; a status outside it follows, alphabetically, and is listed like any other that needs action.
  - An anchor use is counted and listed once (keyed by `ref` and owner); `(in …)` names the views reaching an element's anchor.
  - The `anchors` line appends `, approximate <n>` when `n` of the anchors are `approximate`.
  - A line `elements: <status> <ref> (in <views>), …` lists elements that are neither `ok` nor `unverified` and own no listed anchor (an element that does not exist, or one in an unreachable project).
  - An `unverified` view's line ends with the `check` call that stamps it (`VIEW_NEXT_STEP`).
- **`verbose: true`:** every view as a block with every anchor, one line each.
- **`get_view`** always shows that full table; **put replies** list every anchor written, worst first, after `anchors (<n>): <histogram>` (`anchors: none` for none).
- **`read_atlas`** adds a line naming the convention scaffold (`SCAFFOLD_FILE`) when a project atlas is `absent` and `atlas.link` is null (a main checkout not yet set up included); a worktree with `link` gets the hint instead.
- **Link hint:** when `atlas.link` is set, `read_atlas` and `check` print a line after the header: no atlas link, run the project's `post-worktree-create.sh`, then (`linkRemedy`, `src/linkRemedy.js`) the `command` that links `.atlas` by hand, or, when the main checkout has no `.atlas` directory yet, that checkout's path and the scaffold; nothing more when `main` is null.
- **`render_view`:** the header, then `rendered <view> (<tier>, <theme>, <third>): <path> (<w>×<h>, <n> bytes). Open it with Read to see it.`, where `<third>` is the canvas's `<w>x<h>` viewport, else `scale <s>` (three significant digits, truncated, so a scale below `RENDER_MIN_SCALE` never reads as it), else nothing (its comma dropped); then a line each when `state` is `error` (`state: error — …`), `fonts` is `fallback` (`fonts: fallback — …`), `overflow` is true (`overflow: …`, naming the canvas's frame or, for a diagram, the viewer's minimum zoom) and `scale` is below `RENDER_MIN_SCALE` (`scale: <s> — too large to draw legibly: … Split the view into drill views.`).
- **Transitions:** the header adds `, transition <id>` when the reply is about one. `read_atlas` lists `transitions (<n>):`, one line each: `<id> — <title> (elements +a ~c −r, views +a ~c −r[, conflicts <n>][, invalid])`, or `does not parse`. A transition `check` appends `conformance: resolved <n>, pending <n>, diverged <n>[, unknown <n>]`, then one line per anchor that is not `resolved` (`<verdict> <status> <ref> — <owner>[ — approximate (text match)][ — <reason>]`), one per conflict (`conflict <kind> <id> (<change>) — <reason>`), and `notice: …` per notice. `import_transition` prints `imported` or `replaced` with the change counts, then its anchors as a put does. `apply_transition` prints the applied counts and the next step.
- **Stamp notice:** a `check` that stamped prints `notice: <stamped.notice>` on the line after `stamped …` when the notice is set.

### Shapes

- **`ViewStatus`** = `{id, status, verifiedAt: {commit, at, dirty?, worktree?, arrangement?} | null, rearranged: boolean, commitReachable: boolean | null, elements: [{ref, status}], anchors: AnchorStatus[], items?: AnchorStatus[], problems}`. `items` is present only for a class or sequence view ([class-views.md](class-views.md), [sequence-views.md](sequence-views.md)). `status` is one of `VIEW_STATUSES`; `anchors` lists the shown elements' anchors, then the view's own; `problems` are those of the view's own files and of the files of the elements of this atlas it shows. `rearranged` is true when `verifiedAt.arrangement` is set and differs from the view's current arrangement ([anchors.md → Arrangement](anchors.md#arrangement)); such a view is at best `unverified`. `verifiedAt.dirty` is `true` when a stamped file had uncommitted changes at the stamp. `verifiedAt.worktree` names the worktree that took the stamp of a shared atlas; a main-checkout stamp and an in-tree atlas carry none. `commitReachable` is whether `verifiedAt.commit` is an ancestor of the checkout's HEAD (false after a rebase or squash orphaned it); null without a commit, without git, or in the cross atlas. It is for display and never compared.
- **`AnchorStatus`** (the item of `check` and `get_view` anchors and of the puts' `anchors`; `tests/manifest.test.js` pins them equal) = `{ref, owner: {element?, view?, step?, node?, edge?, type?, member?, relation?, message?, participant?}, status, line, endLine, editorLink, reason, change, approximate?, evidencePath?, label?}`. `evidencePath` is present only on a class item whose cited lines are in another file than `ref`'s (another path in the same checkout; `@project/path` when in another checkout); `label` only on a class relation item (`From — kind To`) and a sequence message item (`<from> → <to>: <call>`, each end the participant's `name`, else its id). Owners: `{view, message}` names a sequence message by index; `{view, participant}` a type participant (its type's anchor, read from the class view). `approximate` is present, and `true`, only when the anchor was read by the grammar-free text match ([anchors.md → Approximate results](anchors.md#approximate-results)); a parsed file's reply has no such key. `ref` is the anchor string form; `line`, `endLine`, `editorLink` are null unless resolved; `editorLink` is a cc file link ([anchors.md → File links](anchors.md#file-links)). `reason` is null when resolved, except for `changed`: the size line `+a −b of N lines, in <symbol>`, or `size unknown: <why>`. `change` is `{added, removed, lines, in: string[], diff, truncated}` for a `changed` anchor whose stamped file could be read back, else null ([anchors.md → What changed](anchors.md#what-changed)).
- **`TransitionSummary`** (`read_atlas.transitions`, every transition by id) = `{id, title, description, changes: {elements, views} | null, conflicts: number, valid: boolean}`; each of `elements`, `views` is `{added, changed, removed}`. `changes` is null and `valid` false when the file does not parse. `valid` is false when the after picture has error problems the base picture lacks.
- **`TransitionDetail`** (`read_atlas.transition`, transition mode only) = the summary plus `{links: object | null, entries: {elements: [{id, change}], views: [{id, change}]}, problems}`; `change` is one of `CHANGE_KINDS`; `problems` are those in the transition file.
- **`ViewTransition`** (`get_view.transition`) = `{id, change: CHANGE_KINDS | null, elements: {<ref>: change}, before: {view, source, elements, status} | null}`. `elements` maps each element the transition changes, and in a cross transition each `<project>:<id>` a linked transition changes, to its change. `before` is the base reply of every view the base has, whether the transition changes it or not; null for one it adds. For a view the transition removes, the reply is the base one with `change: "removed"` and `before: null`.
- **`Conformance`** (`check.transition`) = `{id, counts: {resolved, pending, diverged, unknown}, anchors: [{ref, owner, status, verdict, reason, approximate?}], items?: [same], conflicts: [{kind, id, change: "add" | "replace" | "delete", reason}], notices: string[]}`. `anchors` are the anchor uses in the transition's own put entries, plus, in a cross transition, the anchors of the elements a linked transition puts that the after picture's views show, resolved in the after picture; `items` is present only when a class or sequence view is among the transition's entries ([class-views.md](class-views.md#in-a-transition), [sequence-views.md](sequence-views.md#in-a-transition)); `counts` sum anchors and items. `verdict` (`verdictOf`, `src/transitionOps.js`): `planned` → `pending`, `missing`/`ambiguous`/`differs` → `diverged`, `unreachable` → `unknown`, any other → `resolved`.
- **Element and view documents** are `{type: object, additionalProperties: true}` in the `outputSchema`s; `src/model/validate.js` is the single source of their shape.
- Every status, scope and mode enum in every tool's `outputSchema` is pinned to `STATUS_ORDER`, `VIEW_STATUSES`, `ATLAS_SCOPES` or `MODES` by `tests/manifest.test.js`.

### Refusal codes

Owned by `CODES` (`src/refusals.js`).

| Code | When |
|---|---|
| `INVALID_ARGUMENT` | bad arguments; `project`/`worktree` with `atlas: "cross"`; `worktree: "@main"` on `put_elements`, `put_view` or `delete` (refused before any read) |
| `PROJECT_REQUIRED` | no project could be resolved (a conductor must name one) |
| `PROJECT_UNKNOWN`, `WORKTREE_UNKNOWN` | cc does not know the project or worktree; `WORKTREE_UNKNOWN` adds that `worktree: "@main"` names the main checkout |
| `SYSTEM_UNREACHABLE` | the project's System cannot be asked |
| `CONDUCTOR_UNAVAILABLE` | cc itself failed: no connection, a non-JSON reply, no `POST /api/exec` route, `CONDUCTOR_URL` unset, or no answer to `GET /api/projects` / `/api/instances` within `CC_FETCH_TIMEOUT_MS` |
| `STORE_UNCONFIGURED` | the cross atlas without an absolute `CONDUCTOR_PLUGIN_DATA_DIR` |
| `STORE_FAILED` | the store refused or failed: `.atlas` not a directory, a confinement refusal (including a symlinked `elements/`, `views/`, `transitions/` or destination file in either store), permission denied, a tool missing on the System |
| `SKETCH_PARSE_ERROR` | `put_view` of a sketch whose source Mermaid cannot parse (message: Mermaid's) |
| `ATLAS_INVALID` | a write would add error problems; a stamp would write a file over its cap (details: `TOO_LARGE` problems); the atlas format is unsupported |
| `ATLAS_TOO_LARGE` | a read over `ATLAS_MAX_BYTES` (an exec reply, or the summed file sizes of the cross atlas), or over cc's exec cap |
| `VIEW_UNKNOWN`, `ELEMENT_UNKNOWN` | no such id |
| `REFERENCED` | delete would leave a dangling reference |
| `STAMP_REFUSED` | stamp with an invalid view or a missing/ambiguous anchor; `details.causes` has one cause per view and status, and each anchor entry reads `<ref>: <status> — <reason> (<owner>)` |
| `TRANSITION_UNKNOWN` | no transition by that id (404 over REST) |
| `TRANSITION_CONFLICT` | `apply_transition` with an entry whose base item changed since it was written; `details.conflicts` as in `Conformance` |
| `TRANSITION_BLOCK_INVALID` | `import_transition` or `check {draft}` with a text holding no block that fits the call ([The block](#the-block)); `details.blocks` lists the ids found |
| `TRANSITION_UNBUILT` | `apply_transition` while an anchor or a class- or sequence-view item of the transition is not `resolved`; the message counts `<n> anchor(s)[ and <m> view item(s)]`; `details.anchors` and `details.items` as in `Conformance` |
| `LINK_MISSING` | a project-atlas write (`put_elements`, `put_view`, `delete`, `check` with `stamp: true`) from a worktree whose `atlas.link` is set (`absent`, `ignored`): the message names the remedy (run the project's `.code-conductor/post-worktree-create.sh` by hand, then the link command when there is one) and `details.link` is the reply's `atlas.link`. The main checkout is never refused |
| `RENDER_UNAVAILABLE` | `render_view` has no browser or no viewer: no Chromium (`details: {tried, install}`: the managed build, then `PATH_BROWSERS` on `PATH`; `install` is the command to run in the plugin checkout), a launch that failed (`details.log` has the error's tail), or an unbuilt viewer (`frontend/dist/index.html` missing: run `npm run prepare`) |
| `RENDER_FAILED` | a render did not finish within `RENDER_TIMEOUT_MS`, the browser failed mid-render, or a map's, flow's or sketch's picture kept changing size between loads (`settle`); `details.phase` is `queue`, `launch`, `load`, `settle` or `capture` |
| `TIMEOUT` | an exec did not finish within its deadline (`EXEC_TIMEOUT_MS`; `PRESENCE_TIMEOUT_MS` for `api/atlases`' probes): cc reported `EXEC_TIMEOUT`, or cc did not answer within the deadline plus the exec client's grace (`exec`, `src/cc/exec.js`) |
| `TOOL_UNKNOWN` | no such tool |
| `INTERNAL` | a bug; logged |

## ops.sh contract

The helper every project-tree operation runs on the target System (`src/store/ops.sh`, loaded by `src/store/opsScript.js`). Confinement follows the code-editor plugin's `ops.sh`.

- **Invocation:** cc `POST /api/exec` form A (`project`, `worktree?`) with `argv = ["sh", "-c", <BOOTSTRAP>, "code-atlas", <script line count>, <op>, <args…>]`, stdin = the script followed by the op's payload (`write` only), `env: {LC_ALL: "C"}`, cwd = the target checkout. One implementation: `opsInvocation` (`src/store/opsScript.js`).
- **Transport:** the script never travels in argv or env: Windows caps a command line (about 8k chars measured with Git for Windows' `sh`) and cc turns `env` into argv on provider Systems. The script size is bounded only by cc's exec body limit. Op arguments still ride argv.
- **Ops:**

| Op | Arguments | Output |
|---|---|---|
| `presence` | none | `M <in-tree\|out-of-tree\|absent>`: what `.atlas` is (`atlas_kind`), never resolved: a link (dangling included) is `out-of-tree`, anything else that exists (a directory, or a regular file) `in-tree`. Exit 0 once dispatched; the shared preamble can still exit 64, 67 or 69 first (`STORE_FAILED`) |
| `read-atlas` | `<max bytes>` | `R <root>`, `M <mode>`, `I <0\|1>` (`git check-ignore -q` of a path inside `.atlas` in the checkout (`atlas_ignored`, `src/store/ops.sh`), so file, directory-only and contents patterns count whether or not `.atlas` exists; 0 when `.atlas` has tracked files, as git applies no ignore rule to them; 0 when `M out-of-tree` or git is unavailable; sent for `absent` too), then, only when `.atlas` is absent and `I` is 1 in a linked worktree, `L <d> <w> <main>` (`<main>` the first path `git worktree list` prints, as `pwd -P`; `d` 1 when its `.atlas` is a real directory; `w` 1 on Windows Git Bash; none in the main checkout, outside git, or for a path with a newline), then per layout file: `F <size> <rel>\n<bytes>\n` \| `B <size> <rel>` (over max) \| `X <rel>` (resolves outside the atlas) |
| `read-files` | `<max bytes> <rel>…` | `R <root>`, then one header per argument in order: `F <size>` \| `M` (missing) \| `X` (outside the checkout, or in `.git`) \| `B <size>` (over max; its bytes are never read) \| `N` (not a regular file), then the bytes of every `F` concatenated in argument order, with no separator and nothing after them |
| `write` | `<rel>`; stdin after the script = the bytes | nothing. Creates `.atlas`, `elements/`, `views/`, `transitions/` as needed; temp file + `mv` |
| `delete` | `<rel>…` | nothing; missing files skipped |
| `head` | `<rel>…` | line 1: HEAD sha; then per argument, in order, `D` (uncommitted changes: staged, unstaged or untracked) \| `C`. Nothing at all outside git or without a HEAD. Paths are matched literally (`GIT_LITERAL_PATHSPECS`) |
| `commits` | `<sha>…` | per argument: `A` (ancestor of HEAD) \| `U` (exists, not an ancestor) \| `M` (not 40 or 64 lowercase hex, or no such commit) \| `N` (no git) |
| `read-blobs` | `<max bytes> <blob id>…` | `R <root>`, then one header per argument in order: `F <size>` \| `B <size>` (over max) \| `M` (not a full lowercase hex id, absent, or not a blob) \| `N` (no git), then per `F` in order git's `--batch='%(objectsize)'` record: `<size>\n<bytes>\n` (or `<id> missing` with no bytes for a blob gone since the check, read as `M`), with nothing after the last |

- `read-atlas` copies each file to a temp file before framing, so its size and bytes are one snapshot.
- **`read-files` / `read-blobs` process count:** constant in the path or blob count. `read-files` runs one `realpath -e`, sizes the candidates with one `wc -c`, reads those within max with one `cat` and re-sizes them and the result with one `wc -c`: each file's size and the sum must equal the first sizing, else the whole call falls back to the per-entry path (one `realpath`, `cat` and `wc` per file). A resolved path holding a newline falls back the same way. Per-argument verdicts are the same either way. `read-blobs` runs one `git cat-file --batch-check='%(objecttype) %(objectsize)'` and one `git cat-file --batch='%(objectsize)'`; outside a repository every id is `M`. A blob the check found but that is gone at the read comes back as git's `<id> missing` line in place of its record, which `parseFileFrames` turns into `M` for that entry; a `git` that fails after the headers exits 64 (`STORE_FAILED`).
- **Version coupling:** `ops.sh` and its parsers (`src/store/opsScript.js`) ship in one backend and run as one version, so a frame change needs no compatibility path.
- **`read-atlas` process count:** constant on the regular path. Regular layout files (neither the file nor its `elements/`/`views/`/`transitions/` directory is a link) are framed in layout order (`atlas.json`, elements, views, transitions) and copied with one `mkdir`, at most four `cp` (one per non-empty group: top level, elements, views, transitions), sized with one `wc -c` and emitted with one `cat`. Links and non-regular entries go through the per-entry path (`emit_atlas_file`) at their own position. A failed batch step (`cp`, `wc`, `mkdir`, an unreadable or unparsable size list, `cat` failing to start) falls back to the per-entry path for the whole read; a `cat` that fails after starting exits 64 (`STORE_FAILED`), as its output may be partial. The bytes are identical either way.
- **Tools on the target:** POSIX `sh` (dash, or bash as `sh` in Git for Windows) and its builtins; `realpath -e` (GNU coreutils only: macOS's `realpath` has no `-e`); `cat`, `wc -c`, `cp -- src… dir/`, `mkdir` with several operands, `mktemp`, `rm`, `chmod`, `mv`, `head`, `uname`; `git` optionally (`cat-file --batch-check` and `--batch=<format>` for `read-blobs`). POSIX flags only: no `cp --parents`, `stat`, `find -printf` or `xargs`.
- **Exit codes** map through `EXIT_REFUSALS` (`src/store/opsScript.js`); 64 is a usage error; 70 is the script arriving short (the bootstrap), reported as `STORE_FAILED` with the stderr line.
- **Confinement:**
  - the checkout root is `pwd -P`; a root of `/` is refused;
  - source reads resolve with `realpath` and must stay inside the root, with no `.git` component in any letter case;
  - atlas paths must match the layout (`check_rel`) and resolve inside `realpath .atlas`, which may be outside the checkout (out-of-tree mode) but never `/` or inside `.git`;
  - a symlinked `elements/`, `views/` or `transitions/`, or a symlink at a destination file, is refused for writes; a link inside `.atlas` pointing out of it is reported `X` on reads.

## REST surface

The viewer's read-only routes (`restHandler`, `src/http/rest.js`). Each calls `src/ops.js`, as the MCP tools do; there is no second implementation.

| Route | Answers |
|---|---|
| `GET api/atlases` | `{projects: [{name, system, atlas, worktrees}], cross: {available, atlas}}`: only the checkouts that have an atlas (`listAtlases`, `src/atlasList.js`); details below the table |
| `GET api/atlas?project=&worktree=[&transition=]` or `?atlas=cross` | as `read_atlas` |
| `GET api/view?…&view=[&transition=]` | as `get_view` |
| `GET api/check?…[&view=]*` | as `check` without `stamp`; each `view` names one view (default all). **Read-only:** any `stamp` key (`stamp`, `stamp=`, `stamp=true`, …) is refused 400 `INVALID_ARGUMENT`; stamping goes through `code-atlas__check` |
| `GET canvas?…&view=[&transition=[&side=]]` | the composed canvas document ([canvas.md](canvas.md)); HTML. With `transition`, the after side's source (`side` `after`, the default) or the base's (`side=before`); `side` without `transition`, or any other value, is 400 `INVALID_ARGUMENT` |

`GET api/atlases` in detail:

- **Projects:** cc's `GET /api/projects` (names starting with `.` dropped), in name order. A project whose row has `systemUnreachable` (else `degraded`) is dropped without being probed. `gitRefusal` rows are probed like any other: neither the probe nor a read needs git.
- **Presence probe:** `ops.sh presence` in the main checkout and every worktree of the remaining projects, `PRESENCE_CONCURRENCY` at a time, each under the exec deadline `PRESENCE_TIMEOUT_MS` (`src/limits.js`), no retry. A checkout has an atlas when `.atlas` exists, as a directory, a link or anything else (in-tree, an out-of-tree main copy and a worktree link alike; a dangling link or a regular file too, so its read shows the error).
- **Row:** a project is listed when its main checkout or a worktree has an atlas; `atlas` = its main checkout has one; `worktrees` = only the worktrees that have one.
- **Probe failures:**

| Probe refusal | Effect |
|---|---|
| `SYSTEM_UNREACHABLE`, `TIMEOUT` (past `PRESENCE_TIMEOUT_MS`, cc-reported or unanswered), `PROJECT_UNKNOWN`, `WORKTREE_UNKNOWN` | the checkout is left out; one `console.error` line names it and the code |
| `CONDUCTOR_UNAVAILABLE` (cc itself failed: no connection, a non-JSON reply, no exec route) | the whole request is refused with it |
| any other (`STORE_FAILED` from the preamble, `INTERNAL`, …) | the checkout is listed (unknown is not absent); its read shows the error |

- **Cross:** `available` = `CONDUCTOR_PLUGIN_DATA_DIR` is absolute; `atlas` = its `cross/` directory exists (`fsStore.presence`).
- The viewer probes only what the reply lists; its `api/atlas` reads fill in counts and never change the list.

- **Arguments** come from the query: `atlas`, `project`, `worktree`, `view` (repeatable on `api/check`), `transition` (`api/atlas`, `api/view`, `api/check`, `canvas`), `side` (`canvas`). An absent key is absent; any other key is ignored. There is no caller, so `project` alone means its main checkout ([storage.md → Target resolution](storage.md#target-resolution--resolvetarget-srctargetjs)); no project is `PROJECT_REQUIRED`.
- **Methods:** `GET` and `HEAD` only; anything else is 405 with `allow: GET, HEAD`.
- **JSON replies** carry `content-type: application/json` and `cache-control: no-store`. A refusal answers with the status `CODES[code]` (`src/refusals.js`) and the MCP refusal body `{error, code, details?}`; any other failure is 500 `INTERNAL`, logged.
- **Canvas replies** are `text/html; charset=utf-8`, `cache-control: no-store`, under `CANVAS_CSP`. A refusal (not a canvas view, no such view, …) or a canvas with no readable source answers a small HTML page with the message as text, same headers.
- **Every response** of the backend (REST, canvas, static files, health, MCP, 404, 405) carries `SECURITY_HEADERS` (`src/http/headers.js`): `VIEWER_CSP`, `x-content-type-options: nosniff` and `referrer-policy: no-referrer`; the canvas route replaces the CSP with `CANVAS_CSP`.

### The viewer's static files

Served from `frontend/dist` (`serveAsset`, `src/http/static.js`):

- `/` is `index.html`; any other path must match `ASSET_RE`, else 404: a file at the dist root (`index.html`, and what `frontend/public/` holds, such as `theme-init.js`), in `assets/` or in `toolkit/`, ending `.js`, `.css`, `.html`, `.svg`, `.woff` or `.woff2`; never a `.map`. There is no SPA fallback: the viewer's state is its query string.
- Every file is resolved with `realpath` and must stay inside the real dist directory (a symlink out of it is 404).
- `cache-control: no-cache`. Unbuilt (no `index.html`), an HTML name answers a plain-text 503 saying to build; other names are 404, so `pluginBridge.js` and `pluginTheme.css` 404 standalone as cc's contract asks.

## Deep links

The viewer's state is its **own location inside the plugin frame**: the query string (and path) of the page cc serves at the plugin's frontend `path`.

| Query parameter | Meaning |
|---|---|
| `project`, `worktree` | the project atlas (worktree optional) |
| `atlas=cross` | the cross-project atlas (instead of `project`) |
| `view` | the view shown |
| `trail` | repeated, one per drill ancestor of `view`, root first (between `view` and `el`; the key order is `view`, `trail`, `el`, `focus`, `transition`, `side`, `render`, `snapshot`). A view of the route's own atlas is its bare id; a view of another atlas is `<view>@<targetKey>` (`landscape@cross`, `map@p:shop`, `map@p:shop/feature-x`; `@` is never in a view id, so the first `@` splits). Kept only with `view`. Normalised on read: steps are unique and exclude the current view (a repeat cuts the path back to its first visit), malformed entries are dropped. A link without it shows `atlas › view` |
| `el` | the element ref selected in it; in a class view, the id of the selected type |
| `focus` | `1`: a map shows only `el` and its neighbours; ignored without `el` (and dropped when `el` is); also ignored, and removed from the URL in place, when the viewer's stage is smaller than `FOCUS_MIN_STAGE` (`renderers/map/focus.ts`); a 0×0 stage measurement (cc hiding the keep-alive frame) does not count: `focus=1` survives a hide, and in a frame that boots hidden it is kept until the first visible measurement |
| `transition` | transition mode: the atlas's transition with that id, shown as its after picture (`api/*` with `transition`); kept with an atlas. An unknown one shows an empty state with a link back to the atlas |
| `side` | `before`: transition mode's base picture; kept only with `transition`. `after` is the default and is never written |
| `render` | `1`: headless render mode, set by `render_view`: the page draws the view's stage alone, filling the window, with no header, sidebar, view title, problems, legend, Inspector or zoom controls; kept only with `view`. Any other value is ignored |
| `snapshot` | `1`: set by `render_view` for every tier: the page's data is the render's own read, so it loads only the shown atlas's `api/atlas` and `api/view` (no `api/atlases`, no probes of other atlases, no `api/check`); kept only with `view`. Any other value is ignored. `render` changes layout only, `snapshot` data only |

- The viewer reads `location.search` on load and on `popstate`, and writes it with `history.pushState`, which cc's bridge demotes to `replaceState`; the bridge reports the route to cc.
- Values are percent-encoded (`URLSearchParams`).
- Under cc, browser Back does not step through drills (the bridge demotes `pushState` to `replaceState`): the breadcrumb's `trail` is the way back up.
- **External form only:** a link from outside the plugin (a chat message, another plugin) is `http://cc.internal/#plugin/code-atlas/?<the same query>`. cc maps it to the frame's location; the viewer never reads or writes cc's `#plugin/…` hash itself.
- **Normalisation:** a cc row menu item opens the page with `ccProject` / `ccWorktree` instead. On load (and on `popstate`), when either is present the viewer takes them as `project` / `worktree` (a canonical `project`/`worktree` in the same query wins), then writes the canonical query back with `history.replaceState`, dropping `ccProject` and `ccWorktree`, so the reported route and any copied link carry only the canonical parameters.

## Drill-down

- Drilling an element opens its `drill` view **in the atlas that owns the element**.
- In a project atlas that is the same atlas.
- In the cross atlas, a bare-id element's `drill` is a cross-atlas view; a `<project>:<id>` element's `drill` is a view of that project's **main-checkout** atlas, so drilling switches the viewer to `?project=<project>&view=<drill>`.
- **Trail:** a drill appends the view it leaves to `trail` (in the atlas it was in, so a cross → project drill records `<view>@cross`); drilling to a view already on the path cuts the trail back to it, and a self-drill changes nothing. Selecting an element and toggling focus keep the trail; every other navigation (the sidebar, overview cards, the Inspector's "shown in" links, the atlas tree, the landing page, a breadcrumb atlas crumb, an element page's drill) starts a fresh one.
