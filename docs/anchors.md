# Anchors: resolution and drift

How an anchor (`{project?, path, symbol?}`, [schema.md](schema.md#anchor)) is found in code, what its status means, and what stamping records. Code: `src/anchors/`.

## Where parsing runs

- Source bytes are fetched through cc's exec (`ops.sh read-files`, one batch of up to `SOURCES_PER_READ_MAX` paths per call, per checkout) and parsed in the backend with tree-sitter compiled to WASM. Nothing is needed on the target System but `sh` and coreutils.
- Runtime and grammars both come from `@vscode/tree-sitter-wasm`, so the grammar ABI always matches the runtime.
- `tests/deps.test.js` pins that no package in `package-lock.json` has an install script (`hasInstallScript`) and that the runtime dependencies are exactly `@vscode/tree-sitter-wasm` (the grammars), `mermaid` and `happy-dom` (the sketch parser, below); so `npm install` never falls back to a native build. `tests/symbols.test.js` loads every grammar.
- Sketch sources are parsed with the viewer's Mermaid in a worker thread (`src/sketch/`) over a happy-dom `window`, which Mermaid's sanitizer needs at import and which stays in that thread. A parse running past `SKETCH_PARSE_BUDGET_MS` is a parse failure.
- A file larger than `SOURCE_MAX_BYTES` is not parsed. A parse running past `PARSE_BUDGET_MS` is aborted.

## Language table

Owned by `LANGUAGES` (extension → grammar) and `DEFINITION_TYPES` (grammar family → definition node types) in `src/anchors/languages.js`. Any other extension anchors at file level only; a `symbol` on it is `unsupported`.

## Qualified names

A definition's qualified name is the chain of names of its enclosing definitions joined with `.` (`definitions`, `src/anchors/symbols.js`).

The definition node types are `DEFINITION_TYPES.js` and `DEFINITION_TYPES.python`. Rules beyond the type list:

| Family | Rule |
|---|---|
| JS/TS/TSX | the name is the node's `name` field (`property` for `field_definition`); a `variable_declarator` counts only with an identifier name (no destructuring) |
| Python | a `function_definition`/`class_definition` inside a `decorated_definition` takes that node's range, decorators included; an `assignment` counts only to an identifier at module or class level |

- `const api = { list() {} }` gives `api` and `api.list`; `class A { #p = 1 }` gives `A.#p`; `namespace N { function f() {} }` gives `N.f`.
- Local variables inside functions count in JS/TS (`top.inner`); function-local assignments do not count in Python.
- Computed and string-literal member names are not definitions.
- Matching is exact. There is no suffix matching: `get` does not find `Store.get`. A missing symbol's reason only suggests near definitions (below); a suggestion never resolves an anchor.
- A getter and setter of the same name share a qualified name, so they are `ambiguous`.

## Hash

`bodyHash`: sha256 of the definition node's text after CRLF→LF and stripping trailing whitespace from every line, truncated to the length `HASH_RE` requires. With no `symbol`, the whole file is hashed and the anchor points at line 1.

The **body hash is the drift signal**, not a commit diff:

- Worktree branches are squashed or rebased on merge, so a stamped commit often stops existing.
- Agents stamp before committing, so a commit diff would flag their own change.
- A symbol hash ignores edits elsewhere in the same file, and moving the symbol does not change it.

`verifiedAt.commit` is recorded for display and the later review lens; it is never compared.

## Statuses

Worst first; the order is owned by `STATUS_ORDER` (`src/anchors/drift.js`).

| Status | Meaning |
|---|---|
| `missing` | the file is missing, not a regular file, or resolves outside its checkout; or no definition has that name (the reason then suggests up to `SUGGESTIONS_MAX` near definitions of that file, from `nearDefinitions` in `src/anchors/suggest.js`: same tail first, then case-only, then within `SUGGEST_EDITS_MAX` edits) |
| `ambiguous` | more than one definition has that qualified name |
| `changed` | resolved, and the hash differs from the stored one |
| `unreachable` | the project is unknown, its System is down, cc is unavailable, or the read timed out |
| `unsupported` | no grammar for a symbol's file, the file is over `SOURCE_MAX_BYTES`, or the parse ran past `PARSE_BUDGET_MS` |
| `unverified` | resolved, but no hash is stored |
| `ok` | resolved, and the hash matches |

- **Stale** (`STALE`) = `missing`, `ambiguous`, `changed`: the description no longer matches the code.
- An **element**'s status is the worst of its anchors; an element without anchors is `ok` (nothing can drift). An element a view shows that does not exist is `missing`; one in a project whose atlas could not be read is `unreachable`.
- A **view**'s status is the worst over its elements and its own anchors (flow step anchors, sketch `{anchor}` nodes, canvas `data-atlas-anchor`), and at best `unverified` while the view has no `verifiedAt`: its own arrangement was never reviewed, even if its elements were stamped through another view. Drift still shows over `unverified`. A view is `invalid` (`VIEW_STATUSES`) when its own files (a sketch source Mermaid cannot parse included), or the file of an element of this atlas it shows, have an error problem (a conflicted or unparsable element file included).

## Stamp — `check {stamp: true}`

"I reviewed these views against the code."

- **Refused** `STAMP_REFUSED` (details: `causes[]` with `view`, `reason`, and the offending `problems` or `anchors`; one cause per view and `UNSTAMPABLE` status, worded by `STAMP_CAUSE` in `src/anchors/drift.js`, each anchor entry carrying the resolver's reason and its owner) if any targeted view is `invalid` or reaches a `missing`/`ambiguous` anchor (`UNSTAMPABLE`). Nothing is written.
- **Refused** `ATLAS_INVALID` (details: `TOO_LARGE` problems) if a stamped file would exceed its byte cap; every stamped file is serialised and checked before any is written.
- **Otherwise writes:**
  - the current hash into every resolved anchor the views reach: the anchors of their elements in this atlas, flow step anchors, sketch anchor nodes;
  - canvas `anchorHashes`, rebuilt from the current `data-atlas-anchor` values (stale keys dropped);
  - each targeted view's `verifiedAt` = `{commit: HEAD of the target checkout or null, at: now}`.
- Anchors that are `unreachable` or `unsupported` keep whatever hash they had.
- An element's anchor is the truth about the element: stamping it through one view clears its staleness in every view.
- Elements shown in the cross atlas via `<project>:<id>` are not written by a cross-atlas stamp; they are stamped from their own project's atlas.
- `stamped.anchors` counts each anchor written once, however many views reach it.

## Editor links

`editorLink` (`src/links.js`), in code-editor's `code-links` convention:

```
http://cc.internal/#plugin/code-editor/?ccPath=<abs>&ccLine=<n>[&ccEndLine=<m>]
```

- `abs` = the checkout root `ops.sh` echoes (`pwd -P` on the project's System) + `/` + the anchor path.
- `encodeCcPath`: `A–Z a–z 0–9 / . _ -` stay raw; every other UTF-8 byte is `%XX`.
- `ccEndLine` only when greater than `ccLine`.
