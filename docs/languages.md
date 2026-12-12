# Languages: the registry, definitions and the text fallback

How a file type gets symbols. Code: `src/anchors/languages.js` (the registry), `languages/` (one module per family), `definitions.js` (the walk), `textDefinitions.js` (the fallback). Anchors, hashes and statuses are in [anchors.md](anchors.md); what the facts API reads is in [code-facts.md](code-facts.md).

## Registry

`FAMILIES` (`src/anchors/languages.js`) maps a family id to its **entry**, each exported by `src/anchors/languages/<id>.js`. `GRAMMARS`, `LANGUAGES` (extension → grammar), `COMMENT_TYPES`, `STRING_TYPES` and `grammarFor(path)` are derived from it; a family's extensions and comment, string and definition node types come from its entry, and the per-family table below only describes them. `DEFINITION_TYPES` and `LOCAL_DEFINITION_VALUES` (the JavaScript, TypeScript and Python definition rules) and `TEXT_FALLBACK_EXCLUDED` (extensions that are prose, markup or data) are the only other lists there.

| Entry field | Meaning |
|---|---|
| `family` | the family id (the key in `FAMILIES`) |
| `grammars` | `[{name, wasm, extensions}]`: `wasm` is the file name in `@vscode/tree-sitter-wasm` without `tree-sitter-` and `.wasm` |
| `comments` | comment node types, stripped before hashing |
| `strings` | string node types: a newline inside one is content (whole literal nodes for the query families) |
| `definitions` | a tree-sitter query ([below](#definitions-query)), or `js` / `python` for the hand-written rule |
| `facts` | a tree-sitter query for the code facts ([code-facts.md](code-facts.md#facts-query)); an object gives one per grammar name, with `default` |
| `nameSeparators` | a captured `@name` is split into segments on these (`::` in C++ and Ruby) |
| `nameStrip` | a regex source removed from a captured name (PowerShell `^\$`) |
| `opaque` | node types whose subtree holds no definitions (a Java anonymous class body) |
| `wrappers` | a definition whose parent is one of these takes the parent's range (C++ `template_declaration`) |
| `leadingSiblings` | contiguous preceding siblings of these types join a definition's range (Rust `attribute_item`); a comment run between them stays inside, a run before the first is outside |
| `constructorNames` | a method so named is a constructor; `=owner` is the name of its own type |
| `bodyNodes` | child node types that start a body when there is no `body` field (PowerShell `script_block`): signatures end there |
| `signatureStrip` | a regex source removed from the end of a signature (Ruby `def f; end`) |
| `visibility` | `{words, sections, byName, defaults}`, [code-facts.md](code-facts.md#visibility) |
| `fileHash` | `exact` (JavaScript, TypeScript, Python) or `normalized`: how a whole-file anchor is hashed ([anchors.md → Hash](anchors.md#hash)) |
| `partialTypes` | `true` when a type may be declared in parts across files (C# `partial`); `draft_class_view` joins same-symbol, same-namespace declarations into one type ([class-views.md → The draft tool](class-views.md#the-draft-tool)) |

A query is compiled once per grammar and cached beside the parser (`queryFor`, `src/anchors/parser.js`). A query that does not compile throws an error naming the family; `tests/languages.test.js` compiles every query for every grammar of its family, checks every capture name against the vocabulary and every node type in `comments` and `strings` against the grammar, so none reaches runtime.

### Definitions query

One walk (`walkDefinitions`) classifies each node by `node.id`, qualifies names by the chain of enclosing definitions and emits `{qname, startLine, endLine, startIndex, endIndex, text, kind}` in document order. A pattern has exactly one of these captures plus `@name`; when two patterns classify one node, the later pattern in the query wins (a `const` field after a plain field).

| Capture | Meaning |
|---|---|
| `@definition.<kind>` | the definition node; its range is the body. `<kind>` is one of `DEFINITION_KINDS` (`src/anchors/definitions.js`) |
| `@prototype.<kind>` | a declaration without a body (a C++ prototype): counts only when no `@definition` of the file has the same qualified name |
| `@name` | the name node. Several matches on one definition node give one definition per name, all sharing the body (`int a, b;`); a multi-name node qualifies nothing nested |
| `@owner` | a type name that becomes the leading segment and makes the definition a member of that type (the Go receiver) |
| `@scope.type` / `@scope.trait-impl` | a node that counts no definition but whose `@name` qualifies everything nested and owns it (Rust `impl`); `trait-impl` also feeds the visibility defaults |
| `@_…` | helper captures for predicates (`#eq?`, `#match?`, `#any-of?`) |

A captured name is split on `nameSeparators`, loses `nameStrip` and type arguments (`<…>`, `[…]`), and every segment must match `SYMBOL_SEGMENT_RE` (`src/model/schema.js`) or the node is not a definition. Destructors (`~X`) and operators fail it, so they are excluded by name.

JavaScript, TypeScript and Python keep their hand-written rule (`definitionOf`): its scope rules (block-scoped locals that still qualify, decorators) do not fit a query. TypeScript-only node types do not even compile in the JavaScript grammar, which is why `facts` may be given per grammar.

## Naming rules per family

| Family (extensions) | Rules |
|---|---|
| csharp (`.cs`) | a namespace never qualifies, block or file-scoped; same-named types in two namespaces of one file are `ambiguous`; `int a, b;` is two fields; a `const` field is a constant; a property's signature includes its accessor list (`Name { get; set; }`); a local function counts (`Store.Get.Helper`); overloads are `ambiguous`. Not definitions: destructor, operator, conversion operator, indexer, enum members |
| java (`.java`) | a package never qualifies; annotations are inside the range; record compact constructors are constructors. Not definitions: enum constants, lambdas, anonymous-class members |
| go (`.go`) | a method is `Receiver.Method` (pointer and generic receivers resolve to the type name) and belongs to that type even when it is not declared in the file; a struct's fields and an interface's methods qualify by the type; `type X = Y`, `type X int` are type aliases; package-level `var`/`const` only, grouped or not. Not definitions: function-local declarations |
| rust (`.rs`) | `impl Store` and `impl Display for Store` both qualify by `Store`, so two traits' same-named methods are `ambiguous`; `impl path::Type` attaches its members to the last segment (`Type`); `mod` with a body qualifies (kind namespace); leading `#[…]` attributes are inside the range, the doc comment above is not; `macro_rules!` is a macro definition. Not definitions: enum variants |
| cpp (`.cpp .cc .cxx .c++ .hpp .hh .hxx .h .c .ipp .inl`) | a namespace never qualifies; `Store::get` and `a::b::C::m` split on `::`; an in-class prototype counts only when the file has no definition of that name; a `template<…>` takes the template's range; C files are parsed by this grammar. Not definitions: destructors, operators, lambdas, macros |
| php (`.php`) | a namespace never qualifies, `namespace X;` and `namespace X { }` alike; a property is named without its `$` (`Store.count`); class constants count. Not definitions: enum cases, promoted constructor properties |
| ruby (`.rb`) | `class` and `module` qualify; `Acme::Billing::Other` splits; `valid?`, `save!`, `name=` are names; `singleton_class` is transparent (`class << self`); top-level `X = …` is a constant. Not definitions: `attr_*`, metaprogramming |
| bash (`.sh .bash`) | functions only, named by a `word` (`with-dash`, `lib::build`); a nested function is qualified by its outer one |
| powershell (`.ps1 .psm1`) | functions (`Get-Thing`), classes, enums, class methods and properties (`$` stripped: `Store.Count`) |
| javascript, typescript, tsx, python | [anchors.md → Qualified names](anchors.md#qualified-names) |

Every family keeps overloads `ambiguous` as anchors; the facts API lists each overload separately, including a TypeScript overload signature, which is a facts member but not a definition.

## Text fallback

`src/anchors/textDefinitions.js` serves every code file whose extension has no grammar and is not in `TEXT_FALLBACK_EXCLUDED` (files with no extension included). `.md` and the other excluded extensions stay `unsupported`.

1. **Mask** (`maskText`): the content of `"…"`, `"""…"""`, single-line `'…'` (closed on its own line), `//…` and `/*…*/` becomes spaces, newlines and offsets kept. Nested block comments and `#` comments are not handled.
2. **Declarations**: each match of `TEXT_DECLARATION_RE` in the masked text: a keyword of `TEXT_KEYWORDS`, optional generics, an optional Kotlin receiver `Type.`, a name that is a symbol segment (a trailing `?`, `!` or `=` is kept for functions only). A keyword inside parentheses is a parameter, not a declaration. `extension X` is a scope: it counts no definition and qualifies what it holds.
3. **Extent**, scanning from the name while tracking `(`/`[` depth:
   - **braces**: a depth-0 `{` on the declaration, or a next non-blank line starting with `{` (Allman), is brace-matched in the masked text;
   - **indentation**: otherwise, when the next non-blank line is indented deeper, every following line deeper than the declaration line (trailing blank lines excluded);
   - **line**: otherwise the declaration through its depth-0 `;` or the end of its line.

   The range starts at the declaration line's start: annotations on earlier lines are outside it.
4. **Nesting** is by containment and yields qualified names as a grammar walk does. A `val`/`var`/`let`/`const` counts only at top level or directly inside a type, extension, namespace or module, never inside a function.
5. **Resolution** is the parse path's: [anchors.md → Approximate results](anchors.md#approximate-results). The `t1:` hash strips no comment.
6. **Facts** are degraded: [code-facts.md → Text fallback](code-facts.md#text-fallback).

Limits (never silent: the reply says `approximate`):

- A comment edit is drift; a blank line or trailing space inside a multi-line string is not.
- `#` comments and nested block comments are not masked, so a `{` in one can move an extent.
- An annotation above a declaration is outside its range.
- A language without a declaration keyword (Dart methods) only has what a keyword introduces (its classes).
- A declaration inside unbalanced parentheses, or whose braceless body closes at the declaration's own indentation, ends early.

## Adding a language

1. Write `src/anchors/languages/<id>.js` exporting one entry (the shape above): its grammar and extensions, `comments`, `strings`, a `definitions` query, and a `facts` query.
2. Import it in `FAMILIES` (`src/anchors/languages.js`).
3. Add a fixture under `tests/fixtures/languages/` and `tests/lang-<id>.test.js` over it (`tests/_languageHarness.js`): the exact qualified names in document order, line ranges, the comment/string/body edit contract, a same-name pair reading `ambiguous`, the family's specific rules, and the facts deep-equal to a reviewed `<fixture>.facts.json`.
4. Add the grammar's sample to the per-grammar map in `tests/symbols.test.js` (`every grammar loads and parses`).
5. Run `npm test`: `tests/languages.test.js` compiles every query and checks the vocabulary.

No other file lists a language.

## Known limitations

- Text fallback: Kotlin `enum` and `class` on separate lines read as kind `class`; only `enum class` on one line reads as `enum`.
