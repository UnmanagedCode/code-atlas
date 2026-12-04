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

const PAGE = (src) => `<!doctype html><html lang="en" data-cc-link-host="cc.internal"><head><meta charset="utf-8"><title>cc host</title>
<link rel="stylesheet" href="/pluginTheme.css"><style>html,body{margin:0;height:100%;background:var(--background)}iframe{display:block;border:0;width:100%;height:100%}</style>
<script>
  var mq = matchMedia('(prefers-color-scheme: dark)');
  document.documentElement.classList.toggle('dark', mq.matches);
  window.__opened = []; window.__route = null;
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || e.data.cc !== 1) return;
    if (e.data.type === 'openLink') window.__opened.push(e.data.href);
    if (e.data.type === 'route') window.__route = e.data.path;
  });
</script></head><body><iframe id="plugin" title="Code Atlas" src=${JSON.stringify(src)}></iframe></body></html>`;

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
      return res.end(PAGE(`${PREFIX}/${url.searchParams.get('q') ?? ''}`));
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
