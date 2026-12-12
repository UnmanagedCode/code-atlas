// The one way a source file becomes definitions: resolve.js and change.js both read through it.
import { definitions } from './definitions.js';
import path from 'node:path';
import { TEXT_FALLBACK_EXCLUDED, grammarFor } from './languages.js';
import { parse } from './parser.js';
import { marksOf } from './symbols.js';
import { textDefinitions } from './textDefinitions.js';

/**
 * The definitions of `text` (the file at `filePath`) as `{defs, marks, approximate}` (symbols.js `definitions`, `marksOf`;
 * `approximate` marks a text-match result: the grammar-free fallback), or `{why}` when the file has no symbols (an `unsupported` reason).
 */
export async function readDefinitions(text, filePath, parseOptions = {}) {
  const grammar = grammarFor(filePath);
  if (!grammar) {
    if (TEXT_FALLBACK_EXCLUDED.has(path.posix.extname(filePath).toLowerCase())) return { why: 'no grammar for this file type, so no symbols' };
    return { defs: textDefinitions(text), marks: { comments: [], strings: [] }, approximate: true };
  }
  const tree = await parse(text, grammar, parseOptions);
  if (!tree) return { why: 'parsing took longer than PARSE_BUDGET_MS' };
  try {
    return { defs: definitions(tree, grammar.family), marks: marksOf(tree, grammar.family), approximate: false };
  } finally {
    tree.delete();
  }
}
