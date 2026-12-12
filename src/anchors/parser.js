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

const queries = new WeakMap();

/**
 * The compiled query `source` for `language` (a tree's `language`), cached beside the parser. A query that does not compile
 * throws, naming `family` (the registry test compiles every one, so this never happens at runtime).
 */
export function queryFor(language, source, family) {
  let bySource = queries.get(language);
  if (!bySource) queries.set(language, (bySource = new Map()));
  let q = bySource.get(source);
  if (!q) {
    try {
      q = new TS.Query(language, source);
    } catch (e) {
      throw new Error(`the ${family} query for ${language.name ?? "this grammar"} does not compile: ${e.message}`);
    }
    bySource.set(source, q);
  }
  return q;
}

/** The loaded Language of `grammar` (the registry test compiles each query against it). */
export async function languageOf(grammar) {
  return (await parserFor(grammar)).language;
}
