// Python. Definitions come from the hand-written rule (definitions.js `python`).
/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'python',
  grammars: [{ name: 'python', wasm: 'python', extensions: ['.py', '.pyi'] }],
  comments: ['comment'],
  strings: ['string_content', 'escape_sequence'],
  definitions: 'python',
  facts: '',
  fileHash: 'exact',
};
