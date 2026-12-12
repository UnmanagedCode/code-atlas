// Validation of a whole atlas (docs/schema.md → Problems). Pure: the model in, problems out.
import {
  ANCHORS_MAX, DESCRIPTION_MAX, ELEMENTS_MAX, LABEL_MAX, NAME_MAX, TAG_MAX, TAGS_MAX, TITLE_MAX, VIEWS_MAX, VIEW_ITEMS_MAX,
} from '../limits.js';
import { parseAnchor } from './anchorString.js';
import { analyzeFragments } from './fragments.js';
import { parseRef, scanCanvas } from './refs.js';
import { normalizeSignature } from './signature.js';
import {
  BLOB_RE, CANONICAL_KEYS, FLOW_STYLES, GROUP_KINDS, HASH_RE, KINDS, MEMBER_KINDS, MERMAID_ID_RE, MESSAGE_KINDS, RELATION_KINDS, STEP_KINDS, TIERS,
  TYPE_KINDS, VIEW_COMMON_KEYS, VIEW_TIER_KEYS, VIEW_TYPES, VISIBILITIES, anchorPathProblem, cleanVerifiedAt, isCallName, isId, isProjectName, isSymbol,
} from './schema.js';

/** Every problem code and its severity. docs/schema.md → Problems says what each means. */
export const PROBLEM_CODES = {
  PARSE_ERROR: 'error',
  SKETCH_PARSE_ERROR: 'error',
  FORMAT_UNSUPPORTED: 'error',
  META_MISSING: 'warning',
  FILE_UNEXPECTED: 'warning',
  TOO_LARGE: 'error',
  COUNT_EXCEEDED: 'error',
  ID_INVALID: 'error',
  ID_MISMATCH: 'error',
  KEY_UNKNOWN: 'error',
  FIELD_REQUIRED: 'error',
  FIELD_INVALID: 'error',
  KIND_UNKNOWN: 'error',
  ANCHOR_PATH_INVALID: 'error',
  ANCHOR_SYMBOL_INVALID: 'error',
  ANCHOR_PROJECT_REQUIRED: 'error',
  ANCHOR_STRING_INVALID: 'error',
  REF_DANGLING: 'error',
  REF_SCOPE: 'error',
  REF_DUPLICATE: 'error',
  NOT_IN_VIEW: 'error',
  CLASS_ITEM_DUPLICATE: 'error',
  PARTICIPANT_DUPLICATE: 'error',
  GROUP_OVERLAP: 'error',
  GROUP_DUPLICATE: 'error',
  FRAGMENT_OVERLAP: 'error',
  DRILL_DANGLING: 'error',
  SOURCE_MISSING: 'error',
  SOURCE_UNEXPECTED: 'warning',
  SKETCH_NODE_ABSENT: 'error',
  SKETCH_EDGE_ABSENT: 'error',
  SKETCH_EDGE_AMBIGUOUS: 'error',
  SKETCH_EDGE_UNSUPPORTED: 'error',
  SKETCH_CLICK_DIRECTIVE: 'error',
};

export const problem = (code, file, path, message) => {
  if (!(code in PROBLEM_CODES)) throw new Error(`unknown problem code ${code}`);
  return { severity: PROBLEM_CODES[code], code, file, path, message };
};

