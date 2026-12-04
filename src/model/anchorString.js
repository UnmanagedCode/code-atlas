// The anchor string form `[@<project>/]<path>[#<symbol>]` (docs/schema.md → Anchor string form): canvas
// `data-atlas-anchor` values, `anchorHashes` keys and status `ref`s. In <path>, `%`, `#` and a leading `@` are
// percent-encoded; the first raw `#` ends the path.

const encodePath = (p) => p.replace(/%/g, '%25').replace(/#/g, '%23').replace(/^@/, '%40');

/**
 * The string form of `{project?, path, symbol?}`.
 * @param {{project?: string, path: string, symbol?: string}} anchor
 */
export function formatAnchor({ project, path, symbol }) {
  return `${project ? `@${project}/` : ''}${encodePath(path)}${symbol ? `#${symbol}` : ''}`;
}

/**
 * `{project?, path, symbol?}` from a string, or `{error}` when it is not in the string form. Only the shape is checked
 * here; the path, symbol and project rules are validate.js's.
 */
export function parseAnchor(s) {
  if (typeof s !== 'string' || s === '') return { error: 'must be a non-empty string' };
  let rest = s;
  let project;
  if (rest.startsWith('@')) {
    const slash = rest.indexOf('/');
    if (slash < 2) return { error: 'a project prefix is @<project>/' };
    project = rest.slice(1, slash);
    rest = rest.slice(slash + 1);
  }
  const hash = rest.indexOf('#');
  const rawPath = hash === -1 ? rest : rest.slice(0, hash);
  const symbol = hash === -1 ? undefined : rest.slice(hash + 1);
  if (/%(?!25|23|40)/i.test(rawPath)) return { error: 'a % in the path must be written %25' };
  const path = rawPath.replace(/%(25|23|40)/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  if (symbol === '') return { error: 'an empty symbol after #' };
  return { ...(project ? { project } : {}), path, ...(symbol ? { symbol } : {}) };
}

/**
 * The identity of an anchor's location: what two anchors share when they point at the same code.
 * @param {{project?: string, path: string, symbol?: string}} a
 */
export const anchorKey = (a) => formatAnchor({ project: a.project, path: a.path, symbol: a.symbol });
