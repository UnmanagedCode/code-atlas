# Security: a deliberate trusted stance

## Stance

The agents that author atlases already have full control of the machine they run on: they edit code, run commands and publish artifacts. code-atlas therefore **trusts what they write**, as the code-artifact plugin trusts the sites it publishes. Its defences guard against mistakes (a typo writing to the wrong place, a runaway file), not against a hostile author.

## Accepted consequences

| Consequence | Why accepted |
|---|---|
| A canvas runs **same-origin and unsandboxed**, with the reach of any cc plugin page (cc's API included) | the author could do the same from a shell; direct parent access is the simplest click-through |
| Mermaid runs at `securityLevel: 'loose'` | needed for HTML labels and node-id lookup; the author is trusted |
| MCP tools are unauthenticated and do no authorisation | cc's `/mcp` has no auth either; the environment is non-hostile |
| The backend does not refuse cross-site browser requests | its routes serve agents and the viewer on one trusted machine |

## What remains

- **Loopback only:** the backend binds `127.0.0.1` (`start`, `server.js`).
- **Input validation:** ids, element refs, relative anchor paths and symbols ([schema.md](schema.md)); every tool argument (cc checks the manifest `inputSchema`; `src/ops.js` re-checks the common arguments).
- **Write confinement:** writes go only to layout names (`ATLAS_FILE_RE`) inside the target checkout's `.atlas/` (or the data dir's `cross/`); symlinked subdirectories and destination files are refused ([protocol.md → ops.sh contract](protocol.md#opssh-contract)).
- **Read confinement:** source reads stay inside the checkout root and out of `.git`.
- **Caps** on every read, write and parse (`src/limits.js`): file bytes per kind, counts, `SOURCE_MAX_BYTES`, `ATLAS_MAX_BYTES`, `PARSE_BUDGET_MS`, `MCP_BODY_MAX_BYTES`.
- **Read-only REST:** the viewer's routes are `GET`/`HEAD` only, and `api/check` refuses `stamp` ([protocol.md → REST surface](protocol.md#rest-surface)), so no page can change an atlas through the backend.
- **CSP on every response:** the backend sends `VIEWER_CSP` with `nosniff` and `no-referrer` on every response it makes, errors included; the canvas route sends `CANVAS_CSP` instead (`src/http/headers.js`, `src/http/canvasDoc.js`). The viewer's policy allows scripts, workers and frames from its own origin only, and inline styles (React Flow, Mermaid and radix set them).
- **Static files:** only asset-shaped names inside the real `frontend/dist`, never a source map ([protocol.md → The viewer's static files](protocol.md#the-viewers-static-files)).
- **Text rendering:** the viewer renders names, descriptions, labels and cc's `ccProject`/`ccWorktree` as text, never as markup. The rendered Mermaid SVG is the one markup it injects, and the canvas fragment is markup by design; `tests/frontend-guard.test.js` pins that no other module injects markup.
