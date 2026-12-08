import { useEffect } from 'react';
import type { ViewReply } from '@/lib/types';
import { hashString } from '@/lib/utils';

/** Whether a renderer has finished drawing its view; the stage carries it as `data-atlas-render` (docs/architecture.md → The viewer). */
export type RenderState = 'pending' | 'ready' | 'error';

/**
 * Reports `state` through `report`. `ready` is reported two animation frames after the render that produced it, so the
 * zoom or viewport fit and the browser's paint have applied; `pending` and `error` are reported at once. Reports again
 * when `report` changes (the view, its source or the theme changed), cancelling a report still waiting for frames.
 */
export function useReportRender(report: (state: RenderState) => void, state: RenderState) {
  useEffect(() => {
    if (state !== 'ready') { report(state); return; }
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => report('ready')); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [report, state]);
}

/** What a render report is for: the view, its source, its document and the theme. A report made for another key is stale. */
export const drawKeyOf = (reply: ViewReply, theme: 'light' | 'dark') => `${reply.status.id}:${hashString(reply.source ?? '')}:${hashString(JSON.stringify(reply.view))}:${theme}`;
