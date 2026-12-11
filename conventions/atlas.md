# Code atlas

This project describes its architecture in a code atlas (`.atlas/`): elements anchored to code, and views of them.

- **When your change adds, removes or alters a component** (a part a system diagram would show, not a helper) **or a functional flow** (a request, job or user journey across components), create or update the elements and views it affects in the same turn.
- **Before hand-off of any source change, run `code-atlas__check`.** Any view it reports as `changed`, `missing`, `ambiguous` or `invalid` because of your change is yours to resolve.
- **Before writing to the atlas or stamping a view, invoke the `code-atlas:author-atlas` skill.**
