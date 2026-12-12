// Shared pieces of the per-family tests (tests/lang-*.test.js): one fixture file per family under tests/fixtures/languages/.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { codeFacts } from '../src/anchors/facts.js';
import { readDefinitions } from '../src/anchors/read.js';
import { resolveLocations } from '../src/anchors/resolve.js';

const DIR = new URL('./fixtures/languages/', import.meta.url);

export const fixture = (name) => fs.readFileSync(new URL(name, DIR), 'utf8');
/** The expected facts of fixture `name` (tests/fixtures/languages/<name>.facts.json): reviewed by hand, not generated at test time. */
export const expectedFacts = (name) => JSON.parse(fs.readFileSync(new URL(`${name}.facts.json`, DIR), 'utf8'));

const reader = (files) => async (_source, paths) => ({
  root: '/w',
  results: new Map(paths.map((p) => [p, files[p] === undefined ? { status: 'missing' } : { status: 'ok', bytes: Buffer.from(files[p]) }])),
});

/** The locations of `anchors` (`[symbol]`, or `[symbol, path]`) in `files` `{path: text}`: [{state, hash, line, endLine, approximate?, reason?, absent?}]. */
export async function resolveAll(files, path, symbols) {
  const locs = new Map(symbols.map((s) => [s, { source: 'self', path, symbol: s }]));
  const out = await resolveLocations(locs, reader(files));
  return symbols.map((s) => out.get(s));
}

export async function resolveOne(path, text, symbol) {
  return (await resolveAll({ [path]: text }, path, [symbol]))[0];
}

/** `[qname]` of every definition of `text` in document order. */
export async function qnames(path, text) {
  const r = await readDefinitions(text, path);
  assert.ok(!r.why, r.why);
  return r.defs.map((d) => d.qname);
}

/** `{qname: 'start-end'}` for every definition. */
export async function ranges(path, text) {
  const r = await readDefinitions(text, path);
  return Object.fromEntries(r.defs.map((d) => [d.qname, `${d.startLine}-${d.endLine}`]));
}

export async function factsOf(path, text) {
  const f = await codeFacts(text, path);
  assert.ok(!f.unsupported, f.unsupported);
  return f;
}

/**
 * The contract every grammar family keeps, over one fixture: `file`, its `text`, and edits (`[from, to]` string replaces)
 * each of which must change `symbol`'s hash or, for `commentEdit`, leave it alone.
 * - `commentEdit`: a comment inside `symbol` changes (hash unchanged: comments are not drift);
 * - `stringEdits`: each changes a string literal inside `symbol`, a blank line or a trailing space included (hash changes);
 * - `bodyEdit`: a code token inside `symbol` (hash changes);
 * - `ambiguous`: a symbol two definitions share (status `ambiguous`);
 * - `gone`: a symbol the fixture lacks (status `missing`, `absent`).
 */
export function contractTests(name, { file, text, symbol, commentEdit, stringSymbol, stringEdits, bodyEdit, ambiguous, gone = 'NoSuchThing' }) {
  const edit = (t, [from, to]) => {
    assert.ok(t.includes(from), `fixture lacks ${JSON.stringify(from)}`);
    return t.replace(from, to);
  };
  test(`${name}: a comment-only edit keeps the hash (a comment is not drift)`, async () => {
    const before = await resolveOne(file, text, symbol);
    assert.equal(before.state, 'resolved', JSON.stringify(before));
    const after = await resolveOne(file, edit(text, commentEdit), symbol);
    assert.equal(after.hash, before.hash);
  });
  test(`${name}: a string-content edit, a blank line or a trailing space inside a multi-line literal included, changes the hash`, async () => {
    const before = await resolveOne(file, text, stringSymbol ?? symbol);
    assert.equal(before.state, 'resolved', JSON.stringify(before));
    for (const e of stringEdits) assert.notEqual((await resolveOne(file, edit(text, e), stringSymbol ?? symbol)).hash, before.hash, JSON.stringify(e));
  });
  test(`${name}: a body token edit changes the hash`, async () => {
    const before = await resolveOne(file, text, symbol);
    assert.notEqual((await resolveOne(file, edit(text, bodyEdit), symbol)).hash, before.hash);
  });
  test(`${name}: a vanished symbol is missing and absent, a same-name pair is ambiguous`, async () => {
    const [miss, amb] = await resolveAll({ [file]: text }, file, [gone, ambiguous]);
    assert.equal(miss.state, 'missing');
    assert.equal(miss.absent, true);
    assert.equal(amb.state, 'ambiguous');
  });
}
