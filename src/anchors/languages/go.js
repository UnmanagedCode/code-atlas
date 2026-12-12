// Go. A method's receiver type leads its name (`Store.Get`); a package is the facts' namespace, never a qualifier.
const DEFINITIONS = String.raw`
(function_declaration name: (_) @name) @definition.function
(method_declaration
  receiver: (parameter_list (parameter_declaration type: [
    (type_identifier) @owner
    (generic_type type: (type_identifier) @owner)
    (pointer_type [(type_identifier) @owner (generic_type type: (type_identifier) @owner)])]))
  name: (_) @name) @definition.method
(source_file (type_declaration (type_spec name: (_) @name) @definition.type-alias))
(source_file (type_declaration (type_spec name: (_) @name type: (struct_type)) @definition.struct))
(source_file (type_declaration (type_spec name: (_) @name type: (interface_type)) @definition.interface))
(source_file (type_declaration (type_alias name: (_) @name) @definition.type-alias))
(field_declaration name: (_) @name) @definition.field
(method_elem name: (_) @name) @definition.method
(source_file (const_declaration (const_spec name: (_) @name) @definition.constant))
(source_file (var_declaration (var_spec name: (_) @name) @definition.variable))
(source_file (var_declaration (var_spec_list (var_spec name: (_) @name) @definition.variable)))
`;

const FACTS = String.raw`
(type_spec type: (struct_type (field_declaration_list (field_declaration !name type: (type_identifier) @supertype.embeds)))) @of
(type_spec type: (struct_type (field_declaration_list (field_declaration !name type: (qualified_type) @supertype.embeds)))) @of
(type_spec type: (struct_type (field_declaration_list (field_declaration !name type: (pointer_type (type_identifier) @supertype.embeds))))) @of
(type_spec type: (struct_type (field_declaration_list (field_declaration !name type: (pointer_type (qualified_type) @supertype.embeds))))) @of
(type_spec type: (interface_type (type_elem [(type_identifier) (qualified_type)] @supertype.embeds))) @of

(call_expression function: (identifier) @callee) @call
(call_expression function: (selector_expression operand: (_) @receiver field: (field_identifier) @callee)) @call

(import_spec path: (_) @import.source) @import

(package_clause (package_identifier) @namespace.name) @namespace.statement
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'go',
  grammars: [{ name: 'go', wasm: 'go', extensions: ['.go'] }],
  comments: ['comment'],
  strings: ['interpreted_string_literal', 'raw_string_literal'],
  definitions: DEFINITIONS,
  facts: FACTS,
  visibility: { byName: [['^[A-Z]', 'public'], ['.', 'package']] },
  fileHash: 'normalized',
};
