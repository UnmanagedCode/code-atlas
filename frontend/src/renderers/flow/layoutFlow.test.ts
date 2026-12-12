import { describe, expect, it } from 'vitest';
import type { FlowDoc, Fragment } from '@/lib/types';
import { FRAG, LANE, SEQ, layoutFlow, layoutSequence, type SequenceLayout, type SwimlaneLayout } from './layoutFlow';

const doc = (style: 'sequence' | 'swimlane'): FlowDoc => ({
  id: 'f', title: 'F', tier: 'schema', type: 'flow', style, participants: ['ui', 'api', 'db'],
  steps: [
    { from: 'ui', to: 'api', label: 'POST' },
    { from: 'api', to: 'api', label: 'validate', note: 'schema' },
    { from: 'api', to: 'db', label: 'insert', kind: 'async' },
    { from: 'db', to: 'ui', label: 'ok', kind: 'reply' },
  ],
});

// Eight steps over ui, api, db; a loop holding an alt with an else, and an opt on a self-step.
const FRAGMENTS: Fragment[] = [
  { kind: 'loop', label: 'until the charge succeeds or three tries have failed', first: 1, last: 5 },
  { kind: 'alt', label: 'charge succeeded', first: 2, last: 4, else: [{ at: 4, label: 'card declined' }] },
  { kind: 'opt', label: 'receipt wanted', first: 7, last: 7 },
];
const fdoc = (style: 'sequence' | 'swimlane', fragments: Fragment[] = FRAGMENTS): FlowDoc => ({
  id: 'f', title: 'F', tier: 'schema', type: 'flow', style, participants: ['ui', 'api', 'db'], fragments,
  steps: [
    { from: 'ui', to: 'api', label: 'POST' }, { from: 'api', to: 'db', label: 'charge' }, { from: 'db', to: 'api', label: 'ok', kind: 'reply' },
    { from: 'api', to: 'ui', label: 'receipt', kind: 'reply' }, { from: 'api', to: 'api', label: 'back off and retry later', note: 'jitter' }, { from: 'api', to: 'db', label: 'again' },
    { from: 'db', to: 'api', label: 'stored', kind: 'reply' }, { from: 'api', to: 'api', label: 'mail it' },
  ],
});
const width = (t: string) => t.length * 8;
const seqOf = (fragments?: Fragment[]) => layoutFlow(fdoc('sequence', fragments), width) as SequenceLayout;
const laneOf = (fragments?: Fragment[]) => layoutFlow(fdoc('swimlane', fragments), width) as SwimlaneLayout;

