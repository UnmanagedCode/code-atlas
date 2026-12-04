# Canvas toolkit and host API

**Built in the viewer unit** ([roadmap.md](roadmap.md)); specified here so that unit can plan against it. The canvas tier's stored form is in [schema.md → Canvas tier](schema.md#canvas-tier--free-html). Trust stance: [security.md](security.md).

## The composed document — `GET canvas?…&view=`

The backend serves one HTML document per canvas view:

1. `<link rel="stylesheet" href="../../pluginTheme.css">` (cc's theme tokens, base-path-safe form);
2. `<link rel="stylesheet" href="toolkit/atlas.css">`;
3. `<script src="toolkit/atlas.js"></script>`;
4. the agent's fragment (`views/<id>.html`) as the body.

CSP on this response:

```
script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-ancestors 'self'
```

## The frame

- The viewer embeds `<iframe src="canvas?…&view=<id>">`: **same-origin, no `sandbox` attribute**.
- The iframe isolates the canvas's CSS and globals from the React viewer, and switching views tears it down cleanly.
- Theme: the toolkit mirrors the `dark` class from `parent.document.documentElement` with a `MutationObserver`, as cc's bridge does for plugin pages.

## Host API — `window.parent.codeAtlasHost`

Exposed by the viewer; the toolkit calls it directly (no message protocol).

| Member | Contract |
|---|---|
| `context(viewId)` | `{elements: {<ref>: {name, kind, status, drill, primary: AnchorStatus \| null}}, anchors: {<anchor string>: AnchorStatus}}` for the view. `drill` is `{project: string \| null, view: string} \| null`: `project` is null for a view of the current atlas and names the project for a `<project>:<id>` element ([protocol.md → Drill-down](protocol.md#drill-down)) |
| `open(editorLink)` | opens a code-editor link the way a map node click does |
| `drill(elementRef)` | navigates to the element's `drill` view, switching atlas when `drill.project` is set |
| `onUpdate(fn)` | calls `fn()` after the viewer re-checks the view; returns an unsubscribe function |

`AnchorStatus`: [protocol.md → Shapes](protocol.md#shapes).

## Toolkit behaviour (`toolkit/atlas.js`)

- On load, every `[data-atlas-el]` and `[data-atlas-anchor]` gets the class `atlas-link`, a `data-atlas-status` attribute (the element's or anchor's status) and a stale badge when the status is in `STALE`.
- A click activates it with the rule map nodes use (`activateElement`, owned by the viewer): drill if the element has `drill`, else open its primary anchor. A `data-atlas-anchor` click opens that anchor.
- `window.atlas = {elements, anchors, open, drill, onUpdate}` exposes the same context to the agent's own script.
- Standalone (no `codeAtlasHost` in the parent), every call is a no-op, so a canvas file opened directly still renders.

## CSS vocabulary (`toolkit/atlas.css`)

Classes an agent's canvas uses for a consistent look; the palette is owned by the viewer and derived from cc's tokens.

| Class / token | Use |
|---|---|
| `.atlas-node[data-kind]` | a box for an element; `data-kind` is one of `KINDS` |
| `.atlas-edge` | a connector or arrow label |
| `.atlas-group` | a boundary or layer container |
| `.atlas-badge` | the stale badge the toolkit adds |
| `--atlas-kind-<kind>` | per-kind colour token |

## Opening links

`host.open(href)` creates an `<a href>` to the `cc.internal` link in the viewer's document and `.click()`s it. cc's plugin bridge claims plain clicks on `cc.internal` links (it does not check `isTrusted`), so code-editor opens in the dock or the full view exactly as it does for map-node clicks.

## Mermaid (sketch tier), for the same unit

- Rendered in the viewer DOM with `securityLevel: 'loose'` and `theme: 'base'`, themed from cc tokens. `loose` keeps HTML labels and the markup the node-id lookup relies on.
- Click-through comes only from the view's `nodes` table: the viewer binds its own listeners to the rendered node for each mapped id. Validation refuses `click` directives in the source.
- How rendered node ids map back to Mermaid node ids is pinned per supported diagram type in that unit.
