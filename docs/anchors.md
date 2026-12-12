# Anchors: resolution and drift

How an anchor (`{project?, path, symbol?}`, [schema.md](schema.md#anchor)) is found in code, what its status means, and what stamping records. Code: `src/anchors/`.

## Where parsing runs

- Source bytes are fetched through cc's exec (`ops.sh read-files`, one batch of up to `SOURCES_PER_READ_MAX` paths per call, per checkout, a constant number of processes per batch with all headers before the bytes) and parsed in the backend with tree-sitter compiled to WASM. Nothing is needed on the target System but `sh` and coreutils.
- Runtime and grammars both come from `@vscode/tree-sitter-wasm`, so the grammar ABI always matches the runtime.
- `tests/deps.test.js` pins that no package in the locally resolved `package-lock.json` (untracked; `npm install` writes it) has an install script (`hasInstallScript`) and that the runtime dependencies are exactly `@vscode/tree-sitter-wasm` (the grammars), `mermaid` and `happy-dom` (the sketch parser, below); so `npm install` never falls back to a native build. `tests/symbols.test.js` loads every grammar.
- Sketch sources are parsed with the viewer's Mermaid in a worker thread (`src/sketch/`) over a happy-dom `window`, which Mermaid's sanitizer needs at import and which stays in that thread. A parse running past `SKETCH_PARSE_BUDGET_MS` is a parse failure.
- A file larger than `SOURCE_MAX_BYTES` is not parsed. A parse running past `PARSE_BUDGET_MS` is aborted.

## Language table

Owned by `FAMILIES` in `src/anchors/languages.js`: one entry per grammar family, each from its own module under `src/anchors/languages/`. `GRAMMARS`, `LANGUAGES` (extension → grammar), `COMMENT_TYPES` (comment node types, stripped before hashing) and `STRING_TYPES` (string, template and docstring content, never whitespace-normalised) are derived from it, so none is restated here. The entry shape, the query vocabulary, per-family naming rules and how to add a language are in [languages.md](languages.md).

- A file whose extension has a grammar is parsed: its symbols are exact.
- A code file with no grammar (any extension not in `TEXT_FALLBACK_EXCLUDED`, no extension included) is read by an approximate text match ([Approximate results](#approximate-results)).
- A file whose extension is in `TEXT_FALLBACK_EXCLUDED` (prose, markup and data) has no symbols: a `symbol` on it is `unsupported`. It still anchors at file level.

## Qualified names

A definition's qualified name is the chain of names of its enclosing definitions joined with `.` (`definitions`, `src/anchors/definitions.js`).

JavaScript, TypeScript, TSX and Python use a hand-written rule: the node types are `DEFINITION_TYPES.js` and `DEFINITION_TYPES.python`, and `LOCAL_DEFINITION_VALUES` lists the values that make a block-scoped local a definition. Every other family finds its definitions with a tree-sitter query ([languages.md](languages.md#definitions-query)). Rules beyond the type list:

| Family | Rule |
|---|---|
| JS/TS/TSX | the name is the node's `name` field (`property` for `field_definition`); a `variable_declarator` counts only with an identifier name (no destructuring), and only at the top of a module or namespace or when its value is one of `LOCAL_DEFINITION_VALUES` |
| Python | a `function_definition`/`class_definition` inside a `decorated_definition` takes that node's range, decorators included; an `assignment` counts only to an identifier at module or class level |

- `const api = { list() {} }` gives `api` and `api.list`; `class A { #p = 1 }` gives `A.#p`; `namespace N { function f() {} }` gives `N.f`.
- A `variable_declarator` inside a function or block counts only when it holds a function or class: `function f() { const run = () => 1 }` gives `f.run`, but `const data = 1` gives no `f.data`. Two branches that each declare `const data` therefore never make an anchor `ambiguous`. An anchor naming such a data local is `missing`; anchor the enclosing function instead.
- A local that does not count still qualifies the definitions nested in it: `function f() { const api = { list() {} } }` gives `f.api.list` and no `f.api`.
- Function-local assignments do not count in Python.
- Computed and string-literal member names are not definitions.
- Matching is exact. There is no suffix matching: `get` does not find `Store.get`. A missing symbol's reason only suggests near definitions (below); a suggestion never resolves an anchor.
- A getter and setter of the same name share a qualified name, so they are `ambiguous`.
- An overload is `ambiguous` too: anchor the class, or the one definition that has a name of its own. The facts API ([code-facts.md](code-facts.md)) lists each overload with its own signature and line range, in every language (a TypeScript overload signature is a facts member only, never an anchor target).
- A namespace or package (C#, C++, PHP, Java, Go) never qualifies, so same-named types in two namespaces of one file are `ambiguous`. A Rust `mod`, a Ruby `module` and a TypeScript `namespace` do qualify ([languages.md](languages.md#naming-rules-per-family)).

## Hash

`bodyHash` (`src/anchors/symbols.js`): `v2:` + the first 16 hex characters of the sha256 of the normalised body (`HASH_RE`); a text-match anchor's `textHash` carries `t1:` instead ([Approximate results](#approximate-results)). `normalize` turns the definition node's text into lines:

1. each comment node (`COMMENT_TYPES`) inside the body is removed, together with the horizontal whitespace around it: at a line start only the indentation stays, at a line end nothing, elsewhere one space when there was whitespace on either side or when two word characters would otherwise join. A comment spanning lines joins the two halves into one line; a change on it is placed on the source row of the first differing character of a replacement, or the first content character of an inserted or deleted line (`rowAt`), for the hunk header and for `in`. A JSX expression holding only a comment goes with it;
2. CRLF becomes LF and trailing whitespace is stripped from every line;
3. lines that are now empty are dropped.

Steps 2–3 skip every line whose line break is string content (`STRING_TYPES`: a template literal, a docstring or a multi-line string): a blank line or trailing space inside one is a change.

So in a symbol body of a parsed file, and in a whole file whose family is `normalized`, a comment-only or blank-line-only edit is not drift, however inline the comment. A file-level anchor on a file of an `exact` family is whitespace-exact (see below). Indentation still is (Python needs it); text inside a string that looks like a comment is code.

- With no `symbol`, the anchor points at line 1 and the whole file is hashed without a parse, so comments are not stripped. The family's `fileHash` (`FAMILIES`) decides: `exact` (JavaScript, TypeScript, Python) normalises only CRLF → LF and trailing blank lines, because without a parse a string cannot be told from code; `normalized` (every other grammar family) and any file with no grammar apply steps 2–3. A newer grammar family stays `normalized` so that a file-level anchor stamped on one of its files (`.go`, `.cs`, …) before the grammar existed keeps its hash and needs no re-stamp.
- Python docstrings are string nodes, not comments: editing one is drift.
- tree-sitter node indexes are UTF-16 code units, the unit of a JS string, so comment cuts land correctly after non-ASCII text (`tests/symbols.test.js`).
- A comment's own trailing line break is not part of it (`commentRanges`): Rust doc comments end after their line break.
- Hashes compare as plain strings. A `t1:` stamp against a parse-backed `v2:` location (should a grammar ever be added for a text-matched extension) reads `changed`; a re-stamp fixes it.

The **body hash is the drift signal**, not a commit diff:

- Worktree branches are squashed or rebased on merge, so a stamped commit often stops existing.
- Agents stamp before committing, so a commit diff would flag their own change.
- A symbol hash ignores edits elsewhere in the same file, and moving the symbol does not change it.

`verifiedAt.commit` is never compared. It is recorded for display; `ViewStatus.commitReachable` reports whether it is still an ancestor of the checkout's HEAD (`ops.sh commits`), which a rebase or squash makes false. What changed since a stamp comes from the blob ids the stamp records, not from the commit ([What changed](#what-changed)).

### Old-scheme hashes

One of two exceptions to "application code assumes the current format only" (the other: [Arrangement](#arrangement)). Stamps travel with branches, so an atlas stamped before comments were stripped can arrive at any time and no startup migration can reach it.

- A stored hash without the `v2:` marker is an old-scheme hash (`isLegacyHash`, `src/model/schema.js`): sha256 of the body text with CRLF and trailing whitespace normalised, comments and blank lines kept (`legacyBodyHash`).
- `resolveLocations` computes `legacyHash` only for an anchor whose stored hash is unmarked. `anchorStatus` compares an unmarked hash with `legacyHash` and a `v2:` hash with `hash`; the two are never compared across schemes, so there is no false `ok`.
- An unmarked anchor whose code is unchanged stays `ok`. One whose code changed is `changed` with the reason `size unknown: the stamp predates blob ids`.
- Any stamp rewrites the anchors it reaches as `v2:` hashes with a blob id; once every anchor of an atlas has been re-stamped nothing computes `legacyHash` for it.
- `FORMAT_VERSION` is unchanged and there is no file migration ([architecture.md](architecture.md#format-version-and-migrations)).

## Statuses

Worst first; the order is owned by `STATUS_ORDER` (`src/anchors/drift.js`).

| Status | Meaning |
|---|---|
| `missing` | the file is missing, not a regular file, or resolves outside its checkout; or no definition has that name (in a text-matched file: no declaration found by text match) (the reason then suggests up to `SUGGESTIONS_MAX` near definitions of that file, from `nearDefinitions` in `src/anchors/suggest.js`: same tail first, then case-only, then within `SUGGEST_EDITS_MAX` edits) |
| `ambiguous` | more than one definition has that qualified name (an overload, or the same type in two namespaces of one file, included) |
| `changed` | resolved, and the hash differs from the stored one; the `reason` is the size of the change ([What changed](#what-changed)) |
| `unreachable` | the project is unknown, its System is down, cc is unavailable, or the read timed out |
| `unsupported` | a symbol on a file whose extension is in `TEXT_FALLBACK_EXCLUDED` (prose, markup, data), the file is over `SOURCE_MAX_BYTES`, or the parse ran past `PARSE_BUDGET_MS` |
| `differs` | class-view and sequence-view items only: the code has the item but its kind, visibility, signature or relation contradicts the view, or the caller does not make the message's call ([class-views.md](class-views.md#items-and-statuses), [sequence-views.md](sequence-views.md#items-and-statuses)) |
| `planned` | the code is not built yet; only inside a transition: an anchor new to the transition whose file or symbol does not exist ([Planned anchors](#planned-anchors)) |
| `unverified` | resolved, but no hash is stored |
| `ok` | resolved, and the hash matches |

- **Stale** (`STALE`) = `missing`, `ambiguous`, `differs`, `changed`: the description no longer matches the code. `planned` is calm: not stale, and not in `UNSTAMPABLE`; `differs` is in `UNSTAMPABLE`.
- **Class-view and sequence-view anchors are structure-only** (`isStructuralOwner` in `src/model/refs.js`). A resolved class-view anchor (a type, member or relation) or sequence-view anchor (a message's caller, a type participant's type) reads `ok`, never `changed`, and a stamp writes no hash or blob into it ([class-views.md](class-views.md#items-and-statuses), [sequence-views.md](sequence-views.md#items-and-statuses)).
- An **element**'s status is the worst of its anchors; an element without anchors is `ok` (nothing can drift). An element a view shows that does not exist is `missing`; one in a project whose atlas could not be read is `unreachable`.
- A **view**'s status is the worst over its elements and its own anchors (flow step anchors, class-view type, member and relation anchors, sequence-view message anchors and its type participants' anchors, sketch `{anchor}` nodes and edge anchors, canvas `data-atlas-anchor`), and at best `unverified` while the view has no `verifiedAt` (its own arrangement was never reviewed, even if its elements were stamped through another view) or is `rearranged` ([Arrangement](#arrangement)). Drift still shows over `unverified`. A view is `invalid` (`VIEW_STATUSES`) when its own files (a sketch source Mermaid cannot parse included), or the file of an element of this atlas it shows, have an error problem (a conflicted or unparsable element file included).

## Approximate results

A code file with no grammar is read by `textDefinitions.js` ([languages.md → Text fallback](languages.md#text-fallback)): declaration keywords find the definitions, braces or indentation give their extent. It is approximate by design, and says so.

- Every location read this way carries `approximate: true` (`resolveLocations`), and `anchorStatusOf` adds `approximate: true` to the AnchorStatus (and to a conformance anchor item) **only when true**, so a parsed file's replies are unchanged. Text replies append ` — approximate (text match)` ([protocol.md](protocol.md#text-replies)).
- The hash is `t1:` + 16 hex characters of the sha256 of the normalised lines (`textHash`). No comment is stripped and no string is kept, so a comment edit **is** drift: a false alarm is safer than a hidden change. A blank line inside a multi-line string is not drift.
- Resolution otherwise follows the parse path: exact name match, `ambiguous`, `missing` with `absent` (so `planned` works in a transition) and did-you-mean. The reason of a miss reads `no declaration named X found by text match`.
- `describeChanges` reads the stamped blob with the same scan, so a `changed` text-match anchor has a diff.
- Known limits: [languages.md → Text fallback](languages.md#text-fallback).

## Planned anchors

Class-view items (types, members, relations) follow their own rule in a transition, against the same view's base version ([class-views.md](class-views.md#in-a-transition)).

`planned` is inferred, never written: an anchor carries no flag. It exists only in a transition's after picture (a base reply never contains it).

- Inside a transition, an anchor use reads `planned` when it resolves `missing` because its file is absent or no definition has that name (not a path leading outside the checkout or to a non-file), **and** its key (the checkout it reads plus its path and symbol) appears in no anchor of the base picture: the base atlas's element and view anchors, plus, in the cross atlas, the anchors of the external elements its base views show (read from main checkouts, whatever the transition's `links`).
- Every other unresolved anchor stays `missing`: an anchor already known from the base that does not resolve is drift, not a plan.
- The rule covers every anchor position alike: element anchors, flow step anchors, sketch node and edge anchors, canvas `data-atlas-anchor`, and text-matched files alike (a `missing` from the text fallback is `absent` like a parsed one).
- A `planned` reason carries the same did-you-mean suggestions as `missing`, so a misspelt anchor to existing code shows its likely target.
- An element whose worst anchor is `planned` reads `planned`.
- Stamping never sees `planned`: `check {stamp: true}` is refused with a transition.

Conformance (`check` with `transition`) gives a verdict to each anchor use in the transition's own entries and, in a cross transition, in each element a linked transition puts that its after picture shows ([storage.md → Cross transitions](storage.md#cross-transitions)):

| Status | Verdict |
|---|---|
| `planned` | `pending`: the code still to build |
| `missing`, `ambiguous` | `diverged`: the code contradicts the plan |
| `differs` | `diverged`: the code contradicts the plan |
| `unreachable` | `unknown` |
| anything else | `resolved` |

## What changed

A `changed` anchor says how much changed and where, so a one-line edit in a 4,000-line class does not read like a rewrite. Code: `src/anchors/change.js`, `src/anchors/lineDiff.js`.

1. A stamp records each anchor's file as a git **blob id** (the `sha1` git would give those bytes, computed from the bytes the check read), in the anchor's `blob`, or a canvas view's `anchorBlobs`.
2. On a `changed` anchor, `check`, `get_view` and the put replies read that blob back from the checkout's git (`ops.sh read-blobs`, one batch per checkout, two git processes however many blobs), parse it like the current file, find the one definition with the same qualified name (or take the whole file), and normalise it as in [Hash](#hash).
3. The old and current normalised lines are diffed: common prefix and suffix are trimmed, then a longest-common-subsequence diff runs on the middle. A middle with a side over `CHANGE_DIFF_LINES_MAX` lines is counted wholesale.
4. Each changed current line (a pure deletion counts as the next kept line) maps to the innermost definition nested in the anchored symbol that holds it, else to the symbol itself.

Result, on `AnchorStatus` ([protocol.md](protocol.md#shapes)):

- `reason` = `+a −b of N lines, in x, y, z`: `N` is the symbol's current line count, at most three names are listed, then `(+n more)`. Text replies show only this line.
- `change` = `{added, removed, lines, in, diff, truncated}`: `in` lists at most `CHANGE_MEMBERS_MAX` names; `diff` is a unified diff, two context lines, hunk headers carrying source line numbers of each side, cut at a line to `CHANGE_DIFF_BYTES_MAX` bytes (`truncated`).
- The status stays `changed`.

When the size cannot be computed, `change` is null and `reason` is `size unknown: <why>`:

| Why | Case |
|---|---|
| the stamp predates blob ids | no `blob` stored (a stamp from an older code-atlas) |
| the stamped file is not in git | the blob is absent or garbage-collected, the stamp was taken over uncommitted changes (`verifiedAt.dirty`), or there is no git on the System |
| the stamped file is larger than `SOURCE_MAX_BYTES` | |
| parsing the stamped file took longer than `PARSE_BUDGET_MS` | |
| the stamped file has no / N definitions named X | the symbol was renamed or duplicated since |

Limits:

- Blob ids are SHA-1; a SHA-256 repository never has them, so the size is unknown there.
- A git clean/smudge filter (CRLF conversion, LFS) makes git store different bytes than the working file, so the id is not found.
- The recompute right after a stamp does not describe changes: nothing it stamped is `changed`.

## Stamp — `check {stamp: true}`

"I reviewed these views against the code."

- **Refused** `STAMP_REFUSED` (details: `causes[]` with `view`, `reason`, and the offending `problems` or `anchors`; one cause per view and `UNSTAMPABLE` status, worded by `STAMP_CAUSE` in `src/anchors/drift.js`, each anchor entry carrying the resolver's reason and its owner) if any targeted view is `invalid` or reaches a `missing`/`ambiguous` anchor (`UNSTAMPABLE`). Nothing is written.
- **Refused** `ATLAS_INVALID` (details: `TOO_LARGE` problems) if a stamped file would exceed its byte cap; every stamped file is serialised and checked before any is written.
- **Otherwise writes:**
  - the current hash into every resolved anchor the views reach: the anchors of their elements in this atlas, flow step anchors, sketch anchor nodes and edge anchors;
  - the file's git blob id beside each hash: `blob` on the anchor;
  - canvas `anchorHashes` and `anchorBlobs`, rebuilt together from the current `data-atlas-anchor` values (stale keys dropped from both);
  - each targeted view's `verifiedAt` = `{commit: HEAD of the target checkout or null, at: now}`, plus `dirty: true` when one of the checkout's files the view's resolved anchors point at (its elements' included) has uncommitted changes (staged, unstaged or untracked). One `ops.sh head <rel>...` call reads HEAD and the dirtiness of every such file; outside git there is no flag. `verifiedAt.arrangement` = the view's arrangement hash ([Arrangement](#arrangement)).
- In a shared (out-of-tree) atlas, a stamp taken from a worktree also writes `verifiedAt.worktree` and the reply's `stamped.notice` says the stamp re-baselined every checkout (`null` otherwise); a main-checkout stamp writes none ([storage.md → Drift in a shared atlas](storage.md#drift-in-a-shared-atlas)).
- Anchors that are `unreachable` or `unsupported` keep whatever hash and blob they had. A re-stamped old-scheme anchor is rewritten as `v2:`.
- An element's anchor is the truth about the element: stamping it through one view clears its staleness in every view.
- Elements shown in the cross atlas via `<project>:<id>` are not written by a cross-atlas stamp; they are stamped from their own project's atlas.
- `stamped.anchors` counts each anchor written once, however many views reach it.

## Arrangement

What a view shows, as a stamp records it: `arrangementHash(view, source)` (`src/model/arrangement.js`) = `v1:` + the first 16 hex characters of the sha256 of the view's material document and normalised source (`ARRANGEMENT_RE`). A stamp writes it as `verifiedAt.arrangement`. `ViewStatus.rearranged` is true when a stored `arrangement` differs from the current one: the view reads at best `unverified` until it is stamped again, and the text reply says `rearranged since verified <at>`.

- **Material:** every key of the view document except `IMMATERIAL_VIEW_KEYS` (`id`, `title`, `description`, a flow's `style`, and the keys only a stamp writes: `verifiedAt`, `anchorHashes`, `anchorBlobs`), and except `hash` and `blob` at any depth below the top level (the anchors of steps, sketch nodes and sketch edges).
- **Source:** a sketch's or canvas's source counts, normalised as a file without a grammar ([Hash](#hash) steps 2–3: CRLF, trailing whitespace and blank lines are ignored, every other edit counts). A schema view's source is ignored.
- **Order:** object key order is not material; array order is (a reordered `nodes`, `participants` or `steps` is a rearrangement).
- **No stored positions:** maps and flows are laid out when drawn, so a flow's `style` is the only layout-only field of a schema view. Layout written inside a sketch or canvas source counts, since text cannot be split into layout and content.
- **Every route is caught:** the check compares state, so a `put_view`, a merge of an in-tree atlas where two branches each rearranged and stamped one view, and a hand edit all read `rearranged`. `put_view` always carries `verifiedAt` over; it never clears it.
- **Not a rearrangement:** `put_elements` (an element's anchors carry their own hashes) and `delete` (refused `REFERENCED` while a view shows the element).
- **Without `arrangement`:** a stamp that has none is trusted (`rearranged: false`), because stamps travel with branches and no startup migration can reach them. `put_view` records the stored arrangement's hash into such a `verifiedAt` the first time it rewrites the view, so a change made then reads `rearranged`; the next stamp writes the real one.
- **Shared atlas:** the hash depends only on the atlas files, never on a checkout's code. A `put_view` from any checkout makes the view `rearranged` in every checkout, and a stamp from any checkout clears it ([storage.md → Drift in a shared atlas](storage.md#drift-in-a-shared-atlas)).
- Changing what is material means changing `IMMATERIAL_VIEW_KEYS` or the normalisation, and the `v1` marker with it.

## File links

`editorLink` (`fileLink`, `src/links.js`) is a cc open link (code-conductor `docs/plugin-ui.md` → Open links; params: `fileKind` in `shared/linkKinds.ts`):

```
http://cc.internal/#open/file/?project=<p>[&worktree=<w>]&path=<rel>&line=<n>[&endLine=<m>]
```

- `project`/`worktree`: the checkout the anchor was resolved in. This atlas's own anchors use the atlas's project and worktree (none for the main checkout). Anchors of another project (cross atlas, `<project>:<id>` elements, `@<other>/` anchors naming another project) use that project's main checkout; an `@<own>/` anchor is the atlas's own.
- `path`: the anchor path, relative to that checkout's root. Never absolute: cc matches absolute paths only against local projects, so a remote-System project needs the project form.
- The query is built with `URLSearchParams` (form-urlencoded: `/` → `%2F`, space → `+`, `+` → `%2B`); `endLine` only when greater than `line`; no `col`/`endCol`.
- Click behaviour is cc's: one willing file handler opens it, several show a picker, none shows a toast and copies `<path>:<line>[-<endLine>]`, and the atlas view stays.
