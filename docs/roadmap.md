# Roadmap: v1 units not yet built

The scope still to build. Each unit removes its own section when it lands.

## 1. Viewer page

- Manifest `frontend: {path: "/", navLabel: "Code Atlas", …}` (cc's `validateFrontend` accepts no `name` there; the display name is the manifest's top-level `name`, and the page's own `<title>` and `<h1>` read "Code Atlas"), and `menuItems`: an "Atlas" item at project and worktree scope.
- Stack as in the sibling plugins: Vite, React, Tailwind, radix; `prepare` runs the build so a Library install serves it.
- Static serving with a CSP; the read-only REST routes in [protocol.md → REST surface](protocol.md#rest-surface-built-in-the-viewer-unit), all over `src/ops.js`.
- Renderers:
  - map: React Flow, laid out by elkjs in a lazily loaded worker;
  - flow: a hand-rolled deterministic sequence and swimlane layout;
  - sketch: Mermaid at `securityLevel: 'loose'`, themed from cc tokens; pin, per supported diagram type, how rendered node ids map back to Mermaid ids;
  - canvas: the `canvas` route, the toolkit and the host API in [canvas.md](canvas.md).
- Deep links ([protocol.md → Deep links](protocol.md#deep-links)), drill-down, stale badges, code-editor links.
- A Playwright harness under `harness/playwright/` driving the golden path.

## 2. Convention, skill and `.atlas` scaffold

- `conventions/atlas.md`: a project-scope fragment with a `<!-- cc:skill … -->` part. Rule: when a change adds or alters a flow or component, update or create the affected view; run `check` (and stamp) before hand-off. Worded to degrade gracefully when the scaffold never ran.
- `scaffolds/atlas.md`, modelled on code-wiki's `scaffolds/project-wiki.md`: ask in-tree or linked. For linked: add `/.atlas` to `info/exclude`, append `.atlas` to `LINKS` in `.code-conductor/post-worktree-create.sh`, add the delete hook, and run the create hook by hand for existing worktrees.
- A manifest `conventions` entry for both.
- Tests that pin every tool name the convention text uses against the manifest.
