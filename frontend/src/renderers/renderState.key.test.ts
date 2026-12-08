import { describe, expect, it } from 'vitest';
import type { ViewReply } from '@/lib/types';
import { SHOP_FLOW } from '../test/fixtures';
import { drawKeyOf } from './renderState';

const withView = (patch: Partial<ViewReply>): ViewReply => ({ ...SHOP_FLOW, ...patch });

describe('drawKeyOf', () => {
  const base = drawKeyOf(SHOP_FLOW, 'light');

  it('is stable for the same view, source and theme', () => {
    expect(drawKeyOf({ ...SHOP_FLOW }, 'light')).toBe(base);
  });

  it('changes with the theme', () => {
    expect(drawKeyOf(SHOP_FLOW, 'dark')).not.toBe(base);
  });

  it('changes with the source', () => {
    expect(drawKeyOf(withView({ source: 'flowchart LR\n  A --> B' }), 'light')).not.toBe(base);
  });

  it('changes with the view document', () => {
    expect(drawKeyOf(withView({ view: { ...(SHOP_FLOW.view as object), title: 'Renamed' } as ViewReply['view'] }), 'light')).not.toBe(base);
  });

  it('changes with the view id', () => {
    expect(drawKeyOf(withView({ status: { ...SHOP_FLOW.status, id: 'other' } }), 'light')).not.toBe(base);
  });
});
