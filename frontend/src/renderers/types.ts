import type { ViewContext } from '@/lib/context';
import type { Change, Edge, ElementDoc, ViewDoc, ViewReply } from '@/lib/types';
import type { RenderState } from './renderState';

/**
 * What a transition changes in the view drawn (its after side, `viewDiff`): a change per element ref (map nodes, flow
 * participants), per edge, and per step of the merged flow, with each merged step's index in the after flow; class and sequence
 * views carry their own keys.
 */
export interface ViewMarks {
  elements: Record<string, Change | null>;
  edge?: (e: Edge) => Change | null;
  steps?: (Change | null)[];
  afterIndex?: (number | null)[];
  /** Class views (`diffClass`): a change per type id, per member of each type, and per relation, all following the merged document. */
  types?: Record<string, Change | null>;
  members?: Record<string, (Change | null)[]>;
  relations?: (Change | null)[];
  /** Sequence views (`diffSequence`): a change per participant id and per message of the merged document. */
  participants?: Record<string, Change | null>;
  messages?: (Change | null)[];
}

/** What every renderer gets: the view, its context, the element documents, the selection, and the click rule. */
export interface RendererProps {
  reply: ViewReply;
  ctx: ViewContext;
  docs: Map<string, ElementDoc>;
  selected: string | undefined;
  /** Neighbourhood focus on the selected element (maps only). */
  focus: boolean;
  /** Whether the stage is large enough to offer focus (`focusFits`); the control is hidden when not. */
  focusAvailable: boolean;
  onFocusChange: (on: boolean) => void;
  onActivate: (ref: string) => void;
  /** The title of the view an element drills into, when known. */
  drillTitle: (ref: string) => string | null;
  /** Reports whether the view has finished drawing (see `useReportRender`). */
  onRenderState: (state: RenderState) => void;
  /** Viewer chrome (zoom controls, notices) is drawn over the picture; false in a headless render (`render=1`). */
  chrome: boolean;
  /** Transition mode, after side of a map or flow: what the transition changes (`reply.view` is then the diff's union document). */
  marks?: ViewMarks;
  /** Opens type `type` of class view `view` (a sequence view's type participant), as a drill. */
  onShowType?: (view: string, type: string) => void;
  /** Class view `view` as the side drawn shows it (`doc` null until loaded, or when it cannot be), and its title: a sequence view's type participants. */
  classView?: (view: string) => { doc: ViewDoc | null; title: string };
}
