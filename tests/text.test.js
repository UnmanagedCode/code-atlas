import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { views } from '../src/mcp/text.js';

// The text views over hand-built replies: pure, no app. Assertions are on content (refs, ids, counts), not wording.

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));

const atlas = (over = {}) => ({ scope: 'project', project: 'app', worktree: null, root: '/w/app', mode: 'in-tree', ignored: false, shared: false, link: null, ...over });
const anchor = (ref, owner, status = 'ok', over = {}) => ({ ref, owner, status, line: 3, endLine: 9, editorLink: `http://cc.internal/#open/file/?project=p&path=${encodeURIComponent(ref)}&line=3`, reason: null, ...over });
const view = (id, status, anchors = [], over = {}) => ({ id, status, verifiedAt: { commit: 'a'.repeat(40), at: '2026-01-01T00:00:00.000Z' }, rearranged: false, elements: [], anchors, problems: [], ...over });
const check = (vs, over = {}) => ({ atlas: atlas(), valid: true, problems: [], views: vs, stamped: null, ...over });
const lines = (text) => text.split('\n');

test('compact check of an all-ok atlas is the header, two histograms and the problems line', () => {
  const a = anchor('src/a.js#A', { element: 'a' });
  const text = views.check(check([view('main', 'ok', [a])]), {});
  assert.ok(lines(text).length <= 4, text);
  assert.match(text, /views \(1\): ok 1/);
  assert.match(text, /anchors \(1\): ok 1/);
  assert.ok(!text.includes('http://'));
});

test('compact check lists only non-ok views and the anchors that need action, each anchor use once with the views that reach it', () => {
  const shared = anchor('src/a.js#A', { element: 'a' }, 'changed');
  const quiet = anchor('src/b.js#B', { element: 'b' }, 'unverified');
  const fine = anchor('src/c.js#C', { element: 'c' }, 'ok');
  const own = anchor('src/d.js#D', { view: 'flow', step: 2 }, 'missing', { line: null, endLine: null, reason: 'no definition named D; did you mean X.D?' });
  const text = views.check(check([
    view('map', 'changed', [shared, quiet, fine]),
    view('flow', 'missing', [shared, own]),
    view('fine', 'ok', [fine]),
  ]), {});
  const body = lines(text);
  assert.equal(body.filter((l) => l.includes('src/a.js#A')).length, 1, 'a shared element anchor appears once');
  assert.ok(body.find((l) => l.includes('src/a.js#A')).includes('map') && body.find((l) => l.includes('src/a.js#A')).includes('flow'), 'naming both views');
  assert.match(text, /anchors \(4\): missing 1, changed 1, unverified 1, ok 1/);
  assert.ok(!text.includes('src/b.js#B') && !text.includes('src/c.js#C'), 'ok and unverified anchors are counted, not listed');
  assert.ok(body.find((l) => l.includes('src/d.js#D')).includes('did you mean X.D?'), 'the reason is shown');
  assert.ok(body.findIndex((l) => l.includes('src/d.js#D')) < body.findIndex((l) => l.includes('src/a.js#A')), 'worst first');
  assert.match(text, /views \(3\): missing 1, changed 1, ok 1/);
  assert.ok(body.some((l) => /^\s+missing\s+flow\b/.test(l)) && body.some((l) => /^\s+changed\s+map\b/.test(l)));
  assert.ok(!body.some((l) => /^\s+ok\s+fine\b/.test(l)), 'an ok view is only counted');
});

test('an unverified view’s line names the stamp step for that view', () => {
  const text = views.check(check([view('wiki', 'unverified', [], { verifiedAt: null })]), {});
  const line = lines(text).find((l) => /^\s+unverified\s+wiki/.test(l));
  assert.ok(line.includes('stamp: true') && line.includes('"wiki"') && line.includes('never verified'), line);
});

