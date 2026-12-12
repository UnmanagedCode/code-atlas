// The atlas's on-disk layout (docs/storage.md): a file set ↔ the model, and the canonical serialisation every write uses.
import { CANVAS_SOURCE_BYTES_MAX, ELEMENT_BYTES_MAX, META_BYTES_MAX, SKETCH_SOURCE_BYTES_MAX, TRANSITION_BYTES_MAX, VIEW_BYTES_MAX } from '../limits.js';
import { CANONICAL_KEYS, FORMAT_VERSION, SOURCE_EXT } from '../model/schema.js';
import { problem } from '../model/validate.js';

/** Names inside an atlas directory that are part of the layout; anything else is never read or written. ops.sh mirrors it. */
export const ATLAS_FILE_RE = /^(?:atlas\.json|elements\/[a-z][a-z0-9-]*\.json|views\/[a-z][a-z0-9-]*\.(?:json|mmd|html)|transitions\/[a-z][a-z0-9-]*\.json)$/;

const CAPS = { meta: META_BYTES_MAX, element: ELEMENT_BYTES_MAX, view: VIEW_BYTES_MAX, mmd: SKETCH_SOURCE_BYTES_MAX, html: CANVAS_SOURCE_BYTES_MAX, transition: TRANSITION_BYTES_MAX };

export const elementFile = (id) => `elements/${id}.json`;
export const transitionFile = (id) => `transitions/${id}.json`;
export const viewFile = (id) => `views/${id}.json`;
export const sourceFile = (id, tier) => (SOURCE_EXT[tier] ? `views/${id}.${SOURCE_EXT[tier]}` : null);

/** The byte cap of an atlas file, by its name. */
export function capFor(rel) {
  const c = classify(rel);
  return c ? CAPS[c.kind] : 0;
}

function classify(rel) {
  if (rel === 'atlas.json') return { kind: 'meta' };
  const t = rel.match(/^transitions\/([a-z][a-z0-9-]*)\.json$/);
  if (t) return { kind: 'transition', id: t[1] };
  const m = rel.match(/^(elements|views)\/([a-z][a-z0-9-]*)\.(json|mmd|html)$/);
  if (!m) return null;
  if (m[1] === 'elements') return { kind: 'element', id: m[2] };
  return m[3] === 'json' ? { kind: 'view', id: m[2] } : { kind: m[3], id: m[2] };
}

/**
 * The model from a file set: `files` is `[{rel, text}]`, with `{rel, size, tooLarge: true}` for a file over the
 * read cap and `{rel, escaped: true}` for one whose link leads outside the atlas. Returns
 * `{meta, elements: Map, views: Map, problems, transitions: Map}`; a document that does not parse is kept with
 * `doc: null` and, when its bytes were read, `raw` (its text). `transitions` maps id → `{file, doc, problems}`: a
 * transition file's own PARSE_ERROR, TOO_LARGE or FILE_UNEXPECTED stays there, never in the atlas's `problems`.
 */
