import { CloudOff, FolderGit2, GitBranch, Globe, Map as MapIcon } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { Skeleton } from '@/components/ui/skeleton';
import { staleCount, summary } from '@/lib/derive';
import { routeOf, targetKey } from '@/lib/route';
import type { AtlasesReply, Target } from '@/lib/types';
import { plural } from '@/lib/utils';
import { useApp } from '@/state/appContext';

const HINT = (
  <>Agents create one with <code className="rounded bg-muted px-1 font-mono text-xs whitespace-nowrap">code-atlas__put_elements</code> and <code className="rounded bg-muted px-1 font-mono text-xs whitespace-nowrap">code-atlas__put_view</code>.</>
);
export const NO_ATLAS_HINT = HINT;

function Card({ t, label, sub }: { t: Target; label: string; sub?: string }) {
  const { state, nav } = useApp();
  const k = targetKey(t);
  const read = state.reads[k];
  const s = summary(read?.data);
  const stale = staleCount(state.checks[k]?.data);
  const Icon = t.scope === 'cross' ? Globe : sub ? GitBranch : FolderGit2;
  return (
    <button type="button" onClick={() => nav.go(routeOf(t))} className="group flex w-full flex-col rounded-xl border bg-card p-4 text-left shadow-xs transition hover:border-primary/40 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold group-hover:text-atlas-link">{label}</div>
          {sub && <div className="truncate text-xs text-muted-foreground">{sub}</div>}
        </div>
        {s && s.mode !== 'in-tree' && <span className="rounded border px-1.5 text-[10px] leading-4 text-muted-foreground">{s.mode}</span>}
      </div>
      {/* A fixed reserve (a badge's height), so skeletons, counts and badges keep the card one height. */}
      <div className="mt-3 flex min-h-[18px] items-center gap-3 text-xs text-muted-foreground">
        {s ? (
          <>
            <span>{plural(s.views, 'view')}</span>
            <span>{plural(s.elements, 'element')}</span>
            {stale > 0 && <span className="atlas-badge" data-status="changed">{stale} stale</span>}
            {s.errors > 0 && <span className="atlas-badge" data-status="invalid">{plural(s.errors, 'problem')}</span>}
          </>
        ) : read?.status === 'error' ? (
          <span className="inline-flex items-center gap-1.5"><CloudOff className="size-3.5" />{read.error?.code === 'SYSTEM_UNREACHABLE' || read.error?.code === 'TIMEOUT' ? "Its machine can't be reached" : "Can't be read"}</span>
        ) : (
          <><Skeleton className="h-3.5 w-14" /><Skeleton className="h-3.5 w-20" /></>
        )}
      </div>
    </button>
  );
}

/**
 * One card per checkout the list says has an atlas: the cross atlas, each main checkout, and for a project whose main
 * has none, each of its worktrees. The reply alone decides the cards; a probe only fills a card's counts.
 */
export function Landing({ atlases }: { atlases: AtlasesReply }) {
  const cards: { t: Target; label: string; sub?: string }[] = [];
  if (atlases.cross.atlas) cards.push({ t: { scope: 'cross' }, label: 'Cross-project' });
  for (const p of atlases.projects) {
    if (p.atlas) cards.push({ t: { scope: 'project', project: p.name, worktree: null }, label: p.name });
    else for (const w of p.worktrees) cards.push({ t: { scope: 'project', project: p.name, worktree: w }, label: w, sub: p.name });
  }
  if (!cards.length) return <EmptyState icon={MapIcon} title="No atlases yet">{HINT}</EmptyState>;
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 py-10">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary/12 text-primary"><MapIcon className="size-5" /></span>
          <div>
            <h2 className="text-lg font-semibold">Pick an atlas</h2>
            <p className="text-sm text-muted-foreground">Architecture views agents keep in step with the code, one atlas per checkout.</p>
          </div>
        </div>
        <ul aria-label="Atlases" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c) => <li key={targetKey(c.t)} className="flex"><Card {...c} /></li>)}
        </ul>
      </div>
    </div>
  );
}
