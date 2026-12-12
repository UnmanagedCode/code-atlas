# Class views

A schema-tier view of `type: "class"`: the types of a component, their members and the relations between them, checked against the code. Types, members and relations are **view-local** (not elements); the view hangs under a `module` or `service` element through that element's `drill`.

Single sources: vocabularies in `src/model/schema.js` (`TYPE_KINDS`, `MEMBER_KINDS`, `VISIBILITIES`, `RELATION_KINDS`), shape checks in `src/model/validate.js` (`checkClass`), conformance in `src/anchors/classCheck.js`, drafting in `src/classDraft.js`, signature comparison in `src/model/signature.js`, the diff in `src/model/viewDiff.js` (`diffClass`).

## Document

```json
{
  "id": "order-model", "title": "Order model", "tier": "schema", "type": "class",
  "types": [
    { "id": "order", "name": "Order", "kind": "class", "description": "…",
      "anchor": { "path": "src/model.ts", "symbol": "Order" },
      "members": [
        { "name": "total", "kind": "method", "visibility": "public", "signature": "total(): Money",
          "anchor": { "path": "src/model.ts", "symbol": "Order.total" } }
      ] }
  ],
  "relations": [
    { "from": "order", "to": "money", "kind": "composes", "label": "…", "anchor": { "path": "src/model.ts", "symbol": "Order" } }
  ]
}
```

- **Type**: `id` (stable kebab id, unique in the view; `route.el` names it), `name`, `kind` (`TYPE_KINDS`), optional `description`, `anchor`, `members`.
- **Member**: `name`, `kind` (`MEMBER_KINDS`), optional `visibility` (`VISIBILITIES`), `signature`, `anchor`. Order is the display order.
- **Relation**: `from`, `to` (type ids of this view), `kind` (`RELATION_KINDS`), optional `label`, `anchor`.
- **Anchors are optional.** A type or member without one is not checked: it reads as the author's claim. A member without its own anchor is looked up by `name` in the type's anchored code.
- **Duplicates** (`CLASS_ITEM_DUPLICATE`): two types with one id; two members of a type with one name and normalised signature (overloads differ by signature); two relations with one `from|to|kind`. `KIND_UNKNOWN` covers a type or member kind outside its vocabulary; a relation kind or visibility outside it is `FIELD_INVALID`.
- **Limit**: `VIEW_ITEMS_MAX` per list (types, members of a type, relations).
- Owners in `AnchorStatus`: `{view, type}`, `{view, type, member}` (member index), `{view, relation}` (relation index).
- **Referenced by sequence views**: a sequence participant's `type: {view, type}` names a type id of this view, so removing or renaming a type it names is refused (`REF_DANGLING`), and deleting the view is refused `REFERENCED` ([sequence-views.md](sequence-views.md)).

## Items and statuses

`check` and `get_view` add `items` to a class view's status: one `AnchorStatus` per type, member and relation that has an anchor (or can be looked up). The view's status is the worst of its anchors (`status.anchors`) and its items. A type whose own anchor does not resolve reads that status in the badge and the Type Inspector: the type badge is the worst of its anchor and its item.

