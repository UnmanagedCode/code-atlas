// Transition mode's one row under the header: which transition, what it changes, how far the code conforms, which
// picture shows (before or after), and the way out.
import { GitPullRequestDraft, X } from 'lucide-react';
import { ToggleGroup } from 'radix-ui';
import { buildState } from '@/lib/derive';
import { atlasRoute } from '@/lib/route';
import type { Conformance, TransitionDetail } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useApp } from '@/state/appContext';
import { ChangeCounts } from './ChangeChip';

const ITEM = 'h-6 rounded-[5px] px-2 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm';

/** `detail`: the transition read's `transition` (absent while it loads); `conformance`: its check's. */
export function TransitionBar({ id, detail, conformance }: { id: string; detail: TransitionDetail | undefined; conformance: Conformance | undefined }) {
  const { route, nav } = useApp();
  const built = conformance ? buildState(conformance) : null;
  const title = detail?.title ?? id;
  const side = route.side === 'before' ? 'before' : 'after';
  const exit = () => {
    const { transition: _t, side: _s, ...atlas } = atlasRoute(route);
    nav.go({ ...atlas, ...(route.view ? { view: route.view } : {}), ...(route.el ? { el: route.el } : {}) });
  };
  return (
    <div className="atlas-transition-bar flex h-10 shrink-0 items-center gap-2 overflow-hidden border-b bg-background px-3" role="region" aria-label="Transition">
      <GitPullRequestDraft aria-hidden className="size-4 shrink-0 text-[var(--atlas-change-changed)]" />
      <span className="min-w-0 shrink truncate text-sm font-medium" title={detail?.description ? `${title}: ${detail.description}` : title}>{title}</span>
      {detail?.changes && (
        <span className="hidden shrink-0 items-center gap-2 xl:inline-flex">
          <ChangeCounts counts={detail.changes.elements} what="elements" />
          <ChangeCounts counts={detail.changes.views} what="views" />
        </span>
      )}
      {conformance && built && (
        <span className="hidden shrink-0 items-center gap-1 xl:inline-flex" aria-label={`conformance: ${built.counts.resolved} resolved, ${built.counts.pending} pending, ${built.counts.diverged} diverged`}>
          <span className="atlas-verdict-chip" data-verdict="resolved" aria-hidden>{built.counts.resolved} built</span>
          {built.counts.pending > 0 && <span className="atlas-verdict-chip" data-verdict="pending" aria-hidden>{built.counts.pending} to build</span>}
          {built.counts.diverged > 0 && <span className="atlas-verdict-chip" data-verdict="diverged" aria-hidden>{built.counts.diverged} diverged</span>}
          {conformance.conflicts.length > 0 && <span className="atlas-verdict-chip" data-verdict="diverged" aria-hidden>{conformance.conflicts.length} conflict{conformance.conflicts.length === 1 ? '' : 's'}</span>}
        </span>
      )}
      <span className="min-w-0 flex-1" />
      <ToggleGroup.Root
        type="single"
        value={side}
        aria-label="Picture"
        onValueChange={(v) => { if (v) nav.go({ ...route, side: v === 'before' ? 'before' : undefined }); }}
        className="inline-flex shrink-0 items-center rounded-md bg-muted p-0.5"
      >
        <ToggleGroup.Item value="before" className={ITEM}>Before</ToggleGroup.Item>
        <ToggleGroup.Item value="after" className={ITEM}>After</ToggleGroup.Item>
      </ToggleGroup.Root>
      <button type="button" onClick={exit} className={cn('inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none')}>
        <X className="size-3.5" aria-hidden />Exit
      </button>
    </div>
  );
}
