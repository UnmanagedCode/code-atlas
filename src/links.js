// Links that open the code-editor plugin at a file and line, in its `code-links` convention's encoding.

/** `abs` with `A–Z a–z 0–9 / . _ -` raw and every other UTF-8 byte as %XX. */
export function encodeCcPath(abs) {
  let out = '';
  for (const b of Buffer.from(abs, 'utf8')) {
    const ch = String.fromCharCode(b);
    out += /[A-Za-z0-9/._-]/.test(ch) ? ch : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** The code-editor link for absolute path `abs` at 1-based `line`; `endLine` only when past `line`. */
export function editorLink(abs, line, endLine = null) {
  const range = endLine && endLine > line ? `&ccEndLine=${endLine}` : '';
  return `http://cc.internal/#plugin/code-editor/?ccPath=${encodeCcPath(abs)}&ccLine=${line}${range}`;
}
