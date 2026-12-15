import { ChevronRight, LayoutGrid, Map as MapIcon, MenuIcon, MoreHorizontal, RefreshCw, RotateCcw, Shapes, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { collapseCrumbs } from '@/lib/trail';
import { cn } from '@/lib/utils';
import { LegendContent, type LegendTier } from './Legend';

/** `lead` crumbs (the atlas, its project) stay when a long trail collapses. */
export interface Crumb { label: string; onClick?: () => void; lead?: true }

interface Props {
  crumbs: Crumb[];
  stale: number;
  onStale: () => void;
  canRecheck: boolean;
  rechecking: boolean;
  onRecheck: () => void;
  onReload: () => void;
  onMenu: () => void;
  tier: LegendTier;
  /** Transition mode: the legend explains its marks. */
  transition?: boolean;
  /** Back to the landing (every atlas); the control shows only when given. */
  onHome?: () => void;
}

export function Header({ crumbs, stale, onStale, canRecheck, rechecking, onRecheck, onReload, onMenu, tier, transition = false, onHome }: Props) {
  const { lead, hidden, tail } = collapseCrumbs(crumbs);
  const items: (Crumb | { hidden: Crumb[] })[] = [...lead, ...(hidden.length ? [{ hidden }] : []), ...tail];
  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b bg-background px-2 sm:gap-2 sm:px-3">
      <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Open navigation" onClick={onMenu}><MenuIcon /></Button>
      <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary"><MapIcon className="size-3.5" strokeWidth={2.25} /></span>
      {/* Below sm the title is for assistive tech only: the tile carries the brand and the controls keep their room. */}
      <h1 className="sr-only text-sm font-semibold whitespace-nowrap sm:not-sr-only sm:shrink-0">Code Atlas</h1>
      {/* Outside the breadcrumb, which is hidden below sm: a docked viewer keeps its way back (icon only). */}
      {onHome && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="sm" className="shrink-0 px-2 has-[>svg]:px-2 lg:has-[>svg]:px-2.5" onClick={onHome} aria-label="All projects">
              <LayoutGrid />
              <span className="hidden sm:inline">All projects</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>All projects</TooltipContent>
        </Tooltip>
      )}
      {crumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="ml-1 hidden min-w-0 flex-1 sm:block">
          <ol className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
            {items.map((it, i) => {
              const last = i === items.length - 1;
              return (
                <li key={i} className={cn('flex min-w-0 items-center gap-1', last ? 'shrink' : 'shrink-[2]')}>
                  <ChevronRight aria-hidden className="size-3.5 shrink-0 opacity-60" />
                  {'hidden' in it ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" className="size-6 text-muted-foreground" aria-label={`Show ${it.hidden.length} hidden levels`}><MoreHorizontal /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        {it.hidden.map((h, j) => <DropdownMenuItem key={j} title={h.label} onSelect={h.onClick}><span className="max-w-64 truncate">{h.label}</span></DropdownMenuItem>)}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : it.onClick && !last ? (
                    <button type="button" title={it.label} onClick={it.onClick} className="max-w-64 truncate rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{it.label}</button>
                  ) : (
                    <span title={it.label} className={cn('max-w-64 truncate', last && 'text-foreground')} aria-current={last ? 'page' : undefined}>{it.label}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      )}
      <span className="min-w-0 flex-1 sm:hidden" />
      {crumbs.length === 0 && <span className="hidden min-w-0 flex-1 sm:block" />}
      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        {stale > 0 && (
          <button type="button" onClick={onStale} aria-label={`${stale} stale view${stale === 1 ? '' : 's'}: show drift`} className="mr-0.5 inline-flex h-7 items-center gap-1 rounded-full border border-warning/50 bg-warning/12 px-2 text-xs font-medium text-foreground hover:bg-warning/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:mr-1 sm:gap-1.5 sm:px-2.5">
            <TriangleAlert className="size-3.5 text-warning" />
            {stale}<span className="hidden sm:inline">stale</span>
          </button>
        )}
        {canRecheck && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" className="px-2 has-[>svg]:px-2 lg:has-[>svg]:px-2.5" onClick={onRecheck} disabled={rechecking} aria-label="Re-check against the code">
                <RefreshCw className={cn(rechecking && 'animate-spin')} />
                <span className="hidden lg:inline">Re-check</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Re-check against the code</TooltipContent>
          </Tooltip>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="px-2 has-[>svg]:px-2 lg:has-[>svg]:px-2.5" aria-label="Legend"><Shapes /><span className="hidden lg:inline">Legend</span></Button>
          </PopoverTrigger>
          {/* Bounded by the viewport: narrower than the screen, no taller than the room below the trigger, scrolling inside. */}
          <PopoverContent align="end" collisionPadding={8} className="max-h-(--radix-popover-content-available-height) w-[22rem] max-w-[calc(100vw-1rem)] overflow-y-auto"><LegendContent tier={tier} transition={transition} /></PopoverContent>
        </Popover>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="More"><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onReload}><RotateCcw />Reload atlases</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
