// Embedded mode: a stand-in for cc's page that frames the plugin, as code-editor's harness does. It serves cc's REAL
// pluginBridge.js and a /pluginTheme.css composed like cc's (Geist @font-face rules + themeTokens.css, fonts under
// /pluginTheme/fonts/), and proxies /plugins/code-atlas/* to the backend. It records what the bridge reports:
// window.__opened (openLink hrefs) and window.__route (the reported route). Needs a code-conductor checkout with its
// node_modules: $CC_CHECKOUT, else $CC_PROJECTS_ROOT/code-conductor.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const checkout = process.env.CC_CHECKOUT || path.join(process.env.CC_PROJECTS_ROOT ?? '', 'code-conductor');
const BRIDGE = path.join(checkout, 'web/src/features/views/pluginBridge.js');
const TOKENS = path.join(checkout, 'web/src/themeTokens.css');
const FONTS = { geist: path.join(checkout, 'node_modules/@fontsource-variable/geist'), 'geist-mono': path.join(checkout, 'node_modules/@fontsource-variable/geist-mono') };
export const PREFIX = '/plugins/code-atlas';

function themeCss() {
  const faces = Object.entries(FONTS).map(([seg, dir]) => fs.readFileSync(path.join(dir, 'index.css'), 'utf8').replace(/url\(\.\/files\/([^)]+)\)/g, (_m, f) => `url(pluginTheme/fonts/${seg}/${f})`));
  return [...faces, '/* cc:tokens */', fs.readFileSync(TOKENS, 'utf8')].join('\n');
}

/** The page: the plugin's frame filling the window, or (with `dock`) cc's split layout around it. */
const PAGE = (src, dock) => `<!doctype html><html lang="en" data-cc-link-host="cc.internal"><head><meta charset="utf-8"><title>cc host</title>
<link rel="stylesheet" href="/pluginTheme.css"><style>html,body{margin:0;height:100%;background:var(--background)}iframe{display:block;border:0;width:100%;height:100%}iframe[hidden]{display:none}</style>
<script>
  var mq = matchMedia('(prefers-color-scheme: dark)');
  document.documentElement.classList.toggle('dark', mq.matches);
  window.__opened = []; window.__route = null;
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || e.data.cc !== 1) return;
    if (e.data.type === 'openLink') window.__opened.push(e.data.href);
    if (e.data.type === 'route') window.__route = e.data.path;
  });
</script></head><body>${dock ? DOCKED_BODY(src, dock) : `<iframe id="plugin" title="Code Atlas" src=${JSON.stringify(src)}></iframe>`}</body></html>`;

// cc's split (PluginView): a session beside a bordered column holding a bar and the host the frame fills absolutely.
const DOCKED_BODY = (src, { width, barPx, hidden }) => `<style>
body{display:flex}[data-session]{flex:1;min-width:0;background:var(--muted)}
[data-plugin-column]{display:flex;flex-direction:column;box-sizing:border-box;width:${width}px}
[data-plugin-section]{display:flex;flex:1;flex-direction:column;min-height:0;border-left:1px solid var(--border);box-sizing:border-box}
[data-plugin-bar]{box-sizing:border-box;height:${barPx}px;flex:none;border-bottom:1px solid var(--border)}
[data-plugin-host]{position:relative;flex:1;min-height:0}
[data-plugin-host] iframe{position:absolute;inset:0;width:100%;height:100%}
</style><div data-session></div><div data-plugin-column><section data-plugin-section><header data-plugin-bar></header><div data-plugin-host>
<iframe id="plugin" title="Code Atlas" src=${JSON.stringify(src)}${hidden ? ' hidden' : ''}></iframe></div></section></div>`;

