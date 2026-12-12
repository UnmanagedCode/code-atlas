// JavaScript, TypeScript and TSX: one family, three grammars. Definitions come from the hand-written rule (definitions.js `js`).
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
  facts: { default: '', typescript: '', tsx: '' },
  fileHash: 'exact',
};
