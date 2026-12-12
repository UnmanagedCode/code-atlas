// The atlas model's vocabulary (docs/schema.md). Validation lives in validate.js; serialisation order in CANONICAL_KEYS.
import { ANCHOR_PATH_MAX, ID_MAX, NAME_MAX, PROJECT_NAME_MAX, SYMBOL_MAX } from '../limits.js';

/** The format version atlas.json carries; any other is FORMAT_UNSUPPORTED. */
export const FORMAT_VERSION = 1;

// Element, view, group and canvas ids: lowercase kebab starting with a letter, at most ID_MAX characters.
export const ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const isId = (v) => typeof v === 'string' && v.length <= ID_MAX && ID_RE.test(v);

// A cc project name, as code-wiki's tools accept it. Never contains ':' or '/', so `project:id` and `@project/path` parse.
export const PROJECT_RE = /^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/;
export const isProjectName = (v) => typeof v === 'string' && v.length <= PROJECT_NAME_MAX && PROJECT_RE.test(v);

// A dotted qualified name. A segment is an identifier, optionally `#`-prefixed (a JS private member), with `-` or `::` joining
// further word characters (PowerShell `Get-Thing`, Bash `lib::build`) and one trailing `?`, `!` or `=` (Ruby `valid?`, `name=`).
export const SYMBOL_SEGMENT_RE = /#?[A-Za-z_$][\w$]*(?:(?:-|::)[\w$]+)*[?!=]?/;
export const SYMBOL_RE = new RegExp(`^${SYMBOL_SEGMENT_RE.source}(?:\\.${SYMBOL_SEGMENT_RE.source})*$`);
export const isSymbol = (v) => typeof v === 'string' && v.length <= SYMBOL_MAX && SYMBOL_RE.test(v);
// A sequence message's `call`: the one member name the caller's body must call, as a single symbol segment.
const CALL_RE = new RegExp(`^${SYMBOL_SEGMENT_RE.source}$`);
export const isCallName = (v) => typeof v === 'string' && v.length <= NAME_MAX && CALL_RE.test(v);

// A stamped body hash: the current scheme carries the `v2:` marker (`t1:` for a text-match anchor, docs/anchors.md → Hash); an unmarked one is the old scheme (docs/anchors.md →
// Old-scheme hashes), compared only through the old-scheme hash and never written.
export const HASH_RE = /^(?:v2:|t1:)?[0-9a-f]{16}$/;
export const LEGACY_HASH_RE = /^[0-9a-f]{16}$/;
// A git blob id (SHA-1, 40 hex): the stamped file's bytes, from which a later check recovers what changed.
export const BLOB_RE = /^[0-9a-f]{40}$/;
// A view's arrangement hash, as a stamp records it (docs/anchors.md → Arrangement); written by src/model/arrangement.js.
export const ARRANGEMENT_RE = /^v1:[0-9a-f]{16}$/;
// A transition entry's `base`: the fingerprint of the base item it was written against (src/model/transition.js itemHash).
export const ITEM_HASH_RE = /^v1:[0-9a-f]{16}$/;
export const isLegacyHash = (h) => typeof h === 'string' && LEGACY_HASH_RE.test(h);

// An ISO 8601 UTC-or-offset date-time with seconds, as `Date.prototype.toISOString` writes it (fraction optional).
export const ISO_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
export const isIsoTime = (v) => typeof v === 'string' && ISO_TIME_RE.test(v) && !Number.isNaN(Date.parse(v));

/** A stored `verifiedAt` exactly as the schema allows it, or null for any other value. */
export function cleanVerifiedAt(va) {
  if (!va || typeof va !== 'object' || Array.isArray(va)) return null;
  if (Object.keys(va).some((k) => !CANONICAL_KEYS.verifiedAt.includes(k))) return null;
  if (!(va.commit === null || typeof va.commit === 'string') || !isIsoTime(va.at)) return null;
  if (va.dirty !== undefined && va.dirty !== true) return null;
  if (va.worktree !== undefined && (typeof va.worktree !== 'string' || va.worktree === '')) return null;
  if (va.arrangement !== undefined && !(typeof va.arrangement === 'string' && ARRANGEMENT_RE.test(va.arrangement))) return null;
  return { commit: va.commit, at: va.at, ...(va.dirty ? { dirty: true } : {}), ...(va.worktree ? { worktree: va.worktree } : {}), ...(va.arrangement ? { arrangement: va.arrangement } : {}) };
}

