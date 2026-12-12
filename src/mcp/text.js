// The text views of each tool's reply: compact, carrying every id and ref an agent acts on.
import { VIEW_STATUSES } from '../anchors/drift.js';
import { SCAFFOLD_FILE, linkRemedy } from '../linkRemedy.js';
import { ownerLabel } from '../model/refs.js';
import { RENDER_MIN_SCALE } from '../limits.js';

/** A render scale to three significant digits, truncated: never rounded up past RENDER_MIN_SCALE (0.745 is 0.745, not 0.75). */
function scaleText(s) {
  const digits = 2 - Math.floor(Math.log10(s));
  const f = 10 ** digits;
  return (Math.floor(s * f + 1e-9) / f).toFixed(digits);
}

/** Anchor statuses a compact check counts but does not list: nothing for the agent to act on (`planned`: a transition's conformance section lists it). */
const QUIET_ANCHOR_STATUSES = ['ok', 'unverified', 'planned'];
/** What to do about a view in a status, by status; a status without an entry gets no hint. */
const VIEW_NEXT_STEP = {
  unverified: (id) => `review it against the code, then stamp it: code-atlas__check with stamp: true and views: ["${id}"]`,
};

const atlasWhere = (a) => (a.scope === 'cross'
  ? `cross-project atlas (mode: ${a.mode}, shared: ${a.shared})`
  : `${a.project}${a.worktree ? `/${a.worktree}` : ''} atlas (mode: ${a.mode}, shared: ${a.shared}${a.ignored ? ', ignored: true' : ''})`);
/** The transition a reply is about: a put's or delete's id, a read's or check's `transition.id`; null for none. */
const transitionOf = (d) => (typeof d.transition === 'string' ? d.transition : typeof d.transition?.id === 'string' ? d.transition.id : null);
/** The header: where, then `, transition <id>` when the reply is about one. */
const where = (d) => `${atlasWhere(d.atlas)}${transitionOf(d) ? `, transition ${transitionOf(d)}` : ''}`;

/** `+a ~c −r` of one item kind's counts. */
const countsText = (c) => `+${c.added} ~${c.changed} −${c.removed}`;
const changesText = (ch) => `elements ${countsText(ch.elements)}, views ${countsText(ch.views)}`;
/** One transition summary line. */
const transitionLine = (t) => `  ${t.id} — ${t.title ?? '(untitled)'} (${t.changes ? changesText(t.changes) : 'does not parse'}${t.conflicts ? `, conflicts ${t.conflicts}` : ''}${t.valid ? '' : ', invalid'})`;

/** A check's conformance section: the verdict counts, each pending and diverged anchor with its reason, the conflicts, the notices. */
function conformanceBlock(c) {
  const listed = c.anchors.filter((a) => a.verdict === 'pending' || a.verdict === 'diverged' || a.verdict === 'unknown');
  return [
    `conformance: resolved ${c.counts.resolved}, pending ${c.counts.pending}, diverged ${c.counts.diverged}${c.counts.unknown ? `, unknown ${c.counts.unknown}` : ''}`,
    ...[...listed, ...(c.items ?? []).filter((a) => a.verdict !== 'resolved')].map((a) => `  ${a.verdict.padEnd(9)} ${a.status.padEnd(9)} ${a.ref} — ${ownerLabel(a.owner)}${a.approximate ? APPROXIMATE : ''}${a.reason ? ` — ${a.reason}` : ''}`),
    ...c.conflicts.map((x) => `  conflict  ${x.kind} ${x.id} (${x.change}) — ${x.reason}`),
    ...c.notices.map((n) => `notice: ${n}`),
  ];
}
/** The hint for a worktree that lacks its link to the project's shared atlas, as a line after the header; none otherwise. */
const linkHint = (a) => (a.link ? [`No atlas link here: this project keeps one shared atlas in its main checkout, and this worktree lacks the .atlas link to it, so no elements or views show. Run the project's .code-conductor/post-worktree-create.sh by hand (argv in the code-conductor:worktree-hooks skill's "How it runs").${linkRemedy(a.link)}`] : []);
const problemLine = (p) => `  ${p.severity === 'error' ? 'E' : 'W'} ${p.code} ${p.file} ${p.path}: ${p.message}`;
const problemsBlock = (ps) => (ps.length ? [`problems (${ps.length}):`, ...ps.map(problemLine)] : ['problems: none']);

