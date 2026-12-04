import { describe, expect, it } from 'vitest';
import type { FlowDoc } from '@/lib/types';
import { LANE, SEQ, layoutFlow, type SequenceLayout, type SwimlaneLayout } from './layoutFlow';

const doc = (style: 'sequence' | 'swimlane'): FlowDoc => ({
  id: 'f', title: 'F', tier: 'schema', type: 'flow', style, participants: ['ui', 'api', 'db'],
  steps: [
    { from: 'ui', to: 'api', label: 'POST' },
    { from: 'api', to: 'api', label: 'validate', note: 'schema' },
    { from: 'api', to: 'db', label: 'insert', kind: 'async' },
    { from: 'db', to: 'ui', label: 'ok', kind: 'reply' },
  ],
});

describe('layoutFlow', () => {
  it('is deterministic', () => {
    expect(layoutFlow(doc('sequence'))).toEqual(layoutFlow(doc('sequence')));
    expect(layoutFlow(doc('swimlane'))).toEqual(layoutFlow(doc('swimlane')));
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
