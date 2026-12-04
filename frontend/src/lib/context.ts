// What a view's picture needs to know about each element and anchor: the canvas host's `context` (docs/canvas.md →
// Host API), used by every renderer too. The single place an element's primary anchor and drill target are computed.
import type { AnchorStatus, Status, ViewReply } from './types';

export interface Drill { project: string | null; view: string }
export interface ElementInfo { name: string; kind: string | null; status: Status; drill: Drill | null; primary: AnchorStatus | null }
export interface ViewContext { elements: Record<string, ElementInfo>; anchors: Record<string, AnchorStatus> }

export const EMPTY_CONTEXT: ViewContext = { elements: {}, anchors: {} };

/** The project a `<project>:<id>` ref names, or null for a bare id. */
export const refProject = (ref: string): string | null => (ref.includes(':') ? ref.slice(0, ref.indexOf(':')) : null);

export function viewContext(reply: ViewReply | null | undefined): ViewContext {
  if (!reply) return EMPTY_CONTEXT;
  const docs = new Map(reply.elements.map((e) => [e.id, e]));
  const elements: Record<string, ElementInfo> = {};
  for (const { ref, status } of reply.status.elements) {
    const doc = docs.get(ref);
    elements[ref] = {
      name: doc?.name ?? ref,
      kind: doc?.kind ?? null,
      status,
      // A `<project>:<id>` element's drill names a view of that project's main-checkout atlas (protocol.md → Drill-down).
      drill: doc?.drill ? { project: refProject(ref), view: doc.drill } : null,
      // Anchors are listed per element in document order: the first is the primary click target.
      primary: reply.status.anchors.find((a) => a.owner.element === ref) ?? null,
    };
  }
  const anchors: Record<string, AnchorStatus> = {};
  for (const a of reply.status.anchors) if (!(a.ref in anchors)) anchors[a.ref] = a;
  return { elements, anchors };
}