/** Index in VIEW_STATUSES (which holds every anchor status too); a status it lacks sorts after the known ones. */
const rank = (status) => { const i = VIEW_STATUSES.indexOf(status); return i < 0 ? VIEW_STATUSES.length : i; };
const byStatus = (x, y) => rank(x) - rank(y);
/** Histograms only: unknown statuses, which share a rank, follow alphabetically. */
const byStatusThenName = (x, y) => byStatus(x, y) || (x < y ? -1 : x > y ? 1 : 0);
const histogram = (statuses) => {
  const counts = new Map();
  for (const st of statuses) counts.set(st, (counts.get(st) ?? 0) + 1);
  return [...counts].sort(([x], [y]) => byStatusThenName(x, y)).map(([st, n]) => `${st} ${n}`).join(', ');
};
/** Stable: worst first, equal statuses in the order given. */
const worstFirst = (list, statusOf) => list.map((x, i) => [x, i]).sort(([x, i], [y, j]) => byStatus(statusOf(x), statusOf(y)) || i - j).map(([x]) => x);

/** The marker a text-match anchor carries in text replies (docs/protocol.md → text replies). */
const APPROXIMATE = ' — approximate (text match)';

/** One anchor: status, ref and lines, owner, the views reaching it (compact check), the approximate marker, the reason. No editor link: that is JSON only. */
function anchorLine(a, indent = '  ', inViews = null) {
  const loc = a.line ? `:${a.line}${a.endLine && a.endLine > a.line ? `-${a.endLine}` : ''}` : '';
  // Lines of another file than the ref's (a relation found in a method of a second file) are printed with that file's path.
  const where = a.evidencePath ? `${a.ref} (${a.evidencePath}${loc})` : `${a.ref}${loc}`;
  return `${indent}${a.status.padEnd(11)} ${where} — ${ownerLabel(a.owner)}${inViews ? ` (in ${inViews.join(', ')})` : ''}${a.approximate ? APPROXIMATE : ''}${a.reason ? ` — ${a.reason}` : ''}`;
}

const verifiedClause = (s) => (s.verifiedAt ? `${s.rearranged ? 'rearranged since verified' : 'verified'} ${s.verifiedAt.at}${s.verifiedAt.commit ? ` at ${s.verifiedAt.commit.slice(0, 12)}` : ''}${s.verifiedAt.worktree ? ` in worktree ${s.verifiedAt.worktree}` : ''}${s.verifiedAt.dirty ? ' + uncommitted' : ''}${s.commitReachable === false ? ', not reachable from HEAD' : ''}` : 'never verified');

function viewStatusBlock(s) {
  const lines = [`view ${s.id}: ${s.status} (${verifiedClause(s)})`];
  if (s.elements.length) lines.push(`  elements: ${s.elements.map((e) => `${e.ref}=${e.status}`).join(', ')}`);
  if (s.anchors.length) lines.push('  anchors:', ...s.anchors.map((a) => anchorLine(a, '    ')));
  if (s.items?.length) lines.push('  items:', ...s.items.map((a) => anchorLine(a, '    ')));
  if (s.problems.length) lines.push(...s.problems.map(problemLine));
  return lines;
}

/** The anchors written by a put: every one, worst first. */
const putAnchors = (anchors) => (anchors.length
  ? [`anchors (${anchors.length}): ${histogram(anchors.map((a) => a.status))}`, ...worstFirst(anchors, (a) => a.status).map((a) => anchorLine(a))]
  : ['anchors: none']);

