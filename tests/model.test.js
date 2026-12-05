import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeFragments } from '../src/model/fragments.js';
import { PROBLEM_CODES, validateAtlas } from '../src/model/validate.js';
import { fromFiles } from '../src/store/files.js';

// Each validation rule yields its own problem code at the JSON path of the offending value.

const el = (id, extra = {}) => ({ id, kind: 'service', name: id.toUpperCase(), ...extra });
const BASE = {
  'atlas.json': { atlas: 1 },
  'elements/api.json': el('api', { anchors: [{ path: 'src/api.js', symbol: 'listItems' }], drill: 'flow' }),
  'elements/db.json': el('db', { kind: 'store' }),
  'elements/web.json': el('web', { kind: 'ui' }),
  'views/map.json': { id: 'map', title: 'Map', tier: 'schema', type: 'map', nodes: ['api', 'db', 'web'], groups: [{ id: 'back', label: 'Backend', kind: 'boundary', members: ['api', 'db'] }], edges: [{ from: 'web', to: 'api', label: 'HTTP' }] },
  'views/flow.json': { id: 'flow', title: 'Flow', tier: 'schema', type: 'flow', participants: ['web', 'api'], steps: [{ from: 'web', to: 'api', label: 'GET', anchor: { path: 'src/api.js' } }, { from: 'api', to: 'api', label: 'self' }] },
  'views/sk.json': { id: 'sk', title: 'Sketch', tier: 'sketch', nodes: { A: { element: 'api' }, B: { anchor: { path: 'src/x.js', symbol: 'C.#p' } } } },
  'views/sk.mmd': 'flowchart LR\n  A[API] --> B\n  C --> A\n',
  'views/cv.json': { id: 'cv', title: 'Canvas', tier: 'canvas' },
  'views/cv.html': '<div data-atlas-el="api">API</div><span data-atlas-anchor=\'src/api.js#Store.get\'>x</span>',
};

function model(changes = {}) {
  const files = { ...BASE, ...changes };
  return fromFiles(Object.entries(files).filter(([, v]) => v !== undefined).map(([rel, v]) => ({ rel, text: typeof v === 'string' ? v : JSON.stringify(v) })));
}
const problems = (changes, scope = 'project', opts = {}) => validateAtlas(model(changes), { scope, ...opts });
const codes = (ps) => ps.map((p) => `${p.code} ${p.file} ${p.path}`);
function expect(changes, code, file, path, scope = 'project', opts = {}) {
  const ps = problems(changes, scope, opts);
  assert.ok(ps.some((p) => p.code === code && p.file === file && p.path === path), `expected ${code} ${file} ${path}, got ${JSON.stringify(codes(ps))}`);
}

test('a valid atlas of every tier has no problems', () => {
  assert.deepEqual(problems({}), []);
});

test('every problem code has a severity', () => {
  for (const s of Object.values(PROBLEM_CODES)) assert.ok(['error', 'warning'].includes(s));
});

test('ids: bad id, file name not the id', () => {
  expect({ 'elements/api.json': el('API') }, 'ID_INVALID', 'elements/api.json', '$.id');
  expect({ 'elements/api.json': el('other', { drill: 'flow', anchors: [] }) }, 'ID_MISMATCH', 'elements/api.json', '$.id');
});

test('unknown kind and unknown key', () => {
  expect({ 'elements/db.json': el('db', { kind: 'database' }) }, 'KIND_UNKNOWN', 'elements/db.json', '$.kind');
  expect({ 'elements/db.json': el('db', { colour: 'red' }) }, 'KEY_UNKNOWN', 'elements/db.json', '$.colour');
  expect({ 'views/map.json': { ...BASE['views/map.json'], participants: [] } }, 'KEY_UNKNOWN', 'views/map.json', '$.participants');
});

test('anchor paths: absolute, .., .git, backslash', () => {
  for (const bad of ['/etc/passwd', 'src/../x.js', '.GIT/config', 'src\\x.js', 'a//b']) {
    expect({ 'elements/db.json': el('db', { anchors: [{ path: bad }] }) }, 'ANCHOR_PATH_INVALID', 'elements/db.json', '$.anchors[0].path');
  }
});

