import { describe, expect, it } from 'vitest';
import { RELATIONS, RELATION_INFO, markerId, relationMarkers } from './relations';

describe('relation vocabulary', () => {
  // Invariant: each relation kind keeps its UML look: inherits solid + hollow triangle, implements dashed + hollow triangle,
  // composes solid + filled diamond, aggregates solid + hollow diamond, uses dashed + open arrow.
  it('pins each kind’s end shape and dashing', () => {
    expect(Object.fromEntries(RELATIONS.map((k) => [k, [RELATION_INFO[k].end, RELATION_INFO[k].dashed]]))).toEqual({
      inherits: ['triangle', false], implements: ['triangle', true], composes: ['diamond', false], aggregates: ['diamond-hollow', false], uses: ['open', true],
    });
  });

  // Invariant: a diamond is a start marker (at the from/owner end); every other mark is an end marker (at the target); a transition's
  // change picks the marker in that change's colour.
  it('puts diamonds at the from end and every other mark at the to end, per change', () => {
    expect(relationMarkers('composes', null)).toEqual({ markerStart: 'url(#atlas-class-diamond)' });
    expect(relationMarkers('aggregates', 'added')).toEqual({ markerStart: 'url(#atlas-class-diamond-hollow-added)' });
    expect(relationMarkers('inherits', null)).toEqual({ markerEnd: 'url(#atlas-class-triangle)' });
    expect(relationMarkers('implements', 'removed')).toEqual({ markerEnd: 'url(#atlas-class-triangle-removed)' });
    expect(relationMarkers('uses', 'changed')).toEqual({ markerEnd: 'url(#atlas-class-open-changed)' });
    expect(markerId('open', null)).toBe('atlas-class-open');
  });
});
