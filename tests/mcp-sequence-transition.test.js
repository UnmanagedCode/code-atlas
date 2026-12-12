import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { VERDICTS } from '../src/transitionOps.js';
import { makeRepo, startApp } from './_fixtures.js';
import { validate } from './_jsonSchemaSubset.js';

// Sequence views in a transition (docs/sequence-views.md → In a transition). Invariants, one per test:
// 23. a message whose call is not built reads pending until built; apply is refused TRANSITION_UNBUILT with details.items, then lands;
// 24. the base comparison is per view: a message changed to a new call is pending; one whose caller and call the same view's base
//     already had, with the code lacking it, is diverged; a caller method new in the transition makes anchor and item pending; the
//     same message added to a second view reads pending there while its first view, whose base claimed it, reads diverged;
// 24b. the base comparison is by caller and call, not by pairing: a label-only edit, a from/to edit, a duplicated message, a kind-only
//     and a note-only edit keep the key, so a call the code lost reads diverged (never pending, which would let a real divergence pass as not built yet);
// 24c. a type participant's anchor is a use of the transition's sequence view: it is in conformance, and one the base names that the
//     code lacks reads missing, diverged (not pending);
// 25. conformance counts sum anchors and items (protocol counts), and check {draft} replays a block putting a sequence view.

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'conductor.plugin.json'), 'utf8'));
const OUTPUT = Object.fromEntries(manifest.mcp.tools.map((t) => [t.name, t.outputSchema]));

const TS = 'export class Checkout {\n  pay(order: number): number {\n    const r = this.gw.Charge(order);\n    this.audit(r);\n    return r;\n  }\n  audit(n: number): void {}\n}\n';
const PAY = { path: 'src/checkout.ts', symbol: 'Checkout.pay' };
const SEQ = {
  id: 'seq', title: 'Checkout calls', tier: 'schema', type: 'sequence',
  participants: [{ id: 'co', name: 'Checkout' }, { id: 'gw', name: 'Gateway' }],
  messages: [
    { from: 'co', to: 'gw', label: 'charge', call: 'Charge', anchor: PAY },
    { from: 'co', to: 'co', label: 'audit', call: 'audit', anchor: PAY },
  ],
};
const T = { transition: 'seq-change' };

async function setup(t) {
  const repo = makeRepo(t, { extra: { 'src/checkout.ts': TS } });
  const app = await startApp(t, { projects: { app: { dir: repo } } });
  const call = async (tool, args = {}, format = 'json') => {
    const body = await app.call(tool, args, { caller: { project: 'app' }, format });
    if (body.structured) {
      assert.deepEqual(validate(OUTPUT[tool], body.structured), [], `${tool} reply matches its outputSchema`);
      return body.structured;
    }
    return format === 'text' && body.text !== undefined ? body.text : body;
  };
  await call('put_view', { view: SEQ });
  assert.ok((await call('check', { stamp: true })).stamped);
  await call('put_transition', { id: 'seq-change', title: 'Refunds' });
  return { repo, call };
}
const edit = (repo, rel, fn) => fs.writeFileSync(path.join(repo, rel), fn(fs.readFileSync(path.join(repo, rel), 'utf8')));
const conf = async (call) => (await call('check', T)).transition;
const withView = (fn, base = SEQ) => { const v = structuredClone(base); fn(v); return v; };
const itemOf = (c, view, i) => c.items.find((x) => x.owner.view === view && x.owner.message === i);

test('an added message whose call is not built is pending, blocks apply with details.items, and resolves once written', async (t) => {
  const { repo, call } = await setup(t);
  await call('put_view', { view: withView((v) => { v.messages.push({ from: 'co', to: 'gw', label: 'refund', call: 'Refund', anchor: PAY }); }), ...T });
  let c = await conf(call);
  assert.deepEqual(['status', 'verdict', 'reason'].map((k) => itemOf(c, 'seq', 2)[k]), ['planned', 'pending', 'not built yet']);
  assert.ok(c.items.filter((i) => i.owner.message !== 2).every((i) => i.verdict === 'resolved'));
  const refused = await call('apply_transition', T);
  assert.equal(refused.code, 'TRANSITION_UNBUILT');
  assert.match(refused.error, /0 anchor\(s\) and 1 view item\(s\)/);
  assert.deepEqual(refused.details.items.map((i) => [i.owner.message, i.verdict]), [[2, 'pending']]);
  edit(repo, 'src/checkout.ts', (s) => s.replace('this.audit(r);', 'this.audit(r);\n    this.gw.Refund(r);'));
  c = await conf(call);
  assert.deepEqual([itemOf(c, 'seq', 2).status, itemOf(c, 'seq', 2).verdict], ['ok', 'resolved']);
  const applied = await call('apply_transition', T);
  assert.equal(applied.transition, 'seq-change');
  const stored = JSON.parse(fs.readFileSync(path.join(repo, '.atlas/views/seq.json'), 'utf8'));
  assert.equal(stored.messages[2].call, 'Refund');
});

