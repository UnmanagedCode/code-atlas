// The selected atlas's lists: its transitions and views by tier, its elements by kind, its problems, and its drift.
// In transition mode the lists are the after picture's, views carry their change, and Drift becomes Build (conformance).
import { ExternalLink, GitPullRequestDraft, OctagonAlert, Search, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { driftedViews, elementStatusIn, groupViews, onePerConcept, statusById, TIER_LABEL } from '@/lib/derive';
import { atlasRoute, routeOf } from '@/lib/route';
import type { AnchorOwner, AtlasReply, Change, CheckReply, Conformance, Problem, Target, ViewSummary } from '@/lib/types';
import { cn, relativeTime } from '@/lib/utils';
import { useApp } from '@/state/appContext';
import { KIND_INFO, KIND_LIST } from '@/theme/kinds';
import { isStale, STATUS_INFO } from '@/theme/status';
import { ownerLabel } from '@shared/model/refs.js';
import { ApproximateMark } from './ApproximateMark';
import { ChangeCounts, ChangeTag } from './ChangeChip';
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

/**
 * `read` is what the page shows (a transition's after picture in transition mode); `base` is the atlas's own read, when
 * loaded (the titles of the views a transition removes).
 */
export function AtlasTabs({ target, read, base, check, tab, onTab }: { target: Target; read: AtlasReply; base?: AtlasReply; check: CheckReply | undefined; tab: TabName; onTab: (t: TabName) => void }) {
  const problems = check?.problems ?? read.problems;
  const drifted = driftedViews(check);
  const errors = problems.filter((p) => p.severity === 'error').length;
  const conformance = read.transition ? check?.transition : undefined;
  const open = conformance ? conformance.counts.pending + conformance.counts.diverged + conformance.conflicts.length : 0;
  return (
    <Tabs value={tab} onValueChange={(v) => onTab(v as TabName)} className="flex min-h-0 flex-1 flex-col gap-0">
      <div className="px-2 pt-3 pb-2">
        <TabsList className="flex h-8 w-full overflow-hidden" aria-label="Atlas contents">
          <TabsTrigger value="views" className={TRIGGER}><span className="truncate">Views</span></TabsTrigger>
          <TabsTrigger value="elements" className={TRIGGER}><span className="truncate">Elements</span></TabsTrigger>
          <TabsTrigger value="problems" className={TRIGGER}><span className="truncate">Problems</span><Count n={problems.length} tone={errors ? 'destructive' : undefined} /></TabsTrigger>
          {read.transition
            ? <TabsTrigger value="drift" className={TRIGGER}><span className="truncate">Build</span><Count n={open} tone={conformance?.counts.diverged || conformance?.conflicts.length ? 'warning' : undefined} /></TabsTrigger>
            : <TabsTrigger value="drift" className={TRIGGER}><span className="truncate">Drift</span><Count n={drifted.length} tone="warning" /></TabsTrigger>}
        </TabsList>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <TabsContent value="views">
          {!!read.transitions?.length && <TransitionsList target={target} read={read} />}
          <ViewsList target={target} read={read} base={base} check={check} />
        </TabsContent>
        <TabsContent value="elements"><ElementsList target={target} read={read} check={check} /></TabsContent>
        <TabsContent value="problems"><ProblemsList target={target} problems={problems} read={read} /></TabsContent>
        <TabsContent value="drift">{read.transition ? <ConformanceList conformance={conformance} /> : <DriftList target={target} check={check} read={read} />}</TabsContent>
      </div>
    </Tabs>
  );
}

function ViewsList({ target, read, base, check }: { target: Target; read: AtlasReply; base?: AtlasReply; check: CheckReply | undefined }) {
  const { route, nav } = useApp();
  const status = statusById(check);
  // In transition mode: each view's change, and the views it removes (absent from the after picture), from the base read.
  const changes = new Map<string, Change>((read.transition?.entries.views ?? []).map((v) => [v.id, v.change]));
  const removed: ViewSummary[] = [...changes].filter(([, c]) => c === 'removed').map(([id]) => base?.views.find((v) => v.id === id) ?? { id, title: null, tier: null });
  const all = [...read.views, ...removed];
  if (!all.length) return <p className="px-2 py-3 text-sm text-muted-foreground">No views yet.</p>;
  return (
    <nav aria-label="Views">
      {groupViews(all).map(([tier, views]) => (
        <section key={tier}>
          <h3 className={sectionLabel}><TierIcon tier={tier} className="size-3.5" />{TIER_LABEL[tier].many}</h3>
          <ul>
            {views.map((v) => {
              const s = status.get(v.id);
              const selected = route.view === v.id;
              const change = changes.get(v.id);
              return (
                <li key={v.id}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button type="button" aria-current={selected ? 'page' : undefined} onClick={() => nav.go({ ...atlasRoute(route), view: v.id })} className={cn(rowBase, selected && 'bg-sidebar-accent font-medium')}>
                        <StatusDot status={change === 'removed' ? null : s?.status ?? (check ? 'invalid' : null)} />
                        <span className={cn('min-w-0 flex-1 truncate', change === 'removed' && 'line-through opacity-70')}>{v.title ?? v.id}</span>
                        {s && isStale(s.status) && <span className="text-[10px] font-medium text-muted-foreground">{STATUS_INFO[s.status].label}</span>}
                        {change && <ChangeTag change={change} />}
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
                  <button type="button" aria-current={selected ? 'true' : undefined} onClick={() => nav.go(inView(e.id) ? { ...route, el: e.id } : { ...atlasRoute(route), el: e.id })} className={cn(rowBase, selected && 'bg-sidebar-accent font-medium')}>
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
  const { route, nav } = useApp();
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
              {view ? <button type="button" className="text-atlas-link hover:underline" onClick={() => nav.go({ ...atlasRoute(route), view })}>{p.file}</button> : p.file}
              {p.path !== '$' && <span> · {p.path}</span>}
            </div>
            <p className="mt-0.5 text-xs leading-snug text-foreground/90">{p.message}</p>
          </li>
        );
      })}
    </ul>
  );
}

/** An anchor owner in words after the status: an element, a flow step, a sketch node or edge, or a class-view type, member or relation. */
function ownerText(o: AnchorOwner, fallback: string): string {
  if (o.element) return ` · ${o.element}`;
  if (o.type !== undefined || o.relation !== undefined) return ` · ${ownerLabel(o)}`;
  if (o.step !== undefined) return ` · step ${o.step + 1}`;
  if (o.edge !== undefined) return ` · edge ${o.edge + 1}`;
  return o.node ? ` · node ${o.node}` : fallback;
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
        const anchors = onePerConcept([...v.anchors, ...(v.items ?? [])]).filter((a) => isStale(a.status));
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
                    {a.approximate && <ApproximateMark />}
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
                    {ownerText(a.owner, ' · canvas link')}
                    {a.reason && (!a.editorLink || a.status === 'changed' || a.status === 'differs') ? ` · ${a.reason}` : ''}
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

const VERDICT_LABEL = { pending: 'To build', diverged: 'Diverged', unknown: 'Unknown' } as const;

/** Transition mode's Drift tab: what of the transition is still to build, what the code contradicts, its conflicts and notices. */
function ConformanceList({ conformance }: { conformance: Conformance | undefined }) {
  if (!conformance) return <p className="px-2 py-3 text-sm text-muted-foreground">Checking the code…</p>;
  const { conflicts, notices } = conformance;
  const anchors = onePerConcept([...conformance.anchors, ...(conformance.items ?? [])]);
  const open = anchors.filter((a) => a.verdict !== 'resolved');
  const counts = { resolved: anchors.length - open.length, pending: open.filter((a) => a.verdict === 'pending').length, diverged: open.filter((a) => a.verdict === 'diverged').length, unknown: open.filter((a) => a.verdict === 'unknown').length };
  return (
    <div className="space-y-3 pt-1">
      <p className="px-2 text-xs text-muted-foreground">
        {counts.resolved} of {anchors.length} anchor{anchors.length === 1 ? '' : 's'}{conformance.items ? ' and class-view items' : ''} built as the transition shows them
        {counts.pending ? `, ${counts.pending} to build` : ''}{counts.diverged ? `, ${counts.diverged} diverged` : ''}{counts.unknown ? `, ${counts.unknown} unknown` : ''}.
      </p>
      {notices.map((n, i) => <p key={i} className="rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs">{n}</p>)}
      {conflicts.length > 0 && (
        <section>
          <h3 className={sectionLabel}><TriangleAlert className="size-3.5 text-warning" />Conflicts</h3>
          <ul className="space-y-1">
            {conflicts.map((c) => (
              <li key={`${c.kind}:${c.id}`} className="px-2 text-xs">
                <code className="font-mono text-[11px]">{c.kind} {c.id}</code> <span className="text-muted-foreground">({c.change})</span>
                <div className="text-[11px] text-muted-foreground">{c.reason}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(['diverged', 'pending', 'unknown'] as const).map((verdict) => {
        const list = open.filter((a) => a.verdict === verdict);
        if (!list.length) return null;
        return (
          <section key={verdict}>
            <h3 className={sectionLabel}>{VERDICT_LABEL[verdict]}</h3>
            <ul className="space-y-1">
              {list.map((a, i) => (
                <li key={i} className="px-2 text-xs" data-verdict={a.verdict}>
                  <div className="flex items-center gap-1.5"><span className="atlas-dot" data-status={a.status} /><code className="min-w-0 flex-1 truncate font-mono text-[11px]" title={a.ref}>{a.ref}</code>{a.approximate && <ApproximateMark />}</div>
                  <div className="mt-0.5 pl-3.5 text-[11px] text-muted-foreground">
                    {STATUS_INFO[a.status].label}{ownerText(a.owner, '')}{a.reason ? ` · ${a.reason}` : ''}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {!open.length && !conflicts.length && <p className="px-2 text-sm text-muted-foreground">Everything the transition anchors is built as it shows it.</p>}
    </div>
  );
}

/** The atlas's transitions: picking one shows its after picture (transition mode). */
function TransitionsList({ target, read }: { target: Target; read: AtlasReply }) {
  const { route, nav } = useApp();
  return (
    <nav aria-label="Transitions">
      <h3 className={sectionLabel}><GitPullRequestDraft aria-hidden className="size-3.5" />Transitions</h3>
      <ul>
        {(read.transitions ?? []).map((t) => {
          const selected = route.transition === t.id;
          return (
            <li key={t.id}>
              <button type="button" aria-current={selected ? 'true' : undefined} onClick={() => nav.go({ ...routeOf(target), transition: t.id, ...(route.view ? { view: route.view } : {}) })} className={cn(rowBase, 'items-start py-1.5', selected && 'bg-sidebar-accent font-medium')}>
                <GitPullRequestDraft aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="min-w-0 truncate">{t.title ?? t.id}</span>
                    {(t.conflicts > 0 || !t.valid) && <span className="atlas-dot shrink-0" data-status={t.valid ? 'changed' : 'missing'} role="img" aria-label={t.valid ? `${t.conflicts} conflict${t.conflicts === 1 ? '' : 's'}` : 'invalid'} />}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-normal text-muted-foreground">
                    <code className="font-mono">{t.id}</code>
                    {t.changes ? <><ChangeCounts counts={t.changes.elements} what="elements" /><ChangeCounts counts={t.changes.views} what="views" /></> : <span>does not parse</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
