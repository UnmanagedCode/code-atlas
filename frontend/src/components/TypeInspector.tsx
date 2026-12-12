// One type of a class view: what it is, where its code is, its members and relations with their live status.
import { ExternalLink, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { AnchorStatus, ClassDoc, ClassType } from '@/lib/types';
import { cn, str } from '@/lib/utils';
import { itemStatuses } from '@/renderers/class/itemStatuses';
import { RELATION_INFO } from '@/renderers/class/relations';
import { rowText } from '@/renderers/class/toClassElkGraph';
import { ApproximateMark } from './ApproximateMark';
import { StatusBadge } from './StatusBadge';

/** `items` and `anchors`: the view's `status.items` and `status.anchors`; a type's status is the worst of its anchor and its item. */
export interface TypeInspectorData { type: ClassType; doc: ClassDoc; items: AnchorStatus[]; anchors: AnchorStatus[] }

const heading = 'mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase';

/** Where the item's code is (lines, an editor link) and, whatever its link, why its status is what it is. */
function Code({ a }: { a: AnchorStatus }) {
  if (!a.line && !a.editorLink && !a.reason) return null;
  return (
    <div className="mt-1 space-y-1 text-xs text-muted-foreground">
      {(a.line || a.editorLink) && (
        <div className="flex items-center gap-2">
          {a.line ? <span className="font-mono tabular-nums">{a.endLine && a.endLine > a.line ? `L${a.line}–${a.endLine}` : `L${a.line}`}</span> : null}
          <span className="flex-1" />
          {a.editorLink ? <a href={a.editorLink} className="inline-flex items-center gap-1 font-medium text-atlas-link hover:underline">Open in editor<ExternalLink className="size-3" /></a> : null}
        </div>
      )}
      {a.reason && <p className="text-foreground/80 break-words" data-reason>{a.reason}</p>}
    </div>
  );
}

export function TypeInspector({ data, onClose }: { data: TypeInspectorData; onClose: () => void }) {
  const { type, doc, items, anchors } = data;
  const st = itemStatuses(items, anchors);
  const own = st.types.get(type.id);
  const members = (type.members ?? []).map((m, i) => ({ m, a: st.members.get(`${type.id}#${i}`) }));
  const relations = (doc.relations ?? []).map((r, i) => ({ r, a: st.relations.get(i) })).filter(({ r }) => r.from === type.id || r.to === type.id);
  const name = (id: string) => doc.types.find((t) => t.id === id)?.name ?? id;
  // The type's code row: the anchor the view gives it, with the status the check reports.
  const ownAnchor = type.anchor ? { path: type.anchor.path, symbol: type.anchor.symbol } : null;
  return (
    <aside aria-label={`Type ${str(type.name)}`} className="atlas-inspector absolute inset-y-0 right-0 z-20 flex w-80 max-w-full flex-col border-l bg-card shadow-xl animate-in fade-in-0 slide-in-from-right-4 duration-200">
      <div className="border-b px-4 py-3.5">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] leading-tight font-semibold break-words">{str(type.name)}</h2>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{str(type.kind)} · {members.length} {members.length === 1 ? 'member' : 'members'}</p>
            {own && <div className="mt-1.5 flex items-center gap-1.5">{own.approximate && <ApproximateMark />}<StatusBadge status={own.status} /></div>}
          </div>
          <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-1" aria-label="Close inspector" onClick={onClose}><X /></Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {type.description ? <p className="text-sm leading-relaxed whitespace-pre-line text-foreground/90">{type.description}</p> : <p className="text-sm text-muted-foreground italic">No description.</p>}
        <section>
          <h3 className={heading}>Code</h3>
          {own ? <div className="rounded-lg border bg-background/60 px-2.5 py-2" data-type-code><code className="font-mono text-xs break-all">{own.ref}</code><Code a={own} /></div>
            : ownAnchor ? <p className="text-sm text-muted-foreground">Not checked yet.</p> : <p className="text-sm text-muted-foreground">Not anchored to code.</p>}
        </section>
        {members.length > 0 && (
          <section>
            <h3 className={heading}>Members</h3>
            <ul className="space-y-1">
              {members.map(({ m, a }, i) => (
                <li key={i} className="rounded-md border bg-background/60 px-2 py-1.5" data-member-status={a?.status}>
                  <div className="flex items-start gap-2"><code className="min-w-0 flex-1 font-mono text-[11px] leading-4 break-words">{rowText(m)}</code>{a?.approximate && <ApproximateMark />}{a && a.status !== 'unverified' && <StatusBadge status={a.status} />}</div>
                  {a && <Code a={a} />}
                </li>
              ))}
            </ul>
          </section>
        )}
        {relations.length > 0 && (
          <section>
            <h3 className={heading}>Relations</h3>
            <ul className="space-y-1">
              {relations.map(({ r, a }, i) => (
                <li key={i} className={cn('rounded-md border bg-background/60 px-2 py-1.5 text-xs')} title={RELATION_INFO[r.kind].meaning} data-relation-status={a?.status}>
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{r.from === type.id ? <><strong>{r.kind}</strong> {name(r.to)}</> : <>{name(r.from)} <strong>{r.kind}</strong> this</>}</span>
                    {a?.approximate && <ApproximateMark />}
                    {a && a.status !== 'unverified' && <StatusBadge status={a.status} />}
                  </div>
                  {a && (a.reason || a.editorLink) && <Code a={a} />}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </aside>
  );
}
