import { cn } from '@/lib/utils';

/** What the mark says: the anchor or item was matched by text, because no grammar covers its file type. */
/** The legend's line for the mark. */
export const APPROXIMATE_MEANING = 'Matched by text — no parser for this language';
export const APPROXIMATE_TITLE = 'approximate: matched by text, no parser for this language';

/** `≈`, drawn wherever an anchor or item status is shown and its location was read by the text fallback. */
export function ApproximateMark({ className }: { className?: string }) {
  return <span className={cn('atlas-approximate shrink-0 font-semibold text-muted-foreground', className)} title={APPROXIMATE_TITLE} role="img" aria-label="approximate">≈</span>;
}
