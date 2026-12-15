# Features

What code-atlas offers the agents who describe a codebase and the humans who read the result. Tool contracts: [protocol.md](protocol.md). Model: [schema.md](schema.md).

## Elements and views

- **Elements** are the parts of a system: actors, UIs, services, modules, stores, queues, external systems (`KINDS`). Each is anchored to the code that implements it by file and symbol name.
- **Views** are pictures of elements. Three tiers; an agent picks **the most structured tier that fits**:

| Tier | Use it for | The agent writes |
|---|---|---|
| schema, `map` | logical structure: what exists and what talks to what | nodes, groups (boundaries, layers), labelled edges |
| schema, `flow` | a functional flow: who does what, in order | participants and ordered steps, each step optionally anchored; steps optionally boxed in alt/opt/loop fragments |
| schema, `sequence` | code-level calls between types or functions, in order, checked by name | participants (elements, class-view types or actors) and ordered messages, each naming the member it calls and anchored at the calling method; alt/opt/loop fragments |
| sketch | a picture Mermaid draws better (state machine, ER, timeline) | Mermaid source plus tables mapping its nodes to elements or anchors and its edges to anchors |
| canvas | anything else | an HTML fragment using the toolkit's classes and `data-atlas-*` attributes |

- Every element in every view looks the same, has a link into the code, and shows when it has gone stale.
- An element's `drill` names a deeper view: clicking it goes there instead of into the code.

Class views describe a component's types, members and relations and are checked against the code's structure, not its bodies; agents draft one from code with `draft_class_view` ([class-views.md](class-views.md)).

Sequence views describe calls between code-level participants; `check` says per message whether the caller still makes that call, matched by name ([sequence-views.md](sequence-views.md)). Which to use for an ordered story:

- a **flow** for element-level functional steps (its step anchors drift by body hash);
- a **sequence view** for code-level calls checked against the code;
- a Mermaid **`sequenceDiagram` sketch** for an unchecked picture.

## Where an atlas lives

- **Per project:** `<checkout>/.atlas/`, committed with the code (in-tree) or shared untracked across worktrees (out-of-tree). An agent in a worktree writes its own checkout's atlas.
- **Across projects:** one cross-project atlas that shows elements of several projects together and adds external systems.

Details: [storage.md](storage.md).

## Tools for agents

| Tool | What an agent does with it |
|---|---|
| `code-atlas__read_atlas` | see what is already described before adding to it |
| `code-atlas__put_elements` | add or replace elements, anchored to code; the reply resolves each anchor (did-you-mean on a missing symbol) |
| `code-atlas__draft_class_view` | draft a class view from a component's code (types, members, relations, anchors); writes nothing ([class-views.md](class-views.md)) |
| `code-atlas__put_view` | add or replace a view |
| `code-atlas__get_view` | read one view with its elements and live status |
| `code-atlas__delete` | remove elements and views (refused while still referenced) |
| `code-atlas__check` | validate and check drift; text lists only what needs action, `verbose: true` for every anchor; `stamp: true` records "I reviewed these against the code" |
| `code-atlas__put_transition` | open a named transition: a change set describing the atlas after a planned change, kept apart from the current one |
| `code-atlas__import_transition` | store the transition a plan's `atlas-transition` block describes (the planner checks it first with `check` and `draft`, which writes nothing) |
| `code-atlas__apply_transition` | land a transition once the code is built: refused while an entry conflicts with the atlas or an anchor is still `planned` or diverged |
| `code-atlas__discard_transition` | drop a transition; the atlas is untouched |
| `code-atlas__render_view` | see a view as the viewer draws it, without the viewer's controls, in light or dark: maps, flows and sketches drawn whole at a readable zoom (with a warning to split a view too large for that; one too large even for the viewer's minimum zoom is cropped), canvases at 1920×1080, 2560×1440 or 3440×1440: a PNG path to open with Read. Shows what `check` cannot: overlapping or clipped labels, crossing edges, a collapsed canvas grid, colours that fail in one theme. The reply says (`overflow`) when the image shows only part of the view: a canvas larger than its frame, or a cropped map, flow or sketch. If the atlas or the view cannot be read, the call is refused (as for `get_view`) rather than returning an image of the viewer's error. Needs a Chromium on the host running the backend |

With `transition: <id>`, `read_atlas`, `get_view` and `check` show the after picture (`check` adds conformance: which anchors are still to build, which diverge), and `put_elements`, `put_view` and `delete` write into the transition instead of the atlas.

Writes are refused only when they make the atlas worse (new error problems), so one broken file never blocks other work.

## What "stale" means to a human

A badge on an element or view means the description may no longer match the code:

