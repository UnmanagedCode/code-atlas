# Atlas transitions (opt-in per task)

Only when the user asks for an atlas transition or atlas proposal on a task, invoke the `cc-conductor-code-atlas:transitions` skill.

<!-- cc:skill Use when the user asks for a code-atlas transition on a task: briefing the planner, importing and showing the transition, briefing implementer and reviewers, and checking conformance before landing. -->

# Running a task with an atlas transition

## Brief the planner

- Tell it to propose the atlas change as a code-atlas transition with the `code-atlas:transition` skill: one `atlas-transition` block in its plan file per atlas the feature changes, validated with `code-atlas__check` (`draft`) before it presents the plan.
- Name each project and the worktree the implementation will use, so cross blocks can link them.

## Import and show it, before approving the plan

- Import each block into the checkout the implementer will work in, in one `run_code` so the plan stays out of your context (`planPath` is on the plan message's `get_recent_messages` metadata):

  ```js
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(PLAN_PATH, 'utf8');
  return cc.code_atlas.import_transition({ text, id: 'payment-retry', project: 'shop', worktree: 'payment-retry' });
  ```

  Import project blocks before a cross block (`atlas: "cross"`).
- On `TRANSITION_BLOCK_INVALID`, `ATLAS_INVALID` or `SKETCH_PARSE_ERROR`, reject the plan with the refusal's message and problems.
- Give the user one button per transition next to the plan — `[▶ Open transition](http://cc.internal/#plugin/code-atlas/?project=<p>&worktree=<w>&transition=<id>)`, or `?atlas=cross&transition=<id>` — and approve only after they have reviewed it. A revised plan is imported again; the import replaces the transition.

## Brief implementer and reviewers

- Implementer: the transition id and its atlas, the `code-atlas:transition` skill, and that its hand-off needs `code-atlas__check` with `transition` at pending 0, diverged 0 and no conflicts, with every deviation from the transition named.
- Each reviewer: the same id and atlas; a divergence from the reviewed transition is a finding.

## Before landing

- Run `code-atlas__check` with `transition` yourself; any pending, diverged or unknown anchor, or a conflict, goes back to the implementer.
- Then the implementer applies it (`code-atlas__apply_transition`), stamps the views it touched and commits, before you merge.
- A cross transition is applied after every linked project's branch has merged: apply it, render and stamp its views yourself.
- When the user drops the proposal, `code-atlas__discard_transition`.
