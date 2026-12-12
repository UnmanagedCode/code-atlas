// PHP. Namespaces never qualify, in either form: `namespace X;` and `namespace X { … }` are the facts' `namespace`. A property
// is named without its `$`. Enum cases and promoted constructor properties are not definitions.
const DEFINITIONS = String.raw`
(class_declaration name: (_) @name) @definition.class
(interface_declaration name: (_) @name) @definition.interface
(trait_declaration name: (_) @name) @definition.trait
(enum_declaration name: (_) @name) @definition.enum
(function_definition name: (_) @name) @definition.function
(method_declaration name: (_) @name) @definition.method
(property_declaration (property_element (variable_name (name) @name))) @definition.field
(const_declaration (const_element (name) @name)) @definition.constant
`;

const FACTS = String.raw`
(_ (base_clause (_) @supertype.extends)) @of
(_ (class_interface_clause (_) @supertype.implements)) @of
(_ body: (declaration_list (use_declaration [(name) (qualified_name)] @supertype.mixes-in))) @of
(_ (visibility_modifier) @visibility) @of

(function_call_expression function: [(name) (qualified_name)] @callee) @call
(member_call_expression object: (_) @receiver name: (name) @callee) @call
(nullsafe_member_call_expression object: (_) @receiver name: (name) @callee) @call
(scoped_call_expression scope: (_) @receiver name: (name) @callee) @call
(object_creation_expression . [(name) (qualified_name)] @callee) @new

(namespace_use_clause . [(qualified_name) (name)] @import.source) @import
[(require_expression (string (string_content) @import.source))
 (require_once_expression (string (string_content) @import.source))
 (include_expression (string (string_content) @import.source))
 (include_once_expression (string (string_content) @import.source))] @import

(namespace_definition name: (_) @namespace.name body: (_)) @namespace
(namespace_definition name: (_) @namespace.name !body) @namespace.statement
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'php',
  grammars: [{ name: 'php', wasm: 'php', extensions: ['.php'] }],
  comments: ['comment'],
  strings: ['string', 'encapsed_string', 'heredoc', 'nowdoc'],
  definitions: DEFINITIONS,
  facts: FACTS,
  constructorNames: ['__construct'],
  visibility: {
    words: [['^public$', 'public'], ['^protected$', 'protected'], ['^private$', 'private']],
    defaults: { '*': 'public' },
  },
  fileHash: 'normalized',
};
