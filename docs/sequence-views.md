# Sequence views

A schema-tier view of `type: "sequence"`: calls between code-level participants, in order, checked against the code by name. Participants and messages are **view-local**; a participant may stand for an element, a type of a class view, or an actor.

Single sources: `MESSAGE_KINDS` and `isCallName` in `src/model/schema.js`, shape checks in `src/model/validate.js` (`checkSequence`, `checkTypeRef`), conformance in `src/anchors/sequenceCheck.js` (`checkSequenceView`, `callMatches`, `calleeNames`, `messageKeys`), participant anchor uses in `src/model/refs.js` (`participantAnchors`), the diff in `src/model/viewDiff.js` (`diffSequence`), fragments in `src/model/fragments.js` (`analyzeFragments`).

## When to use which

| Picture | Use |
|---|---|
| Element-level functional steps (who does what, between components) | a `flow` (its step anchors are drift-hashed) |
| Code-level calls between types or functions, checked against the code | a `sequence` view |
| A picture nobody checks | a Mermaid `sequenceDiagram` sketch |

## Document

```json
{
  "id": "checkout-calls", "title": "Checkout calls", "tier": "schema", "type": "sequence",
  "participants": [
    { "id": "shopper", "name": "Shopper" },
    { "id": "api", "element": "api" },
    { "id": "checkout", "type": { "view": "payment-classes", "type": "checkout" } },
    { "id": "gw", "name": "Card gateway", "type": { "view": "payment-classes", "type": "gateway" } }
  ],
  "messages": [
    { "from": "api", "to": "checkout", "label": "placeOrder(cart)" },
    { "from": "checkout", "to": "gw", "label": "charge the card", "call": "charge",
      "anchor": { "path": "src/checkout.ts", "symbol": "CheckoutService.placeOrder" } },
    { "from": "gw", "to": "checkout", "label": "result", "kind": "return" }
  ],
  "fragments": [{ "kind": "opt", "label": "a card is on file", "first": 1, "last": 2 }]
}
```

- **Participant** `{id, name?, element?, type?}`:
  - `id`: lowercase kebab, unique in the view (`PARTICIPANT_DUPLICATE`).
  - At most one of `element` and `type`.
  - **Element participant**: `element` is an element ref, checked like any view ref (`REF_DANGLING`).
  - **Type participant**: `type` is `{view, type}`, a class view of the same atlas and a type id in it (`REF_DANGLING`: "no class view 'x'", "class view 'x' has no type 'y'").
  - **Actor**: neither ref; `name` is then required.
  - `name` replaces the type's name in a type participant's header; an element participant's header is its element.
  - Two participants may name the same element or type (two instances).
- **Message** `{from, to, label, kind?, call?, note?, anchor?}`:
  - `from`, `to`: participant ids of this view (`NOT_IN_VIEW`).
  - `kind`: one of `MESSAGE_KINDS`; omitted means `sync`.
  - `call`: the member called, one symbol segment (`isCallName`). A `return` names no call.
  - `anchor`: the **calling** method or function, not the callee.
  - Order is the display order; owners and fragments index messages by position.
- **Fragments**: `alt` (with `else`), `opt`, `loop` over message index ranges, exactly as a flow's over steps ([schema.md → Fragments](schema.md)); problems name "message indexes".
- **Checked messages**: only a message with both `call` and an `anchor`, whose `kind` is not `return` (an anchor without a `symbol` reads `unsupported`: anchor the calling method). Any other anchor is still resolved for existence; a message without one is the author's claim.
- **Limit**: `VIEW_ITEMS_MAX` per list (participants, messages, fragments).
- **Cross-view refs**: removing or renaming a class-view type a participant names is refused (`ATLAS_INVALID`, `REF_DANGLING`); deleting the class view is refused `REFERENCED` unless the sequence view goes in the same call.
- Owners in `AnchorStatus`: `{view, message}` (message index), `{view, participant}` (participant id).

## Items and statuses

`check` and `get_view` add `items` to a sequence view's status: one `AnchorStatus` per checked message whose caller anchor resolves. The per-message verdict is its anchor and its item together, the worse of the two.