export const isError = (p) => p.severity === 'error';
/** The identity "new problem" is judged by when a put compares the atlas before and after (docs/protocol.md). */
export const problemKey = (p) => `${p.code}\u0000${p.file}\u0000${p.path}`;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** A checker bound to one file: collects problems with their JSON paths. */
function fileChecker(file, out) {
  const add = (code, path, message) => out.push(problem(code, file, path, message));
  return {
    add,
    keys(o, allowed, path) {
      for (const k of Object.keys(o)) if (!allowed.includes(k)) add('KEY_UNKNOWN', `${path}.${k}`, `unknown key '${k}'`);
    },
    str(o, key, path, { required = false, max }) {
      const v = o[key];
      if (v === undefined) {
        if (required) add('FIELD_REQUIRED', `${path}.${key}`, `'${key}' is required`);
        return false;
      }
      if (typeof v !== 'string' || (required && v.trim() === '')) { add('FIELD_INVALID', `${path}.${key}`, `'${key}' must be a${required ? ' non-empty' : ''} string`); return false; }
      if (v.length > max) { add('FIELD_INVALID', `${path}.${key}`, `'${key}' must be at most ${max} characters`); return false; }
      return true;
    },
    oneOf(o, key, path, values, { required = false, code = 'FIELD_INVALID' } = {}) {
      const v = o[key];
      if (v === undefined) {
        if (required) add('FIELD_REQUIRED', `${path}.${key}`, `'${key}' is required`);
        return;
      }
      if (!values.includes(v)) add(code, `${path}.${key}`, `'${key}' must be one of ${values.join(', ')}`);
    },
    list(o, key, path, { required = false, max = VIEW_ITEMS_MAX } = {}) {
      const v = o[key];
      if (v === undefined) {
        if (required) add('FIELD_REQUIRED', `${path}.${key}`, `'${key}' is required`);
        return [];
      }
      if (!Array.isArray(v)) { add('FIELD_INVALID', `${path}.${key}`, `'${key}' must be an array`); return []; }
      if (v.length > max) add('COUNT_EXCEEDED', `${path}.${key}`, `'${key}' has ${v.length} entries; at most ${max}`);
      return v;
    },
  };
}

/** Problems of one anchor object at `path`. `scope` 'cross' requires `project`. */
function checkAnchor(c, a, path, scope) {
  if (!isObj(a)) { c.add('FIELD_INVALID', path, 'an anchor must be an object'); return; }
  c.keys(a, CANONICAL_KEYS.anchor, path);
  if (a.project !== undefined && !isProjectName(a.project)) c.add('FIELD_INVALID', `${path}.project`, `'project' must be a cc project name`);
  if (a.project === undefined && scope === 'cross') c.add('ANCHOR_PROJECT_REQUIRED', `${path}.project`, 'an anchor in the cross-project atlas must name its project');
  if (a.path === undefined) c.add('FIELD_REQUIRED', `${path}.path`, "'path' is required");
  else {
    const why = anchorPathProblem(a.path);
    if (why) c.add('ANCHOR_PATH_INVALID', `${path}.path`, `'path' ${why}`);
  }
  if (a.symbol !== undefined && !isSymbol(a.symbol)) c.add('ANCHOR_SYMBOL_INVALID', `${path}.symbol`, "'symbol' must be a dotted qualified name (Class.method; #private, Get-Thing, lib::build, valid?, name= allowed)");
  if (a.hash !== undefined && (typeof a.hash !== 'string' || !HASH_RE.test(a.hash))) c.add('FIELD_INVALID', `${path}.hash`, "'hash' must be a stamped hash (HASH_RE)");
  if (a.blob !== undefined && (typeof a.blob !== 'string' || !BLOB_RE.test(a.blob))) c.add('FIELD_INVALID', `${path}.blob`, "'blob' must be a git blob id (BLOB_RE)");
}

/** Problems of an anchor in string form (canvas attributes, anchorHashes keys). */
function checkAnchorString(c, value, path, scope) {
  const parsed = parseAnchor(value);
  if (parsed.error) { c.add('ANCHOR_STRING_INVALID', path, `'${value}': ${parsed.error}`); return null; }
  checkAnchor(c, parsed, path, scope);
  return parsed;
}