export function fromFiles(files) {
  const problems = [];
  const elements = new Map();
  const views = new Map();
  const transitions = new Map();
  const sources = new Map(); // rel → text
  let meta = null;
  const parse = (rel, text, out = problems) => {
    try {
      const v = JSON.parse(text);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
      out.push(problem('PARSE_ERROR', rel, '$', 'the file must hold a JSON object'));
    } catch (e) {
      out.push(problem('PARSE_ERROR', rel, '$', `not valid JSON: ${e.message}`));
    }
    return null;
  };
  const entry = (rel, text, tooBig) => {
    const doc = tooBig ? null : parse(rel, text);
    return { file: rel, doc, ...(doc === null && typeof text === 'string' ? { raw: text } : {}) };
  };
  for (const f of files) {
    const c = classify(f.rel);
    if (!c) continue;
    if (c.kind === 'transition') {
      const own = [];
      if (f.escaped) own.push(problem('FILE_UNEXPECTED', f.rel, '$', 'links outside the atlas directory; ignored'));
      else {
        const size = f.tooLarge ? f.size : Buffer.byteLength(f.text);
        if (size > CAPS.transition) own.push(problem('TOO_LARGE', f.rel, '$', `${size} bytes; at most ${CAPS.transition}`));
      }
      transitions.set(c.id, { file: f.rel, doc: own.length ? null : parse(f.rel, f.text, own), problems: own });
      continue;
    }
    if (f.escaped) { problems.push(problem('FILE_UNEXPECTED', f.rel, '$', 'links outside the atlas directory; ignored')); continue; }
    const size = f.tooLarge ? f.size : Buffer.byteLength(f.text);
    const tooBig = size > CAPS[c.kind];
    if (tooBig) problems.push(problem('TOO_LARGE', f.rel, '$', `${size} bytes; at most ${CAPS[c.kind]}`));
    if (c.kind === 'meta') meta = tooBig ? null : parse(f.rel, f.text);
    else if (c.kind === 'element') elements.set(c.id, entry(f.rel, f.text, tooBig));
    else if (c.kind === 'view') views.set(c.id, { ...entry(f.rel, f.text, tooBig), source: null, sourceFile: null });
    else sources.set(f.rel, tooBig ? null : f.text);
  }
  if (meta) {
    if (meta.atlas !== FORMAT_VERSION) problems.push(problem('FORMAT_UNSUPPORTED', 'atlas.json', '$.atlas', `atlas format ${JSON.stringify(meta.atlas)} is not supported; this code-atlas reads format ${FORMAT_VERSION}`));
    for (const k of Object.keys(meta)) if (!CANONICAL_KEYS.meta.includes(k)) problems.push(problem('KEY_UNKNOWN', 'atlas.json', `$.${k}`, `unknown key '${k}'`));
    if (meta.title !== undefined && typeof meta.title !== 'string') problems.push(problem('FIELD_INVALID', 'atlas.json', '$.title', "'title' must be a string"));
  } else if (!files.some((f) => f.rel === 'atlas.json') && (elements.size || views.size)) {
    problems.push(problem('META_MISSING', 'atlas.json', '$', 'atlas.json is missing; the next write creates it'));
  }
  for (const [id, v] of views) {
    const tier = v.doc?.tier;
    const want = sourceFile(id, tier);
    for (const ext of Object.values(SOURCE_EXT)) {
      const rel = `views/${id}.${ext}`;
      if (!sources.has(rel)) continue;
      if (rel === want) { v.source = sources.get(rel); v.sourceFile = rel; } else if (v.doc) problems.push(problem('SOURCE_UNEXPECTED', rel, '$', `a ${tier} view has no ${ext} source; ignored`));
      sources.delete(rel);
    }
    if (want && v.doc && !v.sourceFile) problems.push(problem('SOURCE_MISSING', v.file, '$', `a ${tier} view needs its source in ${want}`));
  }
  for (const rel of sources.keys()) problems.push(problem('FILE_UNEXPECTED', rel, '$', 'a view source without its view JSON; ignored'));
  return { meta, elements, views, problems, transitions };
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** `o` with `keys` first in that order, then any other keys sorted. */
function order(o, keys, nested = {}) {
  if (!isObj(o)) return o;
  const out = {};
  const rest = Object.keys(o).filter((k) => !keys.includes(k)).sort();
  for (const k of [...keys, ...rest]) if (o[k] !== undefined) out[k] = nested[k] ? nested[k](o[k]) : o[k];
  return out;
}
const each = (fn) => (v) => (Array.isArray(v) ? v.map(fn) : v);
const sortedMap = (fn) => (v) => (isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, fn(v[k])])) : v);

const anchor = (a) => order(a, CANONICAL_KEYS.anchor);
const group = (g) => order(g, CANONICAL_KEYS.group, { groups: each(group) });
const canonView = (v) => order(v, CANONICAL_KEYS.view, {
  verifiedAt: (va) => order(va, CANONICAL_KEYS.verifiedAt),
  nodes: (n) => (Array.isArray(n) ? n : sortedMap((m) => order(m, CANONICAL_KEYS.sketchNode, { anchor }))(n)),
  groups: each(group),
  // A sketch's edges map anchors; a map's are plain.
  edges: each((e) => (v.tier === 'sketch' ? order(e, CANONICAL_KEYS.sketchEdge, { anchor }) : order(e, CANONICAL_KEYS.edge))),
  // A flow's participants are element refs; a sequence view's are objects.
  participants: each((p) => order(p, CANONICAL_KEYS.participant, { type: (t) => order(t, CANONICAL_KEYS.typeRef) })),
  steps: each((s) => order(s, CANONICAL_KEYS.step, { anchor })),
  messages: each((m) => order(m, CANONICAL_KEYS.message, { anchor })),
  types: each((t) => order(t, CANONICAL_KEYS.classType, { anchor, members: each((m) => order(m, CANONICAL_KEYS.member, { anchor })) })),
  relations: each((r) => order(r, CANONICAL_KEYS.relation, { anchor })),
  fragments: each((f) => order(f, CANONICAL_KEYS.fragment, { else: each((e) => order(e, CANONICAL_KEYS.fragmentElse)) })),
  anchorHashes: sortedMap((h) => h),
  anchorBlobs: sortedMap((b) => b),
});
const canonElement = (e) => order(e, CANONICAL_KEYS.element, { anchors: each(anchor) });
const canonEntry = (put) => (e) => order(e, CANONICAL_KEYS.transitionEntry, { put });
const canonTransition = (t) => order(t, CANONICAL_KEYS.transition, {
  links: sortedMap((l) => order(l, CANONICAL_KEYS.transitionLink)),
  elements: sortedMap(canonEntry(canonElement)),
  views: sortedMap(canonEntry(canonView)),
});

const write = (v) => `${JSON.stringify(v, null, 2)}\n`;

/** Canonical text of each document kind: schema key order, 2-space indent, trailing newline. */
export const serialize = {
  meta: (m) => write(order(m, CANONICAL_KEYS.meta)),
  element: (e) => write(canonElement(e)),
  view: (v) => write(canonView(v)),
  transition: (t) => write(canonTransition(t)),
};
