import assert from 'node:assert/strict';
import test from 'node:test';
import { SYMBOL_RE, SYMBOL_SEGMENT_RE, isSymbol } from '../src/model/schema.js';

// The symbol grammar (src/model/schema.js SYMBOL_RE): it grew for Ruby, PowerShell and Bash names without rejecting or
// accepting differently anything that was valid before.

test('the widened grammar accepts Ruby, PowerShell and Bash names', () => {
  for (const s of ['valid?', 'save!', 'name=', 'Get-Thing', 'lib::build', 'Acme.Billing.Store.valid?', 'Store.name=', 'lib::build.inner']) assert.ok(isSymbol(s), s);
});

test('every symbol that was valid before stays valid', () => {
  for (const s of ['a', 'A', 'a.b', 'Store.get', '#x', 'Store.#cache', 'A.#x.#y', '$a', 'a$b', '_x', 'Util.f', 'a1.b2', 'Svc.run_job']) assert.ok(isSymbol(s), s);
});

test('malformed names stay invalid', () => {
  for (const s of ['-x', 'x-', '?x', 'a..b', 'a:b', '', '.a', 'a.', '1a', 'a b', 'a::', '::a', 'a-', 'a?b', 'a=b.', 'x'.repeat(10_000)]) assert.equal(isSymbol(s), false, s.slice(0, 20));
});

test('a segment is the pattern a qualified name is built from', () => {
  assert.equal(SYMBOL_RE.source, `^${SYMBOL_SEGMENT_RE.source}(?:\\.${SYMBOL_SEGMENT_RE.source})*$`);
  assert.match('lib::build', new RegExp(`^${SYMBOL_SEGMENT_RE.source}$`));
});