test('an element absent from the atlas is listed although it has no anchor', () => {
  const v = view('map', 'missing', [], { elements: [{ ref: 'ghost', status: 'missing' }, { ref: 'fine', status: 'ok' }] });
  const text = views.check(check([v, view('other', 'missing', [], { elements: [{ ref: 'ghost', status: 'missing' }] })]), {});
  const line = lines(text).find((l) => l.startsWith('elements:'));
  assert.ok(line.includes('ghost') && line.includes('map') && line.includes('other') && !line.includes('fine'), line);
  const owned = views.check(check([view('map', 'changed', [anchor('src/a.js#A', { element: 'a' }, 'changed')], { elements: [{ ref: 'a', status: 'changed' }] })]), {});
  assert.ok(!lines(owned).some((l) => l.startsWith('elements:')), 'an element whose anchor is listed is not repeated');
});

test('a status the renderer does not know is counted and listed without a renderer change', () => {
  const odd = anchor('src/e.js#E', { element: 'e' }, 'dirty');
  const text = views.check(check([view('v1', 'invalid', [odd]), view('v2', 'ok', [anchor('src/f.js#F', { element: 'f' })])]), {});
  assert.match(text, /views \(2\): invalid 1, ok 1/);
  assert.match(text, /anchors \(2\): ok 1, dirty 1/, 'after the known statuses');
  assert.ok(text.includes('src/e.js#E'), 'listed by default');
  assert.match(views.check(check([view('v', 'stale-ish')]), {}), /views \(1\): stale-ish 1/);
});

test('listed lines keep first-seen order among different unknown statuses; only histograms sort them alphabetically', () => {
  const zeta = anchor('src/z.js#Z', { element: 'z' }, 'zeta');
  const alpha = anchor('src/a.js#A', { element: 'a' }, 'alpha');
  const text = views.check(check([view('vz', 'zeta', [zeta, alpha]), view('va', 'alpha')]), {});
  assert.ok(text.indexOf('src/z.js#Z') < text.indexOf('src/a.js#A'), 'anchors: first seen first');
  assert.ok(text.indexOf(' vz ') < text.indexOf(' va '), 'views: first seen first');
  assert.match(text, /views \(2\): alpha 1, zeta 1/);
  assert.match(text, /anchors \(2\): alpha 1, zeta 1/);
});

test('verbose lists every anchor of every view', () => {
  const a = anchor('src/a.js#A', { element: 'a' }, 'ok');
  const b = anchor('src/b.js#B', { view: 'map', node: 'N' }, 'unverified');
  const text = views.check(check([view('map', 'unverified', [a, b]), view('two', 'ok', [a])]), { verbose: true });
  assert.equal(text.split('src/a.js#A').length - 1, 2, 'once per view');
  assert.ok(text.includes('src/b.js#B') && text.includes('node N of map'));
  assert.ok(!text.includes('http://'));
});

test('no text reply carries an editor link', () => {
  const a = anchor('src/a.js#A', { element: 'a' });
  const status = view('map', 'ok', [a]);
  const replies = [
    views.getView({ atlas: atlas(), view: { id: 'map' }, source: null, elements: [], status }),
    views.putElements({ atlas: atlas(), created: ['a'], updated: [], anchors: [a] }),
    views.putView({ atlas: atlas(), view: 'map', created: true, anchors: [a] }),
    views.check(check([status]), {}),
    views.check(check([status]), { verbose: true }),
  ];
  for (const r of replies) assert.ok(!r.includes('http://') && !r.includes('editorLink'), r);
  assert.ok(replies[0].includes('src/a.js#A:3-9'), 'get_view keeps the full anchor table, with lines');
});

