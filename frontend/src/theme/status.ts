// Display names and meanings for statuses. The statuses, their order and what counts as stale are the backend's.
import { STALE, STATUS_ORDER } from '@shared/anchors/drift.js';
import type { ViewStatusName } from '@/lib/types';

export const STATUS_INFO: Record<ViewStatusName, { label: string; meaning: string }> = {
  invalid: { label: 'invalid', meaning: 'Its files break the atlas schema, or its Mermaid does not parse' },
  missing: { label: 'missing', meaning: 'The file or symbol no longer exists' },
  ambiguous: { label: 'ambiguous', meaning: 'The name now matches more than one definition' },
  differs: { label: 'differs', meaning: 'differs: the code has it, but not as the view says' },
  changed: { label: 'changed', meaning: 'The code changed since the view was last stamped' },
  unreachable: { label: 'unreachable', meaning: "The project's machine could not be asked" },
  unsupported: { label: 'unsupported', meaning: 'No symbol support for that file' },
  planned: { label: 'planned', meaning: 'Not built yet: a transition anchors code that does not exist so far' },
  unverified: { label: 'unverified', meaning: 'Not stamped since it was written or rearranged' },
  ok: { label: 'ok', meaning: 'Matches the code as last stamped' },
};

/** The description may no longer match the code. */
export const isStale = (s: string | null | undefined): boolean => !!s && (STALE as readonly string[]).includes(s);

/** Sort rank, worst first (`invalid` before every anchor status). */
export const statusRank = (s: string): number => (s === 'invalid' ? -1 : (STATUS_ORDER as readonly string[]).indexOf(s));
