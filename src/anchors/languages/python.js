// Python. Definitions come from the hand-written rule (definitions.js `python`).
const FACTS = String.raw`
(class_definition superclasses: (argument_list [(identifier) (attribute)] @supertype)) @of
(call function: (identifier) @callee) @call
(call function: (attribute object: (_) @receiver attribute: (identifier) @callee)) @call
(import_statement name: (dotted_name) @import.source) @import
(import_statement name: (aliased_import name: (dotted_name) @import.source)) @import
(import_from_statement module_name: (_) @import.source) @import
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'python',
  grammars: [{ name: 'python', wasm: 'python', extensions: ['.py', '.pyi'] }],
  comments: ['comment'],
  strings: ['string_content', 'escape_sequence'],
  definitions: 'python',
  facts: FACTS,
  constructorNames: ['__init__'],
  // PEP 8: a leading underscore (a dunder is public API) marks a name private.
  visibility: { byName: [['^__.*__$', 'public'], ['^_', 'private']], defaults: { '*': 'public' } },
  fileHash: 'exact',
};