describe('layoutFlow fragments', () => {
  it('sequence: a fragment box encloses every arrow row and label of its steps, and no row of a step outside it', () => {
    const l = seqOf();
    for (const f of l.fragments) {
      for (const s of l.steps) {
        const top = s.self ? s.labelY - (s.lines.length + s.noteLines.length) * SEQ.LINE / 2 : s.labelY - (s.lines.length + s.noteLines.length) * SEQ.LINE;
        const inside = s.index >= f.first && s.index <= f.last;
        const bottom = s.self ? s.y + s.selfH : s.y;
        if (inside) {
          expect(top).toBeGreaterThanOrEqual(f.y);
          expect(bottom).toBeLessThanOrEqual(f.y + f.h);
          expect(Math.min(s.x1, s.x2)).toBeGreaterThan(f.x);
          expect(Math.max(s.x1, s.x2)).toBeLessThan(f.x + f.w);
          if (s.self) expect(s.labelX + s.labelW).toBeLessThanOrEqual(f.x + f.w);
        } else {
          expect(bottom < f.y || top > f.y + f.h).toBe(true);
        }
      }
    }
  });

  it('sequence: a nested box lies strictly inside its outer box', () => {
    const [loop, alt] = seqOf().fragments;
    expect(alt.depth).toBe(loop.depth + 1);
    expect(alt.x).toBeGreaterThan(loop.x);
    expect(alt.x + alt.w).toBeLessThan(loop.x + loop.w);
    expect(alt.y).toBeGreaterThan(loop.y);
    expect(alt.y + alt.h).toBeLessThan(loop.y + loop.h);
  });

  it('sequence: an else divider lies between the last row of one branch and the first of the next', () => {
    const l = seqOf();
    const alt = l.fragments[1];
    expect(alt.elses).toHaveLength(1);
    const [e] = alt.elses;
    expect(e.y).toBeGreaterThan(l.steps[3].y);
    expect(e.y).toBeLessThan(l.steps[4].y - (l.steps[4].lines.length + l.steps[4].noteLines.length) * SEQ.LINE / 2);
  });

  it('sequence: rows stay strictly increasing and the height grows with fragments', () => {
    const l = seqOf();
    for (let i = 1; i < l.steps.length; i++) expect(l.steps[i].y).toBeGreaterThan(l.steps[i - 1].y);
    expect(l.height).toBeGreaterThan(seqOf([]).height);
  });

  it('sequence: a long guard wraps; its lines rejoin to the label', () => {
    const label = `${FRAGMENTS[0].label}, and keep going while the shopper is still waiting on the confirmation page`;
    const [loop] = seqOf([{ ...FRAGMENTS[0], label }]).fragments;
    expect(loop.lines.length).toBeGreaterThan(1);
    expect(loop.lines.join(' ')).toBe(label);
    expect(loop.lines.every((x) => width(x) <= loop.w - FRAG.KIND_W - 2 * FRAG.PAD)).toBe(true);
  });

  it('swimlane: a fragment spans exactly its steps\' card columns; cards stay inside their lanes below the band', () => {
    const l = laneOf();
    expect(l.lanesTop).toBeGreaterThan(0);
    for (const c of l.cards) {
      expect(c.y).toBeGreaterThanOrEqual(l.lanesTop + l.lanes[c.lane].y - l.lanesTop);
      expect(c.y + c.h).toBeLessThanOrEqual(l.lanes[c.lane].y + l.lanes[c.lane].h);
    }
    expect(l.lanes[0].y).toBe(l.lanesTop);
    for (const f of l.fragments) {
      for (const c of l.cards) {
        const inside = c.index >= f.first && c.index <= f.last;
        const within = c.x >= f.x && c.x + c.w <= f.x + f.w;
        expect(within, `fragment ${f.index} card ${c.index}`).toBe(inside);
      }
    }
  });

  it('swimlane: an else divider sits between cards at−1 and at', () => {
    const l = laneOf();
    const [e] = l.fragments[1].elses;
    expect(e.x).toBeGreaterThan(l.cards[3].x + l.cards[3].w);
    expect(e.x).toBeLessThan(l.cards[4].x);
  });

  it('sequence: a fragment starting at an enclosing alt\'s else step opens below the divider, inside the new branch', () => {
    const l = seqOf([{ kind: 'alt', label: 'a', first: 0, last: 5, else: [{ at: 3, label: 'b' }] }, { kind: 'opt', label: 'c', first: 3, last: 4 }]);
    const [alt, inner] = l.fragments;
    expect(inner.y).toBeGreaterThan(alt.elses[0].y);
    expect(inner.y + inner.h).toBeLessThan(alt.y + alt.h);
  });

  it('swimlane: a fragment starting at an enclosing alt\'s else step lies right of the divider', () => {
    const l = laneOf([{ kind: 'alt', label: 'a', first: 0, last: 5, else: [{ at: 3, label: 'b' }] }, { kind: 'opt', label: 'c', first: 3, last: 4 }]);
    expect(l.fragments[1].x).toBeGreaterThan(l.fragments[0].elses[0].x);
  });

  it('swimlane: boxes at any depth stay clear of their cards and inside their outer box', () => {
    const l = laneOf([
      { kind: 'alt', label: 'a', first: 0, last: 2, else: [{ at: 2, label: 'b' }] },
      { kind: 'loop', label: 'c', first: 1, last: 1 },
      { kind: 'opt', label: 'd', first: 1, last: 1 },
    ]);
    expect(l.fragments.map((f) => f.depth)).toEqual([0, 1, 2]);
    for (const f of l.fragments) {
      for (const c of l.cards.filter((x) => x.index >= f.first && x.index <= f.last)) {
        expect(c.x).toBeGreaterThan(f.x);
        expect(c.x + c.w).toBeLessThan(f.x + f.w);
        expect(c.y + c.h).toBeLessThan(f.y + f.h);
      }
    }
    for (let i = 1; i < 3; i++) {
      const [o, n] = [l.fragments[i - 1], l.fragments[i]];
      expect(n.x).toBeGreaterThan(o.x);
      expect(n.x + n.w).toBeLessThan(o.x + o.w);
      expect(n.y).toBeGreaterThan(o.y);
      expect(n.y + n.h).toBeLessThan(o.y + o.h);
    }
  });

  it('malformed fragments (out of range, partial overlap, else on loop) are skipped, never thrown', () => {
    const bad = [
      { kind: 'opt', label: 'ok', first: 1, last: 2 },
      { kind: 'opt', label: 'out', first: 5, last: 99 },
      { kind: 'loop', label: 'cross', first: 2, last: 4 },
      { kind: 'loop', label: 'else', first: 5, last: 6, else: [{ at: 6, label: 'x' }] },
      null,
    ] as unknown as Fragment[];
    for (const style of ['sequence', 'swimlane'] as const) {
      const l = layoutFlow(fdoc(style, bad), width);
      expect(l.fragments.map((f) => f.index)).toEqual([0]);
    }
    expect(() => layoutFlow({ ...fdoc('sequence'), fragments: 'nope' } as unknown as FlowDoc, width)).not.toThrow();
  });
});

