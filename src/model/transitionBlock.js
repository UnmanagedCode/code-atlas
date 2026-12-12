// The planner's hand-over (docs/protocol.md → The block): one fenced `atlas-transition` block per transition in a plan,
// holding the exact calls that build it. Pure: parses and checks the block's shape; the calls' own arguments are
// checked by the operations that replay them (src/transitionOps.js).
import { ATLAS_SCOPES, isId } from './schema.js';

/** The fence info string of a transition block. */
export const BLOCK_INFO = 'atlas-transition';
/** The tools a block's calls may name, with the arguments each takes. */
export const BLOCK_TOOLS = {
  put_elements: ['elements'],
  put_view: ['view', 'source'],
  delete: ['elements', 'views'],
};
const BLOCK_KEYS = ['id', 'title', 'description', 'atlas', 'links', 'calls'];
/** Arguments that pick a target: the block's call carries none, its target is the import's. */
const TARGET_KEYS = ['atlas', 'project', 'worktree', 'transition'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The bodies of every `atlas-transition` fenced block in `text` (CommonMark fences: three or more backticks or tildes,
 * closed by a run of the same character at least as long). A text with no such fence whose trimmed form is a JSON
 * object is one bare block.
 */
export function blockBodies(text) {
  const lines = text.split(/\r?\n/);
  const bodies = [];
  let open = null;
  for (const line of lines) {
    if (open) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === open.fence[0] && close[1].length >= open.fence.length) {
        if (open.ours) bodies.push(open.lines.join('\n'));
        open = null;
      } else open.lines.push(line);
      continue;
    }
    const start = line.match(/^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/);
    if (start) open = { fence: start[1], ours: start[2] === BLOCK_INFO, lines: [] };
  }
  if (open?.ours) bodies.push(open.lines.join('\n'));
  if (!bodies.length && /^\s*\{/.test(text)) bodies.push(text);
  return bodies;
}

/** Why block `b` (parsed JSON) is not a transition block, or null. */
function blockError(b) {
  if (!isObj(b)) return 'is not a JSON object';
  const extra = Object.keys(b).filter((k) => !BLOCK_KEYS.includes(k));
  if (extra.length) return `has unknown key(s) ${extra.join(', ')} (a block holds ${BLOCK_KEYS.join(', ')})`;
  if (!isId(b.id)) return 'needs an id (lowercase kebab)';
  if (typeof b.title !== 'string' || b.title.trim() === '') return 'needs a title';
  if (b.description !== undefined && typeof b.description !== 'string') return 'description must be a string';
  if (b.atlas !== undefined && !ATLAS_SCOPES.includes(b.atlas)) return `atlas must be one of ${ATLAS_SCOPES.join(', ')}`;
  if (b.links !== undefined && b.atlas !== 'cross') return 'links are for a cross-atlas transition ("atlas": "cross") only';
  if (!Array.isArray(b.calls)) return 'needs calls: a list of put_elements, put_view and delete calls';
  for (const [i, c] of b.calls.entries()) {
    if (!isObj(c)) return `calls[${i}] is not an object`;
    const args = BLOCK_TOOLS[c.tool];
    if (!args) return `calls[${i}].tool must be one of ${Object.keys(BLOCK_TOOLS).join(', ')}`;
    const target = Object.keys(c).filter((k) => TARGET_KEYS.includes(k));
    if (target.length) return `calls[${i}] names its target (${target.join(', ')}): a block's calls take the import's target`;
    const extra = Object.keys(c).filter((k) => k !== 'tool' && !args.includes(k));
    if (extra.length) return `calls[${i}] (${c.tool}) takes ${args.join(', ')}, not ${extra.join(', ')}`;
  }
  return null;
}

/**
 * The transition block of `text` (a plan, or a bare block): `{block}`, or `{error}`. Either way `blocks` lists the ids
 * of the blocks found (null for one whose id cannot be read), so a caller can name the one it meant. `id` picks a block
 * when `text` holds several.
 */
export function parseBlocks(text, id = undefined) {
  const parsed = blockBodies(text).map((body) => {
    try { return { doc: JSON.parse(body) }; } catch (e) { return { message: e.message }; }
  });
  const blocks = parsed.map((p) => (isObj(p.doc) && typeof p.doc.id === 'string' ? p.doc.id : null));
  const fail = (error) => ({ error, blocks });
  if (!parsed.length) return fail(`no \`\`\`${BLOCK_INFO} block in the text`);
  let pick;
  if (id !== undefined) {
    const at = blocks.indexOf(id);
    if (at < 0) return fail(`no ${BLOCK_INFO} block with id '${id}'`);
    pick = parsed[at];
  } else {
    if (parsed.length > 1) return fail(`${parsed.length} ${BLOCK_INFO} blocks in the text: name one with id`);
    pick = parsed[0];
  }
  if (!('doc' in pick)) return fail(`the ${BLOCK_INFO} block is not valid JSON: ${pick.message}`);
  const why = blockError(pick.doc);
  if (why) return fail(`the ${BLOCK_INFO} block ${why}`);
  return { block: pick.doc, blocks };
}
