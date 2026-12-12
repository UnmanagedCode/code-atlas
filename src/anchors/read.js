// The one way a source file becomes definitions: resolve.js and change.js both read through it.
import { definitions } from './definitions.js';
import { grammarFor } from './languages.js';
import { parse } from './parser.js';
import { marksOf } from './symbols.js';

/**
 * The definitions of `text` (the file at `path`) as `{defs, marks, approximate}` (symbols.js `definitions`, `marksOf`;
 * `approximate` marks a text-match result), or `{why}` when the file has no symbols (an `unsupported` reason).
 */
export async function readDefinitions(text, path, parseOptions = {}) {
  const grammar = grammarFor(path);
  if (!grammar) return { why: 'no grammar for this file type, so no symbols' };
  const tree = await parse(text, grammar, parseOptions);
  if (!tree) return { why: 'parsing took longer than PARSE_BUDGET_MS' };
  try {
    return { defs: definitions(tree, grammar.family), marks: marksOf(tree, grammar.family), approximate: false };
  } finally {
    tree.delete();
  }
}
