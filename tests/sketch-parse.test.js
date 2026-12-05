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
    assert.equal(r.ok, true, `${name}: ${r.message}`);
  }
});

test('a source Mermaid cannot parse yields its own message', async () => {
  const bad = await parseSketch('flowchart TD\n  B{{unclosed\n');
  assert.equal(bad.ok, false);
  assert.match(bad.message, /Parse error/);
  assert.equal((await parseSketch('not a diagram')).ok, false);
});

test('a parse past the budget is a parse failure, and the next parse is answered by a fresh worker', async () => {
  const parser = createSketchParser({ workerUrl: new URL('./_sketchWorkerHang.js', import.meta.url), budgetMs: 500 });
  const hung = await parser.parse('hang');
  assert.equal(hung.ok, false);
  assert.match(hung.message, /did not finish parsing within 500 ms/);
  // The hung worker answers nothing more, so an ok reply can only come from a replacement.
  assert.equal((await parser.parse('flowchart TD\n  A\n')).ok, true);
});

test('a timed-out parse does not fail the requests waiting beside it: they get their own real result', async () => {
  const parser = createSketchParser({ workerUrl: new URL('./_sketchWorkerHang.js', import.meta.url), budgetMs: 500 });
  const [hung, a, b] = await Promise.all([parser.parse('hang'), parser.parse('A'), parser.parse('B')]);
  assert.equal(hung.ok, false);
  assert.deepEqual([a.ok, b.ok], [true, true]);
});

test('a parser crash rejects instead of passing the sketch', async () => {
  const crashing = createSketchParser({ workerUrl: new URL('./_sketchWorkerCrash.js', import.meta.url) });
  await assert.rejects(crashing.parse('flowchart TD\n  A\n'), /parser blew up/);
});

test('parsing never puts a DOM global on the main thread', async () => {
  await parseSketch(SOURCES.flowchart);
  assert.equal(typeof globalThis.window, 'undefined');
});

const edgesOf = async (source) => {
  const r = await parseSketch(source, { edges: true });
  assert.equal(r.ok, true, r.message);
  return r;
};
const brief = (r) => r.edges.map((e) => `${e.from}>${e.to}:${e.label}`);

test("a flowchart's edges come from Mermaid's edge list: endpoints, labels (|x| and -- x -->), & chains and id@ edge ids", async () => {
  const r = await edgesOf('flowchart TD\n  A -->|plain| B\n  B -- spaced   out --> C\n  C & D --> E\n  E e1@--> F\n');
  assert.equal(r.family, 'flowchart');
  assert.deepEqual(brief(r), ['A>B:plain', 'B>C:spaced out', 'C>E:', 'D>E:', 'E>F:']);
  const ids = r.edges.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  assert.ok(ids.includes('e1'), 'a user-given edge id is the one listed');
});

test('a state diagram\'s transitions carry their labels; [*] appears only as synthetic nodes', async () => {
  const r = await edgesOf('stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy : start work\n  Busy --> [*]\n');
  assert.equal(r.family, 'state');
  assert.ok(brief(r).includes('Idle>Busy:start work'));
  const ends = r.edges.flatMap((e) => [e.from, e.to]);
  assert.ok(!ends.includes('[*]'), 'no edge names [*] itself');
  assert.ok(ends.some((n) => /^root_(start|end)$/.test(n)), 'the [*] edges run through synthetic nodes');
});

test('edges are listed only when asked, and only for flowchart and state diagrams', async () => {
  const flow = await parseSketch(SOURCES.flowchart);
  assert.deepEqual([flow.family, flow.edges], ['flowchart', []]);
  for (const name of ['sequence', 'class']) {
    const r = await edgesOf(SOURCES[name]);
    assert.deepEqual([r.family, r.edges], [name === 'class' ? 'class' : null, []], name);
  }
});

test('the same source gives the same edge ids after another source parses', async () => {
  const state = 'stateDiagram-v2\n  A --> B : go\n  B --> C\n';
  const first = (await edgesOf(state)).edges.map((e) => e.id);
  await edgesOf('stateDiagram-v2\n  X --> Y\n  Y --> Z\n  Z --> X\n');
  assert.deepEqual((await edgesOf(state)).edges.map((e) => e.id), first);
});