test('every text reply names mode and shared by those names; ignored only when true', () => {
  const read = (a) => views.readAtlas({ atlas: a, elements: [], views: [], problems: [], transitions: [] });
  const header = (a) => lines(read(a))[0];
  assert.match(header(atlas({ mode: 'out-of-tree', shared: true })), /app atlas \(mode: out-of-tree, shared: true\)/);
  assert.match(header(atlas({ mode: 'out-of-tree', ignored: true, shared: true })), /mode: out-of-tree, shared: true, ignored: true/);
  assert.ok(!header(atlas()).includes('ignored'));
  assert.match(header(atlas({ scope: 'cross', project: null, mode: 'in-tree', shared: true })), /^cross-project atlas \(mode: in-tree, shared: true\)/);
  assert.match(views.remove({ atlas: atlas({ worktree: 'wt' }), deleted: { elements: [], views: [] } }), /^app\/wt atlas \(mode: in-tree, shared: false\)/);
});

test('read_atlas text names the manifest’s scaffold file when a project atlas is absent, and not when its link is missing, it exists, or it is the cross atlas', () => {
  const scaffold = manifest.conventions.find((c) => c.slug === 'atlas').scaffold.file;
  const read = (a) => views.readAtlas({ atlas: a, elements: [], views: [], problems: [], transitions: [] });
  assert.ok(read(atlas({ mode: 'absent' })).includes(scaffold));
  assert.ok(read(atlas({ mode: 'absent', ignored: true })).includes(scaffold), 'a main checkout of an out-of-tree project not yet set up');
  assert.ok(!read(atlas({ mode: 'absent', ignored: true, worktree: 'wt', link: { main: null, command: null } })).includes(scaffold), 'a missing link is not a missing atlas');
  assert.ok(!read(atlas()).includes(scaffold));
  assert.ok(!read(atlas({ scope: 'cross', project: null, mode: 'absent', shared: true })).includes(scaffold));
});

test('put replies list every anchor with its status, line range and reason', () => {
  const as = [
    anchor('src/a.js#A', { element: 'a' }, 'unverified'),
    anchor('src/a.js#Typo', { element: 'a' }, 'missing', { line: null, endLine: null, reason: 'no definition named Typo; did you mean A?' }),
  ];
  for (const text of [views.putElements({ atlas: atlas(), created: ['a'], updated: [], anchors: as }), views.putView({ atlas: atlas(), view: 'v', created: false, anchors: as })]) {
    assert.match(text, /anchors \(2\): missing 1, unverified 1/);
    assert.ok(text.includes('src/a.js#A:3-9') && text.includes('did you mean A?'));
    assert.ok(text.indexOf('Typo') < text.indexOf('src/a.js#A:'), 'worst first');
  }
  assert.match(views.putView({ atlas: atlas(), view: 'v', created: true, anchors: [] }), /anchors: none/);
});

test('verifiedClause names the worktree that stamped, after the commit and before the uncommitted mark', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const text = views.check(check([view('main', 'changed', [], { verifiedAt: { commit: 'a'.repeat(40), at, worktree: 'feat', dirty: true } })]), {});
  assert.match(text, /verified 2026-01-01T00:00:00.000Z at a{12} in worktree feat \+ uncommitted/);
  assert.ok(!views.check(check([view('main', 'changed', [])]), {}).includes('in worktree'));
});

test('check prints the stamp notice on the line after the stamped line, and no notice line when there is none', () => {
  const stamped = { views: ['main'], anchors: 1, commit: 'a'.repeat(40), at: '2026-01-01T00:00:00.000Z', notice: 'NOTICE TEXT' };
  const l = lines(views.check(check([view('main', 'ok')], { stamped }), {}));
  const i = l.findIndex((x) => x.startsWith('stamped '));
  assert.equal(l[i + 1], 'notice: NOTICE TEXT');
  assert.ok(!views.check(check([view('main', 'ok')], { stamped: { ...stamped, notice: null } }), {}).includes('notice:'));
});