| Status | Item reads it when |
|---|---|
| `ok` | the code has it and agrees |
| `differs` | the code has it, and its kind, visibility, signature or relation contradicts the view |
| `missing` | the code lacks it |
| `unreachable` | the anchor's file cannot be read |
| `unsupported` | the file cannot be parsed or has no grammar and the item needs one (a relation in a text-matched file) |
| `planned` | transition only ([below](#in-a-transition)) |

- **Structure-only rule.** A resolved class-view anchor reads `ok`, never `changed`: a body edit does not move a class view. An element anchored to the same class still reads `changed` (`useStatus` in `src/anchors/drift.js`). A stamp writes no hash or blob into class anchors and does not count them; the view is still stamped (`verifiedAt`).
- **`differs`** is stale and unstampable (`STALE`, `UNSTAMPABLE`): `check {stamp: true}` is refused with `causes[].items` listing them.
- **Approximate facts** (a file read by text match, `approximate: true` on the item): existence only. Signature, visibility and relations are not compared.
- **Overloads** are matched by signature: each view member meets its own overload.
- **TS interface members and overload signatures** are facts members but not anchor definitions: never anchor them. The member without an anchor is looked up by name.
- **Evidence file.** An item's `path` and lines are the file of the code fact it cites: a member's own anchor, else the file of the fact found (a supertype, field, method or call of a relation; a member of the type), else the type's anchor. A relation's own anchor is never evidence. When that file differs from the one in `ref` (another path in the same checkout, or any file of another checkout, written `@project/path`), the item carries `evidencePath` and text replies print `ref (evidencePath:lines)`. An unanchored member is looked up only in the type anchor's file.
- **A type in several files** (a C# partial): its anchor names one declaration, so it resolves to that file's half only, and the type item cites those lines. `check` reads the type anchor's file and the files of member anchors. A member of another half needs its own anchor (the draft writes it), and a relation is found in any half among those files.
- **Known limit:** an empty `impl T for S {}` in another file than `S`, or a C# partial half with no member, is not drafted as a relation, and a relation added by hand for it reads `missing`: check reads the type anchor's file and the files of member anchors only.

### Signatures

Compared as tokens (`signatureMatches`), never by characters, so formatting never differs. The view may omit what precedes the name (visibility, modifiers, declaration keywords, `SIGNATURE_PREFIX_WORDS`); what follows the name must be equal, and a signature the code cut before the name (`SIGNATURE_MAX_CHARS`) is compared on what is known of its start (`compareSignature`: visibility and modifier words aside, a view's text before the name no longer than the known start must equal its end, a longer one must begin with it): a contradiction is `differs`, a compatible start `ok`, and a view that says nothing before the name `unsupported` (nothing decides); an overload that really matches is preferred to a cut one. Two asymmetries of the cut case: modifier words (`static`, `final`, `async`) are not compared, so a view may add one and still read compatible, and a view that abbreviates the long return type to its tail reads `differs`: copy the full declaration, or start the signature at the name; except that a view signature ending in `…` may truncate. A `$` or `#` sigil belongs to the name (PHP, Ruby).

### Relations

Checked in the code's facts of the `from` type: `inherits`/`implements` against its supertypes; `composes`/`aggregates` against its field types; `uses` against its members' signatures and calls. A relation whose target is not a type of the code reads `missing`.

### In a transition

Evaluated in the transition's after picture against the code:

- Each after item is paired with the base version **of the same view** by `pairClass` (`src/model/viewDiff.js`), the pairing the change marks use: a type by `id`, a member by name within its type (an equal signature first, then in order), a relation by `from|to|kind`.
- Unpaired (new) and the code lacks it → `planned`: "not built yet". Paired and the code still matches its base version → `planned`: "still as before: to change".
- A view the base lacks: every item is new. Other base views are never consulted: an item another base view also claims stays that view's drift (`missing` there).
- A member whose own anchor moved is paired by name: planned while the code is still at the base version, `missing` when it matches neither. A renamed type `id` is a new type: its members and relations are new.
- A removed item is not checked.
- `check` conformance gains `items` (class views among the transition's entries): `verdictOf` maps them like anchors; `counts` sum anchors and items. `apply_transition` is refused `TRANSITION_UNBUILT` with `details.items` while one is not `resolved`.

## The draft tool

`draft_class_view` (read-only; `ops.draftClassView`) drafts a view document from code facts, so an agent starts from what the code has:

- Inputs: `view`, optional `title`, and `paths` (files of the checkout) and/or `element` (its anchors name the files), optional `types` (symbols to keep). Refused: the cross atlas, no inputs, too many types (`VIEW_ITEMS_MAX`) or a draft over the view-file size cap.
- Output: `{atlas, view, files, notes}`. `files` lists each file's language, `approximate` and any `skipped` reason. `notes` explain what the draft left out (ambiguous types are drafted without an anchor).
- The draft writes type and member anchors, token-normalised signatures (omitted when the code's signature is cut before the member name), relations from supertypes (`inherits`, `implements`, `composes` for embedded types), `composes` from field types and `uses` from calls, only where a type of the draft is the target. A draft of unchanged code checks with no `missing`, `differs` or diverged item.
- **Partial types.** In a family whose registry entry sets `partialTypes` (C#), declarations of one symbol in one namespace across the drafted files are one type. It is anchored at its declaration in the first drafted file (`paths` order, then the element's anchors), and each member of the other files gets its own anchor. A half in a file not drafted is not seen. Elsewhere, same-named types stay apart (`store`, `store-2`): TS and Python modules, and Go packages that share a name. Facts carry no `partial` modifier, so two non-partial C# types of one name and namespace (two assemblies drafted together) also draft as one. Relations come only from files `check` reads: a half with no drafted member gives no relation, and a note names one that declares supertypes or members.
- The agent then edits (descriptions, labels, `aggregates` which code cannot show) and calls `put_view`. The text reply ends with the document as JSON.

## The viewer

- Renderer: `frontend/src/renderers/class/` — React Flow over an ELK layered layout, top-down, supertypes above their subtypes (`toClassElkGraph.ts`). A type is a box: kind line (`«interface»`), name, a fields compartment, a constructors-and-methods compartment; rows past `TYPE_ROWS_MAX` fold into `+n more`; a row's full text is its `title`.
- Row status shows as a left bar, a dot and a change tag at the row's left, next to the stripe (so it stays in view where the box is cut); a visibility glyph's `title` names the visibility; a type's own stale status as a corner badge. `≈` marks an approximate item (also on map nodes, flow steps and sketches).
- Relations use UML ends (`RELATION_INFO` in `relations.ts`): `inherits` solid + hollow triangle, `implements` dashed + hollow triangle, `composes` filled diamond, `aggregates` hollow diamond, `uses` dashed + open arrow. Diamonds sit at the `from` end.
- A click on a type's header selects it (`route.el` = its id) and opens the **Type Inspector** (members and relations with their statuses and editor links); a click on a member row opens its code (`editorLink`) and selects its type; a row without a link only selects. A click on a relation edge opens its link.
- Fit: a class view never fits below `CLASS_MIN_FIT_ZOOM` (rows stay at least 10px); a larger picture is cropped (`data-atlas-cropped`) and pannable, and while the picture runs past the stage an overview (a React Flow `MiniMap`, bottom right, left of the zoom controls and of an open Inspector) shows where the view is and pans it. The Legend shows Relations first and no Elements section.
- In a transition the Build tab, its badge and the transition bar's chips show one count over concepts: a type, member or relation that is both an anchor and an item is one entry with the worse verdict (`buildState`). `Conformance.counts` (anchors plus items) is the protocol's and is not shown. A relation entry reads `From — kind To` (the item's `label`).
- Transition mode marks types, members and relations from `diffClass` (new, edited, removed ghosts in place); `planned` rows read in italics.
- `render_view` draws class views like maps.
