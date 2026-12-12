// Java. A package is a statement, never a qualifier: it is the `namespace` of the facts.
const DEFINITIONS = String.raw`
(class_declaration name: (_) @name) @definition.class
(interface_declaration name: (_) @name) @definition.interface
(annotation_type_declaration name: (_) @name) @definition.interface
(enum_declaration name: (_) @name) @definition.enum
(record_declaration name: (_) @name) @definition.record
(method_declaration name: (_) @name) @definition.method
(annotation_type_element_declaration name: (_) @name) @definition.method
(constructor_declaration name: (_) @name) @definition.constructor
(compact_constructor_declaration name: (_) @name) @definition.constructor
(field_declaration declarator: (variable_declarator name: (_) @name)) @definition.field
(constant_declaration declarator: (variable_declarator name: (_) @name)) @definition.constant
`;

const FACTS = String.raw`
(class_declaration superclass: (superclass (_) @supertype.extends)) @of
(_ interfaces: (super_interfaces (type_list (_) @supertype.implements))) @of
(interface_declaration (extends_interfaces (type_list (_) @supertype.extends))) @of
(_ (modifiers ["public" "protected" "private"] @visibility)) @of

(method_invocation !object name: (identifier) @callee) @call
(method_invocation object: (_) @receiver name: (identifier) @callee) @call
(object_creation_expression type: (type_identifier) @callee) @new
(object_creation_expression type: (generic_type (type_identifier) @callee)) @new

(import_declaration [(scoped_identifier) (identifier)] @import.source) @import

(package_declaration [(scoped_identifier) (identifier)] @namespace.name) @namespace.statement
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'java',
  grammars: [{ name: 'java', wasm: 'java', extensions: ['.java'] }],
  comments: ['line_comment', 'block_comment'],
  strings: ['string_literal'],
  opaque: ['object_creation_expression', 'enum_constant'],
  definitions: DEFINITIONS,
  facts: FACTS,
  visibility: {
    words: [['^public$', 'public'], ['^protected$', 'protected'], ['^private$', 'private']],
    defaults: { interface: 'public', '*': 'package' },
  },
  fileHash: 'normalized',
};
