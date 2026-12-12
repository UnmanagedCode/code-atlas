// How the viewer names what a transition does to an item. The kinds are the backend's (`CHANGE_KINDS`).
import { CHANGE_KINDS } from '@shared/model/schema.js';
import type { Change } from '@/lib/types';

export const CHANGES = CHANGE_KINDS as readonly Change[];

/**
 * `label`: the kind in a count ("2 edited"); `tag`: the pill on a node, step or list row; `view`: the view header's chip;
 * `meaning`: the legend's line. The kind `changed` reads "edited", apart from the drift status `changed` (code moved).
 */
export const CHANGE_INFO: Record<Change, { label: string; tag: string; view: string; meaning: string }> = {
  added: { label: 'added', tag: 'new', view: 'New in this transition', meaning: 'Added by the transition' },
  changed: { label: 'edited', tag: 'edited', view: 'Edited in this transition', meaning: 'Edited by the transition' },
  removed: { label: 'removed', tag: 'removed', view: 'Removed', meaning: 'Removed by the transition: shown where it was' },
};
