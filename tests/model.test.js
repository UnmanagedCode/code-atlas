import assert from 'node:assert/strict';
import test from 'node:test';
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