function checkElement(c, doc, fileId, ctx) {
  if (!isObj(doc)) { c.add('FIELD_INVALID', '$', 'an element must be a JSON object'); return; }
  c.keys(doc, CANONICAL_KEYS.element, '$');
  if (doc.id === undefined) c.add('FIELD_REQUIRED', '$.id', "'id' is required");
  else if (!isId(doc.id)) c.add('ID_INVALID', '$.id', "'id' must be lowercase kebab starting with a letter");
  else if (doc.id !== fileId) c.add('ID_MISMATCH', '$.id', `'id' is '${doc.id}' but the file is named '${fileId}'`);
  c.oneOf(doc, 'kind', '$', KINDS, { required: true, code: 'KIND_UNKNOWN' });
  c.str(doc, 'name', '$', { required: true, max: NAME_MAX });
  c.str(doc, 'description', '$', { max: DESCRIPTION_MAX });
  c.str(doc, 'technology', '$', { max: NAME_MAX });
  c.list(doc, 'tags', '$', { max: TAGS_MAX }).forEach((t, i) => {
    if (typeof t !== 'string' || t === '' || t.length > TAG_MAX) c.add('FIELD_INVALID', `$.tags[${i}]`, `a tag must be a non-empty string of at most ${TAG_MAX} characters`);
  });
  c.list(doc, 'anchors', '$', { max: ANCHORS_MAX }).forEach((a, i) => checkAnchor(c, a, `$.anchors[${i}]`, ctx.scope));
  if (doc.drill !== undefined) {
    if (!isId(doc.drill)) c.add('ID_INVALID', '$.drill', "'drill' must be a view id");
    else if (!ctx.viewIds.has(doc.drill)) c.add('DRILL_DANGLING', '$.drill', `no view '${doc.drill}' to drill into`);
  }
}

/** Checks one element ref: well formed, in scope, and known (locally, or through `external` when given). */
function checkRef(c, ref, path, ctx) {
  const parsed = parseRef(ref, ctx.scope);
  if (parsed.error) { c.add(parsed.code, path, parsed.error); return false; }
  if (parsed.project === undefined) {
    if (!ctx.elementIds.has(parsed.id)) { c.add('REF_DANGLING', path, `no element '${ref}'`); return false; }
  } else if (ctx.external?.has(ref) && !ctx.external.get(ref)) {
    c.add('REF_DANGLING', path, `no element '${parsed.id}' in project '${parsed.project}'`);
    return false;
  }
  return true;
}

function checkGroups(c, groups, path, nodes, seen) {
  if (!Array.isArray(groups)) { c.add('FIELD_INVALID', path, "'groups' must be an array"); return; }
  groups.forEach((g, i) => {
    const gp = `${path}[${i}]`;
    if (!isObj(g)) { c.add('FIELD_INVALID', gp, 'a group must be an object'); return; }
    c.keys(g, CANONICAL_KEYS.group, gp);
    if (g.id === undefined) c.add('FIELD_REQUIRED', `${gp}.id`, "'id' is required");
    else if (!isId(g.id)) c.add('ID_INVALID', `${gp}.id`, "a group 'id' must be lowercase kebab");
    else if (seen.groupIds.has(g.id)) c.add('GROUP_DUPLICATE', `${gp}.id`, `group id '${g.id}' is used twice`);
    else seen.groupIds.add(g.id);
    c.str(g, 'label', gp, { required: true, max: LABEL_MAX });
    c.oneOf(g, 'kind', gp, GROUP_KINDS, { required: true });
    c.list(g, 'members', gp, { required: true }).forEach((m, j) => {
      const mp = `${gp}.members[${j}]`;
      if (!nodes.has(m)) c.add('NOT_IN_VIEW', mp, `group member '${m}' is not a node of this view`);
      else if (seen.members.has(m)) c.add('GROUP_OVERLAP', mp, `'${m}' is already a member of group '${seen.members.get(m)}'`);
      else seen.members.set(m, g.id);
    });
    if (g.groups !== undefined) checkGroups(c, g.groups, `${gp}.groups`, nodes, seen);
  });
}

/** Refs listed as the view's own (nodes, participants): known, and listed once. Returns the set of good ones. */
function checkShownList(c, list, path, ctx) {
  const set = new Set();
  list.forEach((r, i) => {
    const p = `${path}[${i}]`;
    if (set.has(r)) { c.add('REF_DUPLICATE', p, `'${r}' is listed twice`); return; }
    checkRef(c, r, p, ctx);
    if (typeof r === 'string') set.add(r);
  });
  return set;
}

