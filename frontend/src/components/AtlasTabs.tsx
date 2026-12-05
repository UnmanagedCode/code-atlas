// The selected atlas's lists: its views by tier, its elements by kind, its problems, and its drift.
import { ExternalLink, OctagonAlert, Search, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { driftedViews, elementStatusIn, groupViews, statusById, TIER_LABEL } from '@/lib/derive';
import { routeOf } from '@/lib/route';
import type { AtlasReply, CheckReply, Problem, Target } from '@/lib/types';
import { cn, relativeTime } from '@/lib/utils';
import { useApp } from '@/state/appContext';
import { KIND_INFO, KIND_LIST } from '@/theme/kinds';
import { isStale, STATUS_INFO } from '@/theme/status';
import { KindGlyph, StatusBadge, StatusDot } from './StatusBadge';
import { TierIcon } from './TierIcon';

export type TabName = 'views' | 'elements' | 'problems' | 'drift';

const sectionLabel = 'flex items-center gap-1.5 px-2 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase';
const rowBase = 'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-sidebar-accent/60 focus-visible:ring-2 focus-visible:ring-ring';

// Triggers size to their content but may shrink (labels ellipsize) so all four always fit inside the list.
const TRIGGER = 'min-w-0 flex-auto gap-0.5 px-1 text-xs';

function Count({ n, tone }: { n: number; tone?: 'warning' | 'destructive' }) {
  if (!n) return null;
  return <span className={cn('min-w-4 shrink-0 rounded-full px-1 text-center text-[10px] leading-4 font-semibold tabular-nums', tone === 'destructive' ? 'bg-destructive/15 text-destructive' : tone === 'warning' ? 'bg-warning/20 text-foreground' : 'bg-muted-foreground/15')}>{n}</span>;
}

export function AtlasTabs({ target, read, check, tab, onTab }: { target: Target; read: AtlasReply; check: CheckReply | undefined; tab: TabName; onTab: (t: TabName) => void }) {
  const problems = check?.problems ?? read.problems;
  const drifted = driftedViews(check);
  const errors = problems.filter((p) => p.severity === 'error').length;
  return (
    <Tabs value={tab} onValueChange={(v) => onTab(v as TabName)} className="flex min-h-0 flex-1 flex-col gap-0">
      <div className="px-2 pt-3 pb-2">
        <TabsList className="flex h-8 w-full overflow-hidden" aria-label="Atlas contents">
          <TabsTrigger value="views" className={TRIGGER}><span className="truncate">Views</span></TabsTrigger>
          <TabsTrigger value="elements" className={TRIGGER}><span className="truncate">Elements</span></TabsTrigger>
          <TabsTrigger value="problems" className={TRIGGER}><span className="truncate">Problems</span><Count n={problems.length} tone={errors ? 'destructive' : undefined} /></TabsTrigger>
          <TabsTrigger value="drift" className={TRIGGER}><span className="truncate">Drift</span><Count n={drifted.length} tone="warning" /></TabsTrigger>
        </TabsList>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <TabsContent value="views"><ViewsList target={target} read={read} check={check} /></TabsContent>
        <TabsContent value="elements"><ElementsList target={target} read={read} check={check} /></TabsContent>
        <TabsContent value="problems"><ProblemsList target={target} problems={problems} read={read} /></TabsContent>
        <TabsContent value="drift"><DriftList target={target} check={check} read={read} /></TabsContent>
      </div>
    </Tabs>
  );
}

function ViewsList({ target, read, check }: { target: Target; read: AtlasReply; check: CheckReply | undefined }) {
  const { route, nav } = useApp();
  const status = statusById(check);
  if (!read.views.length) return <p className="px-2 py-3 text-sm text-muted-foreground">No views yet.</p>;
  return (
    <nav aria-label="Views">
      {groupViews(read.views).map(([tier, views]) => (
        <section key={tier}>
          <h3 className={sectionLabel}><TierIcon tier={tier} className="size-3.5" />{TIER_LABEL[tier].many}</h3>
          <ul>
            {views.map((v) => {
              const s = status.get(v.id);
              const selected = route.view === v.id;
              return (
                <li key={v.id}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button type="button" aria-current={selected ? 'page' : undefined} onClick={() => nav.go({ ...routeOf(target), view: v.id })} className={cn(rowBase, selected && 'bg-sidebar-accent font-medium')}>
                        <StatusDot status={s?.status ?? (check ? 'invalid' : null)} />
                        <span className="min-w-0 flex-1 truncate">{v.title ?? v.id}</span>
                        {s && isStale(s.status) && <span className="text-[10px] font-medium text-muted-foreground">{STATUS_INFO[s.status].label}</span>}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right">{v.verifiedAt ? `Verified ${relativeTime(v.verifiedAt.at)}` : 'Never verified'}</TooltipContent>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}

function ElementsList({ target, read, check }: { target: Target; read: AtlasReply; check: CheckReply | undefined }) {
  const { route, nav } = useApp();
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = read.elements.filter((e) => !needle || e.name.toLowerCase().includes(needle) || e.id.includes(needle));
    return KIND_LIST.map((k) => [k, list.filter((e) => e.kind === k).sort((a, b) => a.name.localeCompare(b.name))] as const).filter(([, l]) => l.length);
  }, [read.elements, q]);
  const inView = (id: string) => route.view && check?.views.find((v) => v.id === route.view)?.elements.some((e) => e.ref === id);
  return (
    <div>
      <label className="relative mt-1 mb-1 block px-1">
        <span className="sr-only">Filter elements</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter elements" className="h-8 w-full rounded-md border bg-background pr-2 pl-7 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" />
      </label>
      {!read.elements.length && <p className="px-2 py-3 text-sm text-muted-foreground">No elements yet.</p>}
      {groups.map(([kind, list]) => (
        <section key={kind}>
          <h3 className={sectionLabel}><KindGlyph kind={kind} className="size-3" />{KIND_INFO[kind]?.plural ?? kind}</h3>
          <ul>
            {list.map((e) => {
              const selected = route.el === e.id;
              return (
                <li key={e.id}>
                  <button type="button" aria-current={selected ? 'true' : undefined} onClick={() => nav.go(inView(e.id) ? { ...route, el: e.id } : { ...routeOf(target), el: e.id })} className={cn(rowBase, selected && 'bg-sidebar-accent font-medium')}>
                    <span className="min-w-0 flex-1 truncate">{e.name}</span>
                    <StatusDot status={check ? elementStatusIn(check, e.id) ?? 'ok' : null} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function viewOfFile(file: string, read: AtlasReply): string | null {
  const m = /^views\/([a-z][a-z0-9-]*)\.(json|mmd|html)$/.exec(file);
  return m && read.views.some((v) => v.id === m[1]) ? m[1] : null;
}

function ProblemsList({ target, problems, read }: { target: Target; problems: Problem[]; read: AtlasReply }) {
  const { nav } = useApp();
  if (!problems.length) return <p className="px-2 py-3 text-sm text-muted-foreground">No problems: every file follows the atlas schema.</p>;
  const sorted = [...problems].sort((a, b) => (a.severity === b.severity ? a.file.localeCompare(b.file) : a.severity === 'error' ? -1 : 1));
  return (
    <ul className="space-y-1 pt-1">
      {sorted.map((p, i) => {
        const view = viewOfFile(p.file, read);
        const Icon = p.severity === 'error' ? OctagonAlert : TriangleAlert;
        return (
          <li key={i} className="rounded-md px-2 py-2 hover:bg-sidebar-accent/40">
            <div className="flex items-center gap-1.5">
              <Icon className={cn('size-3.5 shrink-0', p.severity === 'error' ? 'text-destructive' : 'text-warning')} aria-label={p.severity} />
              <code className="rounded bg-muted px-1 font-mono text-[11px]">{p.code}</code>
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground" title={`${p.file} ${p.path}`}>
              {view ? <button type="button" className="text-atlas-link hover:underline" onClick={() => nav.go({ ...routeOf(target), view })}>{p.file}</button> : p.file}
              {p.path !== '$' && <span> · {p.path}</span>}
            </div>
            <p className="mt-0.5 text-xs leading-snug text-foreground/90">{p.message}</p>
          </li>
        );
      })}
    </ul>
  );
}

function DriftList({ target, check, read }: { target: Target; check: CheckReply | undefined; read: AtlasReply }) {
  const { nav } = useApp();
  if (!check) return <p className="px-2 py-3 text-sm text-muted-foreground">Checking the code…</p>;
  const drifted = driftedViews(check);
  if (!drifted.length) return <p className="px-2 py-3 text-sm text-muted-foreground">Nothing has drifted: every view matches the code as last stamped.</p>;
  const title = (id: string) => read.views.find((v) => v.id === id)?.title ?? id;
  return (
    <ul className="space-y-2 pt-1">
      {drifted.map((v) => {
        const anchors = v.anchors.filter((a) => isStale(a.status));
        const ghosts = v.elements.filter((e) => e.status === 'missing' && !v.anchors.some((a) => a.owner.element === e.ref));
        return (
          <li key={v.id} className="rounded-lg border bg-card p-2">
            <button type="button" onClick={() => nav.go({ ...routeOf(target), view: v.id })} className="flex w-full items-center gap-2 rounded-sm text-left text-sm font-medium outline-none hover:text-atlas-link focus-visible:ring-2 focus-visible:ring-ring">
              <span className="min-w-0 flex-1 truncate">{title(v.id)}</span>
              <StatusBadge status={v.status} />
            </button>
            {v.status === 'invalid' && <p className="mt-1 text-xs text-muted-foreground">{v.problems.length} schema problem{v.problems.length === 1 ? '' : 's'}: see Problems.</p>}
            <ul className="mt-1.5 space-y-1">
              {ghosts.map((e) => (
                <li key={e.ref} className="flex items-center gap-1.5 text-xs">
                  <code className="min-w-0 flex-1 truncate font-mono text-[11px]">{e.ref}</code>
                  <span className="text-muted-foreground">no such element</span>
                </li>
              ))}
              {anchors.map((a, i) => (
                <li key={i} className="text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className={cn('atlas-dot')} data-status={a.status} />
                    <code className="min-w-0 flex-1 truncate font-mono text-[11px]" title={a.ref}>{a.ref}</code>
                    {a.editorLink && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <a href={a.editorLink} className="inline-flex items-center gap-0.5 text-atlas-link hover:underline" aria-label={`Open ${a.ref} in the editor`}>
                            Open<ExternalLink className="size-3" />
                          </a>
                        </TooltipTrigger>
                        <TooltipContent>Open in the code editor</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                  <div className="mt-0.5 pl-3.5 text-[11px] text-muted-foreground">
                    {STATUS_INFO[a.status].label}
                    {a.owner.element ? ` · ${a.owner.element}` : a.owner.step !== undefined ? ` · step ${a.owner.step + 1}` : a.owner.edge !== undefined ? ` · edge ${a.owner.edge + 1}` : a.owner.node ? ` · node ${a.owner.node}` : ' · canvas link'}
                    {a.reason && (!a.editorLink || a.status === 'changed') ? ` · ${a.reason}` : ''}
                  </div>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
