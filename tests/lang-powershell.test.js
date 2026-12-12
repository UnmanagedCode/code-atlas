import assert from 'node:assert/strict';
import test from 'node:test';
import { contractTests, expectedFacts, factsOf, fixture, qnames, ranges, resolveOne } from './_languageHarness.js';

// PowerShell symbols (tests/fixtures/languages/powershell.ps1): `Get-Thing` is a name, a property is named without `$`, a class's
// first base has no relation, commands and method invocations are calls.
const text = fixture('powershell.ps1');

test('powershell: every definition in document order', async () => {
  assert.deepEqual(await qnames('a.ps1', text), ['Get-Thing', 'Plain', 'Store', 'Store.Count', 'Store.secret', 'Store.Tag', 'Store.Store', 'Store.Get', 'Store.Put', 'Color']);
});

test('powershell: Get-Thing resolves; Store.Count has its `$` stripped; ranges', async () => {
  assert.equal((await resolveOne('a.ps1', text, 'Get-Thing')).state, 'resolved');
  assert.equal((await resolveOne('a.ps1', text, 'Store.Count')).state, 'resolved');
  const r = await ranges('a.ps1', text);
  assert.equal(r['Get-Thing'], '5-12');
  assert.equal(r['Store.Get'], '23-29');
});

test('powershell: a class\'s first base has no relation (class or interface), the rest are interfaces; a method named like its class is a constructor', async () => {
  const f = await factsOf('a.ps1', text);
  const store = f.types.find((t) => t.symbol === 'Store');
  assert.deepEqual(store.supertypes.map((s) => [s.name, s.relation]), [['Base', null], ['IRepo', 'implements'], ['IDisposable', 'implements']]);
  assert.equal(store.members.find((m) => m.symbol === 'Store.Store').kind, 'constructor');
});

test('powershell: commands and method invocations are calls, with the invocation target as receiver', async () => {
  const f = await factsOf('a.ps1', text);
  const calls = f.declarations.find((d) => d.symbol === 'Get-Thing').calls.map((c) => [c.callee, c.receiver]);
  assert.deepEqual(calls, [['Write-Host', null], ['Method', '$obj'], ['WriteLine', '[Console]'], ['Get-Item', null]]);
});

test('powershell: the facts of the fixture', async () => {
  assert.deepEqual(await factsOf('a.ps1', text), expectedFacts('powershell.ps1'));
});

// A function defined twice is one name, two definitions.
const dup = `${text}\nfunction Plain { 2 }\n`;
contractTests('powershell', {
  file: 'a.ps1', text: dup, symbol: 'Get-Thing',
  commentEdit: ['# note', '# a different note'],
  stringSymbol: 'Store.Get',
  stringEdits: [['line one\n', 'line one\n\n'], ['line one\n', 'line one \n'], ['line two', 'line 2']],
  bodyEdit: ['Write-Host "x  y"', 'Write-Host "x  z"'],
  ambiguous: 'Plain',
});