test('anchor symbols must be dotted names', () => {
  for (const bad of ['a..b', '1x', 'a.b()', 'a b']) {
    expect({ 'elements/db.json': el('db', { anchors: [{ path: 'x.js', symbol: bad }] }) }, 'ANCHOR_SYMBOL_INVALID', 'elements/db.json', '$.anchors[0].symbol');
  }
});

test('dangling refs in nodes and participants; endpoints and members outside the view', () => {
  expect({ 'views/map.json': { ...BASE['views/map.json'], nodes: ['api', 'db', 'web', 'ghost'] } }, 'REF_DANGLING', 'views/map.json', '$.nodes[3]');
  expect({ 'views/map.json': { ...BASE['views/map.json'], edges: [{ from: 'web', to: 'ghost' }] } }, 'NOT_IN_VIEW', 'views/map.json', '$.edges[0].to');
  expect({ 'views/flow.json': { ...BASE['views/flow.json'], participants: ['web', 'ghost'] } }, 'REF_DANGLING', 'views/flow.json', '$.participants[1]');
  expect({ 'views/flow.json': { ...BASE['views/flow.json'], steps: [{ from: 'web', to: 'db', label: 'x' }] } }, 'NOT_IN_VIEW', 'views/flow.json', '$.steps[0].to');
});

test('groups: a member must be a node, and in one group only', () => {
  const map = BASE['views/map.json'];
  expect({ 'views/map.json': { ...map, nodes: ['api', 'web'], edges: [] } }, 'NOT_IN_VIEW', 'views/map.json', '$.groups[0].members[1]');
  expect({ 'views/map.json': { ...map, groups: [map.groups[0], { id: 'b2', label: 'B', kind: 'layer', members: ['api'] }] } }, 'GROUP_OVERLAP', 'views/map.json', '$.groups[1].members[0]');
  expect({ 'views/map.json': { ...map, groups: [{ ...map.groups[0], groups: [{ id: 'inner', label: 'I', kind: 'layer', members: ['db'] }] }] } }, 'GROUP_OVERLAP', 'views/map.json', '$.groups[0].groups[0].members[0]');
});

test('a node listed twice is a duplicate', () => {
  expect({ 'views/map.json': { ...BASE['views/map.json'], nodes: ['api', 'db', 'web', 'db'] } }, 'REF_DUPLICATE', 'views/map.json', '$.nodes[3]');
});

test('drill must name a view in the atlas', () => {
  expect({ 'elements/api.json': el('api', { drill: 'nowhere' }) }, 'DRILL_DANGLING', 'elements/api.json', '$.drill');
});

test('a project:id ref is refused in a project atlas; checked against external elements in the cross atlas', () => {
  expect({ 'views/map.json': { ...BASE['views/map.json'], nodes: ['api', 'db', 'web', 'other:svc'] } }, 'REF_SCOPE', 'views/map.json', '$.nodes[3]');
  const cross = {
    'elements/api.json': el('api', { anchors: [{ project: 'app', path: 'src/api.js' }], drill: 'flow' }),
    'views/flow.json': { ...BASE['views/flow.json'], steps: [{ from: 'web', to: 'api', label: 'x', anchor: { project: 'app', path: 'a.js' } }] },
    'views/sk.json': { ...BASE['views/sk.json'], nodes: { A: { element: 'api' } } },
    'views/cv.html': '<div data-atlas-el="api"></div>',
    'views/map.json': { ...BASE['views/map.json'], nodes: ['api', 'db', 'web', 'other:svc', 'other:gone', 'down:x'] },
  };
  const external = new Map([['other:svc', el('svc')], ['other:gone', null]]);
  const ps = problems(cross, 'cross', { external });
  assert.deepEqual(codes(ps), ['REF_DANGLING views/map.json $.nodes[4]'], 'an unread project (down:x) is not judged');
});

test('a cross atlas anchor must name its project', () => {
  expect({}, 'ANCHOR_PROJECT_REQUIRED', 'elements/api.json', '$.anchors[0].project', 'cross');
});

