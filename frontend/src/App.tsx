import { CloudOff, FolderGit2, Loader2, OctagonAlert, PlugZap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { AtlasTabs, type TabName } from '@/components/AtlasTabs';
import { AtlasTree } from '@/components/AtlasTree';
import { EmptyState } from '@/components/EmptyState';
import { Header, type Crumb } from '@/components/Header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Nav } from '@/lib/activate';
import { viewContext } from '@/lib/context';
import { atlasName, staleCount, tierKey } from '@/lib/derive';
import { installHost } from '@/lib/host';
import { buildSearch, navigate, parseRoute, parseTargetKey, routeOf, targetKey, targetOf, useRoute } from '@/lib/route';
import { crumbsFor } from '@/lib/trail';
import type { Target } from '@/lib/types';
import { AtlasOverview } from '@/pages/AtlasOverview';
import { ElementPage } from '@/pages/ElementPage';
import { Landing, NO_ATLAS_HINT } from '@/pages/Landing';
import { ViewPage } from '@/pages/ViewPage';
import { AppContext, useApp as useAppCtx, type AppCtx } from '@/state/appContext';
import { store as defaultStore, useStore, viewKey, type AtlasStore } from '@/state/atlasStore';

const nav: Nav = { route: () => parseRoute(location.search), go: navigate };

export function App({ store = defaultStore }: { store?: AtlasStore }) {
  const state = useStore(store);
  // A route arriving from outside (cc's navigate, Back) re-checks what it shows.
  const onArrive = useCallback(() => {
    const r = parseRoute(location.search);
    const t = targetOf(r);
    if (t) void store.recheck(t, r.view);
  }, [store]);
  const route = useRoute(onArrive);
  const target = targetOf(route);
  const tk = target ? targetKey(target) : null;
  const [tab, setTab] = useState<TabName>('views');
  const [drawer, setDrawer] = useState(false);
  const [rechecking, setRechecking] = useState(false);

  useEffect(() => { if (!route.snapshot) void store.loadAtlases(); }, [store]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (target) store.select(target, { check: !route.snapshot }); }, [tk]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (target && route.view) store.ensureView(target, route.view); }, [tk, route.view]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => installHost({
    current: () => {
      const r = parseRoute(location.search);
      const t = targetOf(r);
      const reply = t && r.view ? store.getState().views[viewKey(t, r.view)]?.data : undefined;
      return reply && r.view ? { viewId: r.view, ctx: viewContext(reply) } : null;
    },
    nav,
    subscribe: store.onUpdate,
  }), [store]);
  // Crumb titles of the trail's other atlases come from their reads.
  const trailAtlases = [...new Set((route.trail ?? []).map((s) => s.atlas))].filter((k) => k !== tk).join('\n');
  useEffect(() => {
    for (const k of trailAtlases.split('\n')) {
      const t = k && parseTargetKey(k);
      if (t) store.probe(t);
    }
  }, [trailAtlases, store]);
  // A worktree target opens its project's row.
  useEffect(() => {
    if (target?.scope === 'project' && target.worktree && !state.expanded[target.project] && state.atlases.data) store.setExpanded(target.project, true);
  }, [tk, state.atlases.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const read = tk ? state.reads[tk] : undefined;
  const check = tk ? state.checks[tk]?.data : undefined;
  const viewSummary = route.view ? read?.data?.views.find((v) => v.id === route.view) : undefined;

  const recheck = async () => {
    if (!target) return;
    setRechecking(true);
    try { await store.recheck(target, route.view); } finally { setRechecking(false); }
  };

  const crumbs: Crumb[] = crumbsFor(route, {
    atlas: atlasName,
    view: (t, v) => state.views[viewKey(t, v)]?.data?.view?.title ?? state.reads[targetKey(t)]?.data?.views.find((x) => x.id === v)?.title ?? v,
    element: (ref) => read?.data?.elements.find((e) => e.id === ref)?.name ?? ref,
  }).map((c) => ({ label: c.label, lead: c.lead, onClick: c.to && (() => nav.go(c.to!)) }));
  const tier = viewSummary ? tierKey(viewSummary) : null;

  const search = buildSearch(route);
  const ctx: AppCtx = useMemo(() => ({ route, target, nav, state, store }), [search, state, store]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectTarget = (t: Target) => {
    nav.go(routeOf(t));
    setDrawer(false);
  };

  const sidebar = () => (
    <div className="flex h-full min-h-0 flex-col">
      <div className="max-h-[42%] shrink-0 overflow-y-auto px-2 pt-3 pb-2">
        <h2 className="px-2 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Atlases</h2>
        {state.atlases.data ? (
          <AtlasTree atlases={state.atlases.data} reads={state.reads} expanded={state.expanded} selected={tk} onSelect={selectTarget} onExpand={(p, o) => store.setExpanded(p, o)} />
        ) : state.atlases.status === 'error' ? (
          <p className="px-2 text-sm text-muted-foreground">Unavailable.</p>
        ) : (
          <div className="space-y-2 px-2 pt-1">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-5" />)}</div>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col border-t border-sidebar-border">
        {target && read?.data && read.data.atlas.mode !== 'absent' ? (
          <AtlasTabs target={target} read={read.data} check={check} tab={tab} onTab={setTab} />
        ) : (
          <p className="px-4 py-4 text-sm text-muted-foreground">{target ? '' : 'Pick an atlas to see its views, elements, problems and drift.'}</p>
        )}
      </div>
    </div>
  );

  // Render mode (render_view's headless page): the view alone, without the header and the sidebar.
  if (route.render) {
    return (
      <AppContext.Provider value={ctx}>
        <TooltipProvider>
          <div className="relative h-dvh overflow-hidden"><Main target={target} /></div>
        </TooltipProvider>
      </AppContext.Provider>
    );
  }

  return (
    <AppContext.Provider value={ctx}>
      <TooltipProvider>
        <AppShell
          drawerOpen={drawer}
          onDrawerOpenChange={setDrawer}
          header={
            <Header
              crumbs={crumbs}
              stale={staleCount(check)}
              onStale={() => { setTab('drift'); if (!matchMedia('(min-width: 48rem)').matches) setDrawer(true); }}
              canRecheck={!!target && !!read?.data}
              rechecking={rechecking || (!!tk && state.checks[tk]?.status === 'loading')}
              onRecheck={recheck}
              onReload={() => void store.reload()}
              onMenu={() => setDrawer(true)}
              tier={tier === 'map' || tier === 'flow' ? tier : null}
            />
          }
          sidebar={sidebar}
        >
          <Main target={target} />
        </AppShell>
      </TooltipProvider>
    </AppContext.Provider>
  );
}

function Unreachable({ name, reason, onRetry }: { name: string; reason: string; onRetry?: () => void }) {
  return (
    <EmptyState icon={CloudOff} title={`${name}'s machine can't be reached`} action={onRetry && <Button variant="outline" onClick={onRetry}>Try again</Button>}>
      <p>Its atlas lives on that machine, so it shows again once the machine answers.</p>
      <p className="mt-2 font-mono text-xs opacity-80">{reason}</p>
    </EmptyState>
  );
}

function Loading({ children }: { children: ReactNode }) {
  return <div className="flex h-full items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />{children}</div>;
}

function Main({ target }: { target: Target | null }) {
  const { state, store, route } = useAppCtx();
  // The landing page is the list; an atlas's read and view do not need it, so a deep link renders without waiting for it.
  if (!target) {
    if (state.atlases.status === 'error' && !state.atlases.data) {
      return <EmptyState icon={PlugZap} tone="destructive" title="Can't reach code-conductor" action={<Button variant="outline" onClick={() => void store.loadAtlases()}>Retry</Button>}>{state.atlases.error?.message}</EmptyState>;
    }
    if (!state.atlases.data) return <Loading>Loading atlases…</Loading>;
    return <Landing atlases={state.atlases.data} />;
  }
  const tk = targetKey(target);
  if (target.scope === 'project') {
    const row = state.atlases.data?.projects.find((p) => p.name === target.project);
    if (row?.unreachable) return <Unreachable name={target.project} reason={row.unreachable} />;
  }
  const read = state.reads[tk];
  if (!read?.data) {
    if (read?.status === 'error') {
      const e = read.error!;
      if (e.code === 'SYSTEM_UNREACHABLE' || e.code === 'TIMEOUT') return <Unreachable name={atlasName(target)} reason={e.message} onRetry={() => void store.recheck(target, route.view)} />;
      return <EmptyState icon={OctagonAlert} tone="destructive" title="This atlas could not be read" action={<Button variant="outline" onClick={() => void store.recheck(target, route.view)}>Retry</Button>}>{e.message}</EmptyState>;
    }
    return <Loading>Reading the atlas…</Loading>;
  }
  if (read.data.atlas.mode === 'absent') {
    return <EmptyState icon={FolderGit2} title={`No atlas in ${atlasName(target)} yet`}>{NO_ATLAS_HINT}</EmptyState>;
  }
  const check = state.checks[tk]?.data;
  if (route.view) return <ViewPage target={target} read={read.data} viewId={route.view} />;
  if (route.el) return <ElementPage target={target} read={read.data} check={check} refId={route.el} />;
  return <AtlasOverview target={target} read={read.data} check={check} />;
}

