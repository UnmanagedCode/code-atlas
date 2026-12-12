import assert from 'node:assert/strict';
import test from 'node:test';
import { contractTests, expectedFacts, factsOf, fixture, qnames, ranges, resolveOne } from './_languageHarness.js';

// Bash symbols (tests/fixtures/languages/bash.sh): only functions are definitions; `with-dash` and `lib::build` are names;
// `source` and `.` are imports; there are no types and no visibility.
const text = fixture('bash.sh');

test('bash: every function in document order; variables are not definitions', async () => {
  assert.deepEqual(await qnames('a.sh', text), ['build', 'with-dash', 'lib::build', 'lib::build.inner', 'ordinary']);
});

test('bash: with-dash and lib::build resolve, a nested function is qualified by its outer one', async () => {
  for (const s of ['with-dash', 'lib::build', 'lib::build.inner']) assert.equal((await resolveOne('a.sh', text, s)).state, 'resolved', s);
  const r = await ranges('a.sh', text);
  assert.equal(r['with-dash'], '13-16');
  assert.equal(r['lib::build'], '18-24');
});

test('bash: source and `.` are imports; visibility is unknown; there are no types', async () => {
  const f = await factsOf('a.sh', text);
  assert.deepEqual(f.imports.map((i) => i.source), ['./lib/common.sh', '/etc/profile']);
  assert.deepEqual(f.types, []);
  assert.ok(f.declarations.every((d) => d.visibility === null));
});

test('bash: the facts of the fixture', async () => {
  assert.deepEqual(await factsOf('a.sh', text), expectedFacts('bash.sh'));
});

// A function defined twice is one name, two definitions.
const dup = `${text}\nordinary() { pwd; }\n`;
contractTests('bash', {
  file: 'a.sh', text: dup, symbol: 'build',
  commentEdit: ['echo "x  y"', 'echo "x  y" # note'],
  stringSymbol: 'lib::build',
  stringEdits: [['line one\n', 'line one\n\n'], ['line one\n', 'line one \n'], ['line two', 'line 2']],
  bodyEdit: ['make -j4 "$x"', 'make -j8 "$x"'],
  ambiguous: 'ordinary',
});
