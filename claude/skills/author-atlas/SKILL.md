---
name: author-atlas
description: Use when creating, updating, checking or stamping a code atlas's elements and views (the code-atlas__* tools).
---

# Authoring a code atlas

## Start from what is there

- Read and write the atlas only through the `code-atlas__*` tools, never by editing the files under `.atlas/`.
- Call `code-atlas__read_atlas` first. An atlas that does not exist yet (its mode reads `absent`) is no obstacle: your first write creates it. When it holds elements and views, extend them: reuse the element that already describes a component, and update an existing view before adding one beside it.
- Write elements with `code-atlas__put_elements` and views with `code-atlas__put_view`; remove either with `code-atlas__delete`.
- When a reply's `atlas.shared` is true, your writes land at once in the shared copy and never in your diff: name the elements and views you changed in your hand-off.
- If the remedy in an `atlas.link` hint or a `LINK_MISSING` refusal does not link your worktree, say so in your hand-off.

## Pick the tier

- Use the most structured tier that fits, and never bend content into one that doesn't. States as flow participants, or a sequence as map edges, are signs of a forced tier.
- A `sketch` is for what Mermaid draws better than a map or flow: a state machine, an ER diagram, a timeline.
- A state machine's code is mostly on its transitions: anchor each transition (and a flowchart's arrows) in the sketch's `edges`, at the code that performs it. Never invent a state or node to hold an anchor; leave an edge from or to `[*]` unanchored.
- A flow whose steps branch, repeat or run only sometimes boxes them with `fragments` (`alt` with `else` branches, `opt`, `loop`); never write alternative branches as consecutive steps, which read as if all of them run. Fragments name steps by index: when you insert or remove a step, shift the fragments after it.
- A component's types, members and relations are a `class` view under its module or service element (`drill`): draft it with `code-atlas__draft_class_view`, edit the draft, then put it. A class view is checked against the code's structure, so `differs` means the code contradicts a signature, kind, visibility or relation: fix the view.
- Calls between a component's types or functions, in order, are a `sequence` view: participants are elements, actors or class-view types (`type: {view, type}`); anchor each message at the calling method and name the member it calls in `call`. `differs` means the caller no longer calls it. A flow stays at component level; a Mermaid `sequenceDiagram` is unchecked.
- A `canvas` is only for what no other tier can express.
- Keep a map to about 15 nodes and 25 edges. Show a larger subsystem as one element, write its inner structure as its own view, and set the element's `drill` to that view.

## Elements and anchors

- One element per component, shown by id in every view that needs it; never a second element for the same component.
- Anchor an element at the symbol whose body is the component's contract. Anchor a file alone only when no symbol stands for the component. A local inside a function resolves only when it holds a function or class; anchor the enclosing function otherwise.
- A thin wrapper hides drift, since its body stays the same when the code it calls changes: anchor the function that does the work. A class that most changes touch reports drift on nearly every merge: anchor its entry method, or the handler the views describe.
- An external system your project talks to is an `external` element in this atlas, anchored at the adapter that speaks to it (its client class or call wrapper). Leave it without anchors when no single adapter exists, or when that adapter already anchors another element. Write the cross-project atlas (`atlas: "cross"`) only when your brief asks; it is always `shared`.

## Canvas

Build a canvas from the toolkit classes that `code-atlas__put_view`'s `source` description lists, so it looks like a map; your own `<style>` only lays them out:

```html
<style>
  .board { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
</style>
<div class="board">
  <div class="atlas-group" data-kind="boundary">
    <div class="atlas-group-label" title="Customer's host">Customer's host</div>
    <div class="row">
      <div class="atlas-node" data-kind="service" data-atlas-el="api"><div class="atlas-node-name">Order API</div><div class="atlas-node-meta">Node, port 8080</div></div>
      <div class="atlas-node" data-kind="store" data-atlas-el="orders-db"><div class="atlas-node-name">Orders DB</div><div class="atlas-node-meta">Postgres</div></div>
    </div>
  </div>
</div>
<p>Retries happen in <span data-atlas-anchor="lib/orders.js#OrderRepo.save">OrderRepo.save</span>.</p>
```

A class view is drafted and trimmed in one program, so the draft stays out of your context:

```js
const { view } = await cc.code_atlas.draft_class_view({ view: 'order-model', element: 'orders' });
view.types = view.types.filter((t) => t.members?.length);
return (await cc.code_atlas.put_view({ view })).anchors.filter((a) => a.status !== 'ok');
```

## Check and stamp

- `code-atlas__check` with no `views` checks every view. Anchors in files your change touched are yours: resolve each stale one, and every `invalid` view you wrote.
  - `changed`: the code changed since the last stamp; the reason says how much, and the check digest under "Edits and digests in `run_code`" shows the diff. Review the view against it and update what no longer matches.
  - `missing`: re-anchor to the renamed or moved symbol, or delete the element if the component is gone.
  - `ambiguous`: anchor a name only one definition has.
  - `invalid`: fix the `problems` listed.
- After you write a view, render it with `code-atlas__render_view` and Read the image; if a sketch or canvas sets its own colours (Mermaid `style`, `classDef` or `%%{init}` theme variables, or canvas CSS colours outside the toolkit tokens), render it in dark too. Fix overlapping or clipped labels, crossing edges, a crowded layout, a collapsed grid and colours that fail in either theme before you stamp it. When the reply says the view is too large to draw legibly, split it into drill views and render each.
- Stamp only the views you reviewed against the code: `code-atlas__check` with `stamp: true` and `views` naming them. Without `views`, a stamp marks every view as reviewed.
- Leave stale views your change didn't cause unstamped, and name them in your hand-off.

## Edits and digests in `run_code`

`code-atlas__put_elements` and `code-atlas__put_view` replace whole documents. To change one field, read, edit and write back in one `run_code` program, where the tools are `cc.code_atlas.*` and reply in JSON: the document stays in the program, and only your edit is in your context. A put there is a validated atlas tool write into your own checkout's atlas, not a file edit. Put a read document back as it is: the puts ignore the stamp fields `code-atlas__check` writes and keep the stored stamps.

```js
const { elements } = await cc.code_atlas.read_atlas({});
const el = elements.find((e) => e.id === 'orders');
const { anchors } = await cc.code_atlas.put_elements({ elements: [{ ...el, drill: 'order-states' }] });
return anchors.filter((a) => a.status === 'missing' || a.status === 'ambiguous');
```

For a view, start from `cc.code_atlas.get_view({ view })` and put its `view` back with your edit; pass its `source` back for a sketch or canvas (a schema view's is null: leave it out):

```js
const { view, source } = await cc.code_atlas.get_view({ view: 'tool-call' });
const i = view.steps.findIndex((s) => s.label === 'prompt()');
view.steps[i] = { ...view.steps[i], label: 'promptOrQueueSteer()', anchor: { path: 'src/hub.js', symbol: 'Hub.promptOrQueueSteer' } };
const r = await cc.code_atlas.put_view({ view, ...(source === null ? {} : { source }) });
return r.anchors.filter((a) => a.owner.step === i);
```

A text `code-atlas__check` reply gives each changed anchor's size; the diffs are in its JSON. To review them, return each stale anchor once:

```js
const seen = new Set();
return (await cc.code_atlas.check({})).views.flatMap((v) => v.anchors)
  .filter((a) => ['changed', 'missing', 'ambiguous'].includes(a.status) && !seen.has(a.ref) && seen.add(a.ref))
  .map((a) => `${a.status} ${a.ref}: ${a.reason ?? ''}${a.change ? `\n${a.change.diff}` : ''}`);
```
