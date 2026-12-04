import { describe, expect, it } from 'vitest';
import type { FlowDoc } from '@/lib/types';
import { LANE, layoutFlow, type SequenceLayout, type SwimlaneLayout } from './layoutFlow';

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
});
