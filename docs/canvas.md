# Canvas toolkit, host API and sketch rendering

How the viewer renders the two free-form tiers: canvases (an HTML fragment on the toolkit) and sketches (Mermaid). The canvas tier's stored form is in [schema.md → Canvas tier](schema.md#canvas-tier--free-html); the sketch tier's in [schema.md → Sketch tier](schema.md#sketch-tier--mermaid). Trust stance: [security.md](security.md).

## The composed document — `GET canvas?…&view=`

The backend serves one HTML document per canvas view (`composeCanvas`, `src/http/canvasDoc.js`), in this order:

1. `<link rel="stylesheet" href="../../pluginTheme.css">` (cc's theme tokens, base-path-safe form);
2. `<link rel="stylesheet" href="toolkit/atlas.css">`;
3. `<script src="toolkit/atlas.js"></script>`;
4. the agent's fragment (`views/<id>.html`), verbatim, as `<body class="atlas-canvas">`.

The `<title>` is the view's title, escaped. CSP on this response (`CANVAS_CSP`):

```
script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-ancestors 'self'
```

## The frame

- The viewer embeds `<iframe src="canvas?…&view=<id>">`: **same-origin, no `sandbox` attribute** (`CanvasView`).
- The iframe isolates the canvas's CSS and globals from the React viewer, and switching views tears it down cleanly.
- The frame reloads only when the view id or its source text changes; a re-check reaches a loaded canvas through `onUpdate`.
- Theme: the toolkit mirrors the `dark` class from `parent.document.documentElement` with a `MutationObserver`, as cc's bridge does for plugin pages.

## Host API — `window.parent.codeAtlasHost`

Exposed by the viewer (`installHost`, `frontend/src/lib/host.ts`); the toolkit calls it directly (no message protocol).

| Member | Contract |
|---|---|
| `context(viewId)` | `{elements: {<ref>: {name, kind, status, drill, primary: AnchorStatus \| null}}, anchors: {<anchor string>: AnchorStatus}}` for the view. `drill` is `{project: string \| null, view: string} \| null`: `project` is null for a view of the current atlas and names the project for a `<project>:<id>` element ([protocol.md → Drill-down](protocol.md#drill-down)) |
| `open(editorLink)` | opens an anchor's file link the way a map node click does |
| `drill(elementRef)` | navigates to the element's `drill` view, switching atlas when `drill.project` is set |
| `onUpdate(fn)` | calls `fn()` after the viewer re-checks the view (its Re-check button, or a route arriving from cc); returns an unsubscribe function |

`AnchorStatus`: [protocol.md → Shapes](protocol.md#shapes).

## Toolkit behaviour (`toolkit/atlas.js`)

Built from `frontend/src/toolkit/atlas.ts` as one classic script.

- On `DOMContentLoaded`, every `[data-atlas-el]` and `[data-atlas-anchor]` gets the class `atlas-link`, a `data-atlas-status` attribute (the element's or anchor's status), `role="link"` (unless it is an `<a>` or `<button>`), `tabindex="0"`, and a `.atlas-badge` child when the status is in `STALE`.
- A `data-atlas-anchor` value is normalised (`parseAnchor` then `formatAnchor`) before it is looked up, so any valid spelling finds its anchor.
- A click or Enter activates it with the rule map nodes use (`activateElement`, `frontend/src/lib/activate.ts`): drill if the element has `drill`, else open its primary anchor. A `data-atlas-anchor` opens that anchor.
- `window.atlas = {elements, anchors, open, drill, onUpdate}` exposes the same context to the agent's own script. On every update the toolkit re-reads the context and re-decorates (statuses and badges) before the agent's own `onUpdate` callbacks run.
- Standalone (no `codeAtlasHost` in the parent, or a parent it cannot read), nothing is decorated and every call is a no-op that never throws, so a canvas file opened directly still renders.

## CSS vocabulary (`toolkit/atlas.css`)

Classes an agent's canvas uses for a consistent look. They are the viewer's own (`frontend/src/theme/atlas.css`, shared by the viewer and the toolkit), so a canvas looks exactly like a map. Every colour derives from cc's theme tokens, so light and dark follow cc. The rules sit in `@layer components`: a canvas's own unlayered styles win.

| Class / token | Use |
|---|---|
| `.atlas-node[data-kind]` | a box for an element, shaped and coloured by kind; `data-kind` is one of `KINDS`. Inside it, `.atlas-node-name` and `.atlas-node-meta` (a muted second line), which ellipsize. In a canvas a node takes the width the layout gives it and shrinks with it, so lay boards out with a responsive grid (`repeat(auto-fit, minmax(…, 1fr))`) rather than fixed columns |
| `data-size="sm"` on `.atlas-node` | the compact box |
| `.atlas-edge` | a connector or arrow label pill; `.atlas-edge-tech` a muted second line |
| `.atlas-group[data-kind]` | a container: `boundary` (dashed) or `layer` (filled); `.atlas-group-label` its caption, ellipsized to the group's width (give it a `title`). In a canvas the label is in flow, the group's first line, so the canvas's own padding or layout never covers it; put the group's nodes in one element after the label |
| `.atlas-badge[data-status]` | a status pill (the toolkit adds one to stale links) |
| `.atlas-dot[data-status]` | a status dot |
| `.atlas-canvas`, `.atlas-empty` | the document body; a centred muted message |
| `--atlas-kind-<kind>`, `--atlas-status-<status>` | per-kind and per-status colour tokens |
| `--atlas-font`, `--atlas-mono` | cc's Geist stacks |
| `--atlas-link` | link ink: cc's primary darkened toward the foreground so link text reads at WCAG AA in both themes; `.atlas-link` text uses it |

Agents get this vocabulary from `put_view`'s `source` description (pinned to this CSS by `tests/manifest.test.js`).

## Approximate marks

An anchor status read by text match carries `approximate`; the toolkit's `mark()` prefixes the stale badge with `≈` (and titles it) for such an anchor, and the viewer's renderers do the same ([class-views.md](class-views.md)).

## Opening links

`host.open(href)` creates an `<a href target="_blank">` to the `cc.internal` link in the viewer's document, `.click()`s it and removes it (`openLink`). cc's plugin bridge claims plain clicks on `cc.internal` links whatever their target (it does not check `isTrusted`), so cc dispatches it to the user's file handler (a picker or a toast when there is not exactly one) exactly as it does for map-node clicks; standalone, `_blank` keeps the viewer open.

## Sketches (Mermaid)

- Rendered in the viewer DOM (`SketchView`) with `securityLevel: 'loose'` and `theme: 'base'`. `loose` keeps HTML labels and the markup the node-id lookup relies on.
- **Parsing:** the backend parses sketch sources with the same Mermaid and the `MERMAID_CONFIG` (`src/sketch/config.js`) the viewer spreads into its `mermaid.initialize`. A source that parses but fails only at render still shows the error card, and the view's status does not reflect it.
- **Theme:** Mermaid's `themeVariables` come from cc's tokens (`THEME_TOKENS`, `frontend/src/theme/mermaidTheme.ts`). Mermaid parses only hex, rgb and hsl colours and cc's tokens are oklch, so each token is resolved to the sRGB colour the browser paints, through a 1×1 canvas. The sketch re-renders when cc's theme flips.
- **Node click-through** comes only from the view's `nodes` table: the viewer binds its own listeners to the rendered node for each mapped id (`bindNodes`). Validation refuses `click` directives in the source. A mapped `{element}` node is tinted by kind and follows the activation rule; an `{anchor}` node opens its code. Stale ones get a status outline and a badge. Unmapped nodes stay plain.
- **Edge click-through** comes only from the view's `edges` table (`bindEdges`, `frontend/src/renderers/sketch/bindEdges.ts`), in flowchart and state diagrams (`EDGE_FAMILIES`). The mapped edge's drawn path is wrapped in a `role="link"` group with a wide transparent hit stroke, so a thin arrow is easy to hit; a click or Enter opens the anchor's code, as does a click on the edge's label. A stale anchor gives the edge a status outline and a badge (on the label when the edge has one, else at the path's midpoint). An edge is bound only when exactly one drawn path carries its id, so a wrong edge is never linked.
- **Edge ids are resolved from Mermaid's edge list** (`diagramEdges`, `src/sketch/edges.js`), never parsed from rendered strings: flowchart ids (`L_<from>_<to>_<n>`) are ambiguous with `_` in node ids, and a state diagram's `edge<n>` is a counter shared with nodes. The backend's worker and the viewer run the same function over their own Mermaid. The mapping is matched by `from`, `to` and the trimmed, whitespace-collapsed `label` (`matchEdge`). Checked against the bundled Mermaid by `tests/sketch-parse.test.js` and the harness's `sketch-ids` and `sketch-edges` scenarios:

| Family | Edge id source | Rendered |
|---|---|---|
| flowchart | `L_<from>_<to>_<n>`, or the source's own `<id>@` | `path[data-edge="true"][data-id=<edge id>]`; label `g.edgeLabel > g.label[data-id]` when the edge is labelled |
| state | `edge<n>` | same |

- **Edge limitations:** an edge from or to `[*]` (also inside composite states) can't be anchored: Mermaid lists it under synthetic nodes the source does not contain. Edges in class, ER and other diagrams can't be anchored. A label that holds `<` (markup such as `<br>`) or a Mermaid entity code (`#quot;`) can't pick an edge, because the backend's DOM and the browser's read it differently, so such an edge can be anchored only as the only edge between its nodes. Two edges between the same nodes with the same text can't be told apart.
- **Rendered ids → Mermaid ids** (`NODE_ID_PATTERNS`, `frontend/src/renderers/sketch/nodeIds.ts`). Each pattern is anchored at the end of the rendered `<g>` id, so the per-render prefix Mermaid adds is tolerated; Mermaid ids hold no `-` (`MERMAID_ID_RE`), so the capture is exact. Checked against the bundled Mermaid by the harness's `sketch-ids` scenario:

| Diagram type (`diagramType` from `mermaid.parse`) | Rendered node id | Example |
|---|---|---|
| `flowchart`, `flowchart-v2`, `graph` | `…flowchart-<id>-<n>` | `atlas-sketch-1-flowchart-Api-1` |
| `stateDiagram`, `stateDiagram-v2` | `…state-<id>-<n>` | `atlas-sketch-1-state-Paid-3` |
| `classDiagram` | `…classId-<id>-<n>` | `atlas-sketch-1-classId-Order-2` |
| `er` (`erDiagram`) | `…entity-<id>-<n>` | `atlas-sketch-1-entity-CUSTOMER-0` |

- **Any other diagram type** renders with no click-through. When its `nodes` or `edges` table is not empty, a banner says links aren't supported for that type.
- **A source Mermaid cannot parse** shows an error card with Mermaid's message and the source.
