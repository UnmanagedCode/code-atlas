import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { APPROXIMATE_MEANING } from './ApproximateMark';
import { LegendContent } from './Legend';

const headings = () => [...document.querySelectorAll('h3')].map((h) => h.textContent);

describe('Legend', () => {
  // Invariant: the class legend explains the relation ends, has no Elements section (a class view has no element kinds), and the
  // approximate row uses the shared copy; the map legend keeps its Elements section and has no Relations one.
  it('shows Relations first and no Elements for a class view, and the shared approximate copy', () => {
    render(<LegendContent tier="class" />);
    expect(headings()[0]).toBe('Relations');
    expect(headings()).not.toContain('Elements');
    expect(screen.getByText(APPROXIMATE_MEANING)).toBeTruthy();
  });

  it('keeps Elements and no Relations for a map', () => {
    render(<LegendContent tier="map" />);
    expect(headings()).toContain('Elements');
    expect(headings()).not.toContain('Relations');
  });

  // Invariant: a sequence view's legend explains its participants (Elements) and its three message kinds, and has neither the flow's
  // steps nor the class view's relations.
  it('lists Elements and the sync, async and return messages for a sequence view, and no Flow steps or Relations', () => {
    render(<LegendContent tier="sequence" />);
    expect(headings()).toContain('Elements');
    expect(headings()).toContain('Messages');
    expect(headings()).not.toContain('Flow steps');
    expect(headings()).not.toContain('Relations');
    const messages = [...document.querySelectorAll('h3')].find((h) => h.textContent === 'Messages')!.parentElement!;
    expect([...messages.querySelectorAll('li')].map((li) => li.textContent?.split(':')[0])).toEqual(['sync', 'async', 'return']);
  });
});
