import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** A centred icon tile, heading, body and optional action. */
export function EmptyState({ icon: Icon, title, children, action, className, tone = 'muted' }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode; className?: string; tone?: 'muted' | 'destructive' }) {
  return (
    <div className={cn('flex min-h-full flex-col items-center justify-center px-6 py-16 pb-[12vh] text-center', className)}>
      <div className={cn('mb-4 flex size-12 items-center justify-center rounded-xl', tone === 'destructive' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground')}>
        <Icon className="size-6" strokeWidth={1.75} />
      </div>
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      {children && <div className="mt-1.5 max-w-md text-sm leading-relaxed text-muted-foreground">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
