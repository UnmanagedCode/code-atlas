# Code facts

`codeFacts(text, path, parseOptions?)` in `src/anchors/facts.js`: what a source file declares (types, members, supertypes, imports, calls), read from its syntax tree. It is the internal API the class and sequence views check their elements against. It is pure: it does no I/O, so a caller reads the bytes through the store's `readSources` as `resolve.js` does, and applies the `SOURCE_MAX_BYTES` cap itself.

The JSDoc typedefs in `facts.js` are authoritative; this file mirrors them.

```ts
CodeFacts   = { language: string /* family id, or 'text' */, approximate: boolean,
                types: TypeFact[], declarations: MemberFact[] /* definitions no type owns */,
                imports: ImportFact[] | null }
TypeFact    = { symbol: string /* anchor qualified name */, name: string, kind: TypeKind | null,
                declared: boolean /* its declaration is in this file; false: only members or impls are */,
                namespace: string | null, line: number | null, endLine: number | null,
                supertypes: SupertypeFact[] | null, members: MemberFact[] | null }
MemberFact  = { symbol, name, kind: DefinitionKind | null, visibility: Visibility | null,
                signature: string | null, line, endLine, calls: CallFact[] | null }
SupertypeFact = { name: string /* type arguments stripped, '::' and '\' read as '.', no leading separator */,
                  text: string /* as written, whitespace collapsed */,
                  relation: 'extends' | 'implements' | 'embeds' | 'mixes-in' | null, line }
CallFact    = { callee: string, receiver: string | null /* null: a bare call */, kind: 'call' | 'new', line }
ImportFact  = { source: string /* module, namespace or path as written, quotes and <> stripped */, line }
Visibility  = 'public' | 'protected' | 'private' | 'internal' | 'package'
```

The result is `{unsupported: reason}` for the same files `readDefinitions` gives a `{why}` for (an excluded extension, a parse past `PARSE_BUDGET_MS`).

## Unknown is one rule

- **`null` means "cannot know"**: the language or the text fallback gives no reading, or the concept does not exist in the language.
- **`[]` means "known none"**, and a namespace `''` means "known global".
- Nothing is guessed. Where syntax cannot decide, the field is `null`; the only convention-based reading is Python's PEP 8 underscore rule for visibility.

Which fields are `null` for which language:

| Family | `supertypes` relations | `visibility` | `namespace` | `calls` | `imports` |
|---|---|---|---|---|---|
| javascript, typescript, tsx | `extends`; TS adds `implements` (interfaces `extends`) | `#x` private; TS `accessibility_modifier`; else public | `null` | yes | `import` and `require('…')` |
| python | bases, relation `null` (a base class or a mixin) | PEP 8: dunder public, `_x` private, else public | `null` | yes | `import`, `from … import` |
| csharp | first base of a class or record `null` (class or interface?), later ones `implements`; interface `extends`; struct `implements` | modifiers; default private, interface members public, top-level type internal | `namespace` (block) or file-scoped, `.`-joined | yes (`new` for object creation) | `using` (an alias reads its target) |
| java | `extends`, `implements`; interface `extends` | modifiers; default `package`, interface members public | the `package` | yes (`new`) | `import` |
| go | `embeds` (embedded fields and interfaces) | `^[A-Z]` public, else `package` | the `package` | yes | `import` paths |
| rust | trait bounds `extends`; `impl Trait for T` `implements` (on `T`) | `pub` public, `pub(…)` internal, default private, trait and trait-impl members public | `null` | yes; macros are not calls | `use` |
| cpp | base classes `extends` | access sections; class default private, struct and union public; out-of-line members `null` | enclosing `namespace` blocks, `.`-joined; anonymous contributes nothing | yes (`new`) | `#include`, `using` |
| php | `extends`, `implements`, trait `use` is `mixes-in` | modifiers; default public | `namespace` (either form) | yes (`new`) | `use` and `require`/`include` with a string |
| ruby | superclass `extends`; `include`/`extend`/`prepend` `mixes-in` | sections, `private :x`, `private def`; default public | `null` | yes; a bare identifier is not a call; `X.new` is `new` | `require`, `require_relative`, `load` with a string |
| bash | no types: `types` is `[]` | `null` | `null` | every command | `source`, `.` |
| powershell | first base `null` (class or interface?), later ones `implements` | public | `null` | commands and method invocations | `Import-Module`, `using module`, dot-sourcing |
| text (fallback) | `null` | explicit `public`/`private`/`protected`/`internal` word only, else `null` | `null` | `null` | `null` |

`supertypes` is `null` for a family with no supertype concept (Bash) and an array otherwise. `members` is always an array.

## Derivation rules

