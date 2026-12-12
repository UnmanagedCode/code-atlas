# The atlas model

What an agent writes into an atlas, and what the viewer reads. Vocabulary constants live in `src/model/schema.js`; caps in `src/limits.js`; validation in `src/model/validate.js`. Storage layout: [storage.md](storage.md). Anchor resolution and drift: [anchors.md](anchors.md).

An atlas holds **elements** (the things in a system) and **views** (pictures of them). Every element is anchored to code by file and symbol name, never by line.

## Ids

| Rule | Owner |
|---|---|
| Element, view and group ids are lowercase kebab, start with a letter, at most `ID_MAX` characters | `ID_RE`, `isId` |
| Elements and views are separate namespaces: an element and a view may share an id | — |
| A stored file's name is its id: `elements/<id>.json`, `views/<id>.json` | `ID_MISMATCH` |
| Group ids are unique within their view | `GROUP_DUPLICATE` |

## Element — `elements/<id>.json`

Keys, in canonical order (`CANONICAL_KEYS.element`). Any other key is `KEY_UNKNOWN`.

| Key | Type | Rule |
|---|---|---|
| `id` | string | required; see Ids |
| `kind` | string | required; one of `KINDS` (below) |
| `name` | string | required, non-empty, ≤ `NAME_MAX` |
| `description` | string | ≤ `DESCRIPTION_MAX` |
| `technology` | string | C4's technology label, ≤ `NAME_MAX` |
| `tags` | string[] | ≤ `TAGS_MAX` tags, each ≤ `TAG_MAX` |
| `anchors` | Anchor[] | ≤ `ANCHORS_MAX`; the first is the element's primary click target |
| `drill` | string | id of a deeper view in the element's own atlas (drill-down); `DRILL_DANGLING` when no such view. Shown in the cross atlas as `<project>:<id>`, it names a view of that project's atlas ([protocol.md → Drill-down](protocol.md#drill-down)) |

`KINDS` (`src/model/schema.js`):

| Kind | Meaning |
|---|---|
| `actor` | a person or role using the system |
| `ui` | a user-facing surface: page, app, CLI |
| `service` | a running process that serves requests |
| `module` | a code unit inside a process: package, module, class |
| `store` | persistent state: database, file store, cache |
| `queue` | an asynchronous channel: queue, topic, event bus |
| `external` | a system outside this codebase |

## Anchor

An anchor names code by **path and symbol**, never by line.

| Key | Type | Rule |
|---|---|---|
| `project` | string | a cc project name (`PROJECT_RE`, ≤ `PROJECT_NAME_MAX`). Absent = the atlas's own checkout. **Required in the cross-project atlas** (`ANCHOR_PROJECT_REQUIRED`) |
| `path` | string | required; relative POSIX path (`anchorPathProblem`): no leading `/`, no `\`, no control characters, no empty, `.` or `..` segment, no `.git` segment in any letter case, ≤ `ANCHOR_PATH_MAX` |
| `symbol` | string | dotted qualified name (`SYMBOL_RE`, built from `SYMBOL_SEGMENT_RE`): a segment is `#?[A-Za-z_$][\w$]*` (so a JS private member `Store.#cache` is allowed), optionally with `-` or `::` joining further word characters (PowerShell `Get-Thing`, Bash `lib::build`) and one trailing `?`, `!` or `=` (Ruby `valid?`, `name=`); ≤ `SYMBOL_MAX` |
| `hash` | string | `HASH_RE`: a `v2:`-marked hash, a `t1:`-marked text-match hash ([anchors.md → Approximate results](anchors.md#approximate-results)), or an unmarked old-scheme one ([anchors.md → Old-scheme hashes](anchors.md#old-scheme-hashes)). **Written only by `check {stamp: true}`**; the puts ignore it in their input |
| `blob` | string | `BLOB_RE`: the git blob id of the stamped file, from which a later check recovers what changed ([anchors.md → What changed](anchors.md#what-changed)). Written only by stamp; the puts ignore it in their input |

Qualified names per language: [anchors.md](anchors.md#qualified-names).

## Anchor string form

Used by canvas `data-atlas-anchor` attributes, canvas `anchorHashes` keys and every status `ref`. Owner: `src/model/anchorString.js` (`formatAnchor`, `parseAnchor`).

```
[@<project>/]<path>[#<symbol>]
```

- In `<path>`, `%` is written `%25`, `#` is `%23`, and a **leading** `@` is `%40`. No other `%` sequence is allowed (`ANCHOR_STRING_INVALID`).
- The first raw `#` ends the path; everything after it is the symbol (which may itself contain `#`).
- Examples: `src/api.js#Store.get`, `@billing/app/service.py#Service.run`, `docs/c%23/x.md`.

## Views — `views/<id>.json`

Common keys (`VIEW_COMMON_KEYS`):

| Key | Type | Rule |
|---|---|---|
| `id` | string | required |
| `title` | string | required, non-empty, ≤ `TITLE_MAX` |
| `description` | string | ≤ `DESCRIPTION_MAX` |
| `tier` | string | required; one of `TIERS`: `schema`, `sketch`, `canvas` |
| `verifiedAt` | `{commit: string\|null, at: string, dirty?: true, worktree?: string, arrangement?: string}` | exactly these keys; `arrangement` matches `ARRANGEMENT_RE`: the view's arrangement at the stamp ([anchors.md → Arrangement](anchors.md#arrangement)); `worktree` a non-empty string when present, naming the worktree that stamped a shared atlas; `at` an ISO 8601 date-time with seconds and a `Z` or `±hh:mm` offset (`ISO_TIME_RE`); `dirty` present only as `true`, when a stamped file had uncommitted changes at the stamp. Written by `check {stamp: true}`; the one other write is `arrangement`, which `put_view` records into a stamp that has none ([anchors.md → Arrangement](anchors.md#arrangement)); the puts ignore it in their input |

Each tier (and schema `type`) adds its own keys (`VIEW_TIER_KEYS`); a key from another tier is `KEY_UNKNOWN`. Every list in a view is capped at `VIEW_ITEMS_MAX` (`COUNT_EXCEEDED`).

Pick **the most structured tier that fits**: schema before sketch, sketch before canvas.

### Schema tier, `type: "map"` — logical structure (C4-like)

| Key | Type | Rule |
|---|---|---|
| `type` | `"map"` | required |
| `nodes` | ElementRef[] | required; each a known element (`REF_DANGLING`), listed once (`REF_DUPLICATE`) |
| `groups` | Group[] | optional tree |
| `edges` | `{from, to, label?, technology?}[]` | `from`/`to` must be in `nodes` (`NOT_IN_VIEW`) |

Group: `{id, label, kind, members, groups?}` (`CANONICAL_KEYS.group`). `kind` is one of `GROUP_KINDS` (`boundary`, `layer`). `members` are node refs of this view (`NOT_IN_VIEW`); a node is in at most one group anywhere in the tree (`GROUP_OVERLAP`).

Edges are objects so that a provenance key (observed vs claimed) can be added later without a migration. None is defined now.

### Schema tier, `type: "flow"` — functional ordered steps

| Key | Type | Rule |
|---|---|---|
| `type` | `"flow"` | required |
| `style` | string | one of `FLOW_STYLES` (`sequence`, the default, or `swimlane`) |
| `participants` | ElementRef[] | required; lane order; known and listed once |
| `steps` | Step[] | required; in order |
| `fragments` | Fragment[] | optional; boxes steps that branch, repeat or run only sometimes (below) |

Step: `{from, to, label, kind?, note?, anchor?}` (`CANONICAL_KEYS.step`). `from`/`to` are participants (`NOT_IN_VIEW`); `from == to` is a self-step. `label` is required. `kind` is one of `STEP_KINDS` (`sync`, `async`, `reply`). `anchor` is an Anchor: the code that performs the step.

Fragment: `{kind, label, first, last, else?}` (`CANONICAL_KEYS.fragment`), checked by `analyzeFragments(list, n, unit)` (`src/model/fragments.js`), which the viewer's layout also uses to skip what cannot be drawn. A sequence view's fragments range over its messages the same way; `unit` (`'step'` or `'message'`) only names the rows in problem messages.
- `kind` is one of `FRAGMENT_KINDS`: `alt` (alternatives), `opt` (runs only when `label` holds), `loop` (repeats while `label` holds). `label` is required: the condition.
- `first` and `last` are 0-based indexes into `steps`, both inclusive, `0 ≤ first ≤ last < steps.length` (`FIELD_INVALID`). Inserting or removing a step shifts the ranges after it.
- `else` (`[{at, label}]`, `CANONICAL_KEYS.fragmentElse`) is only for `alt`: each entry starts another branch at step `at`, with its own condition. Each `at` is after `first`, at most `last`, and after the one before.
- Fragments nest or lie apart; a partial overlap is `FRAGMENT_OVERLAP` on the later one, as is a fragment crossing an enclosing alt's `else`. Of two equal ranges the earlier in the list is the outer.
- Fragments are part of a flow's arrangement: changing them makes a stamped flow `rearranged`.

### Schema tier, `type: "class"` — types, members and relations

View-local types (stable kebab ids), their members and the relations between them, checked against code facts; hangs under a module or service element through `drill`. Fields, vocabularies, duplicates and statuses: [class-views.md](class-views.md).

### Schema tier, `type: "sequence"` — calls between code-level participants

View-local participants (elements, class-view types `{view, type}`, or actors), ordered messages (`MESSAGE_KINDS`: `sync`, `async`, `return`) each optionally naming the member it calls (`call`) and anchored at the calling method, and fragments over message indexes; each call is checked against the caller's code facts by name. Fields, refs, statuses and name matching: [sequence-views.md](sequence-views.md).

### Sketch tier — Mermaid

- The Mermaid source lives in the sibling file `views/<id>.mmd` (`SOURCE_MISSING` when absent; capped at `SKETCH_SOURCE_BYTES_MAX`).
- `nodes` (required, may be `{}`): an object from Mermaid node id to exactly one of `{element: ElementRef}` or `{anchor: Anchor}`.
- A mapped node id matches `MERMAID_ID_RE` (letters, digits, `_`) and must appear in the source as a whole token (`SKETCH_NODE_ABSENT`). Unmapped Mermaid nodes are allowed.
- `edges` (optional): `[{from, to, label?, anchor}]` (`CANONICAL_KEYS.sketchEdge`), anchoring a flowchart's arrows or a state diagram's transitions at the code that performs them. `from` and `to` are Mermaid node ids (`MERMAID_ID_RE`, whole tokens in the source: `ID_INVALID`, `SKETCH_NODE_ABSENT`); `anchor` is required. `label` is the edge's text: non-empty plain words, at most `LABEL_MAX`, no `<` (`FIELD_INVALID`); it picks one of several edges between the same two nodes.
- An `edges` mapping picks the edge of the source from `from` to `to` (with `label`, compared after collapsing whitespace; without one, the only such edge). Edges are listed from Mermaid's own edge list for the families in `EDGE_FAMILIES` (`src/sketch/families.js`: flowchart, state). The mapping is checked against the parsed source (`SKETCH_EDGE_*`, below). Edge anchors are material to the view's arrangement; their `hash` and `blob` are not.
- Limitation: an edge from or to `[*]` can't be anchored (Mermaid reports those edges under synthetic nodes the source does not contain). Edges in other diagram types, an edge whose label holds `<` or a Mermaid entity code (it can be anchored only as the sole edge between its nodes), and two edges with the same nodes and text can't be anchored either.
- The source must parse with the viewer's Mermaid (`SKETCH_PARSE_ERROR`); `put_view` refuses one that does not, with Mermaid's message.
- A source line starting with `click` is refused (`SKETCH_CLICK_DIRECTIVE`): the `nodes` and `edges` tables are the only source of click-through.

### Canvas tier — free HTML

- The HTML body fragment (markup, `<style>`, `<script>`) lives in `views/<id>.html` (capped at `CANVAS_SOURCE_BYTES_MAX`).
- `data-atlas-el="<ElementRef>"` makes an element link with a stale badge; `data-atlas-anchor="<anchor string>"` makes a code link with a stale badge. Both must be quoted (`"` or `'`); the backend extracts them with a linear, quote-delimited scan (`scanCanvas`, `src/model/refs.js`) and decodes `&amp; &quot; &apos; &#39; &lt; &gt;`.
- `anchorHashes` (`{<anchor string>: hash}`) and `anchorBlobs` (`{<anchor string>: blob id}`): written only by stamp, keyed by the normalised string form; values per `HASH_RE` and `BLOB_RE`.
- Toolkit, host API and rendering: [canvas.md](canvas.md).

## Element refs

| Atlas | Allowed refs |
|---|---|
| project atlas | a bare element id; `<project>:<id>` is `REF_SCOPE` |
| cross-project atlas | a bare id (an element of the cross atlas itself) or `<project>:<id>` (an element of that project's main-checkout atlas) |

Project names cannot contain `:`, so `<project>:<id>` parses unambiguously (`parseRef`, `src/model/refs.js`).

## Atlas marker — `atlas.json`

`{"atlas": FORMAT_VERSION, "title"?: string}`.

- Created by the first write. A non-empty atlas without it is `META_MISSING` (warning).
- Any `atlas` value other than `FORMAT_VERSION` is `FORMAT_UNSUPPORTED`: nothing else is judged, and every write is refused `ATLAS_INVALID`. A future format change hooks a startup migration here; the code assumes the current format only.

## Transition document — `transitions/<id>.json`

A **transition** is a named change set on an atlas: elements and views to add, replace or delete, kept beside the base atlas until the code is built. Overlaying it on the current base gives the **after picture**. Model: `src/model/transition.js`; tools and lifecycle: [protocol.md → Transitions](protocol.md#transitions), [storage.md → Transitions](storage.md#transitions).

Keys, in canonical order (`CANONICAL_KEYS.transition`); maps are written sorted by key (`serialize.transition`). Problems are reported on `transitions/<id>.json` (`validateTransition`).

| Key | Type | Rule |
|---|---|---|
| `id` | string | required; `ID_RE`; equals the file name (`ID_MISMATCH`). Transitions are their own namespace |
| `title` | string | required, non-empty, ≤ `TITLE_MAX` |
| `description` | string | ≤ `DESCRIPTION_MAX` |
| `links` | `{<project>: {worktree?, transition?}}` | **cross atlas only**; in a project atlas `KEY_UNKNOWN`. `<project>` is `PROJECT_RE`; `worktree` a non-empty string, not `@main`; `transition` a transition id (`CANONICAL_KEYS.transitionLink`) |
| `elements` | `{<id>: Entry}` | at most `ELEMENTS_MAX` entries (`COUNT_EXCEEDED`) |
| `views` | `{<id>: ViewEntry}` | at most `VIEWS_MAX` entries |

**Entries** (`CANONICAL_KEYS.transitionEntry`):

- `Entry` is `{base, put: Element}` or `{base, delete: true}`; `ViewEntry` adds `source` (string) beside `put`, for a sketch or canvas. `source` on an element entry is `KEY_UNKNOWN`; on a schema view's entry, or beside `delete`, `FIELD_INVALID`.
- `base` is the fingerprint of the base item when the entry was written (`ITEM_HASH_RE`), or `null` when the base had no such item. Missing: `FIELD_REQUIRED`.
- Exactly one of `put` or `delete` (`FIELD_INVALID`); `delete` is `true`, and a delete with `base: null` is `FIELD_INVALID`.
- `put` documents are stored **unstamped**; the base item's stamps carry over when the transition is evaluated and when it is applied (`carryElementStamps`, `carryViewStamps`).
- **Fingerprint** (`itemHash`): `v1:` + 16 hex of sha256 over the canonical text of the unstamped document, `\0`, and the view's source; an unparsable file is fingerprinted by its raw text. A re-stamp never changes it.

**Validation of the after picture** (`composeAfter`): the base files with each entry's files replaced (put) or removed (delete), read through `fromFiles`, then `validateAtlas` and the sketch checks. Problems in a written file are remapped to `file: "transitions/<id>.json"` and `path: "$.elements.<id>.put…"`, `"$.views.<id>.put…"` or `"$.views.<id>.source[ <position>]"` (a source line, a canvas attribute). The per-kind caps (`TOO_LARGE`) apply to the written files, so apply never writes a file over its cap. A `put.id` that differs from its entry key is that remapped `ID_MISMATCH`.

- `TRANSITION_BYTES_MAX` caps the file; `TRANSITIONS_MAX` caps the transitions per atlas (creating one more is refused `ATLAS_INVALID` with a `COUNT_EXCEEDED` problem).
- `atlas.json` and `FORMAT_VERSION` are unchanged: an atlas without `transitions/` simply has none.
- Base replies never carry a transition's problems: a broken transition never makes the base invalid.

## View diff

What a transition does to a schema view, as the viewer draws it (`src/model/viewDiff.js`, pure, shared with the viewer through `@shared`). A change is one of `CHANGE_KINDS` or null (unchanged). `elementChanges` is `get_view`'s `transition.elements`, so element changes are computed once, by the backend.

- **`diffMap(before, after, elementChanges)`** → `{doc, nodes: {ref: change}, edges: change[]}`.
  - `doc` is after's document plus what only before has: the removed nodes after after's (each in its before group when after has a group with that id), the removed edges after after's. `edges` follows `doc.edges`.
  - A node is `added` or `removed` by membership; one on both sides is `changed` when `elementChanges` says so.
  - Edge identity is `from|to|label`: a new label is a new edge. Same identity with another `technology` is `changed`. Edges sharing an identity pair with a before edge of the same `technology` first, then with the ones left, in order.
- **`diffClass(before, after)`** → `{doc, types: {id: change}, members: {typeId: change[]}, relations: change[]}`. `doc` is after's document plus the removed types (after after's), each type's removed members at their before place and the removed relations (after after's); `members` and `relations` follow `doc`. Types pair by `id`, members by name (an equal normalised signature first, then the rest in order), relations by `from|to|kind`; the pairing is `pairClass(before, after)`, exported and shared with `classCheck.js`. A type is `changed` when its name, kind, description or anchor differs or any member is marked; the members of an added or removed type are unmarked (the type carries the change).
- **`diffFlow(before, after, elementChanges)`** → `{doc, steps: change[], afterIndex: (number|null)[], participants: {ref: change}}`.
  - Steps merge by a longest common subsequence on `from|to|label`. A matched step whose `kind`, `note` or anchor (`project`, `path`, `symbol`; stamps ignored) differs is `changed`. A removed step stays at its before place, ahead of the added steps of the same gap.
  - `afterIndex` maps each merged step to its after index (null for a removed one): what step-anchor lookups use.
  - Participants are after's, each removed one at its before place.
  - `doc.fragments` are after's, their `first`, `last` and `else[].at` remapped onto the merged steps, so a fragment encloses the removed steps inside its range.
- **`diffSequence(before, after, elementChanges)`** → `{doc, participants: {id: change}, messages: change[], afterIndex: (number|null)[]}`.
  - Messages merge as `diffFlow`'s steps (`mergeOrdered`, a longest common subsequence on `from|to|label`); a matched message whose `kind`, `call`, `note` or anchor differs is `changed`. `afterIndex` maps each merged message to its after index (null for a removed one).
  - Participants pair by `id`; one is `changed` when its `name`, `element` or `type` differs, or `elementChanges` marks its element. Removed ones keep their before place.
  - `doc.fragments` are after's, remapped onto the merged messages (`remapFragments`).
- **`pairSequence(before, after)`** → `Map(afterIndex → before message)`: the same pairing, for the transition's per-view planned rule ([sequence-views.md → In a transition](sequence-views.md#in-a-transition)); `before` may be null (nothing pairs).
- Either side may be null: a view the transition adds or removes reads all `added` or all `removed`.

## Problems

`{severity: "error"|"warning", code, file, path, message}`. `file` is atlas-relative; `path` is a JSON path in it (`$.nodes[2]`), a source position (`line 3`) or a canvas attribute (`data-atlas-el[0]`). Codes and severities are owned by `PROBLEM_CODES` (`src/model/validate.js`).

| Code | Severity | Meaning |
|---|---|---|
| `PARSE_ERROR` | error | the file is not a JSON object; its id still counts as present |
| `SKETCH_EDGE_ABSENT` | error | an `edges` mapping that picks no edge of the source (the message lists the labels of the edges between its two nodes); added by `src/sketch/parse.js`, not by `validateAtlas` |
| `SKETCH_EDGE_AMBIGUOUS` | error | an `edges` mapping that picks several edges (no `label` with several edges between the nodes, or equal labels); added by `src/sketch/parse.js`, not by `validateAtlas` |
| `SKETCH_EDGE_UNSUPPORTED` | error | `edges` on a diagram type outside `EDGE_FAMILIES` (`path` is `$.edges`); added by `src/sketch/parse.js`, not by `validateAtlas` |
| `SKETCH_PARSE_ERROR` | error | the sketch source does not parse with the viewer's Mermaid (`message` is Mermaid's; `path` is `$`); added by `src/sketch/parse.js`, not by `validateAtlas` |
| `FORMAT_UNSUPPORTED` | error | `atlas.json` names another format version |
| `META_MISSING` | warning | the atlas has files but no `atlas.json` |
| `FILE_UNEXPECTED` | warning | a link inside the atlas leading out of it, or a view source with no view JSON; ignored |
| `TOO_LARGE` | error | a file over its byte cap (`ELEMENT_BYTES_MAX`, `VIEW_BYTES_MAX`, `SKETCH_SOURCE_BYTES_MAX`, `CANVAS_SOURCE_BYTES_MAX`, `META_BYTES_MAX`, `TRANSITION_BYTES_MAX`); not parsed |
| `COUNT_EXCEEDED` | error | more than `ELEMENTS_MAX` elements, `VIEWS_MAX` views, or `VIEW_ITEMS_MAX` entries in a view list; a transition with more entries than those caps; more than `TRANSITIONS_MAX` transitions |
| `ID_INVALID` | error | an id, ref or Mermaid node id that is not well formed |
| `ID_MISMATCH` | error | a document's `id` differs from its file name, or a transition entry's `put.id` from its key |
| `KEY_UNKNOWN` | error | a key the object (or this tier) does not have; `links` in a project atlas's transition |
| `FIELD_REQUIRED` | error | a required key is missing |
| `FIELD_INVALID` | error | wrong type, enum value or length; a transition entry with both or neither of `put` and `delete`, or a delete with `base: null` |
| `KIND_UNKNOWN` | error | a kind outside its vocabulary: an element `kind` outside `KINDS`, a class-view type or member kind (a relation kind or member `visibility` outside its vocabulary is `FIELD_INVALID`) |
| `CLASS_ITEM_DUPLICATE` | error | a class view's two types with one id, two members of a type with one name and normalised signature, or two relations with one `from\|to\|kind` |
| `PARTICIPANT_DUPLICATE` | error | a sequence view's two participants with one id |
| `ANCHOR_PATH_INVALID` | error | an anchor path breaks the path rules |
| `ANCHOR_SYMBOL_INVALID` | error | an anchor symbol is not a dotted qualified name (`SYMBOL_RE`) |
| `ANCHOR_PROJECT_REQUIRED` | error | a cross-atlas anchor without `project` |
| `ANCHOR_STRING_INVALID` | error | a canvas anchor string (or `anchorHashes` key) that does not parse |
| `REF_DANGLING` | error | an element ref to no element (for `project:id`, checked only when that project's atlas was read); a sequence participant's `type` naming no class view, or no type in it |
| `REF_SCOPE` | error | a `project:id` ref in a project atlas |
| `REF_DUPLICATE` | error | a node or participant listed twice, or two sketch edges picking one Mermaid edge |
| `NOT_IN_VIEW` | error | an edge endpoint, step endpoint or group member that is not a node/participant of the view |
| `GROUP_OVERLAP` | error | a node in more than one group |
| `GROUP_DUPLICATE` | error | a group id used twice in a view |
| `FRAGMENT_OVERLAP` | error | two fragments that partly overlap, or a fragment that crosses an enclosing alt's `else` |
| `DRILL_DANGLING` | error | `drill` names no view |
| `SOURCE_MISSING` | error | a sketch or canvas view without its source file |
| `SOURCE_UNEXPECTED` | warning | a source file the view's tier does not use; ignored |
| `SKETCH_NODE_ABSENT` | error | a mapped Mermaid node id that is not in the source |
| `SKETCH_CLICK_DIRECTIVE` | error | a Mermaid `click` line |

## Not in v1, and where each attaches

| Later | Attaches to |
|---|---|
| review lens (what changed since a view was verified), per anchor: built ([anchors.md → What changed](anchors.md#what-changed)); per view, across elements: not built | `verifiedAt`, the anchors' `blob` |
| observed edges (from traces or static analysis) | a provenance key on edge objects |
| LikeC4 export | element and view ids, `kind`, `drill` (LikeC4's `navigateTo`) |
| transitions that span branches without a link (a transition on one branch naming another branch's transition) | a transition's `links` |
