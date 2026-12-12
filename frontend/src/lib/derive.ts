// Facts the pages compute from the replies: one place, so every list and badge agrees.
import { isStale, statusRank } from '@/theme/status';
import type { AnchorOwner, AtlasReply, CheckReply, ClassDoc, Conformance, SequenceParticipant, Verdict, Status, Target, ViewDoc, ViewReply, ViewStatus, ViewSummary } from './types';

export const atlasName = (t: Target) => (t.scope === 'cross' ? 'Cross-project' : t.worktree ?? t.project);

/**
 * A class concept (a type, a member or a relation) or a sequence concept (a message or a participant) is listed by its anchor and by
 * its item; this keeps one entry per concept, the worse status winning (on a tie, the entry with a `label`, which only an item of a
 * relation or a message has), in the place of the first. Entries of any other owner (an element, a node, a step) pass through as they are.
 */
const labelOf = (x: object) => (x as { label?: string }).label;

export function onePerConcept<T extends { owner: AnchorOwner; status: Status }>(list: T[]): T[] {
  const at = new Map<string, number>();
  const out: T[] = [];
  for (const a of list) {
    const o = a.owner;
    if (o.type === undefined && o.relation === undefined && o.message === undefined && o.participant === undefined) { out.push(a); continue; }
    const key = JSON.stringify([o.view, o.type, o.member, o.relation, o.message, o.participant]);
    const i = at.get(key);
    if (i === undefined) { at.set(key, out.length); out.push(a); } else if (statusRank(a.status) < statusRank(out[i].status) || (statusRank(a.status) === statusRank(out[i].status) && !labelOf(out[i]) && labelOf(a))) out[i] = a;
  }
  return out;
}

/**
 * What the viewer shows of a transition's conformance: one entry per anchor or class or sequence concept (`onePerConcept`) and the verdict counts
 * over those entries. The tab badge, the transition bar and the Build panel all read it, so they agree; `Conformance.counts` (anchors
 * plus items, as the protocol counts them) is not shown.
 */
export function buildState(c: Conformance) {
  const entries = onePerConcept([...c.anchors, ...(c.items ?? [])]);
  const count = (v: Verdict) => entries.filter((e) => e.verdict === v).length;
  const counts = { resolved: count('resolved'), pending: count('pending'), diverged: count('diverged'), unknown: count('unknown') };
  return { entries, counts, open: counts.pending + counts.diverged + c.conflicts.length };
}

export const TIER_ORDER = ['map', 'flow', 'class', 'sequence', 'sketch', 'canvas'] as const;
export type TierKey = (typeof TIER_ORDER)[number] | 'unreadable';

/** A view summary's tier group: its type for schema views, else the tier. */
export function tierKey(v: { tier: string | null; type?: string }): TierKey {
  if (v.tier === 'schema') return v.type === 'flow' ? 'flow' : v.type === 'map' ? 'map' : v.type === 'class' ? 'class' : v.type === 'sequence' ? 'sequence' : 'unreadable';
  if (v.tier === 'sketch' || v.tier === 'canvas') return v.tier;
  return 'unreadable';
}

export const TIER_LABEL: Record<TierKey, { one: string; many: string }> = {
  map: { one: 'Map', many: 'Maps' },
  flow: { one: 'Flow', many: 'Flows' },
  class: { one: 'Classes', many: 'Classes' },
  sequence: { one: 'Sequence', many: 'Sequences' },
  sketch: { one: 'Sketch', many: 'Sketches' },
  canvas: { one: 'Canvas', many: 'Canvases' },
  unreadable: { one: 'Unreadable', many: 'Unreadable' },
};

export function groupViews(views: ViewSummary[]): [TierKey, ViewSummary[]][] {
  const out = new Map<TierKey, ViewSummary[]>();
  for (const k of [...TIER_ORDER, 'unreadable'] as TierKey[]) out.set(k, []);
  for (const v of views) out.get(tierKey(v))!.push(v);
  for (const list of out.values()) list.sort((a, b) => (a.title ?? a.id).localeCompare(b.title ?? b.id));
  return [...out].filter(([, l]) => l.length);
}

export const statusById = (check: CheckReply | undefined): Map<string, ViewStatus> => new Map((check?.views ?? []).map((v) => [v.id, v]));

/** The views whose description no longer matches the code (or that break the schema), worst first. */
export function driftedViews(check: CheckReply | undefined): ViewStatus[] {
  return (check?.views ?? []).filter((v) => isStale(v.status) || v.status === 'invalid').sort((a, b) => statusRank(a.status) - statusRank(b.status) || a.id.localeCompare(b.id));
}

/** Stale views only: the header's count. */
export const staleCount = (check: CheckReply | undefined) => (check?.views ?? []).filter((v) => isStale(v.status)).length;

/** An element's status over every view that shows it (worst), or null when no view shows it. */
export function elementStatusIn(check: CheckReply | undefined, ref: string): Status | null {
  let best: Status | null = null;
  for (const v of check?.views ?? []) for (const e of v.elements) if (e.ref === ref && (best === null || statusRank(e.status) < statusRank(best))) best = e.status;
  return best;
}

/** The views (by id) whose status lists `ref`. */
export const viewsShowing = (check: CheckReply | undefined, ref: string): string[] => (check?.views ?? []).filter((v) => v.elements.some((e) => e.ref === ref)).map((v) => v.id);

export function problemCounts(problems: { severity: string }[]) {
  return { errors: problems.filter((p) => p.severity === 'error').length, warnings: problems.filter((p) => p.severity === 'warning').length };
}

/** The probe facts for a sidebar row or a landing card. */
export function summary(read: AtlasReply | undefined) {
  if (!read) return null;
  return { mode: read.atlas.mode, views: read.views.length, elements: read.elements.length, ...problemCounts(read.problems) };
}

/**
 * The document a cached `get_view` reply shows on `side` of a transition (none: no transition, or its after side): the base one
 * (`transition.before`) for `before`, else the reply's own; null when that side lacks the view.
 */
export function docOnSide(reply: ViewReply | undefined, side: 'before' | undefined): ViewDoc | null {
  if (!reply) return null;
  const t = reply.transition;
  if (!t) return reply.view;
  if (side === 'before') return t.change === 'added' ? null : t.change === 'removed' ? reply.view : t.before?.view ?? null;
  return t.change === 'removed' ? null : reply.view;
}

/**
 * What a sequence view's type participant header shows: the type's kind and a name. From the class view's document when it is
 * loaded (`classDoc`), else `type` and the participant's name, or its type id; a participant's own name always wins.
 */
export function typeHeader(p: SequenceParticipant, classDoc: ViewDoc | null | undefined): { kind: string; name: string } {
  const t = classDoc?.tier === 'schema' && classDoc.type === 'class' ? (classDoc as ClassDoc).types?.find((x) => x?.id === p.type?.type) : undefined;
  return { kind: typeof t?.kind === 'string' ? t.kind : 'type', name: p.name ?? (typeof t?.name === 'string' ? t.name : p.type?.type ?? p.id) };
}
