import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReportRender, type RenderState } from './renderState';

function Probe({ report, state }: { report: (s: RenderState) => void; state: RenderState }) {
  useReportRender(report, state);
  return null;
}

describe('useReportRender', () => {
  let frames: FrameRequestCallback[];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id - 1] = () => {}; });
  });
  afterEach(() => vi.unstubAllGlobals());
  /** Runs the frames queued now (not those they queue). */
  const nextFrame = () => { const run = frames; frames = []; run.forEach((cb) => cb(0)); };

  it('reports pending and error at once', () => {
    const report = vi.fn();
    const { rerender } = render(<Probe report={report} state="pending" />);
    expect(report).toHaveBeenLastCalledWith('pending');
    rerender(<Probe report={report} state="error" />);
    expect(report).toHaveBeenLastCalledWith('error');
  });

  it('reports ready only after two animation frames', () => {
    const report = vi.fn();
    render(<Probe report={report} state="ready" />);
    expect(report).not.toHaveBeenCalled();
    nextFrame();
    expect(report).not.toHaveBeenCalled();
    nextFrame();
    expect(report).toHaveBeenCalledExactlyOnceWith('ready');
  });

  it('a report still waiting for frames is dropped when the state changes', () => {
    const report = vi.fn();
    const { rerender } = render(<Probe report={report} state="ready" />);
    nextFrame();
    rerender(<Probe report={report} state="pending" />);
    nextFrame();
    nextFrame();
    expect(report.mock.calls).toEqual([['pending']]);
  });

  it('reports ready again for a new report target (another view, source or theme)', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Probe report={first} state="ready" />);
    nextFrame(); nextFrame();
    rerender(<Probe report={second} state="ready" />);
    nextFrame(); nextFrame();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledExactlyOnceWith('ready');
  });
});
