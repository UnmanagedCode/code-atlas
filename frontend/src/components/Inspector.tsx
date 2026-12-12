// One element: what it is, where its code is (each anchor a cc file link), where it drills, where it is shown.
import { ExternalLink, Layers, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Drill } from '@/lib/context';
import type { AnchorStatus, ElementDoc, Status } from '@/lib/types';
import { cn } from '@/lib/utils';
import { kindLabel } from '@/theme/kinds';
import { ApproximateMark } from './ApproximateMark';
import { KindTile, StatusBadge } from './StatusBadge';
import { formatAnchor } from '@shared/model/anchorString.js';

export interface InspectorData {
  ref: string;
  doc: ElementDoc | undefined;
  status: Status | null;
  /** Each of the element's anchors with its live status when a check reached it. */
  anchors: { ref: string; status: AnchorStatus | null }[];
  drill: Drill | null;
  drillTitle: string | null;
  shownIn: { id: string; title: string }[];
}

/** The element's anchors, matched with the statuses a view or check reported (by owner and ref). */
export function anchorRows(ref: string, doc: ElementDoc | undefined, statuses: AnchorStatus[]): InspectorData['anchors'] {
  const project = ref.includes(':') ? ref.slice(0, ref.indexOf(':')) : undefined;
  return (doc?.anchors ?? []).map((a) => {
    const s = formatAnchor({ project: a.project ?? project, path: a.path, symbol: a.symbol });
    return { ref: s, status: statuses.find((x) => x.owner.element === ref && x.ref === s) ?? null };
  });
}

const lines = (a: AnchorStatus) => (a.line ? (a.endLine && a.endLine > a.line ? `L${a.line}–${a.endLine}` : `L${a.line}`) : null);

const heading = 'mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase';

export function InspectorBody({ data, onDrill, onView }: { data: InspectorData; onDrill: () => void; onView: (id: string) => void }) {
  const { doc } = data;
  return (
    <div className="space-y-5">
      {doc?.description ? <p className="text-sm leading-relaxed whitespace-pre-line text-foreground/90">{doc.description}</p> : doc && <p className="text-sm text-muted-foreground italic">No description.</p>}
      {!doc && <p className="text-sm text-muted-foreground">This view shows <code className="font-mono text-xs">{data.ref}</code>, but no such element exists{data.ref.includes(':') ? ' in its project, or its project could not be read' : ' in this atlas'}.</p>}
      {doc?.tags?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {doc.tags.map((t) => <span key={t} className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{t}</span>)}
        </div>
      ) : null}
      {data.drill && (
        <Button size="sm" className="w-full" onClick={onDrill}>
          <Layers />
          <span className="truncate">Open {data.drillTitle ?? data.drill.view}</span>
        </Button>
      )}
      {doc && (
        <section>
          <h3 className={heading}>Code</h3>
          {data.anchors.length === 0 && <p className="text-sm text-muted-foreground">Not anchored to code.</p>}
          <ul className="space-y-1.5">
            {data.anchors.map(({ ref, status }, i) => (
              <li key={i} className={cn('rounded-lg border bg-background/60 px-2.5 py-2', i === 0 && data.anchors.length > 1 && 'border-primary/30')}>
                <div className="flex items-start gap-2">
                  <code className="min-w-0 flex-1 font-mono text-xs leading-5 break-all">{ref}</code>
                  {status?.approximate && <ApproximateMark className="mt-0.5" />}
                  {status && <StatusBadge status={status.status} className="mt-0.5" />}
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  {status && lines(status) && <span className="font-mono tabular-nums">{lines(status)}</span>}
                  {i === 0 && data.anchors.length > 1 && <span>primary</span>}
                  <span className="flex-1" />
                  {status?.editorLink ? (
                    <a href={status.editorLink} className="inline-flex items-center gap-1 font-medium text-atlas-link hover:underline">
                      Open in editor<ExternalLink className="size-3" />
                    </a>
                  ) : status?.reason ? (
                    <span className="text-right">{status.reason}</span>
                  ) : !status ? (
                    <span>not checked</span>
                  ) : null}
                </div>
                {status?.status === 'changed' && status.editorLink && status.reason && <p className="mt-1 text-xs text-foreground/80">{status.reason}</p>}
                {status?.change?.diff ? (
                  <details className="mt-1.5 text-xs">
                    <summary className="cursor-pointer text-atlas-link hover:underline">Show diff</summary>
                    <pre className="mt-1 max-h-60 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-[11px] leading-4 whitespace-pre">{status.change.diff}{status.change.truncated ? '\n…' : ''}</pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.shownIn.length > 0 && (
        <section>
          <h3 className={heading}>Shown in</h3>
          <ul className="flex flex-wrap gap-1.5">
            {data.shownIn.map((v) => (
              <li key={v.id}>
                <button type="button" onClick={() => onView(v.id)} className="rounded-md border bg-background px-2 py-1 text-xs hover:border-primary/50 hover:text-atlas-link focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{v.title}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function InspectorHeader({ data, onClose }: { data: InspectorData; onClose?: () => void }) {
  const { doc } = data;
  return (
    <div className="flex items-start gap-3">
      <KindTile kind={doc?.kind} size={36} />
      <div className="min-w-0 flex-1">
        <h2 className={cn('text-[15px] leading-tight font-semibold break-words', !doc && 'font-mono text-sm')}>{doc?.name ?? data.ref}</h2>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {doc ? kindLabel(doc.kind) : 'Missing element'}
          {doc?.technology ? ` · ${doc.technology}` : ''}
        </p>
        {data.status && <StatusBadge status={data.status} className="mt-1.5" />}
      </div>
      {onClose && (
        <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-1" aria-label="Close inspector" onClick={onClose}>
          <X />
        </Button>
      )}
    </div>
  );
}

/** The side panel over the stage. */
export function Inspector({ data, onClose, onDrill, onView }: { data: InspectorData; onClose: () => void; onDrill: () => void; onView: (id: string) => void }) {
  return (
    <aside aria-label={`Element ${data.doc?.name ?? data.ref}`} className="atlas-inspector absolute inset-y-0 right-0 z-20 flex w-80 max-w-full flex-col border-l bg-card shadow-xl animate-in fade-in-0 slide-in-from-right-4 duration-200">
      <div className="border-b px-4 py-3.5"><InspectorHeader data={data} onClose={onClose} /></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4"><InspectorBody data={data} onDrill={onDrill} onView={onView} /></div>
    </aside>
  );
}