| Badge | Meaning |
|---|---|
| changed | the anchored code changed since someone last stamped the view. Comment and blank-line edits inside a symbol are not changes (whitespace inside a string is content). The anchor says how much and where (`+1 −0 of 3941 lines, in Store.get`) |
| missing | the file or symbol no longer exists |
| ambiguous | the name now matches more than one definition |

Other statuses are not stale: `unverified` (an anchor with no stored hash, a view with no `verifiedAt`, or one rearranged since its stamp: it reads `unverified` until it is stamped, even if its elements were stamped through another view), `unreachable` (the project's machine could not be asked), `unsupported` (no symbol support for that file), `planned` (only in a transition: code the transition anchors that is not built yet). A view is `invalid` when its own files, or a shown element's file, break the schema, or when its sketch's Mermaid does not parse. Full table: [anchors.md → Statuses](anchors.md#statuses).

## The viewer page (for humans)

**Atlas** in cc's app switcher (under *Review & knowledge*), or **Atlas** in a project's or worktree's ⋮ menu (it opens that checkout's atlas). It follows cc's light and dark theme.

| Part | What it shows |
|---|---|
| Landing | the page with no atlas chosen (an empty query): **Pick an atlas**, one card per checkout with an atlas (the cross atlas when it exists, each main checkout that has one, and each worktree that has one of a project whose main checkout has none, labelled with its project), each with its view and element counts, stale views and problems; **Loading atlases…** until the list arrives, never a partial list; **No atlases yet** when none has one |
| Atlas tree | the cross-project atlas (disabled, with a tooltip, when unconfigured), then only the projects with an atlas in their main checkout or a worktree: the main checkout with the worktrees that have one nested (expanding a project reads them), each with its view count; a main checkout without an atlas of its own is dimmed; `out-of-tree` marks the main checkout of an out-of-tree project and its linked worktrees |
| Views tab | the atlas's transitions, when it has any, then its views by tier (maps, flows, classes, sketches, canvases), each with its status dot; the tooltip says when it was last verified |
| Elements tab | the elements by kind, filterable, each with its worst status over the views that show it |
| Problems tab | schema problems: severity, code, file (a view file links to the view), message |
| Drift tab | the views whose description no longer matches the code (or that break the schema), worst first, each with its stale anchors (a changed one with the size of its change) and an **Open** link into the code |
| Transitions (in the Views tab) | each transition's title, id, change chips (`+a ~c −r` for elements and views) and a dot for conflicts or an invalid one; picking one enters **transition mode** |
| Atlas overview | counts by tier, kind and severity, how many views drifted, and a card per view |
| View | the picture, its status, when and at which commit it was verified (`in worktree <name>` when a worktree stamped a shared atlas; `+ uncommitted` when a stamped file had uncommitted changes then; the commit muted with `(not on this branch)` when a rebase orphaned it), and a docked legend; a view that breaks the schema shows its problems in a strip above the picture and still draws what it can |
| Type Inspector | a selected class-view type: kind, member count, own status, its code, every member with its status and reason, and the relations it takes part in |
| Inspector | the selected element: kind, technology, description, tags, each anchor with its status, lines and an **Open in editor** link (or why it can't be found); a changed anchor also shows the size of its change and a **Show diff** toggle, its drill view, and the other views showing it |

- **Pictures:**
  - **map**: element boxes shaped by kind, laid out top-down, with boundary and layer groups and labelled edges; pan and zoom; hovering or selecting a node highlights its edges;
    - edge labels show only while zoomed in (`EDGE_LABEL_MIN_ZOOM`) or while one of the edge's nodes is hovered or selected, so a big map stays legible at fit; a label wraps to at most two lines (`LABEL_MAX_LINES`) and a longer one ellipsizes on its last line, with the full text on hover;
    - **Focus on neighbours** (the stage controls' last button, enabled with an element selected; `focus=1` in the link) re-lays the map out as only the selected element, its neighbours and the edges to and from it, with wrapped labels, fitted beside the Inspector; a banner above the picture offers **Show whole map**, and selecting another element keeps the focus; the control is hidden, and a `focus=1` link shows the whole map, when the stage is smaller than `FOCUS_MIN_STAGE` (a window resized below it leaves focus; switching away from the view and back keeps it);
  - **flow**: a sequence diagram (lifelines, numbered arrows: solid filled = sync, solid open = async, dashed open = reply; notes; self-steps as loops; step labels wrap, never truncate, and their rows grow to fit) or swimlanes (a lane per participant, a card per step). In both, fragments (`alt` with dashed `else` branches, `opt`, `loop`) are boxes with a header tab naming the kind and condition; nested ones stack. Swimlane fragment labels are one line, cut with the full text on hover;
  - **sequence**: the flow's sequence drawing with a header per participant (an element's box, a type's `«kind»` and name linking to its code with a button showing it in its class view, an actor's name); each message label links to its calling method and shows its status (`differs` when the caller no longer makes the call); a long view stays legible: it fits its width at no less than `SEQ_MIN_FIT_ZOOM`, is cropped and pannable, a chip names the messages (and participants) in view and the participants' names stay pinned at the top once their headers scroll away ([sequence-views.md](sequence-views.md#the-viewer));
  - **class**: a type box per type (kind, name, fields and methods with visibility marks), UML relation ends, supertypes above subtypes; each member row shows its own status (`differs`, `missing`, `planned`); a click selects a type and opens its Type Inspector, a click on a row opens its code ([class-views.md](class-views.md#the-viewer));
  - **sketch**: the Mermaid diagram in cc's colours, mapped nodes and edges clickable ([canvas.md → Sketches](canvas.md#sketches-mermaid));
  - **canvas**: the agent's HTML page, with the same boxes and badges.
- **Which checkouts are listed:** the landing and the tree show only checkouts that have an atlas, decided by the backend before the list arrives ([protocol.md → REST surface](protocol.md#rest-surface)); a later read only fills in counts, never adds or removes an entry. Projects whose machine cc reports unreachable, or that can't be reached when the list is built, are not listed; a deep link still opens them (their *machine can't be reached* page, or *No atlas in X yet*).
- **Loading:** a link to a view renders that view without waiting for the atlas list; the tree fills in once the shown atlas's read and view have loaded.
- **All projects** (header, after the brand; icon only below `sm`, so a docked viewer keeps it): shown inside any atlas, it returns to the landing. Standalone, browser Back also returns there; under cc it can't, because cc's bridge turns page navigation into replacements.
- **Clicking an element** drills into its deeper view when it has one, else opens its primary anchor's file (cc's file link: the user's editor plugin, or a toast with the path copied when none is installed) and selects it. In the cross atlas, a project's element drills into that project's atlas. The view left joins the drill trail.
- **Breadcrumb / drill trail** (header, hidden below `sm`): `[project ›] atlas › … › current view`. Each level of the drill path is clickable and returns to that view, cutting the trail there; where a drill crosses atlases an atlas crumb appears (`Cross-project › Landscape › shop › Checkout`) and opens that atlas's overview. Beyond the last `TRAIL_TAIL` levels (`lib/trail.ts`) the older ones collapse into a `…` menu (only when it would hide at least two). Each crumb is capped at 16rem, ellipsized, with its full name on hover. The trail lives in the link (`trail`), so a refresh or a copied link keeps it; a link without one shows `atlas › view`. Other navigation (sidebar, cards, the atlas crumb) starts a new trail.
- **Transition mode** (`transition=<id>` in the link): the atlas as a transition would leave it.
  - A bar under the header shows the transition's title (full title and description on hover), its change chips and its conformance chips (built, to build, diverged, conflicts; hidden below `xl`), a **Before | After** toggle (`side=before`) and **Exit**.
  - The Views tab lists the after picture's views plus the ones the transition removes, each with its change; the Drift tab becomes **Build**, the transition's conformance: the anchors still to build (`planned`), the diverged ones, the conflicts and the notices.
  - **After** (the default): a map or flow draws the union of both sides: added items outlined in `--atlas-change-added` with a `new` tag, changed ones outlined in `--atlas-change-changed` with an `edited` tag, removed ones dashed and faded at their old place with a `removed` tag (flows keep a removed step in its row, inside its fragment). Marked map edges and flow arrows take their change's colour, arrowhead included. A view without a readable before (its base file does not parse) is drawn after, unmarked.
  - **The label "edited":** wherever the viewer shows the change kind `changed` (node and step tags, the view chip "Edited in this transition", the bar's and Transitions list's counts, the Views list, the legend) it reads **edited**, in a colour apart from the drift status `changed` (anchored code moved); the API value stays `changed` (`CHANGE_INFO` in `frontend/src/theme/change.ts`). A node's tag sits on its top-left corner, opposite its status badge; on a node that also has a badge, on its bottom-left corner. A sketch or canvas shows its after source plainly. The view header names the view's change; the legend gains a Transition section.
  - **Before**: the current atlas's view, plain. A view only one side has shows *Added in this transition* or *Removed in this transition*, with a link to the other side.
  - Lists, selections and drills within the atlas keep transition mode; a drill into another atlas leaves it.
- **Approximate mark:** `≈` sits wherever an anchor or class- or sequence-view item status was read by text match (no grammar for the file type): on map nodes, flow steps, sketch badges, canvas marks, the Inspector, the Drift and Build lists, class rows and sequence message labels.
- **Stale badges** (changed, missing, ambiguous, differs) sit on the element, the step or the link; the header counts stale views and opens the Drift tab. Calm statuses show only in lists and the inspector. An element a view shows that does not exist appears as a dashed ghost.
- **Re-check** re-reads the atlas and re-checks the code (it never stamps). A link arriving from cc re-checks too. **⋯ → Reload atlases** forgets every cached read and loads again what the page shows (in transition mode, the transition's read, check and view).
- **Deep links:** the page's state is its query string, so every view and element has a link: `http://cc.internal/#plugin/code-atlas/?project=<p>&view=<id>&el=<ref>` ([protocol.md → Deep links](protocol.md#deep-links)).
- **Legend:** the header's **Legend** (and the stage's docked one) shows every kind's shape, every status badge, the flow arrows and the group styles.
- Below `md` width the sidebar opens as a drawer; below `sm` the header keeps only its icons (the stale count shows as a warning icon with its number). With the Inspector open, the zoom controls move to its left.

## Project convention

A project opts in to the **Code Atlas** convention (`conventions/atlas.md`, scope `project`); its workers then:

- create or update the elements and views a change affects, when the change adds, removes or alters a component or a functional flow;
- run `code-atlas__check` before hand-off of any source change, and resolve the stale or `invalid` views the change caused;
- stamp only the views they reviewed, naming them in `views`, and name any stale views they did not cause in the hand-off.

The authoring guidance is the `code-atlas:author-atlas` skill: a Claude Code plugin root at `claude/`, declared by the manifest's `claudePlugin`. cc passes it as `--plugin-dir` to every session it creates while code-atlas runs on the local System, whatever the project's conventions select, so a project without the convention can still get a one-off atlas. It covers the tools-only rule, shared writes, tier choice and map size, anchor granularity and externals, the canvas toolkit with an example, the stamp procedure, and `run_code` recipes for one-field edits and change diffs. The convention's last rule has workers invoke it before writing or stamping; the convention ships no skill part of its own. A session gets the skill when it is created or resumed after cc reads the manifest (Settings → Plugins → Rescan, a cc restart or a backend start).

The scaffold (`scaffolds/atlas.md`) runs once, at project creation: it asks whether `.atlas/` is in-tree or out-of-tree, wires the worktree hooks for out-of-tree mode (folding a hand-written link hook into the sample, and running the project's hook tests), and seeds a first `map` view (and a `flow`). A project that never ran it gets an in-tree `.atlas/` on the first write. A worktree of an out-of-tree project that lacks its link reads as `absent` with `ignored` true: reads carry a hint (`atlas.link`) with the create hook to run and the command that links it by hand, and the project-atlas write tools refuse it (`LINK_MISSING`) rather than create a copy that dies with the worktree. In the main checkout, `absent` with `ignored` true means the shared atlas is not set up yet, and the first write creates it. A worktree's stamp of a shared atlas becomes every checkout's baseline: the reply says so, and `worktree: "@main"` lets a worktree session read or stamp the main checkout ([storage.md → Drift in a shared atlas](storage.md#drift-in-a-shared-atlas)). A reply's `atlas.shared` tells a worker its writes never enter its diff, so it names them in its hand-off.

## Atlas transitions convention (opt-in per task)

A conductor opts in to **Atlas transitions** (`conventions/transitions.md`, scope `conductor`, manifest `conventions` slug `transitions`). Its one sentence above the `cc:skill` marker loads into every conductor: only when the user asks for an atlas transition or proposal on a task, invoke `cc-conductor-code-atlas:transitions`. That skill (the text below the marker) has the conductor:

- brief the planner to put one `atlas-transition` block per changed atlas in its plan file, checked with `code-atlas__check` and `draft`, naming the projects and worktrees the implementation will use;
- import each block into the implementer's checkout with `code-atlas__import_transition` from `run_code` (project blocks before a cross block), reject the plan on a refusal, and give the user a link to each transition before approving;
- brief the implementer and reviewers with the transition id and atlas: the implementer's hand-off needs conformance at pending 0, diverged 0 and no conflicts, and a divergence is a review finding;
- check conformance before landing; the implementer applies the transition and stamps; a cross transition is applied after every linked branch has merged; a dropped proposal is discarded.

Workers get the `code-atlas:transition` skill (`claude/skills/transition/SKILL.md`, delivered with `author-atlas` through `claudePlugin`): proposing a transition in plan mode as a validated block, authoring one with the transition tools, building to it and applying it, and reviewing it. The `code-atlas:author-atlas` skill and the project convention say nothing of transitions.
