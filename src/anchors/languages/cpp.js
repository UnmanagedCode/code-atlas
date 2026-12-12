// C++ (and C: the cpp grammar parses both, so `.c` and `.h` files use it). Namespaces never qualify; an out-of-line
// `Store::get` is named by its qualifier, an in-class prototype counts only when no definition of that name exists, a
// `template<…>` wrapper widens the range. Destructors, operators, lambdas and macros are not definitions.
const NAME = String.raw`[(identifier) (field_identifier) (qualified_identifier)] @name (#not-match? @name "(^|::)operator\\W")`;
const FUNCTION_DECLARATORS = (head) => [
  `(${head} declarator: (function_declarator declarator: ${NAME}))`,
  `(${head} declarator: (pointer_declarator declarator: (function_declarator declarator: ${NAME})))`,
  `(${head} declarator: (reference_declarator (function_declarator declarator: ${NAME})))`,
];

const DEFINITIONS = [
  ...[['class_specifier', 'class'], ['struct_specifier', 'struct'], ['union_specifier', 'union'], ['enum_specifier', 'enum']]
    .map(([node, kind]) => `(${node} name: (_) @name body: (_)) @definition.${kind}`),
  ...FUNCTION_DECLARATORS('function_definition').map((p) => `${p} @definition.function`),
  ...FUNCTION_DECLARATORS('field_declaration').map((p) => `${p} @prototype.function`),
  ...FUNCTION_DECLARATORS('declaration').flatMap((p) => [`(translation_unit ${p} @prototype.function)`, `(declaration_list ${p} @prototype.function)`]),
  '(field_declaration declarator: (field_identifier) @name) @definition.field',
  '(field_declaration declarator: (pointer_declarator declarator: (field_identifier) @name)) @definition.field',
  '(field_declaration declarator: (reference_declarator (field_identifier) @name)) @definition.field',
  '(alias_declaration name: (_) @name) @definition.type-alias',
  '(type_definition declarator: (type_identifier) @name) @definition.type-alias',
].join('\n');

const FACTS = String.raw`
(class_specifier (base_class_clause [(type_identifier) (qualified_identifier) (template_type)] @supertype.extends)) @of
(struct_specifier (base_class_clause [(type_identifier) (qualified_identifier) (template_type)] @supertype.extends)) @of
(access_specifier) @visibility.section

(call_expression function: (identifier) @callee) @call
(call_expression function: (field_expression argument: (_) @receiver field: (field_identifier) @callee)) @call
(call_expression function: (qualified_identifier scope: (_) @receiver name: (identifier) @callee)) @call
(call_expression function: (template_function name: (identifier) @callee)) @call
(new_expression type: (type_identifier) @callee) @new
(new_expression type: (template_type name: (type_identifier) @callee)) @new

(preproc_include path: (_) @import.source) @import
(using_declaration [(identifier) (qualified_identifier)] @import.source) @import

(namespace_definition name: (_) @namespace.name) @namespace
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'cpp',
  grammars: [{ name: 'cpp', wasm: 'cpp', extensions: ['.cpp', '.cc', '.cxx', '.c++', '.hpp', '.hh', '.hxx', '.h', '.c', '.ipp', '.inl'] }],
  comments: ['comment'],
  strings: ['string_literal', 'raw_string_literal'],
  definitions: DEFINITIONS,
  facts: FACTS,
  nameSeparators: ['::'],
  wrappers: ['template_declaration'],
  constructorNames: ['=owner'],
  visibility: {
    sections: [['^public$', 'public'], ['^protected$', 'protected'], ['^private$', 'private']],
    defaults: { class: 'private', struct: 'public', union: 'public' },
  },
  fileHash: 'normalized',
};
