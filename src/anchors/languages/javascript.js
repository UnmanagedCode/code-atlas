// JavaScript, TypeScript and TSX: one family, three grammars. Definitions come from the hand-written rule (definitions.js `js`);
// the TypeScript grammars add node types (accessibility modifiers, `implements`) a JavaScript query cannot even compile.
const JS_FACTS = String.raw`
; Supertypes of a class.
(_ (class_heritage [(identifier) (member_expression)] @supertype.extends)) @of
; Calls
(call_expression function: (identifier) @callee) @call
(call_expression function: (member_expression object: (_) @receiver property: (_) @callee)) @call
(new_expression constructor: (_) @callee) @new
; Imports
(import_statement source: (string (string_fragment) @import.source)) @import
((call_expression function: (identifier) @_fn arguments: (arguments . (string (string_fragment) @import.source))) @import
  (#eq? @_fn "require"))
`;
const TS_FACTS = String.raw`
; Supertypes of a class.
; Calls
(call_expression function: (identifier) @callee) @call
(call_expression function: (member_expression object: (_) @receiver property: (_) @callee)) @call
(new_expression constructor: (_) @callee) @new
; Imports
(import_statement source: (string (string_fragment) @import.source)) @import
((call_expression function: (identifier) @_fn arguments: (arguments . (string (string_fragment) @import.source))) @import
  (#eq? @_fn "require"))

(_ (class_heritage (extends_clause value: (_) @supertype.extends))) @of
(_ (class_heritage (implements_clause (_) @supertype.implements))) @of
(interface_declaration (extends_type_clause (_) @supertype.extends)) @of
(_ (accessibility_modifier) @visibility) @of

; Members that are not definitions (no anchor targets them): interface members and the overload signatures of a class.
(method_signature name: (_) @member.name) @member.method
(abstract_method_signature name: (_) @member.name) @member.method
(property_signature name: (_) @member.name) @member.property
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'js',
  grammars: [
    { name: 'javascript', wasm: 'javascript', extensions: ['.js', '.mjs', '.cjs', '.jsx'] },
    { name: 'typescript', wasm: 'typescript', extensions: ['.ts', '.mts', '.cts'] },
    { name: 'tsx', wasm: 'tsx', extensions: ['.tsx'] },
  ],
  comments: ['comment', 'html_comment'],
  strings: ['string_fragment', 'escape_sequence'],
  definitions: 'js',
  facts: { default: JS_FACTS, typescript: TS_FACTS, tsx: TS_FACTS },
  constructorNames: ['constructor'],
  visibility: {
    words: [['^public$', 'public'], ['^protected$', 'protected'], ['^private$', 'private']],
    byName: [['^#', 'private']],
    defaults: { '*': 'public' },
  },
  fileHash: 'exact',
};