test('read_atlas and check print the link hint after the header, with the remedy that fits what is known', () => {
  const wt = (link) => atlas({ worktree: 'wt', mode: 'absent', ignored: true, link });
  const read = (a) => lines(views.readAtlas({ atlas: a, elements: [], views: [], problems: [], transitions: [] }));
  const chk = (a) => lines(views.check(check([], { atlas: a }), {}));
  const withCommand = { main: '/w/app', command: "cd '/w/app-wt' && ln -s '/w/app/.atlas' .atlas" };
  for (const out of [read(wt(withCommand)), chk(wt(withCommand))]) {
    assert.match(out[1], /^No atlas link here: .*post-worktree-create\.sh.*"How it runs"\)\. If that hook does not link \.atlas yet, link it from this worktree instead: cd /);
    assert.ok(out[1].endsWith(withCommand.command));
  }
  assert.match(read(wt({ main: '/w/app', command: null }))[1], /\(\/w\/app\) has no \.atlas directory yet: set the atlas up there first.*scaffolds\/atlas\.md/);
  assert.ok(read(wt({ main: null, command: null }))[1].endsWith('"How it runs").'));
  assert.ok(!read(atlas()).some((x) => x.startsWith('No atlas link here')));
});

test('a rearranged view says so, in the compact check and in the verbose block, and still gets the stamp next step', () => {
  const rearranged = view('main', 'unverified', [], { rearranged: true });
  const compact = views.check(check([rearranged]), {});
  assert.match(compact, /unverified\s+main — rearranged since verified 2026-01-01T00:00:00.000Z at aaaaaaaaaaaa — review it against the code, then stamp it: /);
  assert.doesNotMatch(compact, /— verified /);
  assert.match(views.check(check([rearranged]), { verbose: true }), /view main: unverified \(rearranged since verified 2026-01-01T00:00:00.000Z/);
});

test('compact check counts a planned anchor but does not list it', () => {
  // Invariant: `planned` is a quiet status in the main listing; a transition's conformance section is where it is listed.
  const planned = anchor('src/new.js#New', { element: 'n' }, 'planned', { line: null, endLine: null, reason: 'no such file' });
  const text = views.check(check([view('map', 'planned', [planned])]), {});
  assert.match(text, /anchors \(1\): planned 1/);
  assert.ok(!text.includes('src/new.js#New'), text);
});

const counts = (e, v) => ({ elements: { added: e[0], changed: e[1], removed: e[2] }, views: { added: v[0], changed: v[1], removed: v[2] } });

// Invariant: read_atlas text lists one line per transition with its change counts, conflicts and validity.
test('read_atlas text lists each transition with its counts, conflicts and invalid mark', () => {
  const text = views.readAtlas({ atlas: atlas(), elements: [], views: [], problems: [], transitions: [
    { id: 'retry', title: 'Retry', description: null, changes: counts([1, 0, 2], [0, 1, 0]), conflicts: 0, valid: true },
    { id: 'bad', title: 'Bad', description: null, changes: counts([0, 0, 0], [0, 0, 0]), conflicts: 2, valid: false },
    { id: 'broken', title: null, description: null, changes: null, conflicts: 0, valid: false },
  ] });
  assert.ok(lines(text).includes('transitions (3):'), text);
  assert.ok(lines(text).some((l) => l.includes('retry — Retry (elements +1 ~0 −2, views +0 ~1 −0)')), text);
  assert.ok(lines(text).some((l) => l.includes('bad — Bad') && l.includes('conflicts 2') && l.includes('invalid')), text);
  assert.ok(lines(text).some((l) => l.includes('broken') && l.includes('does not parse')), text);
  assert.ok(!views.readAtlas({ atlas: atlas(), elements: [], views: [], problems: [], transitions: [] }).includes('transitions'), 'no line without transitions');
});

// Invariant: a reply about a transition names it in the header; check adds the conformance section with what blocks apply.
test('the header names the transition, and check text carries the conformance section', () => {
  const c = {
    id: 'retry', counts: { resolved: 1, pending: 1, diverged: 1, unknown: 0 },
    anchors: [
      { ref: 'src/a.js#A', owner: { element: 'a' }, status: 'ok', verdict: 'resolved', reason: null },
      { ref: 'src/r.js#R.run', owner: { element: 'r' }, status: 'planned', verdict: 'pending', reason: 'no such file' },
      { ref: 'src/d.js#D', owner: { view: 'f', step: 1 }, status: 'missing', verdict: 'diverged', reason: 'no definition named D; did you mean E?' },
    ],
    conflicts: [{ kind: 'view', id: 'main', change: 'replace', reason: 'the base view changed' }],
    notices: ['shop: worktree gone, read the main checkout'],
  };
  const text = views.check(check([], { transition: c }), {});
  assert.match(lines(text)[0], /, transition retry: valid$/);
  assert.ok(lines(text).includes('conformance: resolved 1, pending 1, diverged 1'), text);
  assert.ok(lines(text).some((l) => /pending/.test(l) && l.includes('src/r.js#R.run') && l.includes('element r') && l.includes('no such file')));
  assert.ok(lines(text).some((l) => /diverged/.test(l) && l.includes('src/d.js#D') && l.includes('did you mean E?')));
  assert.ok(!text.includes('src/a.js#A'), 'a resolved anchor is counted, not listed');
  assert.ok(lines(text).some((l) => l.includes('conflict') && l.includes('view main') && l.includes('replace')));
  assert.ok(lines(text).includes('notice: shop: worktree gone, read the main checkout'));
  assert.match(views.putElements({ atlas: atlas(), created: ['r'], updated: [], anchors: [], transition: 'retry' }), /^app atlas .*, transition retry: created r/);
  assert.match(views.applyTransition({ atlas: atlas(), transition: 'retry', applied: counts([1, 0, 0], [0, 1, 0]) }), /transition retry: applied \(elements \+1 ~0 −0, views \+0 ~1 −0\)/);
});

// ── class views ─────────────────────────────────────────────────────────────────────────────────────────────────
// Invariants: a compact check counts items and lists those needing action; verbose and get_view list every item; the conformance
// block lists pending and diverged items as it lists anchors; draft_class_view prints the header, skipped files, notes, then the
// document as the last line (JSON).
const item = (ref, owner, status, over = {}) => ({ ref, owner, status, line: 4, endLine: 6, editorLink: null, reason: null, change: null, ...over });

test('compact check: an items histogram after anchors, then only the items needing action', () => {
  const items = [
    item('src/s.ts#Store', { view: 'cv', type: 'store' }, 'ok'),
    item('src/s.ts#Store.get', { view: 'cv', type: 'store', member: 0 }, 'differs', { reason: 'signature differs: view "get()", code "get(id)"' }),
    item('src/s.ts#Store.put', { view: 'cv', type: 'store', member: 1 }, 'missing', { line: null, endLine: null }),
  ];
  const text = views.check(check([view('cv', 'differs', [], { items })]), {});
  assert.match(text, /items \(3\): missing 1, differs 1, ok 1/);
  assert.ok(text.indexOf('anchors (') < text.indexOf('items ('));
  assert.match(text, /differs\s+src\/s\.ts#Store\.get:4-6 — member 0 of type store in cv — signature differs/);
  assert.ok(!text.includes('#Store:4'), 'an ok item is counted, not listed');
  assert.ok(!views.check(check([view('main', 'ok', [])]), {}).includes('items ('), 'no class view, no items line');
  const verbose = views.check(check([view('cv', 'differs', [], { items })]), { verbose: true });
  assert.ok(verbose.includes('src/s.ts#Store:4-6'), 'verbose lists every item');
  assert.ok(views.getView({ atlas: atlas(), view: {}, source: null, elements: [], status: view('cv', 'differs', [], { items }) }).includes('Store.put'));
});

test('the conformance block lists pending and diverged items', () => {
  const items = [
    { ref: 'src/s.ts#Store.clear', owner: { view: 'cv', type: 'store', member: 2 }, status: 'planned', verdict: 'pending', reason: 'not built yet' },
    { ref: 'src/s.ts#Store', owner: { view: 'cv', type: 'store' }, status: 'ok', verdict: 'resolved', reason: null },
  ];
  const transition = { id: 't', counts: { resolved: 1, pending: 1, diverged: 0, unknown: 0 }, anchors: [], items, conflicts: [], notices: [] };
  const text = views.check(check([view('cv', 'ok', [])], { transition }), {});
  assert.match(text, /pending\s+planned\s+src\/s\.ts#Store\.clear — member 2 of type store in cv — not built yet/);
  assert.ok(!text.includes('#Store —'), 'a resolved item is not listed');
});

// Invariant: text replies name a sequence message or participant owner, in the check listing and in the conformance block.
test('sequence message and participant owners are named in check text and the conformance block', () => {
  const items = [item('src/c.ts#Checkout.pay', { view: 'seq', message: 3 }, 'differs', { reason: 'Checkout.pay does not call charge (it calls audit)', label: 'Checkout → Gateway: charge' })];
  const anchors = [anchor('lib/gw.go#Gateway', { view: 'seq', participant: 'gw' }, 'missing', { line: null, endLine: null, reason: 'no definition named Gateway' })];
  const text = views.check(check([view('seq', 'missing', anchors, { items })]), {});
  assert.match(text, /differs\s+src\/c\.ts#Checkout\.pay:4-6 — message 3 of seq — Checkout\.pay does not call charge/);
  assert.match(text, /missing\s+lib\/gw\.go#Gateway — participant gw of seq/);
  const transition = { id: 't', counts: { resolved: 0, pending: 1, diverged: 0, unknown: 0 }, anchors: [], items: [{ ref: 'src/c.ts#Checkout.pay', owner: { view: 'seq', message: 2 }, status: 'planned', verdict: 'pending', reason: 'not built yet' }], conflicts: [], notices: [] };
  assert.match(views.check(check([], { transition }), {}), /pending\s+planned\s+src\/c\.ts#Checkout\.pay — message 2 of seq — not built yet/);
});

test('draft_class_view text: header counts, skipped files, notes, then the document as the last line', () => {
  const doc = { id: 'cv', title: 'T', tier: 'schema', type: 'class', types: [{ id: 'a', name: 'A', kind: 'class', members: [{ name: 'f', kind: 'method' }] }], relations: [] };
  const text = views.draftClassView({ atlas: atlas(), view: doc, files: [{ path: 'a.ts', language: 'typescript', approximate: false, skipped: null }, { path: 'x.md', language: null, approximate: false, skipped: 'no grammar' }], notes: ['a note'] });
  assert.match(text, /drafted cv: 1 types, 1 members, 0 relations from 1 files/);
  assert.match(text, /skipped x\.md: no grammar/);
  assert.match(text, /note: a note/);
  assert.deepEqual(JSON.parse(text.split('\n').at(-1)), doc);
});

// Invariant: an item whose cited lines are in another file than its ref's prints that file's path with the lines (the ref stays
// the from-type's); an item in the ref's own file prints `ref:lines` as before.
test('a class item with evidence in another file prints that path with the lines', () => {
  const items = [
    item('src/a.go#Store', { view: 'cv', relation: 0 }, 'differs', { line: 52, endLine: 55, evidencePath: 'src/b.go', reason: 'x' }),
    item('src/a.go#Store.Get', { view: 'cv', type: 'store', member: 0 }, 'differs', { line: 7, endLine: 8, reason: 'y' }),
  ];
  const text = views.check(check([view('cv', 'differs', [], { items })]), {});
  assert.match(text, /differs\s+src\/a\.go#Store \(src\/b\.go:52-55\) — relation 0 of cv/);
  assert.ok(!text.includes('src/a.go#Store:52'));
  assert.match(text, /src\/a\.go#Store\.Get:7-8 — /);
});