export async function startHost(backendUrl) {
  for (const f of [BRIDGE, TOKENS, FONTS.geist]) if (!fs.existsSync(f)) throw new Error(`embedded mode needs ${f} (set CC_CHECKOUT to a code-conductor checkout with node_modules)`);
  const target = new URL(backendUrl);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/pluginBridge.js') { res.setHeader('content-type', 'text/javascript'); return res.end(fs.readFileSync(BRIDGE)); }
    if (url.pathname === '/pluginTheme.css') { res.setHeader('content-type', 'text/css'); return res.end(themeCss()); }
    const font = /^\/pluginTheme\/fonts\/(geist|geist-mono)\/([a-z0-9-]+\.woff2)$/.exec(url.pathname);
    if (font) { res.setHeader('content-type', 'font/woff2'); return res.end(fs.readFileSync(path.join(FONTS[font[1]], 'files', font[2]))); }
    if (url.pathname === '/') {
      res.setHeader('content-type', 'text/html');
      const width = Number(url.searchParams.get('dock')) || 0;
      return (width ? dockConstants() : Promise.resolve(null)).then((c) => res.end(PAGE(`${PREFIX}/${url.searchParams.get('q') ?? ''}`, width ? { width, barPx: c.barPx, hidden: url.searchParams.get('hidden') === '1' } : null)), (e) => { res.statusCode = 500; res.end(String(e.message)); });
    }
    if (url.pathname === PREFIX || url.pathname.startsWith(`${PREFIX}/`)) {
      const upstream = http.request({
        host: target.hostname, port: target.port, method: req.method, path: (url.pathname.slice(PREFIX.length) || '/') + url.search,
        headers: { ...req.headers, 'x-forwarded-prefix': PREFIX },
      }, (up) => { res.writeHead(up.statusCode ?? 502, up.headers); up.pipe(res); });
      upstream.on('error', () => { res.statusCode = 502; res.end('bad gateway'); });
      return req.pipe(upstream);
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

/**
 * cc's dock sizes, read from its source so the harness follows them: the split's default and minimum width, the rail's
 * width (web/src/features/views/dockLayout.ts) and the bar above the frame (`--header-height` in web/src/index.css, px).
 * Lazy: a standalone run never needs cc's sources.
 */
export async function dockConstants() {
  const layout = path.join(checkout, 'web/src/features/views/dockLayout.ts');
  const css = path.join(checkout, 'web/src/index.css');
  if (!fs.existsSync(layout) || !fs.existsSync(css)) throw new Error(`docked mode needs ${layout} and ${css}`);
  const m = await import(layout);
  const rem = /--header-height:\s*([\d.]+)rem/.exec(fs.readFileSync(css, 'utf8'));
  if (!rem) throw new Error(`no --header-height in rem found in ${css}`);
  for (const k of ['DOCK_PANEL_DEFAULT_WIDTH', 'DOCK_PANEL_MIN_WIDTH', 'DOCK_RAIL_WIDTH']) if (!Number.isFinite(m[k])) throw new Error(`${layout} no longer exports ${k}`);
  return { defaultWidth: m.DOCK_PANEL_DEFAULT_WIDTH, minWidth: m.DOCK_PANEL_MIN_WIDTH, railWidth: m.DOCK_RAIL_WIDTH, barPx: Number(rem[1]) * 16 };
}

/**
 * Puts the docked host page in one of cc's column states (PluginView, plugins.ts):
 * - `split`: the column at `width`, the frame shown;
 * - `full`: the column fills the row, the session is hidden;
 * - `rail`: the column is a strip of `railWidth`, the section stays laid out at `width` under visibility:hidden, the frame keeps its size;
 * - `hidden`: the column and the frame are display:none (a keep-alive plugin's frame is hidden, never unloaded).
 */
export function setDock(page, state, width, railWidth) {
  return page.evaluate(([st, w, rail]) => {
    const col = document.querySelector('[data-plugin-column]');
    const sec = col.querySelector('[data-plugin-section]');
    const frame = document.getElementById('plugin');
    const session = document.querySelector('[data-session]');
    col.style.cssText = ''; sec.style.cssText = ''; session.style.display = '';
    // cc puts border-l on the section in split only: full drops it (below).
    frame.hidden = st === 'hidden';
    if (st === 'split') col.style.width = `${w}px`;
    if (st === 'full') { col.style.flex = '1'; col.style.width = 'auto'; session.style.display = 'none'; sec.style.borderLeft = '0'; }
    if (st === 'rail') {
      col.style.width = `${rail}px`; col.style.overflow = 'clip'; col.style.position = 'relative';
      sec.style.cssText = `visibility:hidden;position:absolute;top:0;bottom:0;left:100%;width:${w}px`;
    }
    if (st === 'hidden') col.style.display = 'none';
  }, [state, width, railWidth]);
}