test('sketch: a mapped node absent from the source, and click directives', () => {
  expect({ 'views/sk.json': { ...BASE['views/sk.json'], nodes: { A: { element: 'api' }, Zed: { element: 'db' } } } }, 'SKETCH_NODE_ABSENT', 'views/sk.json', '$.nodes.Zed');
  expect({ 'views/sk.mmd': 'flowchart LR\n  A --> B\n  click A "http://x"\n' }, 'SKETCH_CLICK_DIRECTIVE', 'views/sk.mmd', 'line 3');
  // A token is matched whole: AB does not contain node A.
  expect({ 'views/sk.mmd': 'flowchart LR\n  AB --> B\n' }, 'SKETCH_NODE_ABSENT', 'views/sk.json', '$.nodes.A');
});

const SK_EDGES = (edges) => ({ 'views/sk.json': { ...BASE['views/sk.json'], edges } });
const EDGE_ANCHOR = { path: 'src/x.js', symbol: 'run' };

test('a sketch edge mapping {from, to, label, anchor} is valid', () => {
  assert.deepEqual(problems(SK_EDGES([{ from: 'A', to: 'B', label: 'go on', anchor: EDGE_ANCHOR }, { from: 'C', to: 'A', anchor: EDGE_ANCHOR }])), []);
});

test('sketch edges: non-array is FIELD_INVALID, an unknown key KEY_UNKNOWN, a missing from, to or anchor FIELD_REQUIRED', () => {
  expect(SK_EDGES({}), 'FIELD_INVALID', 'views/sk.json', '$.edges');
  expect(SK_EDGES(['x']), 'FIELD_INVALID', 'views/sk.json', '$.edges[0]');
  expect(SK_EDGES([{ from: 'A', to: 'B', anchor: EDGE_ANCHOR, tech: 'x' }]), 'KEY_UNKNOWN', 'views/sk.json', '$.edges[0].tech');
  for (const key of ['from', 'to', 'anchor']) {
    const e = { from: 'A', to: 'B', anchor: EDGE_ANCHOR };
    delete e[key];
    expect(SK_EDGES([e]), 'FIELD_REQUIRED', 'views/sk.json', `$.edges[0].${key}`);
  }
  expect(SK_EDGES([{ from: 'A', to: 'B', anchor: { symbol: 'x' } }]), 'FIELD_REQUIRED', 'views/sk.json', '$.edges[0].anchor.path');
});

test('an edge from or to [*] is ID_INVALID; a node id not in the source is SKETCH_NODE_ABSENT', () => {
  expect(SK_EDGES([{ from: '[*]', to: 'A', anchor: EDGE_ANCHOR }]), 'ID_INVALID', 'views/sk.json', '$.edges[0].from');
  expect(SK_EDGES([{ from: 'A', to: '[*]', anchor: EDGE_ANCHOR }]), 'ID_INVALID', 'views/sk.json', '$.edges[0].to');
  // Mermaid's synthetic names for [*] are not in the source.
  expect(SK_EDGES([{ from: 'root_start', to: 'A', anchor: EDGE_ANCHOR }]), 'SKETCH_NODE_ABSENT', 'views/sk.json', '$.edges[0].from');
});

test('an edge label that is empty or holds \'<\' is FIELD_INVALID', () => {
  for (const label of ['', '  ', 'a < b', 'x<br>y', 7]) expect(SK_EDGES([{ from: 'A', to: 'B', label, anchor: EDGE_ANCHOR }]), 'FIELD_INVALID', 'views/sk.json', '$.edges[0].label');
});

test('a map edge stays {from, to, label?, technology?}: an anchor on it is KEY_UNKNOWN', () => {
  expect({ 'views/map.json': { ...BASE['views/map.json'], edges: [{ from: 'web', to: 'api', anchor: EDGE_ANCHOR }] } }, 'KEY_UNKNOWN', 'views/map.json', '$.edges[0].anchor');
  expect(SK_EDGES([{ from: 'A', to: 'B', anchor: EDGE_ANCHOR, technology: 'HTTP' }]), 'KEY_UNKNOWN', 'views/sk.json', '$.edges[0].technology');
});