describe('layoutFlow', () => {
  it('is deterministic', () => {
    expect(layoutFlow(doc('sequence'))).toEqual(layoutFlow(doc('sequence')));
    expect(layoutFlow(doc('swimlane'))).toEqual(layoutFlow(doc('swimlane')));
  });

  it('is deterministic with fragments', () => {
    for (const style of ['sequence', 'swimlane'] as const) expect(layoutFlow(fdoc(style))).toEqual(layoutFlow(fdoc(style)));
  });

  it('sequence: columns in participant order, rows strictly increasing, a self-step loops on its own lifeline', () => {
    const l = layoutFlow(doc('sequence')) as SequenceLayout;
    const xs = l.columns.map((c) => c.x);
    expect(l.columns.map((c) => c.ref)).toEqual(['ui', 'api', 'db']);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    for (let i = 1; i < l.steps.length; i++) expect(l.steps[i].y).toBeGreaterThan(l.steps[i - 1].y);
    expect(l.steps[1].self).toBe(true);
    expect(l.steps[1].x1).toBe(l.steps[1].x2);
    expect(l.steps[0].x1).toBe(xs[0]);
    expect(l.steps[0].x2).toBe(xs[1]);
    expect(l.lifeBottom).toBeGreaterThan(l.steps[3].y);
  });

  it('swimlane: one lane per participant; step i is a card at column i in the lane of its sender', () => {
    const l = layoutFlow(doc('swimlane')) as SwimlaneLayout;
    expect(l.lanes.map((x) => x.ref)).toEqual(['ui', 'api', 'db']);
    l.cards.forEach((c, i) => {
      const lane = ['ui', 'api', 'db'].indexOf(doc('swimlane').steps[i].from);
      expect(c.lane).toBe(lane);
      expect(c.y).toBeGreaterThanOrEqual(l.lanes[lane].y);
      expect(c.y + c.h).toBeLessThanOrEqual(l.lanes[lane].y + l.lanes[lane].h);
      if (i) expect(c.x - l.cards[i - 1].x).toBe(LANE.PITCH);
    });
    expect(l.connectors.map((c) => [c.from, c.to])).toEqual([[0, 1], [1, 2], [2, 3]]);
  });

  // Invariant: a flow's reported size encloses every label it draws, so a fit to that size clips nothing. The footer
  // headers' height comes from CSS, so render-real.test.js ("a flow's drawn labels and headers lie inside its reported
  // picture") pins that they fit too.
  it('sequence: the reported size encloses every label, a self-step note on the last participant included', () => {
    const steps = [
      ...fdoc('sequence').steps,
      { from: 'db', to: 'db', label: 'pick local or remote exec, apply the timeout and cap output', note: 'cold sessions only' },
    ];
    const l = layoutFlow({ ...fdoc('sequence'), steps }, width) as SequenceLayout;
    expect(steps.length).toBeGreaterThan(SEQ.FOOTERS_AFTER);
    expect(l.footers).toBe(true);
    for (const s of l.steps) {
      const left = s.self ? s.labelX : s.labelX - s.labelW / 2;
      const right = s.self ? s.labelX + s.labelW : s.labelX + s.labelW / 2;
      const h = (s.lines.length + s.noteLines.length) * SEQ.LINE;
      const top = s.self ? s.labelY - h / 2 : s.labelY - h;
      expect(left, `step ${s.index}`).toBeGreaterThanOrEqual(0);
      expect(right, `step ${s.index}`).toBeLessThanOrEqual(l.width);
      expect(top, `step ${s.index}`).toBeGreaterThanOrEqual(0);
      expect(s.self ? s.labelY + h / 2 : s.labelY, `step ${s.index}`).toBeLessThanOrEqual(l.height);
    }
  });

  describe('sequence labels wrap', () => {
    const width = (t: string) => t.length * 8;
    const long = (label: string): FlowDoc => ({ ...doc('sequence'), steps: [{ from: 'api', to: 'api', label }, { from: 'api', to: 'db', label: 'next' }] });
    const seq = (label: string) => layoutFlow(long(label), width) as SequenceLayout;

    it('a long self-step label wraps: its lines rejoin to the full text and the next row starts below it', () => {
      const label = 'resolve backend and model, merge conventions and plugin tools into the prompt';
      const l = seq(label);
      const [self, next] = l.steps;
      expect(self.lines.length).toBeGreaterThan(1);
      expect(self.lines.join(' ')).toBe(label);
      expect(self.lines.every((x) => width(x) <= self.labelW)).toBe(true);
      // The label's box (centred on the loop) ends above the arrow of the step after it.
      expect(self.labelY + (self.lines.length * SEQ.LINE) / 2).toBeLessThan(next.y - SEQ.LINE);
    });

    it('wrapping grows the layout height monotonically with label length', () => {
      const heights = [10, 60, 120, 200].map((n) => seq('word '.repeat(n / 5).trim()).height);
      for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThanOrEqual(heights[i - 1]);
      expect(heights[3]).toBeGreaterThan(heights[0]);
    });
  });
});

// Invariant: a sequence view's messages lay out exactly as the equivalent flow's steps (same columns, rows, labels, fragments and size);
// only the unit the fragments are named in differs, so the two renderers can never drift apart.
describe('layoutSequence', () => {
  it('lays out participant ids and messages with the same geometry as layoutFlow for the equivalent flow', () => {
    const flow = fdoc('sequence');
    const messages = (flow.steps as { from: string; to: string; label: string; note?: string; kind?: string }[]).map(({ kind, ...m }) => ({ ...m, kind: kind === 'reply' ? 'return' : kind, call: 'x' }));
    const seq = layoutSequence({ participants: flow.participants as string[], steps: messages, fragments: FRAGMENTS, unit: 'message' }, width);
    const plain = layoutFlow(flow, width) as SequenceLayout;
    const strip = (l: SequenceLayout) => ({ ...l, unit: null, steps: l.steps.map(({ step, ...s }) => ({ ...s, from: step.from, to: step.to })) });
    expect(seq.unit).toBe('message');
    expect(plain.unit).toBe('step');
    expect(strip(seq)).toEqual(strip(plain));
  });
});
