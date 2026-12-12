// Rust. An `impl` is a scope, not a definition: its type's name leads the names of what it holds. `mod` qualifies. Macros and
// enum variants are not definitions. Leading attributes (`#[derive]`) are part of an item's range.
const DEFINITIONS = String.raw`
(struct_item name: (_) @name) @definition.struct
(enum_item name: (_) @name) @definition.enum
(union_item name: (_) @name) @definition.union
(trait_item name: (_) @name) @definition.trait
(function_item name: (_) @name) @definition.function
(function_signature_item name: (_) @name) @definition.method
(mod_item name: (_) @name body: (_)) @definition.namespace
(type_item name: (_) @name) @definition.type-alias
(const_item name: (_) @name) @definition.constant
(static_item name: (_) @name) @definition.variable
(macro_definition name: (_) @name) @definition.macro
(struct_item body: (field_declaration_list (field_declaration name: (_) @name) @definition.field))
(union_item body: (field_declaration_list (field_declaration name: (_) @name) @definition.field))
(impl_item !trait type: (type_identifier) @name) @scope.type
(impl_item !trait type: (generic_type type: (type_identifier) @name)) @scope.type
(impl_item !trait type: (scoped_type_identifier name: (type_identifier) @name)) @scope.type
(impl_item trait: (_) type: (type_identifier) @name) @scope.trait-impl
(impl_item trait: (_) type: (generic_type type: (type_identifier) @name)) @scope.trait-impl
(impl_item trait: (_) type: (scoped_type_identifier name: (type_identifier) @name)) @scope.trait-impl
`;

const FACTS = String.raw`
(trait_item bounds: (trait_bounds [(type_identifier) (scoped_type_identifier) (generic_type)] @supertype.extends)) @of
(impl_item trait: (_) @supertype.implements) @of
(_ (visibility_modifier) @visibility) @of

(call_expression function: (identifier) @callee) @call
(call_expression function: (scoped_identifier path: (_) @receiver name: (identifier) @callee)) @call
(call_expression function: (field_expression value: (_) @receiver field: (field_identifier) @callee)) @call
(call_expression function: (generic_function function: (identifier) @callee)) @call
(call_expression function: (generic_function function: (scoped_identifier path: (_) @receiver name: (identifier) @callee))) @call
(call_expression function: (generic_function function: (field_expression value: (_) @receiver field: (field_identifier) @callee))) @call

(use_declaration argument: (_) @import.source) @import
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'rust',
  grammars: [{ name: 'rust', wasm: 'rust', extensions: ['.rs'] }],
  comments: ['line_comment', 'block_comment'],
  strings: ['string_literal', 'raw_string_literal'],
  definitions: DEFINITIONS,
  facts: FACTS,
  leadingSiblings: ['attribute_item'],
  visibility: {
    words: [['^pub\\(', 'internal'], ['^pub$', 'public']],
    defaults: { '*': 'private', trait: 'public', 'trait-impl': 'public' },
  },
  fileHash: 'normalized',
};