test('canvas: an unknown data-atlas-el and a bad data-atlas-anchor', () => {
  expect({ 'views/cv.html': '<div data-atlas-el="ghost"></div>' }, 'REF_DANGLING', 'views/cv.html', 'data-atlas-el[0]');
  expect({ 'views/cv.html': '<div data-atlas-anchor="../x.js"></div>' }, 'ANCHOR_PATH_INVALID', 'views/cv.html', 'data-atlas-anchor[0].path');
  expect({ 'views/cv.html': '<div data-atlas-anchor="a%zz.js"></div>' }, 'ANCHOR_STRING_INVALID', 'views/cv.html', 'data-atlas-anchor[0]');
});

test('sources: a sketch without its .mmd, a schema view with one', () => {
  expect({ 'views/sk.mmd': undefined }, 'SOURCE_MISSING', 'views/sk.json', '$');
  const ps = problems({ 'views/map.mmd': 'flowchart LR\n' });
  assert.deepEqual(codes(ps), ['SOURCE_UNEXPECTED views/map.mmd $']);
  assert.equal(ps[0].severity, 'warning');
});

test('file level: unparsable JSON, unsupported format, missing atlas.json', () => {
  expect({ 'elements/db.json': '{nope' }, 'PARSE_ERROR', 'elements/db.json', '$');
  const ps = problems({ 'atlas.json': { atlas: 2 } });
  assert.deepEqual(codes(ps), ['FORMAT_UNSUPPORTED atlas.json $.atlas'], 'nothing else is judged in a format this code does not know');
  expect({ 'atlas.json': undefined }, 'META_MISSING', 'atlas.json', '$');
});

test('a ref to an element whose file does not parse is not dangling', () => {
  const ps = problems({ 'elements/db.json': '{nope' });
  assert.deepEqual(codes(ps), ['PARSE_ERROR elements/db.json $']);
});

test('HASH_RE accepts v2 and legacy hashes only', () => {
  const bad = (hash) => problems({ 'elements/api.json': el('api', { anchors: [{ path: 'a.js', hash }] }) });
  for (const ok of ['0123456789abcdef', 'v2:0123456789abcdef']) assert.deepEqual(bad(ok), [], ok);
  for (const no of ['0123456789ABCDEF', 'v3:0123456789abcdef', 'v2:0123', 'v2:', '0123456789abcdef0', 'V2:0123456789abcdef']) {
    assert.ok(problems({ 'elements/api.json': el('api', { anchors: [{ path: 'a.js', hash: no }] }) }).some((p) => p.code === 'FIELD_INVALID' && p.path === '$.anchors[0].hash'), no);
  }
});

test('blob and anchorBlobs validate against BLOB_RE', () => {
  const blob = 'a'.repeat(40);
  assert.deepEqual(problems({ 'elements/api.json': el('api', { anchors: [{ path: 'a.js', hash: 'v2:0123456789abcdef', blob }] }) }), []);
  for (const bad of ['a'.repeat(39), 'A'.repeat(40), 'a'.repeat(41), 7]) {
    expect({ 'elements/api.json': el('api', { anchors: [{ path: 'a.js', blob: bad }] }) }, 'FIELD_INVALID', 'elements/api.json', '$.anchors[0].blob');
  }
  const canvas = (anchorBlobs) => ({ 'views/cv.json': { id: 'cv', title: 'Canvas', tier: 'canvas', anchorBlobs } });
  assert.deepEqual(problems(canvas({ 'src/api.js#Store.get': blob })), []);
  expect(canvas({ 'src/api.js#Store.get': 'nope' }), 'FIELD_INVALID', 'views/cv.json', '$.anchorBlobs["src/api.js#Store.get"]');
  expect(canvas({ '': blob }), 'ANCHOR_STRING_INVALID', 'views/cv.json', '$.anchorBlobs[""]');
  expect(canvas([]), 'FIELD_INVALID', 'views/cv.json', '$.anchorBlobs');
  expect({ 'views/map.json': { ...BASE['views/map.json'], anchorBlobs: {} } }, 'KEY_UNKNOWN', 'views/map.json', '$.anchorBlobs');
});

