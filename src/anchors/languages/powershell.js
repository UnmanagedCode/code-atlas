// PowerShell. A function name may hold `-` (`Get-Thing`); a property is named without its `$`. The first base of a class may
// be its base class or an interface (`class A : B, C`): syntax cannot tell, so it has no relation; any later one is an interface.
const DEFINITIONS = String.raw`
(function_statement (function_name) @name) @definition.function
(class_statement . (simple_name) @name) @definition.class
(enum_statement . (simple_name) @name) @definition.enum
(class_method_definition (simple_name) @name) @definition.method
(class_property_definition (variable) @name) @definition.property
`;

const FACTS = String.raw`
(class_statement . (simple_name) . (simple_name) @supertype) @of
(class_statement . (simple_name) . (simple_name) (simple_name) @supertype.implements) @of

(command command_name: (command_name) @callee) @call
(invokation_expression . (_) @receiver (member_name (simple_name) @callee)) @call

(command command_name: (command_name) @_c command_elements: (command_elements (generic_token) @import.source) (#eq? @_c "Import-Module")) @import
(command command_name: (command_name) @_c command_elements: (command_elements (generic_token) @_kw . (command_argument_sep) . (generic_token) @import.source) (#eq? @_c "using") (#eq? @_kw "module")) @import
(command (command_invokation_operator) command_name: (command_name_expr (command_name) @import.source)) @import
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'powershell',
  grammars: [{ name: 'powershell', wasm: 'powershell', extensions: ['.ps1', '.psm1'] }],
  comments: ['comment'],
  strings: ['string_literal'],
  definitions: DEFINITIONS,
  facts: FACTS,
  nameStrip: String.raw`^\$`,
  constructorNames: ['=owner'],
  bodyNodes: ['script_block'],
  visibility: { defaults: { '*': 'public' } },
  fileHash: 'normalized',
};
