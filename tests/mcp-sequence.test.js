import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { makeRepo, startApp } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';

// Sequence views through the tools, against real files in TS, Go and Kotlin (the text fallback). Invariants, one per test:
// 18. conformance end to end: put_view's reply carries message and participant owners; check gives ok per built call, differs once a
//     call is removed, a gone caller reads as a missing anchor with no item, a text-matched caller is unsupported and approximate;
//     the view status is the worst of anchors and items; the text reply names "message N of <view>";
// 19. structure only: a caller body edit that keeps the call stays ok, never changed; a stamp writes verifiedAt but no hash or blob
//     into a message anchor, and leaves the class view a participant names untouched;
// 20. a differs message blocks a stamp: STAMP_REFUSED with causes[].items;
// 21. cross-view type refs stay intact: removing a named type is ATLAS_INVALID (REF_DANGLING), deleting the class view REFERENCED;
// 22. get_view and check replies match the manifest's outputSchemas (every call here is validated).

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));
const OUTPUT = Object.fromEntries(manifest.mcp.tools.map((t) => [t.name, t.outputSchema]));

const TS = [
  'export class Checkout {',
  '  pay(order: number): number {',
  '    const r = this.gw.Charge(order);',
  '    this.audit(r);',
  '    return r;',
  '  }',
  '  audit(n: number): void {}',
  '}',
  '',
].join('\n');
const GO = 'package gw\n\ntype Gateway struct{ store Store }\n\nfunc (g *Gateway) Charge(n int) int {\n\treturn g.store.Save(n)\n}\n';
const KT = 'class Notify {\n    fun send(id: Int): Int {\n        log(id)\n        return id\n    }\n}\n';

const CLASS = {
  id: 'cls', title: 'Classes', tier: 'schema', type: 'class',
  types: [
    { id: 'checkout', name: 'Checkout', kind: 'class', anchor: { path: 'src/checkout.ts', symbol: 'Checkout' } },
    { id: 'gateway', name: 'Gateway', kind: 'struct', anchor: { path: 'lib/gw.go', symbol: 'Gateway' } },
  ],
};
const API = { id: 'api', kind: 'service', name: 'API', anchors: [{ path: 'src/checkout.ts', symbol: 'Checkout' }] };
const SEQ = {
  id: 'seq', title: 'Checkout calls', tier: 'schema', type: 'sequence',
  participants: [
    { id: 'shopper', name: 'Shopper' },
    { id: 'api', element: 'api' },
    { id: 'co', type: { view: 'cls', type: 'checkout' } },
    { id: 'gw', name: 'Gateway', type: { view: 'cls', type: 'gateway' } },
    { id: 'notify', name: 'Notifier' },
  ],
  messages: [
    { from: 'shopper', to: 'api', label: 'checkout' },
    { from: 'co', to: 'gw', label: 'charge', call: 'Charge', anchor: { path: 'src/checkout.ts', symbol: 'Checkout.pay' } },
    { from: 'gw', to: 'gw', label: 'save', call: 'Save', anchor: { path: 'lib/gw.go', symbol: 'Gateway.Charge' } },
    { from: 'co', to: 'notify', label: 'notify', kind: 'async', call: 'log', anchor: { path: 'lib/Notify.kt', symbol: 'Notify.send' } },
    { from: 'gw', to: 'co', label: 'receipt', kind: 'return' },
  ],
};

