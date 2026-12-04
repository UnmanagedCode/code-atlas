// Which files have symbols (docs/anchors.md → Language table). Grammars are the .wasm files the
// @vscode/tree-sitter-wasm package ships, beside the runtime they are built for.
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const wasm = (name) => require.resolve(`@vscode/tree-sitter-wasm/wasm/tree-sitter-${name}.wasm`);

// The definition node types per grammar family: each yields one segment of a qualified name (symbols.js).
export const DEFINITION_TYPES = {
  js: [
    'function_declaration', 'generator_function_declaration', 'class_declaration', 'abstract_class_declaration',
    'method_definition', 'field_definition', 'public_field_definition', 'variable_declarator',
    'interface_declaration', 'type_alias_declaration', 'enum_declaration', 'internal_module',
  ],
  python: ['function_definition', 'class_definition', 'assignment'],
};

export const GRAMMARS = {
  javascript: { name: 'javascript', family: 'js', wasm: wasm('javascript') },
  typescript: { name: 'typescript', family: 'js', wasm: wasm('typescript') },
  tsx: { name: 'tsx', family: 'js', wasm: wasm('tsx') },
  python: { name: 'python', family: 'python', wasm: wasm('python') },
};

/** File extension → grammar. Any other extension is file-level only. */
export const LANGUAGES = {
  '.js': GRAMMARS.javascript,
  '.mjs': GRAMMARS.javascript,
  '.cjs': GRAMMARS.javascript,
  '.jsx': GRAMMARS.javascript,
  '.ts': GRAMMARS.typescript,
  '.mts': GRAMMARS.typescript,
  '.cts': GRAMMARS.typescript,
  '.tsx': GRAMMARS.tsx,
  '.py': GRAMMARS.python,
  '.pyi': GRAMMARS.python,
};

/** The grammar for a path, or null. */
export const grammarFor = (p) => LANGUAGES[path.posix.extname(p).toLowerCase()] ?? null;