function checkMap(c, v, ctx) {
  const nodes = checkShownList(c, c.list(v, 'nodes', '$', { required: true }), '$.nodes', ctx);
  if (v.groups !== undefined) checkGroups(c, v.groups, '$.groups', nodes, { groupIds: new Set(), members: new Map() });
  c.list(v, 'edges', '$').forEach((e, i) => {
    const ep = `$.edges[${i}]`;
    if (!isObj(e)) { c.add('FIELD_INVALID', ep, 'an edge must be an object'); return; }
    c.keys(e, CANONICAL_KEYS.edge, ep);
    for (const end of ['from', 'to']) {
      if (e[end] === undefined) c.add('FIELD_REQUIRED', `${ep}.${end}`, `'${end}' is required`);
      else if (!nodes.has(e[end])) c.add('NOT_IN_VIEW', `${ep}.${end}`, `'${e[end]}' is not a node of this view`);
    }
    c.str(e, 'label', ep, { max: LABEL_MAX });
    c.str(e, 'technology', ep, { max: NAME_MAX });
  });
}

function checkFlow(c, v, ctx) {
  c.oneOf(v, 'style', '$', FLOW_STYLES);
  const parts = checkShownList(c, c.list(v, 'participants', '$', { required: true }), '$.participants', ctx);
  const steps = c.list(v, 'steps', '$', { required: true });
  steps.forEach((s, i) => {
    const sp = `$.steps[${i}]`;
    if (!isObj(s)) { c.add('FIELD_INVALID', sp, 'a step must be an object'); return; }
    c.keys(s, CANONICAL_KEYS.step, sp);
    for (const end of ['from', 'to']) {
      if (s[end] === undefined) c.add('FIELD_REQUIRED', `${sp}.${end}`, `'${end}' is required`);
      else if (!parts.has(s[end])) c.add('NOT_IN_VIEW', `${sp}.${end}`, `'${s[end]}' is not a participant of this flow`);
    }
    c.str(s, 'label', sp, { required: true, max: LABEL_MAX });
    c.oneOf(s, 'kind', sp, STEP_KINDS);
    c.str(s, 'note', sp, { max: DESCRIPTION_MAX });
    if (s.anchor !== undefined) checkAnchor(c, s.anchor, `${sp}.anchor`, ctx.scope);
  });
  const fragments = c.list(v, 'fragments', '$');
  for (const p of analyzeFragments(fragments, steps.length).problems) c.add(p.code, p.path, p.message);
}

