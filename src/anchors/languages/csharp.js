// C#. Namespaces never qualify (a type in `namespace A.B` is `Store`, not `A.B.Store`): the facts report them apart.
const DEFINITIONS = String.raw`
(class_declaration name: (_) @name) @definition.class
(interface_declaration name: (_) @name) @definition.interface
(struct_declaration name: (_) @name) @definition.struct
(enum_declaration name: (_) @name) @definition.enum
(record_declaration name: (_) @name) @definition.record
(delegate_declaration name: (_) @name) @definition.delegate
(method_declaration name: (_) @name) @definition.method
(constructor_declaration name: (_) @name) @definition.constructor
(property_declaration name: (_) @name) @definition.property
(field_declaration (variable_declaration (variable_declarator name: (_) @name))) @definition.field
(field_declaration (modifier) @_const (variable_declaration (variable_declarator name: (_) @name)) (#eq? @_const "const")) @definition.constant
(event_field_declaration (variable_declaration (variable_declarator name: (_) @name))) @definition.event
(event_declaration name: (_) @name) @definition.event
(local_function_statement name: (_) @name) @definition.function
`;

// A base class, when there is one, comes first, but the syntax cannot tell it from an interface: the first entry of a class
// or record has no relation, every later one is an interface. An interface extends, a struct implements.
const FACTS = String.raw`
(class_declaration (base_list . (_) @supertype)) @of
(class_declaration (base_list . (_) (_) @supertype.implements)) @of
(record_declaration (base_list . (_) @supertype)) @of
(record_declaration (base_list . (_) (_) @supertype.implements)) @of
(interface_declaration (base_list (_) @supertype.extends)) @of
(struct_declaration (base_list (_) @supertype.implements)) @of
(_ (modifier) @visibility) @of

(invocation_expression function: (identifier) @callee) @call
(invocation_expression function: (generic_name (identifier) @callee)) @call
(invocation_expression function: (member_access_expression expression: (_) @receiver name: (identifier) @callee)) @call
(invocation_expression function: (member_access_expression expression: (_) @receiver name: (generic_name (identifier) @callee))) @call
(invocation_expression function: (conditional_access_expression condition: (_) @receiver (member_binding_expression name: (identifier) @callee))) @call
(object_creation_expression type: (identifier) @callee) @new
(object_creation_expression type: (generic_name (identifier) @callee)) @new
(object_creation_expression type: (qualified_name qualifier: (_) @receiver name: (identifier) @callee)) @new

(using_directive !name [(identifier) (qualified_name)] @import.source) @import
(using_directive name: (_) . [(identifier) (qualified_name)] @import.source) @import

(namespace_declaration name: (_) @namespace.name) @namespace
(file_scoped_namespace_declaration name: (_) @namespace.name) @namespace.statement
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'csharp',
  grammars: [{ name: 'csharp', wasm: 'c-sharp', extensions: ['.cs'] }],
  comments: ['comment'],
  strings: ['string_literal', 'verbatim_string_literal', 'raw_string_literal', 'interpolated_string_expression'],
  definitions: DEFINITIONS,
  facts: FACTS,
  visibility: {
    words: [['^public$', 'public'], ['^protected$', 'protected'], ['^private$', 'private'], ['^internal$', 'internal']],
    defaults: { top: 'internal', interface: 'public', '*': 'private' },
  },
  fileHash: 'normalized',
  partialTypes: true,
};
