# Roadmap

Add a section here when a new unit is scoped, and remove it when it lands.

## Transitions

A transition is a named change set on an atlas (elements and views to add, replace or delete), reviewed as an after picture before the code is built, checked for conformance while it is built, and applied into the atlas once it is. Units, in dependency order:

| # | Unit |
|---|---|
| 1 | The `planned` status in the vocabulary (backend, manifest, text, viewer theme and legend) |
| 2 | Storage of transition files: `transitions/<id>.json` in the layout, `ops.sh`, both stores, `fromFiles` |
| 3 | The put stamp carry-over as shared helpers (`carryElementStamps`, `carryViewStamps`) |
| 4 | The transition model: validation, item fingerprints, the after picture, conflicts, entry edits |
| 5 | Project transitions in the ops: `planned` inference, transition mode for reads, puts, delete and check, `put_transition`, `apply_transition`, `discard_transition` |
| 6 | Plan blocks: `import_transition` and `check {draft}` |
| 7 | Cross transitions: `links`, linked worktrees and transitions, apply against main checkouts |
| 8 | The shared view diff (`viewDiff`) |
| 9 | The viewer's transition mode: route, store, transition bar, tabs, map and flow marks, both sides |
| 10 | `render_view` and the canvas route with `transition` and `side` |
| 11 | The `code-atlas:transition` skill and the opt-in conductor convention |
| 12 | The visual harness: seeded transitions and a `transition` scenario |
| 13 | Docs finish and end-to-end verification |
