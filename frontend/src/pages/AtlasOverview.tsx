import { CheckCircle2, LayoutTemplate, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { KindGlyph, StatusBadge, StatusDot } from '@/components/StatusBadge';
import { TierIcon } from '@/components/TierIcon';
import { atlasName, driftedViews, elementStatusIn, groupViews, problemCounts, statusById, TIER_LABEL, tierKey } from '@/lib/derive';
import { atlasRoute } from '@/lib/route';
import type { AtlasReply, CheckReply, Target } from '@/lib/types';
import { cn, plural, shortDate } from '@/lib/utils';
import { useApp } from '@/state/appContext';
import { KIND_INFO, KIND_LIST } from '@/theme/kinds';
import { isStale } from '@/theme/status';

function Stat({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-xs">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {children && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">{children}</div>}
    </div>
  );
}

export function AtlasHeading({ target, read }: { target: Target; read: AtlasReply }) {
  return (
    <div className="mb-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold">{read.atlas.scope === 'cross' ? 'Cross-project atlas' : atlasName(target)}</h2>
        {target.scope === 'project' && target.worktree && <span className="text-sm text-muted-foreground">worktree of {target.project}</span>}
        <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">{read.atlas.mode}</span>
      </div>
      <p className="mt-1 truncate font-mono text-xs text-muted-foreground" title={read.atlas.root}>{read.atlas.root}</p>
    </div>
  );
}

export function AtlasOverview({ target, read, check }: { target: Target; read: AtlasReply; check: CheckReply | undefined }) {
  const { route, nav } = useApp();
  const status = statusById(check);
  const problems = problemCounts(check?.problems ?? read.problems);
  const drifted = driftedViews(check);
  const byKind = KIND_LIST.map((k) => [k, read.elements.filter((e) => e.kind === k).length] as const).filter(([, n]) => n);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 py-8">
        <AtlasHeading target={target} read={read} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Views" value={read.views.length}>
            {groupViews(read.views).map(([t, l]) => <span key={t} className="inline-flex items-center gap-1"><TierIcon tier={t} className="size-3" />{l.length} {(l.length === 1 ? TIER_LABEL[t].one : TIER_LABEL[t].many).toLowerCase()}</span>)}
          </Stat>
          <Stat label="Elements" value={read.elements.length}>
            {byKind.map(([k, n]) => <span key={k} className="inline-flex items-center gap-1" title={KIND_INFO[k].plural}><KindGlyph kind={k} className="size-3" />{n}</span>)}
          </Stat>
          <Stat label="Problems" value={problems.errors + problems.warnings}>
            {problems.errors > 0 && <span className="inline-flex items-center gap-1"><OctagonAlert className="size-3 text-destructive" />{plural(problems.errors, 'error')}</span>}
            {problems.warnings > 0 && <span className="inline-flex items-center gap-1"><TriangleAlert className="size-3 text-warning" />{plural(problems.warnings, 'warning')}</span>}
            {problems.errors + problems.warnings === 0 && <span className="inline-flex items-center gap-1"><CheckCircle2 className="size-3 text-success" />schema clean</span>}
          </Stat>
          <Stat label="Drifted views" value={check ? drifted.length : '…'}>
            {check ? (drifted.length ? <span>{drifted.map((v) => read.views.find((x) => x.id === v.id)?.title ?? v.id).slice(0, 2).join(', ')}{drifted.length > 2 ? '…' : ''}</span> : <span className="inline-flex items-center gap-1"><CheckCircle2 className="size-3 text-success" />matches the code</span>) : <span>checking the code…</span>}
          </Stat>
        </div>

        {read.views.length === 0 ? (
          <div className="mt-8 rounded-xl border bg-card">
            <EmptyState icon={LayoutTemplate} title="No views yet">
              {read.elements.length ? `${plural(read.elements.length, 'element')} described, none pictured yet.` : 'Nothing described yet.'}
            </EmptyState>
            {read.elements.length > 0 && (
              <ul className="grid gap-2 border-t p-4 sm:grid-cols-2">
                {read.elements.map((e) => (
                  <li key={e.id}>
                    <button type="button" onClick={() => nav.go({ ...atlasRoute(route), el: e.id })} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">
                      <KindGlyph kind={e.kind} /><span className="truncate">{e.name}</span>
                      <span className="flex-1" /><StatusDot status={check ? elementStatusIn(check, e.id) ?? 'ok' : null} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          groupViews(read.views).map(([tier, views]) => (
            <section key={tier} className="mt-8">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold"><TierIcon tier={tier} className="size-4 text-muted-foreground" />{TIER_LABEL[tier].many}</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {views.map((v) => {
                  const s = status.get(v.id);
                  return (
                    <button key={v.id} type="button" onClick={() => nav.go({ ...atlasRoute(route), view: v.id })} className={cn('group flex flex-col rounded-xl border bg-card p-4 text-left shadow-xs transition hover:border-primary/40 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none', s && isStale(s.status) && 'border-warning/40')}>
                      <div className="flex items-start gap-2.5">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground group-hover:text-primary"><TierIcon tier={tierKey(v)} className="size-4" /></span>
                        <div className="min-w-0 flex-1">
                          <div className="line-clamp-2 text-sm font-semibold group-hover:text-atlas-link">{v.title ?? v.id}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">{v.id}</div>
                        </div>
                      </div>
                      <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                        {s ? <StatusBadge status={s.status} /> : <StatusDot status={null} />}
                        <span className="flex-1" />
                        {s && <span>{plural(s.elements.length, 'element')}</span>}
                        <span>·</span>
                        <span>{v.verifiedAt ? `verified ${shortDate(v.verifiedAt.at)}` : 'never verified'}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
