// Serves the built viewer (frontend/dist). Only asset-shaped names are served, every read stays inside the real dist
// directory, and there is no SPA fallback: the viewer's state lives in the query string, never the path.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_DIST = fileURLToPath(new URL('../../frontend/dist', import.meta.url));

/**
 * The names the viewer build emits: files at the dist root (`index.html`, and `frontend/public/` files such as
 * `theme-init.js`), `assets/*` and `toolkit/*`. No `.map` file, no dot segment, no `%`.
 */
export const ASSET_RE = /^\/((?:assets\/|toolkit\/)?[A-Za-z0-9_][A-Za-z0-9._-]*\.(html|js|css|svg|woff2?))$/;

const MIME = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

const NOT_BUILT = 'Code Atlas: the UI is not built. Run npm install (or npm run prepare) in the plugin checkout.\n';

async function realInside(root, rel) {
  try {
    const real = await fs.realpath(path.join(root, rel));
    if (!real.startsWith(root + path.sep)) return null;
    return (await fs.stat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

/** True when `distDir` holds the built entry page. */
export async function uiBuilt(distDir) {
  try { return (await fs.stat(path.join(distDir, 'index.html'))).isFile(); } catch { return false; }
}

/**
 * The response for `pathname` from `distDir`: `{status, type, body}`. `/` is `index.html`; a missing `index.html` is a
 * plain-text 503 for an HTML name; any other name not matching ASSET_RE, or not a file inside the real dist directory, is 404.
 */
export async function serveAsset(distDir, pathname) {
  const m = ASSET_RE.exec(pathname === '/' ? '/index.html' : pathname);
  let root;
  try { root = await fs.realpath(distDir); } catch { root = null; }
  if (!m) return { status: 404, type: 'text/plain; charset=utf-8', body: 'not found\n' };
  const file = root && await realInside(root, m[1]);
  if (!file) {
    if (m[2] === 'html' && !(await uiBuilt(distDir))) return { status: 503, type: 'text/plain; charset=utf-8', body: NOT_BUILT };
    return { status: 404, type: 'text/plain; charset=utf-8', body: 'not found\n' };
  }
  return { status: 200, type: MIME[m[2]], body: await fs.readFile(file) };
}
