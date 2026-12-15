// The atlas list: the cross atlas, then the projects the list names (each has an atlas in its main checkout or a
// worktree), main checkout first with its listed worktrees nested. Membership is the list's alone; probes fill the counts.
import { ChevronRight, CloudOff, FolderGit2, GitBranch, Globe, Loader2, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { targetKey } from '@/lib/route';
import type { AtlasReply, AtlasesReply, Target } from '@/lib/types';
import { cn } from '@/lib/utils';
import type { Load } from '@/state/atlasStore';

interface Props {
  atlases: AtlasesReply;
  reads: Record<string, Load<AtlasReply>>;
  expanded: Record<string, boolean>;
  selected: string | null;
  onSelect: (t: Target) => void;
  onExpand: (project: string, open: boolean) => void;
}

function Row({ depth = 0, icon, label, right, selected, disabled, dim, onClick, expander, title }: {
  depth?: number; icon: ReactNode; label: string; right?: ReactNode; selected?: boolean; disabled?: boolean; dim?: boolean;
  onClick?: () => void; expander?: ReactNode; title?: string;
}) {
  return (
    <div className={cn('group relative flex h-7 items-center rounded-md pr-2 text-sm', selected ? 'bg-sidebar-accent font-medium text-foreground' : 'hover:bg-sidebar-accent/60', dim && !selected && 'text-muted-foreground')} style={{ paddingLeft: 4 + depth * 16 }}>
      {selected && <span aria-hidden className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-primary" />}
      <span className="flex size-5 shrink-0 items-center justify-center">{expander}</span>
      <button type="button" disabled={disabled} onClick={onClick} title={title} aria-current={selected ? 'true' : undefined} className="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50">
        <span className="shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {right && <span className="ml-1 flex shrink-0 items-center text-xs text-muted-foreground tabular-nums">{right}</span>}
      </button>
    </div>
  );
}

function ProbeRight({ load }: { load: Load<AtlasReply> | undefined }) {
  if (!load || load.status === 'loading' && !load.data) return <Loader2 className="size-3.5 animate-spin opacity-60" aria-label="loading" />;
  if (load.status === 'error' && !load.data) {
    const down = load.error?.code === 'SYSTEM_UNREACHABLE' || load.error?.code === 'TIMEOUT';
    return down ? <CloudOff className="size-3.5" aria-label="unreachable" /> : <TriangleAlert className="size-3.5 text-warning" aria-label="error" />;
  }
  const r = load.data!;
  if (r.atlas.mode === 'absent') return null;
  return (
    <>
      {r.atlas.mode === 'out-of-tree' && <span className="mr-1.5 rounded border px-1 text-[10px] leading-4">out-of-tree</span>}
      {r.views.length}
    </>
  );
}

export function AtlasTree({ atlases, reads, expanded, selected, onSelect, onExpand }: Props) {
  const project = (p: (typeof atlases.projects)[number]) => {
    const t: Target = { scope: 'project', project: p.name, worktree: null };
    const k = targetKey(t);
    const open = !!expanded[p.name];
    return (
      <li key={p.name} role="treeitem" aria-selected={selected === k} aria-expanded={p.worktrees.length ? open : undefined}>
        <Row
          icon={<FolderGit2 />}
          label={p.name}
          title={p.atlas ? undefined : `${p.name}: only its worktrees have an atlas`}
          dim={!p.atlas}
          selected={selected === k}
          onClick={() => onSelect(t)}
          right={p.atlas ? <ProbeRight load={reads[k]} /> : null}
          expander={p.worktrees.length ? (
            <button type="button" aria-label={`${open ? 'Collapse' : 'Expand'} ${p.name} worktrees`} aria-expanded={open} onClick={() => onExpand(p.name, !open)} className="flex size-5 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
            </button>
          ) : null}
        />
        {open && p.worktrees.length > 0 && (
          <ul role="group">
            {p.worktrees.map((w) => {
              const wt: Target = { scope: 'project', project: p.name, worktree: w };
              const wk = targetKey(wt);
              return (
                <li key={w} role="treeitem" aria-selected={selected === wk}>
                  <Row depth={1} icon={<GitBranch />} label={w} selected={selected === wk} onClick={() => onSelect(wt)} right={<ProbeRight load={reads[wk]} />} />
                </li>
              );
            })}
          </ul>
        )}
      </li>
    );
  };

  const crossRow = (
    <Row icon={<Globe />} label="Cross-project" selected={selected === 'cross'} disabled={!atlases.cross.available} onClick={() => onSelect({ scope: 'cross' })} right={atlases.cross.atlas ? <ProbeRight load={reads.cross} /> : null} />
  );

  return (
    <ul role="tree" aria-label="Atlases" className="space-y-px">
      <li role="treeitem" aria-selected={selected === 'cross'}>
        {atlases.cross.available ? crossRow : (
          <Tooltip>
            <TooltipTrigger asChild><div>{crossRow}</div></TooltipTrigger>
            <TooltipContent side="right">Not configured (no plugin data dir)</TooltipContent>
          </Tooltip>
        )}
      </li>
      {atlases.projects.map(project)}
    </ul>
  );
}