function checkClass(c, v, ctx) {
  const ids = new Set();
  const types = c.list(v, 'types', '$', { required: true });
  types.forEach((t, i) => {
    const tp = `$.types[${i}]`;
    if (!isObj(t)) { c.add('FIELD_INVALID', tp, 'a type must be an object'); return; }
    c.keys(t, CANONICAL_KEYS.classType, tp);
    if (t.id === undefined) c.add('FIELD_REQUIRED', `${tp}.id`, "'id' is required");
    else if (!isId(t.id)) c.add('ID_INVALID', `${tp}.id`, "a type 'id' must be lowercase kebab starting with a letter");
    else if (ids.has(t.id)) c.add('CLASS_ITEM_DUPLICATE', `${tp}.id`, `type id '${t.id}' is used twice`);
    else ids.add(t.id);
    c.str(t, 'name', tp, { required: true, max: NAME_MAX });
    c.oneOf(t, 'kind', tp, TYPE_KINDS, { required: true, code: 'KIND_UNKNOWN' });
    c.str(t, 'description', tp, { max: DESCRIPTION_MAX });
    if (t.anchor !== undefined) checkAnchor(c, t.anchor, `${tp}.anchor`, ctx.scope);
    const seen = new Set();
    c.list(t, 'members', tp).forEach((m, j) => {
      const mp = `${tp}.members[${j}]`;
      if (!isObj(m)) { c.add('FIELD_INVALID', mp, 'a member must be an object'); return; }
      c.keys(m, CANONICAL_KEYS.member, mp);
      const named = c.str(m, 'name', mp, { required: true, max: NAME_MAX });
      c.oneOf(m, 'kind', mp, MEMBER_KINDS, { required: true, code: 'KIND_UNKNOWN' });
      c.oneOf(m, 'visibility', mp, VISIBILITIES);
      const signed = c.str(m, 'signature', mp, { max: LABEL_MAX });
      if (m.anchor !== undefined) checkAnchor(c, m.anchor, `${mp}.anchor`, ctx.scope);
      if (!named || (m.signature !== undefined && !signed)) return;
      const key = `${m.name}\u0000${normalizeSignature(m.signature)}`;
      if (seen.has(key)) c.add('CLASS_ITEM_DUPLICATE', mp, `member '${m.name}' appears twice with the same signature in type '${t.id}'`);
      seen.add(key);
    });
  });
  const pairs = new Set();
  c.list(v, 'relations', '$').forEach((r, i) => {
    const rp = `$.relations[${i}]`;
    if (!isObj(r)) { c.add('FIELD_INVALID', rp, 'a relation must be an object'); return; }
    c.keys(r, CANONICAL_KEYS.relation, rp);
    for (const end of ['from', 'to']) {
      if (r[end] === undefined) c.add('FIELD_REQUIRED', `${rp}.${end}`, `'${end}' is required`);
      else if (!ids.has(r[end])) c.add('NOT_IN_VIEW', `${rp}.${end}`, `'${r[end]}' is not a type of this view`);
    }
    c.oneOf(r, 'kind', rp, RELATION_KINDS, { required: true });
    c.str(r, 'label', rp, { max: LABEL_MAX });
    if (r.anchor !== undefined) checkAnchor(c, r.anchor, `${rp}.anchor`, ctx.scope);
    const key = `${r.from}|${r.to}|${r.kind}`;
    if (pairs.has(key)) c.add('CLASS_ITEM_DUPLICATE', rp, `relation ${key} appears twice`);
    pairs.add(key);
  });
}

/** A sequence participant's `type`: `{view, type}` naming a class view of this atlas and one of its type ids. */
function checkTypeRef(c, ref, path, ctx) {
  if (!isObj(ref)) { c.add('FIELD_INVALID', path, "'type' must be {view, type}"); return; }
  c.keys(ref, CANONICAL_KEYS.typeRef, path);
  for (const k of ['view', 'type']) {
    if (ref[k] === undefined) c.add('FIELD_REQUIRED', `${path}.${k}`, `'${k}' is required`);
    else if (!isId(ref[k])) c.add('ID_INVALID', `${path}.${k}`, `'${k}' must be lowercase kebab starting with a letter`);
  }
  if (!isId(ref.view)) return;
  const types = ctx.classTypes.get(ref.view);
  if (!types) c.add('REF_DANGLING', `${path}.view`, `no class view '${ref.view}'`);
  else if (isId(ref.type) && !types.has(ref.type)) c.add('REF_DANGLING', `${path}.type`, `class view '${ref.view}' has no type '${ref.type}'`);
}

