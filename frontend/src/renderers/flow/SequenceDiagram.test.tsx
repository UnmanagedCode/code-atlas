import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SEQ, layoutSequence, numW } from './layoutFlow';
import { SequenceDiagram } from './SequenceDiagram';

// Invariant: every row is numbered in order (flows and sequence views share this drawing), and its number's badge holds its digits:
// a circle up to two digits, a pill as wide as the digits need from 100 on (a view holds up to VIEW_ITEMS_MAX rows), centred on the
// arrow's start, with the arrow starting at the badge's edge on the side it goes.

const PARTS = ['a', 'b', 'c'];
const layout = layoutSequence({ participants: PARTS, steps: Array.from({ length: 1000 }, (_, i) => (i % 4 === 3 ? { from: 'b', to: 'b', label: `s${i}` } : { from: PARTS[i % 3], to: PARTS[(i + 1) % 3], label: `m${i}` })) });

describe('SequenceDiagram numbers', () => {
  it('a badge is a circle while two digits fit and widens by a digit advance per digit past that', () => {
    expect(numW(1)).toBe(2 * SEQ.NUM_R);
    expect(numW(99)).toBe(2 * SEQ.NUM_R);
    expect(numW(100)).toBeGreaterThanOrEqual(3 * SEQ.NUM_DIGIT_W);
    expect(numW(100)).toBeGreaterThan(2 * SEQ.NUM_R);
    expect(numW(1000)).toBe(numW(100) + SEQ.NUM_DIGIT_W);
  });

  it('numbers rows 1–1000 in order, each badge as wide as its number needs, centred on the arrow start, the arrow from its edge', () => {
    const { container } = render(<SequenceDiagram layout={layout} header={() => null} label={() => null} kindOf={() => 'sync'} />);
    const rows = [...container.querySelectorAll('g.atlas-flow-arrow')];
    expect(rows.map((g) => g.querySelector('text')!.textContent)).toEqual(layout.steps.map((_, i) => String(i + 1)));
    for (const i of [0, 8, 98, 99, 100, 102, 998, 999]) {
      const s = layout.steps[i];
      const badge = rows[i].querySelector('.atlas-flow-num-badge')!;
      const w = Number(badge.getAttribute('width'));
      expect(w).toBe(numW(i + 1));
      expect(Number(badge.getAttribute('x')) + w / 2).toBeCloseTo(s.x1);
      expect(Number(badge.getAttribute('height'))).toBe(2 * SEQ.NUM_R);
      const start = s.self ? Number(/^M([\d.]+)/.exec(rows[i].querySelector('path')!.getAttribute('d')!)![1]) : Number(rows[i].querySelector('line')!.getAttribute('x1'));
      expect(Math.abs(start - s.x1)).toBeCloseTo(w / 2);
      // The arrow leaves the badge on the side it goes: right for a self loop or a rightward arrow, left for a leftward one.
      expect(Math.sign(start - s.x1)).toBe(s.self ? 1 : Math.sign(s.x2 - s.x1));
    }
    expect(layout.steps[8].x2).toBeLessThan(layout.steps[8].x1);
    expect(layout.steps[0].x2).toBeGreaterThan(layout.steps[0].x1);
    expect(Number(rows[99].querySelector('.atlas-flow-num-badge')!.getAttribute('width'))).toBeGreaterThan(2 * SEQ.NUM_R);
  });
});
