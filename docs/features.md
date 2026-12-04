# Features

What code-atlas offers the agents who describe a codebase and the humans who read the result. Tool contracts: [protocol.md](protocol.md). Model: [schema.md](schema.md).

## Elements and views

- **Elements** are the parts of a system: actors, UIs, services, modules, stores, queues, external systems (`KINDS`). Each is anchored to the code that implements it by file and symbol name.
- **Views** are pictures of elements. Three tiers; an agent picks **the most structured tier that fits**:

| Tier | Use it for | The agent writes |
|---|---|---|
| schema, `map` | logical structure: what exists and what talks to what | nodes, groups (boundaries, layers), labelled edges |
| schema, `flow` | a functional flow: who does what, in order | participants and ordered steps, each step optionally anchored |
| sketch | a picture Mermaid draws better (state machine, ER, timeline) | Mermaid source plus a table mapping its nodes to elements or anchors |
| canvas | anything else | an HTML fragment using the toolkit's classes and `data-atlas-*` attributes |

- Every element in every view looks the same, has a link into the code, and shows when it has gone stale.
- An element's `drill` names a deeper view: clicking it goes there instead of into the code.

## Where an atlas lives

- **Per project:** `<checkout>/.atlas/`, committed with the code (in-tree) or shared untracked across worktrees (linked). An agent in a worktree writes its own checkout's atlas.
- **Across projects:** one cross-project atlas that shows elements of several projects together and adds external systems.

Details: [storage.md](storage.md).

## Tools for agents

| Tool | What an agent does with it |
|---|---|
| `code-atlas__read_atlas` | see what is already described before adding to it |
| `code-atlas__put_elements` | add or replace elements, anchored to code |
| `code-atlas__put_view` | add or replace a view |
| `code-atlas__get_view` | read one view with its elements and live status |
| `code-atlas__delete` | remove elements and views (refused while still referenced) |
| `code-atlas__check` | validate and check drift; `stamp: true` records "I reviewed these against the code" |

Writes are refused only when they make the atlas worse (new error problems), so one broken file never blocks other work.

## What "stale" means to a human

A badge on an element or view means the description may no longer match the code:

| Badge | Meaning |
|---|---|
| changed | the anchored code changed since someone last stamped the view |
| missing | the file or symbol no longer exists |
| ambiguous | the name now matches more than one definition |

Other statuses are not stale: `unverified` (never stamped), `unreachable` (the project's machine could not be asked), `unsupported` (no symbol support for that file). A view is `invalid` when its own files, or a shown element's file, break the schema. Full table: [anchors.md → Statuses](anchors.md#statuses).

## Not yet built

The viewer page, the canvas toolkit, and the project convention and scaffold: [roadmap.md](roadmap.md).