function checkSequence(c, v, ctx) {
  const ids = new Set();
  c.list(v, 'participants', '$', { required: true }).forEach((p, i) => {
    const pp = `$.participants[${i}]`;
    if (!isObj(p)) { c.add('FIELD_INVALID', pp, 'a participant must be an object {id, name?, element?, type?}'); return; }
    c.keys(p, CANONICAL_KEYS.participant, pp);
    if (p.id === undefined) c.add('FIELD_REQUIRED', `${pp}.id`, "'id' is required");
    else if (!isId(p.id)) c.add('ID_INVALID', `${pp}.id`, "a participant 'id' must be lowercase kebab starting with a letter");
    else if (ids.has(p.id)) c.add('PARTICIPANT_DUPLICATE', `${pp}.id`, `participant id '${p.id}' is used twice`);
    else ids.add(p.id);
    if (p.element !== undefined && p.type !== undefined) c.add('FIELD_INVALID', pp, 'a participant names at most one of element, type');
    // Neither ref makes an actor, which only its name describes.
    c.str(p, 'name', pp, { required: p.element === undefined && p.type === undefined, max: NAME_MAX });
    if (p.element !== undefined) checkRef(c, p.element, `${pp}.element`, ctx);
    if (p.type !== undefined) checkTypeRef(c, p.type, `${pp}.type`, ctx);
  });
  const messages = c.list(v, 'messages', '$', { required: true });
  messages.forEach((m, i) => {
    const mp = `$.messages[${i}]`;
    if (!isObj(m)) { c.add('FIELD_INVALID', mp, 'a message must be an object'); return; }
    c.keys(m, CANONICAL_KEYS.message, mp);
    for (const end of ['from', 'to']) {
      if (m[end] === undefined) c.add('FIELD_REQUIRED', `${mp}.${end}`, `'${end}' is required`);
      else if (!ids.has(m[end])) c.add('NOT_IN_VIEW', `${mp}.${end}`, `'${m[end]}' is not a participant of this view`);
    }
    c.str(m, 'label', mp, { required: true, max: LABEL_MAX });
    c.oneOf(m, 'kind', mp, MESSAGE_KINDS);
    if (m.call !== undefined) {
      if (!isCallName(m.call)) c.add('FIELD_INVALID', `${mp}.call`, `'call' must be one member name (a symbol segment, at most ${NAME_MAX} characters)`);
      else if (m.kind === 'return') c.add('FIELD_INVALID', `${mp}.call`, 'a return names no call');
    }
    c.str(m, 'note', mp, { max: DESCRIPTION_MAX });
    if (m.anchor !== undefined) checkAnchor(c, m.anchor, `${mp}.anchor`, ctx.scope);
  });
  for (const p of analyzeFragments(c.list(v, 'fragments', '$'), messages.length, 'message').problems) c.add(p.code, p.path, p.message);
}

const tokenIn = (source, id) => new RegExp(`(^|[^A-Za-z0-9_])${id}(?![A-Za-z0-9_])`, 'm').test(source);

// An edge mapping's label: the edge's text as plain words. A '<' reads differently in the backend's DOM and the browser's.
const labelOk = (l) => typeof l === 'string' && l.trim() !== '' && l.length <= LABEL_MAX && !l.includes('<');

/** Whether an `edges` entry passes the from, to and label checks, so the source-matching check can run on it. */
export function edgeMappingOk(e, source) {
  if (!isObj(e)) return false;
  for (const end of [e.from, e.to]) {
    if (typeof end !== 'string' || !MERMAID_ID_RE.test(end) || (typeof source === 'string' && !tokenIn(source, end))) return false;
  }
  return e.label === undefined || labelOk(e.label);
}

function checkSketchEdges(c, v, source, ctx) {
  c.list(v, 'edges', '$').forEach((e, i) => {
    const ep = `$.edges[${i}]`;
    if (!isObj(e)) { c.add('FIELD_INVALID', ep, 'an edge mapping must be {from, to, label?, anchor}'); return; }
    c.keys(e, CANONICAL_KEYS.sketchEdge, ep);
    for (const end of ['from', 'to']) {
      const id = e[end];
      if (id === undefined) { c.add('FIELD_REQUIRED', `${ep}.${end}`, `'${end}' is required`); continue; }
      if (typeof id !== 'string' || !MERMAID_ID_RE.test(id)) c.add('ID_INVALID', `${ep}.${end}`, `'${id}' is not a mappable Mermaid node id (letters, digits, _); an edge from or to [*] can't be anchored`);
      else if (typeof source === 'string' && !tokenIn(source, id)) c.add('SKETCH_NODE_ABSENT', `${ep}.${end}`, `node '${id}' does not appear in the Mermaid source`);
    }
    if (e.label !== undefined && !labelOk(e.label)) c.add('FIELD_INVALID', `${ep}.label`, "'label' must be the edge's text: non-empty plain words, no '<' (leave it out when this is the only edge between the two nodes)");
    if (e.anchor === undefined) c.add('FIELD_REQUIRED', `${ep}.anchor`, "'anchor' is required");
    else checkAnchor(c, e.anchor, `${ep}.anchor`, ctx.scope);
  });
}

