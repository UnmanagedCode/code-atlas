import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtlasStore } from '@/state/atlasStore';
import { App } from './App';
import { fakeFetch } from './test/fixtures';

// The real layout runs ELK in a web worker, which a test DOM has no Worker for: run the same ELK in-process.
vi.mock('@/renderers/map/elk', async () => {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  return { layout: (g: Parameters<typeof elk.layout>[0]) => elk.layout(g) };
});

const nodes = () => [...document.querySelectorAll('.react-flow__node-element')].map((n) => n.getAttribute('data-id')).sort();

describe('map layout and fonts', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fakeFetch());
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    history.replaceState(null, '', '/?project=shop&view=map');
  });
  afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(document, 'fonts'); });

  it('loads the measured fonts first, and still lays the map out when one fails to load', async () => {
    const load = vi.fn(() => Promise.reject(new Error('network')));
    Object.defineProperty(document, 'fonts', { value: { load, ready: Promise.resolve() }, configurable: true });
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(nodes()).toEqual(['api', 'db', 'queue']));
    expect(load).toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('could not be laid out');
  });
});
