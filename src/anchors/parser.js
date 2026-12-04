// tree-sitter in the backend: one runtime init, one parser per grammar, loaded on first use.
import { createRequire } from 'node:module';
import { PARSE_BUDGET_MS } from '../limits.js';

const require = createRequire(import.meta.url);
/** @type {typeof import('@vscode/tree-sitter-wasm')} */
const TS = require('@vscode/tree-sitter-wasm');

let ready = null;
const parsers = new Map();

async function parserFor(grammar) {
  ready ??= TS.Parser.init();
  await ready;
  let p = parsers.get(grammar.name);
  if (!p) {
    p = (async () => {
      const parser = new TS.Parser();
      parser.setLanguage(await TS.Language.load(grammar.wasm));
      return parser;
    })();
    parsers.set(grammar.name, p);
  }
  return p;
}

/**
 * The syntax tree of `text`, or null when the parse ran past `budgetMs` (measured with `now`). The caller deletes the
 * tree when done with it.
 */
export async function parse(text, grammar, { budgetMs = PARSE_BUDGET_MS, now = () => performance.now() } = {}) {
  const parser = await parserFor(grammar);
  const start = now();
  const tree = parser.parse(text, null, { progressCallback: () => now() - start > budgetMs });
  if (!tree) parser.reset();
  return tree;
}
