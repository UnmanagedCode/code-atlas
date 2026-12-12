import { FileQuestion } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { InspectorBody, InspectorHeader, anchorRows } from '@/components/Inspector';
import { elementStatusIn, viewsShowing } from '@/lib/derive';
import { atlasRoute } from '@/lib/route';
import type { AtlasReply, CheckReply, Target } from '@/lib/types';
import { useApp } from '@/state/appContext';

/** One element of the atlas, outside any view (`?…&el=` without `view`). */
export function ElementPage({ target, read, check, refId }: { target: Target; read: AtlasReply; check: CheckReply | undefined; refId: string }) {
  const { route, nav } = useApp();
  const doc = read.elements.find((e) => e.id === refId);
  if (!doc) return <EmptyState icon={FileQuestion} title={`No element “${refId}”`}>This atlas has no element with that id.</EmptyState>;
  const statuses = (check?.views ?? []).flatMap((v) => v.anchors);
  const titleOf = (id: string) => read.views.find((v) => v.id === id)?.title ?? id;
  const data = {
    ref: refId, doc, status: elementStatusIn(check, refId),
    anchors: anchorRows(refId, doc, statuses),
    drill: doc.drill ? { project: null, view: doc.drill } : null,
    drillTitle: doc.drill ? titleOf(doc.drill) : null,
    shownIn: viewsShowing(check, refId).map((id) => ({ id, title: titleOf(id) })),
  };
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl px-6 py-8">
        <div className="rounded-xl border bg-card shadow-xs">
          <div className="border-b px-5 py-4"><InspectorHeader data={data} /></div>
          <div className="px-5 py-5">
            <InspectorBody data={data} onDrill={() => doc.drill && nav.go({ ...atlasRoute(route), view: doc.drill })} onView={(id) => nav.go({ ...atlasRoute(route), view: id, el: refId })} />
          </div>
        </div>
      </div>
    </div>
  );
}
