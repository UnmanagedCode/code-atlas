import type { CSSProperties } from 'react';
import { STATUS_INFO } from '@/theme/status';
import type { ViewStatusName } from '@/lib/types';
import { cn } from '@/lib/utils';

/** A status pill in the shared `.atlas-badge` look (the toolkit's badge is the same element). */
export function StatusBadge({ status, className, title }: { status: ViewStatusName; className?: string; title?: string }) {
  return (
    <span className={cn('atlas-badge', className)} data-status={status} title={title ?? STATUS_INFO[status]?.meaning}>
      {STATUS_INFO[status]?.label ?? status}
    </span>
  );
}

/** An 8px status dot; a pulsing placeholder while the status is not known yet. */
export function StatusDot({ status, className }: { status: ViewStatusName | null | undefined; className?: string }) {
  if (!status) return <span aria-hidden className={cn('inline-block size-2 shrink-0 animate-pulse rounded-full bg-muted-foreground/30', className)} />;
  return <span className={cn('atlas-dot', className)} data-status={status} role="img" aria-label={STATUS_INFO[status]?.label ?? status} title={STATUS_INFO[status]?.meaning} />;
}

const GLYPH: Record<string, string> = { actor: 'user', ui: 'app-window', service: 'server', module: 'package', store: 'database', queue: 'list-end', external: 'globe' };

/** A kind's glyph in its kind colour (the same masks the diagrams use). */
export function KindGlyph({ kind, className, style }: { kind: string | null | undefined; className?: string; style?: CSSProperties }) {
  const k = kind && GLYPH[kind] ? kind : null;
  return (
    <span
      aria-hidden
      className={cn('inline-block size-3.5 shrink-0', className)}
      style={{
        background: k ? `var(--atlas-kind-${k})` : 'var(--muted-foreground)',
        mask: `var(--atlas-glyph-${k ? GLYPH[k] : 'circle-dashed'}) center / contain no-repeat`,
        ...style,
      }}
    />
  );
}

/** The kind glyph on its tinted tile, as on a node. */
export function KindTile({ kind, size = 32, className }: { kind: string | null | undefined; size?: number; className?: string }) {
  const k = kind && GLYPH[kind] ? kind : null;
  const colour = k ? `var(--atlas-kind-${k})` : 'var(--muted-foreground)';
  return (
    <span
      aria-hidden
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size, borderRadius: kind === 'actor' ? '50%' : 8, background: `color-mix(in oklab, ${colour} 18%, var(--card))` }}
    >
      <KindGlyph kind={kind} style={{ width: size / 2, height: size / 2 }} />
    </span>
  );
}