| Status | The message reads it when |
|---|---|
| `ok` | the caller calls `call` |
| `differs` | the caller exists and does not call it (the reason lists the calls it makes, at most 8, or says it makes none) |
| `missing` | the caller anchor itself is gone (on the anchor; no item) |
| `unsupported` | the caller file is read by text match (`approximate: true`); the anchor has no `symbol`; the caller is a type, field, property, constant or event; or the language collects no calls |
| `unreachable` | the caller's file cannot be read |
| `planned` | transition only ([below](#in-a-transition)) |

- **No item** when the caller anchor reads `missing`, `ambiguous`, `unsupported` or `unreachable`: the anchor already says so.
- **Structure-only rule.** A resolved message or participant anchor reads `ok`, never `changed`: a body edit does not move a sequence view. A stamp writes no hash or blob into them (`isStructuralOwner` in `src/model/refs.js`). An element anchored to the same code still reads `changed`.
- **`differs`** is stale and unstampable: `check {stamp: true}` is refused with `causes[].items` listing them.
- **Type participants** resolve the type's anchor from its class view as a use of the sequence view, owner `{view, participant}`: it gives the header its code link and status. It is never stamped through the sequence view.
- Item `label`: `<from name|id> → <to name|id>: <call>`.

### Name matching

Calls are matched **by name, not type-resolved** (`callMatches`):

- A call fact matches when its callee as written equals `call`, or its last segment does. The callee is whitespace-collapsed with a leading `\` dropped; segments split on `.`, `::`, `->` and `\`.
- The receiver is ignored: a call to any member of that name verifies, whatever its type.
- `new X(…)` counts as a call to `X`.
- The calls searched are the caller definition's own plus those of the local functions and closures nested in its line range, which take their calls away from the enclosing method in code facts. A type code facts reports as a type (`facts.types`, e.g. a local class) declared inside the caller is not the caller's: its members, and anything nested in them, are not searched.
- Known limit: a member of a type code facts cannot name counts for the nearest named definition that encloses it, so its calls verify that definition's messages. This covers a Java anonymous class body, a JS/TS anonymous class expression (`new (class { … })()`) and an object-literal method (`{ m() { … } }`). Telling them apart needs code facts to record a definition's container.
- Not checked: that `call` is a member of the `to` participant's type, or that the caller belongs to the `from` participant.

### In a transition

Evaluated in the transition's after picture against the code; each sequence view is compared with **its own base version** (`ctx.base.views`, kept only when it is the same tier and type):

- A message whose caller anchor is planned reads `planned`: "caller … is not built yet".
- A message that would read `differs` reads `planned` ("not built yet") when the same view's base has no message keyed `<caller anchor key>\0<call>` (`messageKeys`, return messages excluded); a view the base lacks has no keys, so every message is new.
- Editing a message's `label`, `from`, `to` or duplicating it keeps its key: once the code loses the call, it reads `differs`. A new caller anchor or `call` is a new key.
- Otherwise it stays `differs` (verdict `diverged`). A removed message is not checked.
- The same message added to another view does not inherit that view's base: it is new in its own view.
- `check` conformance includes sequence items with class items; `apply_transition` is refused `TRANSITION_UNBUILT` while one is not `resolved`.

## The viewer

- Renderer: `frontend/src/renderers/sequence/` over the flow's sequence layout (`layoutSequence` in `renderers/flow/layoutFlow.ts`) and drawing (`renderers/flow/SequenceDiagram.tsx`): columns per participant, one row per message, headers repeated below a long view.
- Headers:
  - **element**: its node box; a click selects it and opens the Inspector;
  - **type**: `«kind»` and the type name read from its class view, the name linking to the type's code, a "Show in <class view>" button opening the class view at that type; until the class view loads (or when it cannot), `«type»` and the participant's `name`, else the type id;
  - **actor**: a person icon and its name, no link.
- A message label links to its caller's code (`editorLink`), carries the worse of anchor and item status (`data-atlas-status`), a stale badge, `≈` when approximate, and reads in italics when `planned`; its `title` is `ref: reason`.
- **Legibility floor**: the fit never zooms below `SEQ_MIN_FIT_ZOOM`, so every text the picture draws that carries meaning stays at 10px or more: none is drawn below `NOTE_FONT_PX` (labels, notes, message numbers, fragment kinds and guards, header kinds and names, an element header's name, and, inside `.atlas-seq-stage`, status badges and change tags; pinned by `tests/style-guard.test.js`, which also holds the crop chip and pinned names at 10px as declared). A message number's badge is a circle up to two digits and a pill as wide as the digits need from 100 on (`numW`). A larger picture fits its width, starts at the top and is cropped (`data-atlas-cropped`) and pannable. Across, a picture the floor leaves wider than the stage by at most `SPLIT_MAX` (`ZoomStage.tsx`) is centred, overflowing both sides alike; a wider one starts at the left margin, so participant 1 and message 1 stay whole.
- **Drawn label heights**: a label's badge, change tag or `≈` can wrap below its text, which the layout's text measure does not see. `SequenceView` measures each drawn label box before paint and lays out again with those heights (`drawnLabelH`), so every row reserves, and `rowSpan` spans, the label as drawn; the view reports `ready` once the heights have settled.
- **Crop cue**: while cropped, a chip (`data-atlas-crop-cue`, bottom left) says `Messages a–b of N`, with `· participants c–d of M` when lifelines are cut; counts are drawn rows and columns, removed ghosts included. A message counts only when its whole row (number badge, arrow and label box, `rowSpan` in `layoutFlow.ts`) is in view. Once the header row scrolls above the stage, the participants' names are pinned at its top in a `PINNED_H` strip (`data-atlas-pinned-headers`, `cropCue.ts`), and a message must then clear the strip to count.
- Transition mode marks participants and messages from `diffSequence` (new, edited, removed ghosts in place); statuses stay on their own message.
- The Legend shows Elements and the three message kinds.
- `render_view` draws the whole picture (no floor). Its snapshot holds no class view, so type headers in a render show the fallback.