/** A check as an agent acts on it: counts, then only the views and anchors that need action. */
function compactCheck(d) {
  const items = d.views.flatMap((v) => v.items ?? []);
  // Each distinct anchor use once (ref + owner), with the views reaching it.
  const uses = new Map();
  const elementViews = new Map();
  for (const v of d.views) {
    for (const a of v.anchors) {
      const key = `${a.ref}\u0000${JSON.stringify(a.owner)}`;
      if (!uses.has(key)) uses.set(key, { a, views: [] });
      uses.get(key).views.push(v.id);
    }
    for (const e of v.elements) {
      if (!elementViews.has(e.ref)) elementViews.set(e.ref, { status: e.status, views: [] });
      elementViews.get(e.ref).views.push(v.id);
    }
  }
  const all = [...uses.values()];
  const approximate = all.filter(({ a }) => a.approximate).length;
  const listed = worstFirst(all.filter(({ a }) => !QUIET_ANCHOR_STATUSES.includes(a.status)), ({ a }) => a.status);
  const owners = new Set(listed.map(({ a }) => a.owner.element).filter((e) => e !== undefined));
  const bare = [...elementViews].filter(([ref, e]) => !QUIET_ANCHOR_STATUSES.includes(e.status) && !owners.has(ref));
  const needing = worstFirst(d.views.filter((v) => v.status !== 'ok'), (v) => v.status);
  return [
    `views (${d.views.length}): ${histogram(d.views.map((v) => v.status)) || 'none'}`,
    ...needing.map((v) => {
      const next = VIEW_NEXT_STEP[v.status]?.(v.id);
      return `  ${v.status.padEnd(11)} ${v.id} — ${verifiedClause(v)}${next ? ` — ${next}` : ''}`;
    }),
    `anchors (${all.length}): ${histogram(all.map(({ a }) => a.status)) || 'none'}${approximate ? `, approximate ${approximate}` : ''}`,
    ...listed.map(({ a, views: vs }) => anchorLine(a, '  ', a.owner.element !== undefined ? vs : null)),
    ...(d.views.some((v) => v.items) ? [`items (${items.length}): ${histogram(items.map((i) => i.status)) || 'none'}`, ...worstFirst(items.filter((i) => !QUIET_ANCHOR_STATUSES.includes(i.status)), (i) => i.status).map((i) => anchorLine(i))] : []),
    ...(bare.length ? [`elements: ${bare.map(([ref, e]) => `${e.status} ${ref} (in ${e.views.join(', ')})`).join(', ')}`] : []),
  ];
}