test('per view: a changed call is pending, a base-claimed call the code lacks is diverged, a new caller is pending, a second view adding the same message is pending', async (t) => {
  const { repo, call } = await setup(t);
  // The charge message now names another call; a new message is anchored at a method the transition adds.
  const v = withView((x) => {
    x.messages[0].call = 'Settle';
    x.messages.push({ from: 'co', to: 'gw', label: 'refund all', call: 'Refund', anchor: { path: 'src/checkout.ts', symbol: 'Checkout.refundAll' } });
  });
  await call('put_view', { view: v, ...T });
  let c = await conf(call);
  assert.deepEqual([itemOf(c, 'seq', 0).status, itemOf(c, 'seq', 0).verdict], ['planned', 'pending'], 'a call changed in the transition');
  const caller = c.anchors.find((a) => a.owner.view === 'seq' && a.owner.message === 2);
  assert.deepEqual([caller.status, caller.verdict], ['planned', 'pending'], 'a caller method new in the transition');
  assert.deepEqual([itemOf(c, 'seq', 2).status, itemOf(c, 'seq', 2).reason], ['planned', 'caller Checkout.refundAll is not built yet']);

  // Back to the base's charge message, plus a second view that adds the same caller and call; the code drops the call.
  await call('put_view', { view: withView((x) => { x.title = 'Renamed'; }), ...T });
  await call('put_view', { view: withView((x) => { x.id = 'seq2'; x.messages = [x.messages[0]]; }), ...T });
  edit(repo, 'src/checkout.ts', (s) => s.replace('const r = this.gw.Charge(order);', 'const r = order;'));
  c = await conf(call);
  assert.deepEqual([itemOf(c, 'seq', 0).status, itemOf(c, 'seq', 0).verdict], ['differs', 'diverged'], 'the base claimed it in this view: built, then lost');
  assert.deepEqual([itemOf(c, 'seq2', 0).status, itemOf(c, 'seq2', 0).verdict], ['planned', 'pending'], 'another view\'s base never counts');
});

test('a label-only edit, a from/to edit and a duplicated message keep their caller and call: once the code loses the call, each is diverged', async (t) => {
  const { repo, call } = await setup(t);
  await call('put_view', { view: withView((x) => {
    x.messages[0].label = 'charge the card';
    x.messages[1].to = 'gw';
    x.messages.push({ ...x.messages[0], label: 'charge again' });
  }), ...T });
  edit(repo, 'src/checkout.ts', (s) => s.replace('const r = this.gw.Charge(order);', 'const r = order;').replace('this.audit(r);', ''));
  const c = await conf(call);
  assert.deepEqual([0, 1, 2].map((i) => [itemOf(c, 'seq', i).status, itemOf(c, 'seq', i).verdict]), [['differs', 'diverged'], ['differs', 'diverged'], ['differs', 'diverged']]);
  assert.match(itemOf(c, 'seq', 0).reason, /does not call Charge/);
});

test('a kind-only edit and a note-only edit keep their caller and call: once the code loses the call, each is diverged', async (t) => {
  const { repo, call } = await setup(t);
  await call('put_view', { view: withView((x) => {
    x.messages[0].kind = 'async';
    x.messages[1].note = 'after the charge';
  }), ...T });
  edit(repo, 'src/checkout.ts', (s) => s.replace('const r = this.gw.Charge(order);', 'const r = order;').replace('this.audit(r);', ''));
  const c = await conf(call);
  assert.deepEqual([0, 1].map((i) => [itemOf(c, 'seq', i).status, itemOf(c, 'seq', i).verdict]), [['differs', 'diverged'], ['differs', 'diverged']]);
});

test('a type participant in a transition: its anchor is in conformance, and a base-named type anchor the code lacks is missing, diverged', async (t) => {
  const { call } = await setup(t);
  const cls = { id: 'cls', title: 'Classes', tier: 'schema', type: 'class', types: [
    { id: 'checkout', name: 'Checkout', kind: 'class', anchor: { path: 'src/checkout.ts', symbol: 'Checkout' } },
    { id: 'ghost', name: 'Ghost', kind: 'class', anchor: { path: 'src/checkout.ts', symbol: 'Ghost' } },
  ] };
  await call('put_view', { view: cls });
  await call('put_view', { view: withView((x) => {
    x.participants = [{ id: 'co', type: { view: 'cls', type: 'checkout' } }, { id: 'gw', name: 'Gateway', type: { view: 'cls', type: 'ghost' } }];
  }), ...T });
  const c = await conf(call);
  const part = (id) => c.anchors.find((a) => a.owner.view === 'seq' && a.owner.participant === id);
  assert.deepEqual([part('co').status, part('co').verdict], ['ok', 'resolved']);
  assert.deepEqual([part('gw').status, part('gw').verdict], ['missing', 'diverged']);
  const view = await call('get_view', { view: 'seq', ...T });
  assert.equal(view.status.anchors.find((a) => a.owner.participant === 'gw').status, 'missing');
});

test('conformance counts are anchors plus items; check {draft} replays a block putting a sequence view and writes nothing', async (t) => {
  const { repo, call } = await setup(t);
  const v = withView((x) => { x.messages.push({ from: 'co', to: 'gw', label: 'refund', call: 'Refund', anchor: PAY }); });
  await call('put_view', { view: v, ...T });
  const c = await conf(call);
  assert.equal(VERDICTS.reduce((n, k) => n + c.counts[k], 0), c.anchors.length + c.items.length);
  assert.equal(c.counts.pending, 1);
  assert.equal(c.anchors.length, 3, 'each message anchor counted');
  assert.equal(c.items.length, 3, 'each message item counted');

  const block = { id: 'draft-seq', title: 'Refund', calls: [{ tool: 'put_view', view: v }] };
  const text = `# Plan\n\n\`\`\`atlas-transition\n${JSON.stringify(block)}\n\`\`\`\n`;
  const d = await call('check', { draft: text });
  assert.deepEqual(d.transition.items.map((i) => [i.owner.message, i.verdict]), [[0, 'resolved'], [1, 'resolved'], [2, 'pending']]);
  assert.ok(!fs.existsSync(path.join(repo, '.atlas/transitions/draft-seq.json')));
  assert.match(await call('check', { draft: text }, 'text'), /pending\s+planned\s+src\/checkout\.ts#Checkout\.pay — message 2 of seq — not built yet/);
});
