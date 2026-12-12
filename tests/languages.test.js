import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFINITION_KINDS, TYPE_KINDS } from '../src/anchors/facts.js';
import { COMMENT_TYPES, FAMILIES, GRAMMARS, LANGUAGES, STRING_TYPES, TEXT_FALLBACK_EXCLUDED } from '../src/anchors/languages.js';
import { languageOf, queryFor } from '../src/anchors/parser.js';

// The language registry (src/anchors/languages.js and languages/): every entry is well-formed, so adding a language is data.

const grammarsOf = (entry) => entry.grammars.map((g) => GRAMMARS[g.name]);
const DEFINITION_CAPTURES = /^(?:definition|prototype)\.(.+)$|^(?:scope\.(?:type|trait-impl)|name|owner|_.*)$/;
const FACT_CAPTURES = /^(?:of|supertype(?:\.(?:extends|implements|embeds|mixes-in))?|visibility(?:\.(?:section|named|target))?|call|new|callee|member\.(?:method|property|name)|receiver|import(?:\.source)?|namespace(?:\.statement|\.name)?|_.*)$/;

test('every extension maps to exactly one grammar, in lower case', () => {
  const seen = new Map();
  for (const entry of Object.values(FAMILIES)) {
    for (const g of entry.grammars) {
      for (const ext of g.extensions) {
        assert.match(ext, /^\.[a-z0-9+]+$/, ext);
        assert.equal(seen.has(ext), false, `${ext} is claimed twice`);
        seen.set(ext, g.name);
      }
    }
  }
  assert.deepEqual(Object.fromEntries(seen), Object.fromEntries(Object.entries(LANGUAGES).map(([ext, g]) => [ext, g.name])));
});

test('each family is keyed by its own id, and its comment and string lists are the derived maps', () => {
  for (const [key, entry] of Object.entries(FAMILIES)) {
    assert.equal(entry.family, key);
    assert.deepEqual(COMMENT_TYPES[key], entry.comments);
    assert.deepEqual(STRING_TYPES[key], entry.strings);
    assert.ok(['exact', 'normalized'].includes(entry.fileHash), key);
  }
});

test('every comment and string node type exists in every grammar of its family', async () => {
  for (const entry of Object.values(FAMILIES)) {
    for (const g of grammarsOf(entry)) {
      const language = await languageOf(g);
      for (const type of [...entry.comments, ...entry.strings]) assert.notEqual(language.idForNodeType(type, true), null, `${g.name}: ${type}`);
    }
  }
});

test('every definitions and facts query compiles for every grammar of its family; captures are in the vocabulary and kinds are known', async () => {
  for (const entry of Object.values(FAMILIES)) {
    for (const g of grammarsOf(entry)) {
      const language = await languageOf(g);
      if (!['js', 'python'].includes(entry.definitions)) {
        const q = queryFor(language, entry.definitions, entry.family);
        for (const name of q.captureNames) {
          assert.match(name, DEFINITION_CAPTURES, `${g.name}: @${name}`);
          const kind = /^(?:definition|prototype)\.(.+)$/.exec(name)?.[1];
          if (kind) assert.ok(DEFINITION_KINDS.includes(kind), `${g.name}: kind ${kind}`);
        }
        assert.ok(q.captureNames.includes('name'), `${g.name}: a definitions query names things`);
      }
      const facts = typeof entry.facts === 'string' ? entry.facts : (entry.facts[g.name] ?? entry.facts.default);
      if (facts) for (const name of queryFor(language, facts, entry.family).captureNames) assert.match(name, FACT_CAPTURES, `${g.name}: @${name}`);
    }
  }
});

test('the type kinds are definition kinds', () => {
  for (const k of TYPE_KINDS) assert.ok(DEFINITION_KINDS.includes(k), k);
});

test('the text fallback exclusion and the grammar extensions are disjoint, and prose and data are excluded', () => {
  for (const ext of TEXT_FALLBACK_EXCLUDED) assert.equal(ext in LANGUAGES, false, ext);
  // The plan's list: every prose, markup and data extension.
  for (const ext of ['.md', '.markdown', '.txt', '.rst', '.adoc', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.xml', '.html', '.htm', '.svg', '.css', '.scss', '.less', '.csv', '.tsv', '.lock', '.log']) assert.ok(TEXT_FALLBACK_EXCLUDED.has(ext), ext);
});