function checkSketch(c, v, source, ctx, sc) {
  const nodes = v.nodes;
  if (nodes === undefined) c.add('FIELD_REQUIRED', '$.nodes', "'nodes' is required (an object; may be empty)");
  else if (!isObj(nodes)) c.add('FIELD_INVALID', '$.nodes', "'nodes' must be an object from Mermaid node id to {element} or {anchor}");
  else {
    const entries = Object.entries(nodes);
    if (entries.length > VIEW_ITEMS_MAX) c.add('COUNT_EXCEEDED', '$.nodes', `at most ${VIEW_ITEMS_MAX} mapped nodes`);
    for (const [id, m] of entries) {
      const np = `$.nodes.${id}`;
      if (!MERMAID_ID_RE.test(id)) { c.add('ID_INVALID', np, `'${id}' is not a mappable Mermaid node id (letters, digits, _)`); continue; }
      if (typeof source === 'string' && !tokenIn(source, id)) c.add('SKETCH_NODE_ABSENT', np, `node '${id}' does not appear in the Mermaid source`);
      if (!isObj(m)) { c.add('FIELD_INVALID', np, 'a node mapping must be {element} or {anchor}'); continue; }
      c.keys(m, CANONICAL_KEYS.sketchNode, np);
      const has = ['element', 'anchor'].filter((k) => m[k] !== undefined);
      if (has.length !== 1) { c.add('FIELD_INVALID', np, 'a node mapping has exactly one of element, anchor'); continue; }
      if (has[0] === 'element') checkRef(c, m.element, `${np}.element`, ctx);
      else checkAnchor(c, m.anchor, `${np}.anchor`, ctx.scope);
    }
  }
  checkSketchEdges(c, v, source, ctx);
  if (typeof source === 'string') {
    source.split('\n').forEach((line, i) => {
      if (/^\s*click\s/.test(line)) sc.add('SKETCH_CLICK_DIRECTIVE', `line ${i + 1}`, 'click directives are not allowed: map the node in the view instead');
    });
  }
}

function checkCanvas(c, v, source, ctx, sc) {
  if (v.anchorHashes !== undefined) {
    if (!isObj(v.anchorHashes)) c.add('FIELD_INVALID', '$.anchorHashes', "'anchorHashes' must be an object");
    else {
      for (const [k, h] of Object.entries(v.anchorHashes)) {
        const kp = `$.anchorHashes[${JSON.stringify(k)}]`;
        checkAnchorString(c, k, kp, ctx.scope);
        if (typeof h !== 'string' || !HASH_RE.test(h)) c.add('FIELD_INVALID', kp, 'a hash must be a stamped hash (HASH_RE)');
      }
    }
  }
  if (v.anchorBlobs !== undefined) {
    if (!isObj(v.anchorBlobs)) c.add('FIELD_INVALID', '$.anchorBlobs', "'anchorBlobs' must be an object");
    else {
      for (const [k, b] of Object.entries(v.anchorBlobs)) {
        const kp = `$.anchorBlobs[${JSON.stringify(k)}]`;
        checkAnchorString(c, k, kp, ctx.scope);
        if (typeof b !== 'string' || !BLOB_RE.test(b)) c.add('FIELD_INVALID', kp, 'a blob must be a git blob id (BLOB_RE)');
      }
    }
  }
  if (typeof source !== 'string') return;
  const { elements, anchors } = scanCanvas(source);
  if (elements.length > VIEW_ITEMS_MAX || anchors.length > VIEW_ITEMS_MAX) sc.add('COUNT_EXCEEDED', '$', `at most ${VIEW_ITEMS_MAX} data-atlas-el and ${VIEW_ITEMS_MAX} data-atlas-anchor attributes`);
  elements.forEach((r, i) => checkRef(sc, r, `data-atlas-el[${i}]`, ctx));
  anchors.forEach((a, i) => checkAnchorString(sc, a, `data-atlas-anchor[${i}]`, ctx.scope));
}