async function setup(t) {
  const repo = makeRepo(t, { extra: { 'src/checkout.ts': TS, 'lib/gw.go': GO, 'lib/Notify.kt': KT } });
  const app = await startApp(t, { projects: { app: { dir: repo } } });
  const call = async (tool, args = {}, format = 'json') => {
    const body = await app.call(tool, args, { caller: { project: 'app' }, format });
    if (body.structured) {
      assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${tool} reply matches its outputSchema`);
      return body.structured;
    }
    return format === 'text' && body.text !== undefined ? body.text : body;
  };
  await call('put_elements', { elements: [API] });
  await call('put_view', { view: CLASS });
  return { repo, call };
}
const edit = (repo, rel, fn) => fs.writeFileSync(path.join(repo, rel), fn(fs.readFileSync(path.join(repo, rel), 'utf8')));
const viewOf = (c, id = 'seq') => c.views.find((v) => v.id === id);
const byMessage = (list, i) => list.filter((a) => a.owner.message === i);

test('put_view, then check: ok per built call, differs once removed, a gone caller is a missing anchor with no item, a Kotlin caller is unsupported and approximate', async (t) => {
  const { repo, call } = await setup(t);
  const put = await call('put_view', { view: SEQ });
  assert.deepEqual(put.anchors.map((a) => a.owner), [
    { view: 'seq', message: 1 }, { view: 'seq', message: 2 }, { view: 'seq', message: 3 },
    { view: 'seq', participant: 'co' }, { view: 'seq', participant: 'gw' },
  ]);
  assert.ok(put.anchors.every((a) => a.status === 'ok'));

  let c = await call('check', { views: ['seq'] });
  let v = viewOf(c);
  assert.deepEqual(v.items.map((i) => [i.owner.message, i.status]), [[1, 'ok'], [2, 'ok'], [3, 'unsupported']]);
  assert.equal(byMessage(v.items, 1)[0].line, 3, 'the line of the call');
  assert.equal(byMessage(v.items, 3)[0].approximate, true);
  assert.equal(byMessage(v.items, 1)[0].label, 'co → Gateway: Charge', 'a participant without a name is named by its id');
  assert.ok(v.anchors.find((a) => a.owner.participant === 'gw').editorLink, 'a type participant links to its type');
  assert.equal(v.status, 'unsupported', 'the Kotlin item, worse than unverified');

  edit(repo, 'src/checkout.ts', (s) => s.replace('const r = this.gw.Charge(order);', 'const r = order;'));
  c = await call('check', { views: ['seq'] });
  v = viewOf(c);
  const differs = byMessage(v.items, 1)[0];
  assert.equal(differs.status, 'differs');
  assert.match(differs.reason, /Checkout\.pay does not call Charge \(it calls audit\)/);
  assert.equal(v.status, 'differs', 'the worst of anchors and items');

  edit(repo, 'lib/gw.go', (s) => s.replace(/func \(g \*Gateway\) Charge[\s\S]*$/, ''));
  c = await call('check', { views: ['seq'] });
  v = viewOf(c);
  assert.equal(byMessage(v.anchors, 2)[0].status, 'missing');
  assert.deepEqual(byMessage(v.items, 2), [], 'a gone caller has no item: its anchor says so');
  assert.equal(v.status, 'missing');
  const text = await call('check', { views: ['seq'] }, 'text');
  assert.match(text, /differs\s+src\/checkout\.ts#Checkout\.pay:\d+(-\d+)? — message 1 of seq/);
  assert.match(text, /items \(\d+\)/);
});

test('a caller body edit that keeps the call stays ok; a stamp writes verifiedAt but no hash or blob into message anchors and leaves the class view as it was', async (t) => {
  const { repo, call } = await setup(t);
  await call('put_view', { view: SEQ });
  const classFile = path.join(repo, '.atlas/views/cls.json');
  const classBefore = fs.readFileSync(classFile, 'utf8');
  const stamped = await call('check', { views: ['seq'], stamp: true });
  assert.ok(stamped.stamped);
  const stored = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/seq.json'), 'utf8'));
  assert.ok(stored.verifiedAt?.at);
  for (const m of stored.messages) if (m.anchor) assert.deepEqual(Object.keys(m.anchor).sort(), ['path', 'symbol']);
  assert.equal(fs.readFileSync(classFile, 'utf8'), classBefore, 'the participant\'s type anchor is never stamped through the sequence view');

  edit(repo, 'src/checkout.ts', (s) => s.replace('this.audit(r);', 'this.audit(r);\n    this.audit(r + 1);'));
  const v = viewOf(await call('check', { views: ['seq'] }));
  assert.equal(byMessage(v.anchors, 1)[0].status, 'ok', 'never changed');
  assert.equal(v.anchors.find((a) => a.owner.participant === 'co').status, 'ok');
  assert.equal(byMessage(v.items, 1)[0].status, 'ok');
  // The element on the same class asserts behaviour, so it alone reads changed.
  assert.deepEqual(v.anchors.filter((a) => a.status === 'changed').map((a) => a.owner), [{ element: 'api' }]);
});

test('a differs message refuses the stamp with causes[].items', async (t) => {
  const { repo, call } = await setup(t);
  await call('put_view', { view: SEQ });
  edit(repo, 'src/checkout.ts', (s) => s.replace('const r = this.gw.Charge(order);', 'const r = order;'));
  const refused = await call('check', { views: ['seq'], stamp: true });
  assert.equal(refused.code, 'STAMP_REFUSED');
  const cause = refused.details.causes.find((x) => x.items);
  assert.equal(cause.view, 'seq');
  assert.match(cause.items[0], /src\/checkout\.ts#Checkout\.pay: differs — .* \(message 1 of seq\)/);
});

test('removing a type a participant names is ATLAS_INVALID; deleting the class view is REFERENCED', async (t) => {
  const { call } = await setup(t);
  await call('put_view', { view: SEQ });
  const without = await call('put_view', { view: { ...CLASS, types: [CLASS.types[0]] } });
  assert.equal(without.code, 'ATLAS_INVALID');
  assert.ok(without.details.problems.some((p) => p.code === 'REF_DANGLING' && p.path === '$.participants[3].type.type'));
  const del = await call('delete', { views: ['cls'] });
  assert.equal(del.code, 'REFERENCED');
  assert.deepEqual(del.details.references, [{ from: 'view:seq', file: 'views/seq.json', ref: 'cls' }]);
});

test('get_view and check replies of a sequence view match the manifest', async (t) => {
  const { call } = await setup(t);
  await call('put_view', { view: SEQ });
  const g = await call('get_view', { view: 'seq' });
  assert.deepEqual(g.view, SEQ);
  assert.deepEqual(g.elements.map((e) => e.id), ['api']);
  assert.ok(g.status.items.length === 3 && g.status.anchors.some((a) => a.owner.participant === 'co'));
  const c = await call('check');
  assert.ok(viewOf(c).items);
});
