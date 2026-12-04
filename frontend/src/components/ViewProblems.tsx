// The schema problems of the view on screen, above its picture: a view that breaks the schema still renders what it
// can, and says why it may look incomplete.
import { OctagonAlert, TriangleAlert } from 'lucide-react';
import type { Problem } from '@/lib/types';

const SHOWN = 3;

export function ViewProblems({ problems }: { problems: Problem[] }) {
  if (!problems.length) return null;
  const errors = problems.filter((p) => p.severity === 'error').length;
  const Icon = errors ? OctagonAlert : TriangleAlert;
  return (
    <section aria-label="View problems" className={`shrink-0 border-b px-5 py-2 text-xs ${errors ? 'bg-destructive/8' : 'bg-warning/10'}`}>
      <ul className="space-y-0.5">
        {problems.slice(0, SHOWN).map((p, i) => (
          <li key={i} className="flex min-w-0 items-center gap-2">
            <Icon className={`size-3.5 shrink-0 ${p.severity === 'error' ? 'text-destructive' : 'text-warning'}`} aria-label={p.severity} />
            <code className="shrink-0 rounded bg-background/70 px-1 font-mono text-[11px]">{p.code}</code>
            <span className="min-w-0 truncate">{p.message}</span>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{p.file}{p.path !== '$' ? ` · ${p.path}` : ''}</span>
          </li>
        ))}
      </ul>
      {problems.length > SHOWN && <p className="mt-0.5 pl-5.5 text-muted-foreground">and {problems.length - SHOWN} more in the Problems tab</p>}
    </section>
  );
}
