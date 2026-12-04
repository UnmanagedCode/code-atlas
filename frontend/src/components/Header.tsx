import { ChevronRight, Map as MapIcon, MenuIcon, MoreHorizontal, RefreshCw, RotateCcw, Shapes, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { LegendContent } from './Legend';

export interface Crumb { label: string; onClick?: () => void }

interface Props {
  crumbs: Crumb[];
  stale: number;
  onStale: () => void;
  canRecheck: boolean;
  rechecking: boolean;
  onRecheck: () => void;
  onReload: () => void;
  onMenu: () => void;
  tier: 'map' | 'flow' | null;
}

export function Header({ crumbs, stale, onStale, canRecheck, rechecking, onRecheck, onReload, onMenu, tier }: Props) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-background px-3">
      <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Open navigation" onClick={onMenu}><MenuIcon /></Button>
      <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary"><MapIcon className="size-3.5" strokeWidth={2.25} /></span>
      <h1 className="shrink-0 text-sm font-semibold">Code Atlas</h1>
      {crumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="ml-1 hidden min-w-0 flex-1 sm:block">
          <ol className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
            {crumbs.map((c, i) => (
              <li key={i} className={cn('flex min-w-0 items-center gap-1', i === crumbs.length - 1 ? 'shrink' : 'shrink-[2]')}>
                <ChevronRight aria-hidden className="size-3.5 shrink-0 opacity-60" />
                {c.onClick && i < crumbs.length - 1 ? (
                  <button type="button" onClick={c.onClick} className="truncate rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{c.label}</button>
                ) : (
                  <span className={cn('truncate', i === crumbs.length - 1 && 'text-foreground')} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.label}</span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      <span className="flex-1 sm:hidden" />
      {crumbs.length === 0 && <span className="hidden flex-1 sm:block" />}
      <div className="flex shrink-0 items-center gap-1">
        {stale > 0 && (
          <button type="button" onClick={onStale} className="mr-1 inline-flex h-7 items-center gap-1.5 rounded-full border border-warning/50 bg-warning/12 px-2.5 text-xs font-medium text-foreground hover:bg-warning/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <TriangleAlert className="size-3.5 text-warning" />
            {stale} stale
          </button>
        )}
        {canRecheck && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" onClick={onRecheck} disabled={rechecking} aria-label="Re-check against the code">
                <RefreshCw className={cn(rechecking && 'animate-spin')} />
                <span className="hidden lg:inline">Re-check</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Re-check against the code</TooltipContent>
          </Tooltip>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" aria-label="Legend"><Shapes /><span className="hidden lg:inline">Legend</span></Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[22rem]"><LegendContent tier={tier} /></PopoverContent>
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