test('verifiedAt.dirty accepts only true, through cleanVerifiedAt', async () => {
  const { cleanVerifiedAt } = await import('../src/model/schema.js');
  const base = { commit: 'abc', at: '2026-01-01T00:00:00Z' };
  assert.deepEqual(cleanVerifiedAt({ ...base, dirty: true }), { ...base, dirty: true });
  assert.deepEqual(cleanVerifiedAt(base), base);
  for (const dirty of [false, 'true', 1, null]) assert.equal(cleanVerifiedAt({ ...base, dirty }), null, String(dirty));
  expect({ 'views/map.json': { ...BASE['views/map.json'], verifiedAt: { ...base, dirty: false } } }, 'FIELD_INVALID', 'views/map.json', '$.verifiedAt');
  assert.deepEqual(problems({ 'views/map.json': { ...BASE['views/map.json'], verifiedAt: { ...base, dirty: true } } }), []);
});

test('cleanVerifiedAt keeps a non-empty worktree string and rejects any other worktree value', async () => {
  const { cleanVerifiedAt } = await import('../src/model/schema.js');
  const base = { commit: null, at: '2026-01-01T00:00:00.000Z' };
  assert.deepEqual(cleanVerifiedAt({ ...base, worktree: 'feat' }), { ...base, worktree: 'feat' });
  for (const worktree of ['', 1, null, true, {}]) assert.equal(cleanVerifiedAt({ ...base, worktree }), null, JSON.stringify(worktree));
});

test('cleanVerifiedAt keeps a v1 arrangement and rejects any other arrangement value', async () => {
  const { cleanVerifiedAt } = await import('../src/model/schema.js');
  const base = { commit: null, at: '2026-01-01T00:00:00.000Z' };
  const arrangement = `v1:${'0123456789abcdef'}`;
  assert.deepEqual(cleanVerifiedAt({ ...base, arrangement }), { ...base, arrangement });
  for (const bad of ['x', 'v2:0123456789abcdef', '0123456789abcdef', 7, null, '']) {
    assert.equal(cleanVerifiedAt({ ...base, arrangement: bad }), null, String(bad));
    expect({ 'views/map.json': { ...BASE['views/map.json'], verifiedAt: { ...base, arrangement: bad } } }, 'FIELD_INVALID', 'views/map.json', '$.verifiedAt');
  }
  assert.deepEqual(problems({ 'views/map.json': { ...BASE['views/map.json'], verifiedAt: { ...base, arrangement } } }), []);
});

// ── flow fragments ──────────────────────────────────────────────────────────────────────────────────────────────────

const STEPS = Array.from({ length: 8 }, (_, i) => ({ from: 'web', to: 'api', label: `s${i}` }));
const flowWith = (fragments) => ({ 'views/flow.json': { ...BASE['views/flow.json'], steps: STEPS, fragments } });
const fragProblems = (fragments) => problems(flowWith(fragments)).filter((p) => p.file === 'views/flow.json');

test('flow fragments: a nested loop holding an alt with else is valid', () => {
  assert.deepEqual(fragProblems([
    { kind: 'loop', label: 'until done', first: 1, last: 6 },
    { kind: 'alt', label: 'ok', first: 2, last: 5, else: [{ at: 4, label: 'declined' }, { at: 5, label: 'other' }] },
    { kind: 'opt', label: 'receipt', first: 7, last: 7 },
  ]), []);
});

test('a fragment range outside the steps, or first > last, is FIELD_INVALID at $.fragments[i].first', () => {
  for (const f of [{ first: 3, last: 2 }, { first: -1, last: 2 }, { first: 0, last: 8 }, { first: 1.5, last: 2 }]) {
    expect({ ...flowWith([{ kind: 'opt', label: 'x', ...f }]) }, 'FIELD_INVALID', 'views/flow.json', f.first >= 0 && f.first <= 7 && Number.isInteger(f.first) ? '$.fragments[0].last' : '$.fragments[0].first');
  }
  expect(flowWith([{ kind: 'opt', label: 'x', first: 3, last: 2 }]), 'FIELD_INVALID', 'views/flow.json', '$.fragments[0].last');
});

