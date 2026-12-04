// Definitions and their qualified names in a syntax tree (docs/anchors.md → Qualified names), and the body hash.
import { createHash } from 'node:crypto';
import { DEFINITION_TYPES } from './languages.js';

const NAME_RE = /^#?[A-Za-z_$][\w$]*$/;
const DOTTED_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

/** The name a definition node contributes and the node whose text is its body, or null when it is not one. */
function definitionOf(node, family, parentType) {
  const field = (f) => node.childForFieldName(f);
  if (family === 'python') {
    if (node.type === 'assignment') {
      // Module- or class-level only: the nearest enclosing definition is none or a class.
      const left = field('left');
      if (left?.type !== 'identifier' || (parentType && parentType !== 'class_definition')) return null;
      return { name: left.text, body: node };
    }
    const name = field('name')?.text;
    if (!name || !NAME_RE.test(name)) return null;
    const body = node.parent?.type === 'decorated_definition' ? node.parent : node;
    return { name, body };
  }
  let nameNode;
  if (node.type === 'field_definition') nameNode = field('property');
  else nameNode = field('name');
  if (!nameNode) return null;
  if (node.type === 'variable_declarator' && nameNode.type !== 'identifier') return null;
  const name = nameNode.text;
  if (node.type === 'internal_module' ? !DOTTED_RE.test(name) : !NAME_RE.test(name)) return null;
  return { name, body: node };
}

/** Every definition in `tree`: `[{qname, startLine, endLine, text}]`, lines 1-based, in document order. */
export function definitions(tree, family) {
  const types = new Set(DEFINITION_TYPES[family]);
  const out = [];
  const stack = [{ node: tree.rootNode, chain: [], parentType: null }];
  while (stack.length) {
    const { node, chain, parentType } = stack.pop();
    let nextChain = chain;
    let nextParent = parentType;
    if (types.has(node.type)) {
      const def = definitionOf(node, family, parentType);
      if (def) {
        nextChain = [...chain, def.name];
        nextParent = node.type;
        out.push({ qname: nextChain.join('.'), startLine: def.body.startPosition.row + 1, endLine: def.body.endPosition.row + 1, text: def.body.text });
      }
    }
    const kids = node.namedChildren;
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i], chain: nextChain, parentType: nextParent });
  }
  return out;
}

/** sha256 of `text` after CRLF→LF and per-line trailing-whitespace strip, as 16 hex characters. */
export function bodyHash(text) {
  const norm = text.replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/[ \t\r\f\v]+$/, '')).join('\n');
  return createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 16);
}