// A Mermaid node id a sketch may map: identifier characters only, so a token boundary is unambiguous.
export const MERMAID_ID_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const KINDS = ['actor', 'ui', 'service', 'module', 'store', 'queue', 'external'];
export const TIERS = ['schema', 'sketch', 'canvas'];
export const VIEW_TYPES = ['map', 'flow', 'class', 'sequence'];
export const FLOW_STYLES = ['sequence', 'swimlane'];
export const STEP_KINDS = ['sync', 'async', 'reply'];
/** A sequence view's message kinds (docs/sequence-views.md). */
export const MESSAGE_KINDS = ['sync', 'async', 'return'];
export const FRAGMENT_KINDS = ['alt', 'opt', 'loop'];
export const GROUP_KINDS = ['boundary', 'layer'];
export const ATLAS_SCOPES = ['project', 'cross'];
export const MODES = ['in-tree', 'out-of-tree', 'absent'];
/** What a definition is, as `MemberFact.kind` and `TypeFact.kind` say it (docs/code-facts.md). */
export const DEFINITION_KINDS = [
  'class', 'interface', 'struct', 'enum', 'trait', 'protocol', 'record', 'union', 'module', 'namespace', 'delegate',
  'type-alias', 'function', 'method', 'constructor', 'field', 'property', 'constant', 'event', 'variable', 'macro',
];
/** The kinds that are types: their definitions own members. */
export const TYPE_KINDS = ['class', 'interface', 'struct', 'enum', 'trait', 'protocol', 'record', 'union', 'module'];
/** The kinds a class-view member may have: every kind facts reports for a member of a type. */
export const MEMBER_KINDS = DEFINITION_KINDS.filter((k) => !TYPE_KINDS.includes(k) && k !== 'namespace');
export const VISIBILITIES = ['public', 'protected', 'private', 'internal', 'package'];
/** How one class-view type relates to another (docs/class-views.md); `uses` is the uses/depends relation. */
export const RELATION_KINDS = ['inherits', 'implements', 'composes', 'aggregates', 'uses'];
/** The kinds of change a transition makes to an element, a view or a piece of one, as replies and the viewer name them. */
export const CHANGE_KINDS = ['added', 'removed', 'changed'];

/** Why an anchor path is refused, or null when it is a clean relative POSIX path. */
export function anchorPathProblem(p) {
  if (typeof p !== 'string' || p === '') return 'must be a non-empty string';
  if (p.length > ANCHOR_PATH_MAX) return `must be at most ${ANCHOR_PATH_MAX} characters`;
  if (p.startsWith('/')) return 'must be relative (no leading /)';
  if (p.includes('\\')) return 'must use / separators (no \\)';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return 'must not contain control characters';
  for (const seg of p.split('/')) {
    if (seg === '') return 'must not contain an empty segment';
    if (seg === '.' || seg === '..') return 'must not contain . or .. segments';
    if (seg.toLowerCase() === '.git') return 'must not reach into .git';
  }
  return null;
}

// Key order a stored document is written in (src/store/files.js). Also the set of keys each object may carry.
export const CANONICAL_KEYS = {
  meta: ['atlas', 'title'],
  element: ['id', 'kind', 'name', 'description', 'technology', 'tags', 'anchors', 'drill'],
  anchor: ['project', 'path', 'symbol', 'hash', 'blob'],
  view: ['id', 'title', 'description', 'tier', 'type', 'style', 'verifiedAt', 'nodes', 'groups', 'edges', 'participants', 'steps', 'messages', 'fragments', 'types', 'relations', 'anchorHashes', 'anchorBlobs'],
  verifiedAt: ['commit', 'at', 'dirty', 'worktree', 'arrangement'],
  group: ['id', 'label', 'kind', 'members', 'groups'],
  edge: ['from', 'to', 'label', 'technology'],
  step: ['from', 'to', 'label', 'kind', 'note', 'anchor'],
  participant: ['id', 'name', 'element', 'type'],
  typeRef: ['view', 'type'],
  message: ['from', 'to', 'label', 'kind', 'call', 'note', 'anchor'],
  fragment: ['kind', 'label', 'first', 'last', 'else'],
  fragmentElse: ['at', 'label'],
  classType: ['id', 'name', 'kind', 'description', 'anchor', 'members'],
  member: ['name', 'kind', 'visibility', 'signature', 'anchor'],
  relation: ['from', 'to', 'kind', 'label', 'anchor'],
  sketchNode: ['element', 'anchor'],
  sketchEdge: ['from', 'to', 'label', 'anchor'],
  transition: ['id', 'title', 'description', 'links', 'elements', 'views'],
  transitionEntry: ['base', 'put', 'source', 'delete'],
  transitionLink: ['worktree', 'transition'],
};

// The view keys each tier (and schema type) may carry beyond the common ones.
export const VIEW_COMMON_KEYS = ['id', 'title', 'description', 'tier', 'verifiedAt'];
export const VIEW_TIER_KEYS = {
  map: ['type', 'nodes', 'groups', 'edges'],
  flow: ['type', 'style', 'participants', 'steps', 'fragments'],
  class: ['type', 'types', 'relations'],
  sequence: ['type', 'participants', 'messages', 'fragments'],
  sketch: ['nodes', 'edges'],
  canvas: ['anchorHashes', 'anchorBlobs'],
};

/** The sibling source extension per tier; schema views have none. */
export const SOURCE_EXT = { sketch: 'mmd', canvas: 'html' };
