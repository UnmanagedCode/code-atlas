// Which files have symbols (docs/anchors.md → Language table). Grammars are the .wasm files the
// @vscode/tree-sitter-wasm package ships, beside the runtime they are built for. Every language is one entry module under
// languages/; FAMILIES composes them, and every map below is derived from it (docs/languages.md).
import { createRequire } from 'node:module';
import path from 'node:path';
import javascript from './languages/javascript.js';
import bash from './languages/bash.js';
import cpp from './languages/cpp.js';
import csharp from './languages/csharp.js';
import go from './languages/go.js';
import java from './languages/java.js';
import php from './languages/php.js';
import powershell from './languages/powershell.js';
import python from './languages/python.js';
import ruby from './languages/ruby.js';
import rust from './languages/rust.js';

const require = createRequire(import.meta.url);
const wasm = (name) => require.resolve(`@vscode/tree-sitter-wasm/wasm/tree-sitter-${name}.wasm`);

/**
 * @typedef {object} VisibilityConfig
 * @property {Array<[string, string]>} [words] `[regex source, visibility]` pairs tried, in order, on the text of each `@visibility` capture
 * @property {Array<[string, string]>} [sections] the same, for `@visibility.section` and `@visibility.named` captures
 * @property {Array<[string, string]>} [byName] `[regex source, visibility]` pairs tried, in order, on a member's own name
 * @property {Record<string, string>} [defaults] visibility by owner kind (a type kind, `trait-impl`, `type` or `top`); `*` is any other
 *
 * @typedef {object} LanguageEntry
 * @property {string} family the family id; also the key of `COMMENT_TYPES` and `STRING_TYPES`
 * @property {Array<{name: string, wasm: string, extensions: string[]}>} grammars the grammars of the family: `wasm` is the file's name without `tree-sitter-` and `.wasm`
 * @property {string[]} comments comment node types, stripped before hashing
 * @property {string[]} strings string node types: a newline inside one is content
 * @property {string} definitions a tree-sitter query (capture vocabulary: docs/languages.md), or `js` / `python` for the hand-written rule
 * @property {string | {default: string} & Record<string, string>} facts a tree-sitter query for the code facts (docs/code-facts.md), per grammar name when it is an object (`default` for the others)
 * @property {string[]} [nameSeparators] a captured `@name` is split into segments on these
 * @property {string} [nameStrip] a regex source removed from a captured name
 * @property {string[]} [opaque] node types whose subtree holds no definitions (a Java anonymous class body)
 * @property {string[]} [wrappers] a definition whose parent is one of these takes the parent's range
 * @property {string[]} [leadingSiblings] contiguous preceding siblings of these types join a definition's range
 * @property {string[]} [constructorNames] a method so named is a constructor; `=owner` is the name of its own type
 * @property {string[]} [bodyNodes] child node types that start a definition's body when it has no `body` field (signatures)
 * @property {string} [signatureStrip] a regex source removed from the end of a signature (Ruby `def f; end` has no body to cut at)
 * @property {VisibilityConfig} [visibility]
 * @property {'exact' | 'normalized'} fileHash how a whole-file anchor on this family's files is hashed (docs/anchors.md → Hash)
 * @property {boolean} [partialTypes] a type may be declared in parts across files (C# partial): the class draft joins same-symbol, same-namespace declarations (docs/class-views.md → The draft tool)
 */

/** @type {Record<string, LanguageEntry>} */
export const FAMILIES = Object.fromEntries([javascript, python, csharp, java, go, rust, cpp, php, ruby, bash, powershell].map((e) => [e.family, e]));

/** Grammar name → `{name, family, wasm}` (the wasm file's path). */
export const GRAMMARS = {};
/** File extension → grammar. Any other extension has no grammar. */
export const LANGUAGES = {};
export const COMMENT_TYPES = {};
export const STRING_TYPES = {};
for (const entry of Object.values(FAMILIES)) {
  COMMENT_TYPES[entry.family] = entry.comments;
  STRING_TYPES[entry.family] = entry.strings;
  for (const g of entry.grammars) {
    GRAMMARS[g.name] = { name: g.name, family: entry.family, wasm: wasm(g.wasm) };
    for (const ext of g.extensions) {
      if (LANGUAGES[ext]) throw new Error(`extension ${ext} is claimed by two grammars`);
      LANGUAGES[ext] = GRAMMARS[g.name];
    }
  }
}

// The definition node types per grammar family for the hand-written rules (definitions.js): each yields one segment of a
// qualified name.
export const DEFINITION_TYPES = {
  js: [
    'function_declaration', 'generator_function_declaration', 'class_declaration', 'abstract_class_declaration',
    'method_definition', 'field_definition', 'public_field_definition', 'variable_declarator',
    'interface_declaration', 'type_alias_declaration', 'enum_declaration', 'internal_module',
  ],
  python: ['function_definition', 'class_definition', 'assignment'],
};

// The `variable_declarator` value types that make a local (not top-level) `const x = …` a definition: only what holds
// code. A data local would otherwise make an anchor ambiguous when two branches declare the same name.
export const LOCAL_DEFINITION_VALUES = ['arrow_function', 'function_expression', 'generator_function', 'class'];

/** Extensions of prose, markup and data: no symbols and no text fallback (symbols resolve to `unsupported`). */
export const TEXT_FALLBACK_EXCLUDED = new Set([
  '.md', '.markdown', '.txt', '.rst', '.adoc', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
  '.xml', '.html', '.htm', '.svg', '.css', '.scss', '.less', '.csv', '.tsv', '.lock', '.log',
]);

/** The grammar for a path, or null. */
export const grammarFor = (p) => LANGUAGES[path.posix.extname(p).toLowerCase()] ?? null;
