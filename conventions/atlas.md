# Code atlas

This project describes its architecture in a code atlas (`.atlas/`): elements anchored to code, and views of them. Read and write it only through the `code-atlas__*` tools, never by editing its files.

- **When your change adds, removes or alters a component** (a part a system diagram would show, not a helper) **or a functional flow** (a request, job or user journey across components), create or update the elements and views it affects as part of the change.
- **Before hand-off of any source change, run `code-atlas__check`.** A stale (`changed`, `missing`, `ambiguous`) or `invalid` view your change caused is yours to resolve.
- **Before writing to the atlas or stamping a view, invoke the `cc-project-code-atlas:atlas` skill.**

<!-- cc:skill Use when creating, updating, checking or stamping the code atlas's elements and views. -->

# Keeping the code atlas current

## Start from what is there

- Call `code-atlas__read_atlas` first. Extend what it holds: reuse the element that already describes a component, and update an existing view before adding one beside it.
- Write elements with `code-atlas__put_elements` and views with `code-atlas__put_view`; remove either with `code-atlas__delete`.
- For the project atlas, its `atlas.mode` decides where your writes land:

| `atlas.mode` | What you do |
|---|---|
| `in-tree` | Your writes are files in your checkout: commit them with the change. If `git check-ignore -q .atlas` succeeds, you are in the main checkout of a linked project: treat it as `linked`. |
| `linked` | Your writes land at once in the main checkout's shared copy, never in your diff: name the elements and views you changed in your hand-off. |
| `absent` | If `git check-ignore -q .atlas` succeeds, the project keeps a linked atlas and your checkout lacks the link: don't write. Run the project's `.code-conductor/post-worktree-create.sh` by hand (argv in the `code-conductor:worktree-hooks` skill's "How it runs") and read again; if the link is still missing, say so in your hand-off. Otherwise your first write creates an in-tree `.atlas/`. |

## Pick the tier

- Use the most structured tier that fits, and never bend content into one that doesn't. States as flow participants, or a sequence as map edges, are signs of a forced tier.
- A `sketch` is for what Mermaid draws better than a map or flow: a state machine, an ER diagram, a timeline.
- A `canvas` is only for what no other tier can express.

## Elements and anchors

- One element per component, shown by id in every view that needs it; never a second element for the same component.
- Anchor an element at the symbol that implements it (its class, entry function or handler), by its qualified name: `Store.get`, not `get`. Anchor a file alone only when no symbol stands for the component. Anchor a flow step at the code that performs it.
- An external system your project talks to is an `external` element in this atlas. Write the cross-project atlas (`atlas: "cross"`) only when your brief asks. Cross writes land at once in the shared store, never in your diff: name them in your hand-off.
- When a component has an inner structure worth its own view, write that view and set the element's `drill` to it.

## Check and stamp

- `code-atlas__check` with no `views` checks every view. Anchors in files your change touched are yours: resolve each stale one, and every `invalid` view you wrote.
  - `changed`: the code changed since the last stamp. Review the view against it and update what no longer matches.
  - `missing`: re-anchor to the renamed or moved symbol, or delete the element if the component is gone.
  - `ambiguous`: anchor a name only one definition has.
  - `invalid`: fix the `problems` listed.
- Stamp only the views you reviewed against the code: `code-atlas__check` with `stamp: true` and `views` naming them. Without `views`, a stamp marks every view as reviewed.
- Leave stale views your change didn't cause unstamped, and name them in your hand-off.
