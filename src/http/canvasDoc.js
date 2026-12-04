// The composed canvas document (docs/canvas.md → The composed document). The fragment is trusted markup
// (docs/security.md); every other text is escaped.

/** The canvas response's policy, exactly as docs/canvas.md states it. */
export const CANVAS_CSP = "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-ancestors 'self'";

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

const head = (title) => [
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '<meta charset="utf-8">',
  `<title>${escapeHtml(title)}</title>`,
  '<link rel="stylesheet" href="../../pluginTheme.css">',
  '<link rel="stylesheet" href="toolkit/atlas.css">',
  '<script src="toolkit/atlas.js"></script>',
  '</head>',
].join('\n');

/** The document for one canvas view: host theme, toolkit css, toolkit script, then the agent's fragment verbatim. */
export function composeCanvas({ title, source }) {
  return `${head(title)}\n<body class="atlas-canvas">${source}</body>\n</html>\n`;
}

/** A small page in place of a canvas that cannot be shown: the message as text, in the toolkit's look. */
export function canvasError(message) {
  return `${head('Canvas unavailable')}\n<body class="atlas-canvas"><p class="atlas-empty">${escapeHtml(message)}</p></body>\n</html>\n`;
}
