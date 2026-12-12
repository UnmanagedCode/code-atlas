// What a view reaches: the element refs it shows and the anchors it carries itself, each with the JSON path it sits at.
// Shared by validation, check, stamp and delete, so all four agree on what "referenced" means.
import { isId, isProjectName } from './schema.js';
import { formatAnchor, parseAnchor } from './anchorString.js';

/**
 * An element ref: a bare id, or `<project>:<id>` in the cross atlas.
 * Returns `{id, project?}` or `{error, code}` (REF_SCOPE for a project ref in a project atlas).
 */
export function parseRef(ref, scope) {
  if (typeof ref !== 'string') return { error: 'an element ref must be a string', code: 'FIELD_INVALID' };
  const colon = ref.indexOf(':');
  if (colon === -1) return isId(ref) ? { id: ref } : { error: `'${ref}' is not an element id`, code: 'ID_INVALID' };
  if (scope !== 'cross') return { error: `'${ref}' names another project's element; only the cross-project atlas may`, code: 'REF_SCOPE' };
  const project = ref.slice(0, colon);
  const id = ref.slice(colon + 1);
  if (!isProjectName(project) || !isId(id)) return { error: `'${ref}' is not <project>:<element id>`, code: 'ID_INVALID' };
  return { project, id };
}

const decodeEntities = (s) => s.replace(/&(amp|quot|apos|lt|gt|#39);/g, (_, e) => ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', '#39': "'" })[e]);

/**
 * The `data-atlas-el` and `data-atlas-anchor` attribute values in a canvas source, in document order. A linear,
 * quote-delimited scan: an attribute must be quoted to count.
 */
export function scanCanvas(source) {
  const elements = [];
  const anchors = [];
  const re = /data-atlas-(el|anchor)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const m of String(source ?? '').matchAll(re)) {
    const value = decodeEntities(m[2] ?? m[3]);
    (m[1] === 'el' ? elements : anchors).push(value);
  }
  return { elements, anchors };
}

const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

function walkGroups(groups, at, out) {
  arr(groups).forEach((g, i) => {
    const gp = `${at}[${i}]`;
    arr(g?.members).forEach((m, j) => out.push({ ref: m, path: `${gp}.members[${j}]`, role: 'member' }));
    walkGroups(g?.groups, `${gp}.groups`, out);
  });
}

/**
 * Every element ref a view mentions, `{ref, path, role}`. `role` is `shown` for the refs that put an element in the
 * view (map nodes, flow participants, sequence element participants, sketch node elements, canvas data-atlas-el) and `member`/`endpoint` for the
 * refs that must point back at a shown one.
 */
export function viewRefs(view, source) {
  const out = [];
  if (!view || typeof view !== 'object') return out;
  if (view.tier === 'schema' && view.type === 'map') {
    arr(view.nodes).forEach((r, i) => out.push({ ref: r, path: `$.nodes[${i}]`, role: 'shown' }));
    walkGroups(view.groups, '$.groups', out);
    arr(view.edges).forEach((e, i) => {
      out.push({ ref: e?.from, path: `$.edges[${i}].from`, role: 'endpoint' });
      out.push({ ref: e?.to, path: `$.edges[${i}].to`, role: 'endpoint' });
    });
  } else if (view.tier === 'schema' && view.type === 'flow') {
    arr(view.participants).forEach((r, i) => out.push({ ref: r, path: `$.participants[${i}]`, role: 'shown' }));
    arr(view.steps).forEach((s, i) => {
      out.push({ ref: s?.from, path: `$.steps[${i}].from`, role: 'endpoint' });
      out.push({ ref: s?.to, path: `$.steps[${i}].to`, role: 'endpoint' });
    });
  } else if (view.tier === 'schema' && view.type === 'class') {
    // A class view shows no elements: its types are its own.
  } else if (view.tier === 'schema' && view.type === 'sequence') {
    // Participants are view-local; only an element participant shows an element. Messages name participant ids.
    arr(view.participants).forEach((p, i) => {
      if (p && typeof p === 'object' && p.element !== undefined) out.push({ ref: p.element, path: `$.participants[${i}].element`, role: 'shown' });
    });
  } else if (view.tier === 'sketch') {
    for (const [node, m] of Object.entries(obj(view.nodes))) {
      if (m && typeof m === 'object' && 'element' in m) out.push({ ref: m.element, path: `$.nodes.${node}.element`, role: 'shown' });
    }
  } else if (view.tier === 'canvas') {
    scanCanvas(source).elements.forEach((r, i) => out.push({ ref: r, path: `data-atlas-el[${i}]`, role: 'shown' }));
  }
  return out;
}

/** The distinct refs that put an element in the view, in first-mention order. */
export function shownRefs(view, source) {
  const seen = new Set();
  for (const r of viewRefs(view, source)) if (r.role === 'shown' && typeof r.ref === 'string') seen.add(r.ref);
  return [...seen];
}

/**
 * The anchors a view carries itself (not its elements'): flow step anchors, class-view type, member and relation anchors, sequence
 * message anchors, sketch `{anchor}` nodes, sketch edge anchors and canvas
 * `data-atlas-anchor` values. Each is `{anchor, owner, path, hash, blob}`: `anchor` is `{project?, path, symbol?}` or null
 * when the canvas string does not parse (`error` says why), `hash` and `blob` the stored ones (canvas: `anchorHashes` and
 * `anchorBlobs` under the value's normalised string form).
 */
export function viewAnchors(view, source) {
  const out = [];
  if (!view || typeof view !== 'object') return out;
  if (view.tier === 'schema' && view.type === 'flow') {
    arr(view.steps).forEach((s, i) => {
      if (s?.anchor && typeof s.anchor === 'object') out.push({ anchor: s.anchor, owner: { view: view.id, step: i }, path: `$.steps[${i}].anchor`, hash: s.anchor.hash, blob: s.anchor.blob });
    });
  } else if (view.tier === 'schema' && view.type === 'class') {
    arr(view.types).forEach((t, i) => {
      const id = typeof t?.id === 'string' ? t.id : String(i);
      if (t?.anchor && typeof t.anchor === 'object') out.push({ anchor: t.anchor, owner: { view: view.id, type: id }, path: `$.types[${i}].anchor`, hash: t.anchor.hash, blob: t.anchor.blob });
      arr(t?.members).forEach((m, j) => {
        if (m?.anchor && typeof m.anchor === 'object') out.push({ anchor: m.anchor, owner: { view: view.id, type: id, member: j }, path: `$.types[${i}].members[${j}].anchor`, hash: m.anchor.hash, blob: m.anchor.blob });
      });
    });
    arr(view.relations).forEach((r, k) => {
      if (r?.anchor && typeof r.anchor === 'object') out.push({ anchor: r.anchor, owner: { view: view.id, relation: k }, path: `$.relations[${k}].anchor`, hash: r.anchor.hash, blob: r.anchor.blob });
    });
  } else if (view.tier === 'schema' && view.type === 'sequence') {
    arr(view.messages).forEach((m, i) => {
      if (m?.anchor && typeof m.anchor === 'object') out.push({ anchor: m.anchor, owner: { view: view.id, message: i }, path: `$.messages[${i}].anchor`, hash: m.anchor.hash, blob: m.anchor.blob });
    });
  } else if (view.tier === 'sketch') {
    for (const [node, m] of Object.entries(obj(view.nodes))) {
      if (m && typeof m === 'object' && m.anchor && typeof m.anchor === 'object') out.push({ anchor: m.anchor, owner: { view: view.id, node }, path: `$.nodes.${node}.anchor`, hash: m.anchor.hash, blob: m.anchor.blob });
    }
    arr(view.edges).forEach((e, i) => {
      if (e?.anchor && typeof e.anchor === 'object') out.push({ anchor: e.anchor, owner: { view: view.id, edge: i }, path: `$.edges[${i}].anchor`, hash: e.anchor.hash, blob: e.anchor.blob });
    });
  } else if (view.tier === 'canvas') {
    const hashes = obj(view.anchorHashes);
    const blobs = obj(view.anchorBlobs);
    scanCanvas(source).anchors.forEach((value, i) => {
      const parsed = parseAnchor(value);
      out.push({ anchor: 'error' in parsed ? null : parsed, owner: { view: view.id }, path: `data-atlas-anchor[${i}]`, hash: 'error' in parsed ? undefined : hashes[formatAnchor(parsed)], blob: 'error' in parsed ? undefined : blobs[formatAnchor(parsed)], string: value, error: parsed.error });
    });
  }
  return out;
}

/**
 * The anchor of the class-view type each type participant of sequence view `view` names (`{view, type}`), read from that class
 * view's document in `model`: `[{anchor, owner: {view, participant}}]`. Not `viewAnchors`: the anchor lives in the class view's
 * document, so it is resolved under the sequence view but never stamped through it.
 */
export function participantAnchors(view, model) {
  const out = [];
  if (!view || view.tier !== 'schema' || view.type !== 'sequence') return out;
  for (const p of arr(view.participants)) {
    const ref = p?.type;
    if (!ref || typeof ref !== 'object' || typeof p.id !== 'string') continue;
    const cls = model.views.get(ref.view)?.doc;
    if (cls?.tier !== 'schema' || cls.type !== 'class') continue;
    const t = arr(cls.types).find((x) => x?.id === ref.type);
    if (t?.anchor && typeof t.anchor === 'object') out.push({ anchor: t.anchor, owner: { view: view.id, participant: p.id } });
  }
  return out;
}

/**
 * Whether an anchor owner is a class-view type, member or relation, a sequence message or a sequence participant: the anchors
 * the structure-only rule keys on (docs/anchors.md → Statuses).
 */
export const isStructuralOwner = (owner) => !!owner && (owner.type !== undefined || owner.relation !== undefined || owner.message !== undefined || owner.participant !== undefined);

/**
 * An anchor owner (`{element}`, or `{view, step}` / `{view, node}` / `{view, edge}` / `{view, type[, member]}` / `{view, relation}` /
 * `{view, message}` / `{view, participant}` / `{view}`) in words.
 */
export function ownerLabel(owner) {
  if (owner.element !== undefined) return `element ${owner.element}`;
  if (owner.message !== undefined) return `message ${owner.message} of ${owner.view}`;
  if (owner.participant !== undefined) return `participant ${owner.participant} of ${owner.view}`;
  if (owner.member !== undefined) return `member ${owner.member} of type ${owner.type} in ${owner.view}`;
  if (owner.type !== undefined) return `type ${owner.type} of ${owner.view}`;
  if (owner.relation !== undefined) return `relation ${owner.relation} of ${owner.view}`;
  if (owner.step !== undefined) return `step ${owner.step} of ${owner.view}`;
  if (owner.edge !== undefined) return `edge ${owner.edge} of ${owner.view}`;
  if (owner.node !== undefined) return `node ${owner.node} of ${owner.view}`;
  return `view ${owner.view}`;
}