function checkView(c, v, fileId, source, ctx, sc) {
  if (!isObj(v)) { c.add('FIELD_INVALID', '$', 'a view must be a JSON object'); return; }
  if (v.id === undefined) c.add('FIELD_REQUIRED', '$.id', "'id' is required");
  else if (!isId(v.id)) c.add('ID_INVALID', '$.id', "'id' must be lowercase kebab starting with a letter");
  else if (v.id !== fileId) c.add('ID_MISMATCH', '$.id', `'id' is '${v.id}' but the file is named '${fileId}'`);
  c.str(v, 'title', '$', { required: true, max: TITLE_MAX });
  c.str(v, 'description', '$', { max: DESCRIPTION_MAX });
  if (v.verifiedAt !== undefined) {
    if (!cleanVerifiedAt(v.verifiedAt)) c.add('FIELD_INVALID', '$.verifiedAt', "'verifiedAt' must be exactly {commit: string|null, at: ISO 8601 date-time, dirty?: true, worktree?: non-empty string, arrangement?: v1:<16 hex>}");
  }
  c.oneOf(v, 'tier', '$', TIERS, { required: true });
  let shape = null;
  if (v.tier === 'schema') {
    c.oneOf(v, 'type', '$', VIEW_TYPES, { required: true });
    if (VIEW_TYPES.includes(v.type)) shape = v.type;
  } else if (TIERS.includes(v.tier)) shape = v.tier;
  if (!shape) return;
  c.keys(v, [...VIEW_COMMON_KEYS, ...VIEW_TIER_KEYS[shape]], '$');
  if (shape === 'map') checkMap(c, v, ctx);
  else if (shape === 'flow') checkFlow(c, v, ctx);
  else if (shape === 'class') checkClass(c, v, ctx);
  else if (shape === 'sequence') checkSequence(c, v, ctx);
  else if (shape === 'sketch') checkSketch(c, v, source, ctx, sc);
  else checkCanvas(c, v, source, ctx, sc);
}

/**
 * All problems of an atlas: the file-level ones `model.problems` already holds (parse errors, sizes, stray files)
 * plus every rule here. `scope` is 'project' or 'cross'. `external`, when given, maps a `project:id` ref to the
 * element it names, or to null when that project's atlas has no such element; a ref it has no entry for (its project
 * was not read, or could not be) is not checked.
 */
export function validateAtlas(model, { scope, external = undefined }) {
  const out = [...model.problems];
  if (out.some((p) => p.code === 'FORMAT_UNSUPPORTED')) return out;
  if (model.elements.size > ELEMENTS_MAX) out.push(problem('COUNT_EXCEEDED', 'elements', '$', `${model.elements.size} elements; at most ${ELEMENTS_MAX}`));
  if (model.views.size > VIEWS_MAX) out.push(problem('COUNT_EXCEEDED', 'views', '$', `${model.views.size} views; at most ${VIEWS_MAX}`));
  // The type ids of each class view, which sequence participants name as `{view, type}`.
  const classTypes = new Map();
  for (const [id, { doc }] of model.views) {
    if (doc?.tier === 'schema' && doc.type === 'class') classTypes.set(id, new Set((Array.isArray(doc.types) ? doc.types : []).map((t) => t?.id).filter(isId)));
  }
  const ctx = { scope, external, elementIds: new Set(model.elements.keys()), viewIds: new Set(model.views.keys()), classTypes };
  // A file that did not parse (doc null) already has its PARSE_ERROR; its id still counts as present.
  for (const [id, { file, doc }] of model.elements) if (doc !== null) checkElement(fileChecker(file, out), doc, id, ctx);
  for (const [id, { file, doc, source, sourceFile }] of model.views) {
    if (doc !== null) checkView(fileChecker(file, out), doc, id, source, ctx, fileChecker(sourceFile ?? file, out));
  }
  return out;
}

/** Problems only about the files of view `id` (its JSON and its source). */
export function viewProblems(problems, model, id) {
  const v = model.views.get(id);
  if (!v) return [];
  return problems.filter((p) => p.file === v.file || (v.sourceFile && p.file === v.sourceFile));
}
