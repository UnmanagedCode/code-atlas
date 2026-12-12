// Canvas views: the composed canvas document in a same-origin frame with no sandbox (docs/canvas.md → The frame). The
// frame reloads only when the view or its source changes; a re-check reaches it through the host's onUpdate.
import { canvasUrl } from '@/lib/api';
import type { Target } from '@/lib/types';
import { hashString } from '@/lib/utils';
import { useState } from 'react';
import { useReportRender } from '../renderState';
import type { RendererProps } from '../types';

/** `transition` and `side`: transition mode's chosen side of the canvas, served by the backend. */
export function CanvasView({ reply, target, transition, side, onRenderState }: RendererProps & { target: Target; transition?: string; side?: 'before' }) {
  const id = reply.status.id;
  const frameKey = `${id}:${transition ?? ''}:${side ?? ''}:${hashString(reply.source ?? '')}`;
  // The toolkit decorates the document synchronously at DOMContentLoaded, so the frame's load is when it has drawn.
  const [loadedKey, setLoadedKey] = useState('');
  useReportRender(onRenderState, loadedKey === frameKey ? 'ready' : 'pending');
  return (
    <iframe
      key={frameKey}
      onLoad={() => setLoadedKey(frameKey)}
      src={canvasUrl(target, id, transition, side)}
      title={reply.view?.title ?? id}
      className="block h-full w-full border-0 bg-background"
    />
  );
}
