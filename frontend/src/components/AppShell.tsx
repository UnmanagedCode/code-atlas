import type { ReactNode } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';

/** Header across the top; the sidebar beside the page from `md` up, in a drawer below it. */
export function AppShell({ header, sidebar, drawerOpen, onDrawerOpenChange, children }: { header: ReactNode; sidebar: (where: 'pane' | 'drawer') => ReactNode; drawerOpen: boolean; onDrawerOpenChange: (o: boolean) => void; children: ReactNode }) {
  return (
    <div className="flex h-dvh flex-col">
      {header}
      <Sheet open={drawerOpen} onOpenChange={onDrawerOpenChange}>
        <SheetContent side="left" aria-describedby={undefined} className="gap-0 bg-sidebar p-0 text-sidebar-foreground">
          <SheetTitle className="sr-only">Atlases</SheetTitle>
          {drawerOpen && sidebar('drawer')}
        </SheetContent>
      </Sheet>
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-72 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex">{sidebar('pane')}</aside>
        <main id="main" className="relative min-w-0 flex-1 overflow-hidden">{children}</main>
      </div>
    </div>
  );
}
