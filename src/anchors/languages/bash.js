// Bash. Only functions are definitions (a name may hold `-` and `::`); there are no types, no visibility and no namespaces.
const DEFINITIONS = String.raw`
(function_definition name: (word) @name) @definition.function
`;

const FACTS = String.raw`
(command name: (command_name (word) @callee)) @call
(command name: (command_name (word) @_c) . (_) @import.source (#any-of? @_c "source" ".")) @import
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'bash',
  grammars: [{ name: 'bash', wasm: 'bash', extensions: ['.sh', '.bash'] }],
  comments: ['comment'],
  strings: ['string', 'raw_string', 'ansi_c_string', 'translated_string', 'heredoc_body'],
  definitions: DEFINITIONS,
  facts: FACTS,
  fileHash: 'normalized',
};
