import { describe, expect, it } from 'vitest';
import type { ViewSummary } from './types';
import type { AnchorOwner, ClassDoc, Conformance, SequenceParticipant, Status, ViewReply } from './types';
import { TIER_LABEL, TIER_ORDER, buildState, docOnSide, groupViews, onePerConcept, tierKey, typeHeader } from './derive';

describe('view grouping by tier', () => {
  // Invariant: a schema view of type class is its own tier key `class`, apart from map and flow; sketches and canvases keep theirs; the
  // class group sits between flows and sketches and is labelled Classes.
  it('keys a schema class view as class, a sequence view as sequence, and orders the tiers map, flow, class, sequence, sketch, canvas', () => {
    expect(tierKey({ tier: 'schema', type: 'class' })).toBe('class');
    expect(tierKey({ tier: 'schema', type: 'sequence' })).toBe('sequence');
    expect(tierKey({ tier: 'schema', type: 'map' })).toBe('map');
    expect(tierKey({ tier: 'schema', type: 'flow' })).toBe('flow');
    expect(tierKey({ tier: 'sketch' })).toBe('sketch');
    expect(tierKey({ tier: null })).toBe('unreadable');
    expect([...TIER_ORDER]).toEqual(['map', 'flow', 'class', 'sequence', 'sketch', 'canvas']);
    expect(TIER_LABEL.class.many).toBe('Classes');
  });

  it('groups views by tier in that order, class views together', () => {
    const v = (id: string, tier: string, type?: string): ViewSummary => ({ id, title: id, tier, ...(type ? { type } : {}) } as ViewSummary);
    const groups = groupViews([v('s', 'sketch'), v('c1', 'schema', 'class'), v('m', 'schema', 'map'), v('c2', 'schema', 'class'), v('f', 'schema', 'flow')]);
    expect(groups.map(([k, vs]) => [k, vs.map((x) => x.id)])).toEqual([['map', ['m']], ['flow', ['f']], ['class', ['c1', 'c2']], ['sketch', ['s']]]);
  });
});

describe('onePerConcept', () => {
  const e = (ref: string, owner: AnchorOwner, status: Status) => ({ ref, owner, status });
  // Invariant: an anchor and an item of one class concept (same view, type, member or relation) are one entry holding the worse status,
  // in the place of the first; two concepts, and every non-class owner (even two anchors of one element), stay as they are.
  it('lists a class concept once with the worse status and leaves other owners alone', () => {
    const list = [
      e('a', { view: 'c', type: 'order' }, 'ok'), e('el1', { element: 'x' }, 'ok'), e('el2', { element: 'x' }, 'ok'),
      e('b', { view: 'c', type: 'order', member: 1 }, 'planned'), e('a2', { view: 'c', type: 'order' }, 'missing'),
      e('b2', { view: 'c', type: 'order', member: 1 }, 'ok'), e('r', { view: 'c', relation: 0 }, 'differs'), e('r2', { view: 'c', relation: 0 }, 'differs'),
    ];
    expect(onePerConcept(list).map((x) => [x.ref, x.status])).toEqual([['a2', 'missing'], ['el1', 'ok'], ['el2', 'ok'], ['b', 'planned'], ['r', 'differs']]);
  });

  // Invariant: when an anchor and an item of one relation tie on status, the entry that carries the label wins (the anchor of a relation has
  // none), whichever comes first, so the Build list never falls back to the raw ref for a hand-anchored relation.
  it('keeps the labelled entry of a relation when anchor and item tie', () => {
    const anchor = { ref: 'src/a.ts#A', owner: { view: 'c', relation: 0 } as AnchorOwner, status: 'planned' as Status };
    const item = { ...anchor, label: 'A — uses B' };
    expect(onePerConcept([anchor, item]).map((x) => (x as { label?: string }).label)).toEqual(['A — uses B']);
    expect(onePerConcept([item, anchor]).map((x) => (x as { label?: string }).label)).toEqual(['A — uses B']);
  });
});

