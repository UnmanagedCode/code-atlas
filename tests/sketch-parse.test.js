import assert from 'node:assert/strict';
import test from 'node:test';
import { createSketchParser, parseSketch } from '../src/sketch/parse.js';

// The Mermaid parser worker (src/sketch/): the real worker unless a fake is named.

const SOURCES = {
  flowchart: 'flowchart TD\n  A --> B\n',
  state: 'stateDiagram-v2\n  [*] --> Still\n  Still --> [*]\n',
  class: 'classDiagram\n  class Animal\n  Animal <|-- Dog\n',
  er: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n',
  sequence: 'sequenceDiagram\n  Alice->>Bob: Hi\n',
  gantt: 'gantt\n  title T\n  dateFormat YYYY-MM-DD\n  section S\n  Task :a1, 2024-01-01, 3d\n',
  mindmap: 'mindmap\n  root((Root))\n    Child\n',
  c4: 'C4Context\n  title Ctx\n  Person(a, "A")\n',
};

test('every diagram type the viewer renders parses headless, DOM-needing ones included', async () => {
  for (const [name, source] of Object.entries(SOURCES)) {
    const r = await parseSketch(source);
    assert.deepEqual(r, { ok: true }, `${name}: ${r.message}`);
  }
});

test('a source Mermaid cannot parse yields its own message', async () => {
  const bad = await parseSketch('flowchart TD\n  B{{unclosed\n');
  assert.equal(bad.ok, false);
  assert.match(bad.message, /Parse error/);
  assert.equal((await parseSketch('not a diagram')).ok, false);
});

test('a parse past the budget is a parse failure, and the next parse is answered by a fresh worker', async () => {
  const parser = createSketchParser({ workerUrl: new URL('./_sketchWorkerHang.js', import.meta.url), budgetMs: 100 });
  const hung = await parser.parse('hang');
  assert.equal(hung.ok, false);
  assert.match(hung.message, /did not finish parsing within 100 ms/);
  // The hung worker answers nothing more, so an ok reply can only come from a replacement.
  assert.deepEqual(await parser.parse('flowchart TD\n  A\n'), { ok: true });
});

test('a timed-out parse does not fail the requests waiting beside it: they get their own real result', async () => {
  const parser = createSketchParser({ workerUrl: new URL('./_sketchWorkerHang.js', import.meta.url), budgetMs: 100 });
  const [hung, a, b] = await Promise.all([parser.parse('hang'), parser.parse('A'), parser.parse('B')]);
  assert.equal(hung.ok, false);
  assert.deepEqual([a, b], [{ ok: true }, { ok: true }]);
});

test('a parser crash rejects instead of passing the sketch', async () => {
  const crashing = createSketchParser({ workerUrl: new URL('./_sketchWorkerCrash.js', import.meta.url) });
  await assert.rejects(crashing.parse('flowchart TD\n  A\n'), /parser blew up/);
});

test('parsing never puts a DOM global on the main thread', async () => {
  await parseSketch(SOURCES.flowchart);
  assert.equal(typeof globalThis.window, 'undefined');
});
