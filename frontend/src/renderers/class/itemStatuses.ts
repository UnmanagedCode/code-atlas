// The status of each type, member and relation of a class view: shared by the renderer and the Type Inspector.
import { STATUS_ORDER } from '@shared/anchors/drift.js';
import type { AnchorStatus } from '@/lib/types';

/** Keeps the worse of two statuses of one owner (an anchor that does not resolve has no item: only `anchors` says so). */
function keepWorse<K>(map: Map<K, AnchorStatus>, key: K, a: AnchorStatus) {
  const had = map.get(key);
  if (!had || (STATUS_ORDER as readonly string[]).indexOf(a.status) < (STATUS_ORDER as readonly string[]).indexOf(had.status)) map.set(key, a);
}

/** The status of each type, member and relation: the worst of its item (`reply.status.items`) and its own anchor (`reply.status.anchors`, owners `{type}`, `{type, member}`, `{relation}`). */
export function itemStatuses(items: AnchorStatus[] | undefined, anchors: AnchorStatus[] | undefined = []) {
  const types = new Map<string, AnchorStatus>();
  const members = new Map<string, AnchorStatus>();
  const relations = new Map<number, AnchorStatus>();
  for (const a of [...(anchors ?? []), ...(items ?? [])]) {
    const o = a.owner;
    if (o.type !== undefined && o.member !== undefined) keepWorse(members, `${o.type}#${o.member}`, a);
    else if (o.type !== undefined) keepWorse(types, o.type, a);
    else if (o.relation !== undefined) keepWorse(relations, o.relation, a);
  }
  return { types, members, relations };
}
