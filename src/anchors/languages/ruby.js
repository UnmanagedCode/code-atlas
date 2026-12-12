// Ruby. `module` and `class` qualify, a name like `Acme::Billing::Other` is split on `::`, a setter is `name=`, `singleton_class`
// (`class << self`) is transparent. `attr_*` macros and other metaprogramming are invisible.
const DEFINITIONS = String.raw`
(class name: (_) @name) @definition.class
(module name: (_) @name) @definition.module
(method name: (_) @name) @definition.function
(singleton_method name: (_) @name) @definition.method
(assignment left: (constant) @name) @definition.constant
`;

const MODIFIERS = String.raw`"private" "protected" "public"`;
const FACTS = String.raw`
(class superclass: (superclass (_) @supertype.extends)) @of
(_ body: (body_statement (call method: (identifier) @_m arguments: (argument_list (_) @supertype.mixes-in) (#any-of? @_m "include" "extend" "prepend")))) @of

([(body_statement (identifier) @visibility.section) (program (identifier) @visibility.section)] (#any-of? @visibility.section ${MODIFIERS}))
(call method: (identifier) @visibility.named arguments: (argument_list (simple_symbol) @visibility.target) (#any-of? @visibility.named ${MODIFIERS}))
(call method: (identifier) @visibility.named arguments: (argument_list (method name: (_) @visibility.target)) (#any-of? @visibility.named ${MODIFIERS}))

(call !receiver method: (identifier) @callee) @call
(call receiver: (_) @receiver method: (identifier) @callee (#not-eq? @callee "new")) @call
(call receiver: (_) @callee method: (identifier) @_n (#eq? @_n "new")) @new

(call method: (identifier) @_m arguments: (argument_list . (string (string_content) @import.source)) (#any-of? @_m "require" "require_relative" "load")) @import
`;

/** @type {import("../languages.js").LanguageEntry} */
export default {
  family: 'ruby',
  grammars: [{ name: 'ruby', wasm: 'ruby', extensions: ['.rb'] }],
  comments: ['comment'],
  strings: ['string', 'heredoc_body'],
  definitions: DEFINITIONS,
  facts: FACTS,
  nameSeparators: ['::'],
  constructorNames: ['initialize'],
  signatureStrip: String.raw`\s*;?\s*end`,
  visibility: {
    sections: [['^private$', 'private'], ['^protected$', 'protected'], ['^public$', 'public']],
    defaults: { '*': 'public' },
  },
  fileHash: 'normalized',
};