describe('sequence concepts', () => {
  const e = (ref: string, owner: AnchorOwner, status: Status, extra: object = {}) => ({ ref, owner, status, ...extra });
  // Invariant (viewer counts are deduplicated by concept): a sequence message's anchor and item are one entry, the worse status winning and a
  // label winning a tie; different messages, and a participant, stay apart; buildState counts one entry per message.
  it('merges a message\'s anchor and item, keeps messages apart, and buildState counts one entry per message', () => {
    const anchor = e('src/c.ts#C.pay', { view: 's', message: 1 }, 'ok');
    const item = e('src/c.ts#C.pay', { view: 's', message: 1 }, 'differs', { label: 'C → G: charge' });
    const other = e('src/c.ts#C.pay', { view: 's', message: 2 }, 'ok', { label: 'C → G: audit' });
    const part = e('lib/g.go#G', { view: 's', participant: 'gw' }, 'ok');
    expect(onePerConcept([anchor, item, other, part]).map((x) => [x.owner, x.status])).toEqual([[{ view: 's', message: 1 }, 'differs'], [{ view: 's', message: 2 }, 'ok'], [{ view: 's', participant: 'gw' }, 'ok']]);
    const tie = { ...item, status: 'planned' as Status };
    expect(onePerConcept([{ ...anchor, status: 'planned' as Status }, tie]).map((x) => (x as { label?: string }).label)).toEqual(['C → G: charge']);
    const verdict = (x: { status: Status }) => ({ ...x, verdict: x.status === 'planned' ? 'pending' : x.status === 'differs' ? 'diverged' : 'resolved', reason: null }) as Conformance['anchors'][number];
    const c: Conformance = { id: 't', counts: { resolved: 3, pending: 0, diverged: 1, unknown: 0 }, anchors: [anchor, other].map(verdict), items: [item, { ...other }].map(verdict), conflicts: [], notices: [] };
    const b = buildState(c);
    expect(b.entries).toHaveLength(2);
    expect(b.counts).toEqual({ resolved: 1, pending: 0, diverged: 1, unknown: 0 });
  });

  // Invariant: a type participant's header falls back to «type» and the participant's name (else its type id) until its class view is loaded,
  // then shows the type's kind and name; the class view is read on the side drawn, so a transition never mixes in the base.
  it('a type header falls back first, then updates once the class view loads, on the side drawn', () => {
    const p: SequenceParticipant = { id: 'gw', type: { view: 'cls', type: 'gateway' } };
    expect(typeHeader(p, undefined)).toEqual({ kind: 'type', name: 'gateway' });
    expect(typeHeader({ ...p, name: 'Payments' }, null)).toEqual({ kind: 'type', name: 'Payments' });
    const cls = (kind: string, name: string): ClassDoc => ({ id: 'cls', title: 'C', tier: 'schema', type: 'class', types: [{ id: 'gateway', name, kind }] });
    expect(typeHeader(p, cls('struct', 'Gateway'))).toEqual({ kind: 'struct', name: 'Gateway' });
    expect(typeHeader({ ...p, name: 'Payments' }, cls('struct', 'Gateway'))).toEqual({ kind: 'struct', name: 'Payments' });
    expect(typeHeader({ ...p, type: { view: 'cls', type: 'other' } }, cls('struct', 'Gateway'))).toEqual({ kind: 'type', name: 'other' });

    const reply = (view: ClassDoc, transition?: ViewReply['transition']) => ({ view, transition } as ViewReply);
    const after = cls('interface', 'Gateway');
    const base = cls('struct', 'Gateway');
    const t = { id: 't', change: 'changed' as const, elements: {}, before: { view: base, source: null, elements: [], status: {} as ViewReply['status'] } };
    expect(docOnSide(undefined, undefined)).toBeNull();
    expect(docOnSide(reply(base), undefined)).toBe(base);
    expect(docOnSide(reply(after, t), undefined)).toBe(after);
    expect(docOnSide(reply(after, t), 'before')).toBe(base);
    expect(docOnSide(reply(after, { ...t, change: 'added', before: null }), 'before')).toBeNull();
    expect(docOnSide(reply(base, { ...t, change: 'removed', before: null }), undefined)).toBeNull();
  });
});
