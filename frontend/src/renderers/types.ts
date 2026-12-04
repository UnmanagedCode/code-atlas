import type { ViewContext } from '@/lib/context';
import type { ElementDoc, ViewReply } from '@/lib/types';

/** What every renderer gets: the view, its context, the element documents, the selection, and the click rule. */
export interface RendererProps {
  reply: ViewReply;
  ctx: ViewContext;
  docs: Map<string, ElementDoc>;
  selected: string | undefined;
  onActivate: (ref: string) => void;
  /** The title of the view an element drills into, when known. */
  drillTitle: (ref: string) => string | null;
}
