---
name: transition
description: Use when a brief asks you to propose, plan, build or review a code-atlas transition (an atlas change reviewed before the code is built), or names one.
---

# Atlas transitions

A transition is a named change set on a code atlas: elements and views to add, replace or delete, kept beside the atlas until the code is built. Everything in the `code-atlas:author-atlas` skill applies to what you put in it; invoke it too.

## Proposing it in plan mode

- Read the base with `code-atlas__read_atlas`, and each view you will change with `code-atlas__get_view`; plan mode allows them.
- A project with no atlas yet (`atlas.mode` `absent`) takes a transition too: its base is empty, everything in it is `added`, and applying it creates the atlas.
- Put one fenced block per atlas in your plan file, info string `atlas-transition`. `calls` are the exact `code-atlas__put_elements`, `code-atlas__put_view` and `code-atlas__delete` calls you would make, in order, without `atlas`, `project`, `worktree` or `transition`:

  ```atlas-transition
  {"id": "payment-retry", "title": "Retry failed payments", "description": "Failed charges go to a retry queue.",
   "calls": [
     {"tool": "put_elements", "elements": [{"id": "retry-queue", "kind": "queue", "name": "Retry queue",
       "anchors": [{"path": "src/retry/queue.js", "symbol": "RetryQueue"}]}]},
     {"tool": "put_view", "view": {"id": "checkout", "title": "Checkout", "tier": "schema", "type": "map",
       "nodes": ["api", "payments", "retry-queue"], "edges": [{"from": "payments", "to": "retry-queue", "label": "enqueue failed charge"}]}}]}
  ```

- To change an existing element or view, put its whole document: start from what `code-atlas__get_view` or `code-atlas__read_atlas` returned.
- Anchor code you will write under the path and qualified name you will give it. An anchor that does not resolve and that no base anchor names reads `planned`; any other unresolved anchor reads `missing`, so fix it.
- When the feature changes the cross-project landscape, add a block with `"atlas": "cross"`, anchors that name their `project`, and `"links": {"<project>": {"worktree": "<its worktree>", "transition": "<its transition id>"}}` for each project it builds in, so `<project>:<id>` refs can name elements that project's transition adds.
- Before you finish the plan, validate each block without storing it, reading your plan file in `run_code` so the block is not sent twice:

  ```js
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(PLAN_FILE, 'utf8');
  const { problems, transition } = await cc.code_atlas.check({ draft: text, id: 'payment-retry', project: 'shop' });
  return { problems: problems.filter((p) => p.severity === 'error'), counts: transition.counts,
    diverged: transition.anchors.filter((a) => a.verdict === 'diverged') };
  ```

  Fix every error problem and every `diverged` anchor. `pending` anchors are the code still to build.

## Authoring outside plan mode

- Create it with `code-atlas__put_transition` (`id`, `title`, `description`), then write with `code-atlas__put_elements`, `code-atlas__put_view` and `code-atlas__delete` passing `transition`. The base atlas does not change.
- Putting a base document back unchanged drops that change; deleting an element or view the transition added drops the addition.
- Read the after picture with `code-atlas__read_atlas` or `code-atlas__get_view` and `transition`; render it with `code-atlas__render_view` and `transition` (`side: "before"` for the base).

## Building it

- `code-atlas__check` with `transition` reports each anchor of the transition as `resolved`, `pending` (still `planned`) or `diverged` (`missing` or `ambiguous`: built differently), plus conflicts.
- Class and sequence view items count as anchors: `code-atlas__check` lists them under `transition.items`, and a `differs` one is `diverged`.
- Build what the transition shows. Where the code must differ, update the transition to describe what you built (re-anchor, rename, add or drop elements), and say what changed and why in your hand-off.
- A conflict means the base item changed after you wrote the entry: compare it (`code-atlas__get_view` with and without `transition`), merge, and put it again into the transition; for an item the transition deletes, delete it again once you have checked the base's change can go.
- When pending, diverged and conflicts are all 0, call `code-atlas__apply_transition`, then check, render and stamp the views it touched as `code-atlas:author-atlas` says. `TRANSITION_UNBUILT` and `TRANSITION_CONFLICT` list what still blocks it.
- Call `code-atlas__discard_transition` only when your brief says the transition is dropped.

## Reviewing it

- Run `code-atlas__check` with `transition`, and render each changed map and flow with `code-atlas__render_view` and `transition`. A `pending` or `diverged` anchor, or a built component the transition does not show, is a finding.