export const views = {
  readAtlas: (d) => [
    `${where(d)} at ${d.atlas.root ?? '(no root)'}`,
    ...linkHint(d.atlas),
    ...(d.atlas.scope === 'project' && d.atlas.mode === 'absent' && !d.atlas.link
      ? [`No atlas here yet. Before the first write, set it up with the Code Atlas convention's scaffold (${SCAFFOLD_FILE} in the code-atlas plugin; ask your conductor for it if you cannot read it): it has you ask the user whether the atlas is in-tree or out-of-tree.`]
      : []),
    `elements (${d.elements.length}): ${d.elements.map((e) => `${e.id} [${e.kind}]`).join(', ') || 'none'}`,
    `views (${d.views.length}):`,
    ...d.views.map((v) => `  ${v.id} — ${v.title ?? '(untitled)'} [${v.tier}${v.type ? `/${v.type}` : ''}]${v.verifiedAt ? ` verified ${v.verifiedAt.at}` : ''}`),
    ...(d.transitions.length ? [`transitions (${d.transitions.length}):`, ...d.transitions.map(transitionLine)] : []),
    ...problemsBlock(d.problems),
  ].join('\n'),
  getView: (d) => [
    `${where(d)}`,
    `view ${JSON.stringify(d.view)}`,
    ...(d.source !== null ? ['source:', d.source] : []),
    `elements: ${JSON.stringify(d.elements)}`,
    ...viewStatusBlock(d.status),
  ].join('\n'),
  putElements: (d) => [`${where(d)}: created ${d.created.join(', ') || 'none'}; updated ${d.updated.join(', ') || 'none'}`, ...putAnchors(d.anchors)].join('\n'),
  putView: (d) => [`${where(d)}: view ${d.view} ${d.created ? 'created' : 'updated'}`, ...putAnchors(d.anchors)].join('\n'),
  remove: (d) => `${where(d)}: deleted elements ${d.deleted.elements.join(', ') || 'none'}; views ${d.deleted.views.join(', ') || 'none'}`,
  check: (d, args = {}) => [
    `${where(d)}: ${d.valid ? 'valid' : 'INVALID'}`,
    ...linkHint(d.atlas),
    ...(d.stamped ? [`stamped ${d.stamped.anchors} anchor(s) in ${d.stamped.views.join(', ')} at ${d.stamped.at}${d.stamped.commit ? ` (HEAD ${d.stamped.commit.slice(0, 12)})` : ''}`] : []),
    ...(d.stamped?.notice ? [`notice: ${d.stamped.notice}`] : []),
    ...(args.verbose === true ? d.views.flatMap(viewStatusBlock) : compactCheck(d)),
    ...(d.transition ? conformanceBlock(d.transition) : []),
    ...problemsBlock(d.problems),
  ].join('\n'),
  draftClassView: (d) => [
    `${atlasWhere(d.atlas)}`,
    `drafted ${d.view.id}: ${d.view.types.length} types, ${d.view.types.reduce((n, t) => n + t.members.length, 0)} members, ${d.view.relations.length} relations from ${d.files.filter((f) => !f.skipped).length} files`,
    ...d.files.filter((f) => f.skipped).map((f) => `skipped ${f.path}: ${f.skipped}`),
    ...d.files.filter((f) => f.approximate).map((f) => `approximate ${f.path}: matched by text, so members carry no signature and relations are left out`),
    ...d.notes.map((n) => `note: ${n}`),
    JSON.stringify(d.view),
  ].join('\n'),
  putTransition: (d) => `${where(d)}: ${d.created ? 'created' : 'updated'}`,
  importTransition: (d) => [`${where(d)}: ${d.created ? 'imported' : 'replaced'} (${changesText(d.changes)})`, ...putAnchors(d.anchors)].join('\n'),
  applyTransition: (d) => `${where(d)}: applied (${changesText(d.applied)}); the transition file is removed. Check, render and stamp the views it touched.`,
  discardTransition: (d) => `${atlasWhere(d.atlas)}: discarded transition ${d.discarded}`,
  renderView: (d) => [
    `${where(d)}`,
    `rendered ${d.view} (${[d.tier, d.theme, d.viewport ? `${d.viewport.width}x${d.viewport.height}` : d.scale !== null ? `scale ${scaleText(d.scale)}` : ''].filter(Boolean).join(', ')}): ${d.path} (${d.width}×${d.height}, ${d.bytes} bytes). Open it with Read to see it.`,
    ...(d.state === 'error' ? ['state: error — the viewer could not draw this view; the image shows its error'] : []),
    ...(d.fonts === 'fallback' ? ["fonts: fallback — cc's theme was unreachable, so text uses the system font and layout can differ from cc"] : []),
    ...(d.overflow === true ? [d.tier === 'canvas' ? 'overflow: the canvas is larger than its frame; the image shows its top-left part' : "overflow: the picture is too large for the viewer to draw whole even at its minimum zoom; the image shows only part of it"] : []),
    ...(d.scale !== null && d.scale < RENDER_MIN_SCALE ? [`scale: ${scaleText(d.scale)} — too large to draw legibly: labels are under 9 px, too small to judge overlaps or clipping. Split the view into drill views.`] : []),
  ].join('\n'),
};
