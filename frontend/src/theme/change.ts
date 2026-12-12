// How the viewer names what a transition does to an item. The kinds are the backend's (`CHANGE_KINDS`).
import { CHANGE_KINDS } from '@shared/model/schema.js';
import type { Change } from '@/lib/types';

export const CHANGES = CHANGE_KINDS as readonly Change[];

/** `tag`: the pill on a node or step; `view`: the view header's chip; `meaning`: the legend's line. */
export const CHANGE_INFO: Record<Change, { tag: string; view: string; meaning: string }> = {
  added: { tag: 'new', view: 'New in this transition', meaning: 'Added by the transition' },
  changed: { tag: 'changed', view: 'Changed', meaning: 'Changed by the transition' },
  removed: { tag: 'removed', view: 'Removed', meaning: 'Removed by the transition: shown where it was' },
};