- **Kinds**: `DEFINITION_KINDS` (class, interface, struct, enum, trait, protocol, record, union, module, namespace, delegate, type-alias, function, method, constructor, field, property, constant, event, variable, macro) and `TYPE_KINDS` (the first nine) are exported from `facts.js`. A type's `kind` is `null` when `declared` is `false`.
- **Ownership**: a definition is a member of a type when its innermost container is a type definition, an `@owner` capture, an `@scope.*` capture, or its split name's qualifier (C++ `Store::get`) is a type declared in the file. Every other definition is a `declarations` entry with its full symbol (a function, an object-literal method, `a::b::C::m` whose type is not declared here). A nested type is a `TypeFact` of its own, not a member. A member whose type is not declared in the file creates a `TypeFact` with `declared: false`.
- A `function` member is reported as `method`; a method named per `constructorNames` is a `constructor`.
- **Signature**: the definition node's text before its `body` field (or before the first `bodyNodes` child, or a function-valued declarator's own body), comments removed, whitespace collapsed, one trailing `{`, `:`, `;`, `=>`, `=` dropped, cut at `SIGNATURE_MAX_CHARS` (`src/limits.js`, the cut text ends with `…` and stays within the cap). A field's signature is its whole declaration. It starts at the definition node, never at a wrapper or leading attribute.
- **Overloads** are separate `MemberFact`s in every language, each with its own signature and line range. They are `ambiguous` as anchors ([anchors.md](anchors.md#qualified-names)).
- **TypeScript signature members**: an interface's `method_signature` and `property_signature`, a class's overload signatures (`method_signature`, `abstract_method_signature`) are `MemberFact`s (kind `method` or `property`, own signature and line range, visibility by the usual rule) but **not definitions**: no anchor resolves to them and no hash covers them (`I.m` is `missing`; an overload anchor stays `ambiguous` through its implementation). Call, construct and index signatures have no name and are not listed, and neither are computed (`[Symbol.iterator]`) or string-literal (`"a-b"`) member names, which are not definitions either.
- **Calls** go to the innermost definition holding the call. A call outside every definition, inside a type's body outside its members, or inside a field-like definition (field, constant, variable, property, event) is not reported, and such a member's `calls` is `[]`. `receiver` is whitespace-collapsed and cut at `CALL_RECEIVER_MAX_CHARS` with `…`.
- **Namespace**: the joined names of the enclosing block captures, else the nearest preceding statement capture, else `''`; normalised to `.`. A type's namespace never qualifies its `symbol`: same-named types in two namespaces of one file share one `TypeFact` (and are `ambiguous` as anchors).
- A `TypeFact` that two definitions share a symbol (a C# partial class) is one fact: the first definition gives `line`, the supertypes are merged. Across files each file has its own `TypeFact`; the class draft joins them ([class-views.md → The draft tool](class-views.md#the-draft-tool)).

## Facts query

The entry's `facts` query ties captures to definitions through `@of`, the definition node (or an `@scope.*` node of the definitions query).

| Capture | Meaning |
|---|---|
| `@of` | ties the pattern to a definition node |
| `@member.method` / `@member.property` + `@member.name` | a member the definitions rule does not make a definition; owned by the nearest enclosing type definition, listed in document order, never an anchor target |
| `@supertype` / `@supertype.<relation>` | a supertype of `@of`; bare `@supertype` gives `relation: null`; a duplicate (same node and relation) is dropped |
| `@visibility` | a modifier node of `@of`; its text is matched against `visibility.words` in capture order, the first hit wins |
| `@visibility.section` | a sibling marker (C++ `access_specifier`, Ruby bare `private`) that sets the visibility of the following siblings |
| `@visibility.named` + `@visibility.target` | Ruby `private :a, :b`: sets the visibility of the named members of the enclosing type |
| `@call` / `@new` + `@callee` (+ `@receiver`) | a call site; the same node is reported once |
| `@import` + `@import.source` | an import |
| `@namespace` / `@namespace.statement` + `@namespace.name` | a namespace or package, block form or statement form |

### Visibility

Order: `@visibility`, then `@visibility.named`, then the nearest `@visibility.section`, then `byName` (first matching `[regex, visibility]` pair on the member's name), then `defaults[ownerKind]` (`*` is any other kind), where `ownerKind` is the container's kind (a type kind, `trait-impl`, `type` for an inherent impl, or `top`). Otherwise `null`. A family without a `visibility` entry (Bash) is `null` throughout.

## Text fallback

For a code file with no grammar (`language: 'text'`, `approximate: true`), from `textFacts` (`src/anchors/textDefinitions.js`): types and members from the scan, `kind` from the keyword (a `fun` member is a `method`); `extension X` creates a `TypeFact` with `declared: false`; `visibility` only from an explicit modifier word in the declaration's own prefix; `signature` is the declaration's text from its line start to the first `{` (a brace in a string or comment does not count) or the end of its line; `supertypes`, `calls`, `imports` and `namespace` are `null`. See [languages.md → Text fallback](languages.md#text-fallback).

## Tests

`tests/lang-<family>.test.js` deep-equals each family's facts against `tests/fixtures/languages/<fixture>.facts.json`, which pins every `null` in the table above; `tests/facts.test.js` covers JavaScript, TypeScript and Python, the cuts and the `unsupported` passthrough; `tests/text-fallback.test.js` the degraded facts.