test('else on opt or loop is FIELD_INVALID', () => {
  for (const kind of ['opt', 'loop']) expect(flowWith([{ kind, label: 'x', first: 0, last: 3, else: [{ at: 2, label: 'y' }] }]), 'FIELD_INVALID', 'views/flow.json', '$.fragments[0].else');
});

test('an else at outside (first, last], or not increasing, is FIELD_INVALID', () => {
  const alt = (els) => flowWith([{ kind: 'alt', label: 'x', first: 2, last: 5, else: els }]);
  expect(alt([{ at: 2, label: 'y' }]), 'FIELD_INVALID', 'views/flow.json', '$.fragments[0].else[0].at');
  expect(alt([{ at: 6, label: 'y' }]), 'FIELD_INVALID', 'views/flow.json', '$.fragments[0].else[0].at');
  expect(alt([{ at: 4, label: 'y' }, { at: 4, label: 'z' }]), 'FIELD_INVALID', 'views/flow.json', '$.fragments[0].else[1].at');
  expect(alt([{ at: 4 }]), 'FIELD_REQUIRED', 'views/flow.json', '$.fragments[0].else[0].label');
});

test('partly overlapping fragments are FRAGMENT_OVERLAP on the later one', () => {
  const ps = fragProblems([{ kind: 'opt', label: 'a', first: 1, last: 4 }, { kind: 'loop', label: 'b', first: 3, last: 6 }]);
  assert.deepEqual(ps.map((p) => [p.code, p.path]), [['FRAGMENT_OVERLAP', '$.fragments[1]']]);
  assert.equal(ps[0].severity, 'error');
});

test('a fragment crossing an enclosing alt\'s else is FRAGMENT_OVERLAP', () => {
  const ps = fragProblems([{ kind: 'alt', label: 'a', first: 1, last: 6, else: [{ at: 4, label: 'b' }] }, { kind: 'opt', label: 'c', first: 3, last: 5 }]);
  assert.deepEqual(ps.map((p) => [p.code, p.path]), [['FRAGMENT_OVERLAP', '$.fragments[1]']]);
  assert.deepEqual(fragProblems([{ kind: 'alt', label: 'a', first: 1, last: 6, else: [{ at: 4, label: 'b' }] }, { kind: 'opt', label: 'c', first: 4, last: 5 }]), []);
});

test('equal ranges nest (list order is outer first)', () => {
  assert.deepEqual(fragProblems([{ kind: 'loop', label: 'a', first: 2, last: 4 }, { kind: 'opt', label: 'b', first: 2, last: 4 }]), []);
});

test('fragments on a map view is KEY_UNKNOWN; an unknown fragment key is KEY_UNKNOWN; a missing label is FIELD_REQUIRED; an unknown kind is FIELD_INVALID', () => {
  expect({ 'views/map.json': { ...BASE['views/map.json'], fragments: [] } }, 'KEY_UNKNOWN', 'views/map.json', '$.fragments');
  expect(flowWith([{ kind: 'opt', label: 'x', first: 0, last: 1, colour: 'red' }]), 'KEY_UNKNOWN', 'views/flow.json', '$.fragments[0].colour');
  expect(flowWith([{ kind: 'opt', first: 0, last: 1 }]), 'FIELD_REQUIRED', 'views/flow.json', '$.fragments[0].label');
  expect(flowWith([{ kind: 'par', label: 'x', first: 0, last: 1 }]), 'FIELD_INVALID', 'views/flow.json', '$.fragments[0].kind');
  expect(flowWith([null]), 'FIELD_INVALID', 'views/flow.json', '$.fragments[0]');
});

test('an alt with more else entries than VIEW_ITEMS_MAX is COUNT_EXCEEDED', () => {
  const els = Array.from({ length: 1001 }, (_, i) => ({ at: i + 1, label: 'x' }));
  const ps = analyzeFragments([{ kind: 'alt', label: 'a', first: 0, last: 1001, else: els }], 1002).problems;
  assert.ok(ps.some((p) => p.code === 'COUNT_EXCEEDED' && p.path === '$.fragments[0].else'));
});
