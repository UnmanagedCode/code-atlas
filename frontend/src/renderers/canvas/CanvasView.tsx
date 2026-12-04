// Canvas views: the composed canvas document in a same-origin frame with no sandbox (docs/canvas.md → The frame). The
// frame reloads only when the view or its source changes; a re-check reaches it through the host's onUpdate.
import { canvasUrl } from '@/lib/api';
import type { Target } from '@/lib/types';
import { hashString } from '@/lib/utils';
import type { RendererProps } from '../types';

export function CanvasView({ reply, target }: RendererProps & { target: Target }) {
  const id = reply.status.id;
  return (
    <iframe
      key={`${id}:${hashString(reply.source ?? '')}`}
      src={canvasUrl(target, id)}
      title={reply.view?.title ?? id}
      className="block h-full w-full border-0 bg-background"
    />
  );
}
