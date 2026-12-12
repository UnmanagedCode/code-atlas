// A transition's change counts and marks: `+a ~c −r` chips, and the one-word tag a node or step carries.
import type { Change, ChangeCounts } from '@/lib/types';
import { cn } from '@/lib/utils';
import { CHANGE_INFO, CHANGES } from '@/theme/change';

const SIGN: Record<Change, string> = { added: '+', changed: '~', removed: '−' };

/** One chip per non-zero change kind of `counts`, labelled for assistive tech (`what`: "elements", "views"). */
export function ChangeCounts({ counts, what, className }: { counts: ChangeCounts; what: string; className?: string }) {
  const shown = CHANGES.filter((c) => counts[c] > 0);
  if (!shown.length) return null;
  return (
    <span className={cn('inline-flex items-center gap-1', className)} aria-label={`${what}: ${shown.map((c) => `${counts[c]} ${c}`).join(', ')}`}>
      {shown.map((c) => <span key={c} className="atlas-change-chip" data-change={c} aria-hidden>{SIGN[c]}{counts[c]}</span>)}
    </span>
  );
}

/** The pill naming one item's change. */
export function ChangeTag({ change, className }: { change: Change; className?: string }) {
  return <span className={cn('atlas-change-tag', className)} data-change={change}>{CHANGE_INFO[change].tag}</span>;
}
