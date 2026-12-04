// Display names and meanings for statuses. The statuses, their order and what counts as stale are the backend's.
import { STALE, STATUS_ORDER, VIEW_STATUSES } from '@shared/anchors/drift.js';
import type { Status, ViewStatusName } from '@/lib/types';

export const STATUS_LIST = VIEW_STATUSES as readonly ViewStatusName[];

export const STATUS_INFO: Record<ViewStatusName, { label: string; meaning: string }> = {
  invalid: { label: 'invalid', meaning: 'Its files break the atlas schema' },
  missing: { label: 'missing', meaning: 'The file or symbol no longer exists' },
  ambiguous: { label: 'ambiguous', meaning: 'The name now matches more than one definition' },
  changed: { label: 'changed', meaning: 'The code changed since the view was last stamped' },
  unreachable: { label: 'unreachable', meaning: "The project's machine could not be asked" },
  unsupported: { label: 'unsupported', meaning: 'No symbol support for that file' },
  unverified: { label: 'unverified', meaning: 'Never stamped against the code' },
  ok: { label: 'ok', meaning: 'Matches the code as last stamped' },
};

/** The description may no longer match the code. */
export const isStale = (s: string | null | undefined): boolean => !!s && (STALE as readonly string[]).includes(s);

/** Sort rank, worst first (`invalid` before every anchor status). */
export const statusRank = (s: string): number => (s === 'invalid' ? -1 : (STATUS_ORDER as readonly string[]).indexOf(s));

export const worstOf = (list: Status[]): Status => (STATUS_ORDER as readonly Status[])[Math.min(STATUS_ORDER.length - 1, ...list.map((s) => statusRank(s)))] ?? 'ok';
