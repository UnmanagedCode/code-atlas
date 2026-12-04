// Runs every scenarios/*.mjs (or those named on argv), each against a freshly seeded world, once per theme (light, dark)
// in its own browser context. A scenario FAILS on: a CSP violation, a page error, a console error, a request to another
// origin, or a response >= 400 it did not declare with ctx.allow(). Screenshots go to out/<scenario>-<NN>-<step>-<theme>.png.
// Needs `npm run prepare` first (frontend/dist) and CC_PROJECTS_ROOT exported; embedded scenarios also need a
// code-conductor checkout (CC_CHECKOUT, else $CC_PROJECTS_ROOT/code-conductor).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BROWSER } from './resolve.mjs';
import { PREFIX, startHost } from './host.mjs';

const { bootServer, launchBrowser } = await import(BROWSER);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const outDir = path.join(here, 'out');

for (const f of ['frontend/dist/index.html', 'frontend/dist/toolkit/atlas.js']) {
  if (!fs.existsSync(path.join(repoRoot, f))) { console.error(`${f} is missing: run npm run prepare first`); process.exit(2); }
}
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const names = fs.readdirSync(path.join(here, 'scenarios')).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).filter((n) => !wanted.length || wanted.includes(n)).sort();

// cc's host files, which 404 standalone by design.
const HOST_URLS = /\/pluginBridge\.js$|\/pluginTheme\.css$/;
// The world's own failures: ledger's machine is down (seed.mjs), so every read of it is a 502.
const WORLD_ERRORS = [{ status: 502, match: /\/api\/(atlas|view|check)\?project=ledger\b/ }];

async function runOnce(name, theme, srv, browser) {
  const mod = await import(`./scenarios/${name}.mjs`);
  const meta = mod.options ?? {};
  const host = meta.embedded ? await startHost(srv.url) : null;
  const problems = [];
  const allowed = [...WORLD_ERRORS];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: theme, ...(meta.context ?? {}) });
  try {
    await context.addInitScript(() => {
      window.__violations = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`));
      // Standalone there is no bridge: capture cc.internal link clicks the way it would claim them.
      if (window.top === window) {
        window.__opened ??= [];
        document.addEventListener('click', (e) => {
          if (document.documentElement.hasAttribute('data-cc-link-host')) return; // the embedded host's bridge claims it
          const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
          if (!a || e.defaultPrevented) return;
          if (new URL(a.href).host === 'cc.internal') { e.preventDefault(); window.__opened.push(a.href); }
        });
      }
    });
    const page = await context.newPage();
    const origin = new URL(host?.url ?? srv.url).origin;
    page.on('pageerror', (e) => problems.push(`page error: ${e.stack ?? e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      if (!host && /pluginBridge|pluginTheme/.test(text)) return;
      if (/^Failed to load resource/.test(text)) return; // judged by the response check
      problems.push(`console error: ${text}`);
    });
    page.on('request', (r) => {
      const u = r.url();
      if (/^(data|blob|about):/.test(u)) return;
      if (new URL(u).origin !== origin) problems.push(`request to another origin: ${u}`);
    });
    page.on('response', (r) => {
      if (r.status() < 400) return;
      const u = r.url();
      if (!host && HOST_URLS.test(new URL(u).pathname)) return;
      if (allowed.some((a) => a.status === r.status() && a.match.test(u))) return;
      problems.push(`HTTP ${r.status()} ${u}`);
    });

    let n = 0;
    const appFrame = () => (host ? page.frames().find((f) => new URL(f.url()).pathname.startsWith(`${PREFIX}/`) && !f.url().includes('/canvas')) : page.mainFrame());
    const ctx = {
      name, theme, page, host,
      /** Opens the viewer at `query` (`?project=…`) and waits for its header. */
      open: async (query = '') => {
        if (host) await page.goto(`${host.url}/?q=${encodeURIComponent(query)}`);
        else await page.goto(`${srv.url}/${query}`);
        await ctx.app().getByRole('heading', { level: 1, name: 'Code Atlas' }).waitFor();
      },
      app: () => appFrame(),
      /** The canvas frame, when one is shown. */
      canvas: () => page.frames().find((f) => f.url().includes('/canvas?')),
      opened: () => page.evaluate(() => window.__opened ?? []),
      search: () => appFrame().evaluate(() => location.search),
      allow: (status, match) => allowed.push({ status, match }),
      shot: async (step) => {
        await page.evaluate(() => document.fonts?.ready).catch(() => {});
        const file = path.join(outDir, `${name}-${String(++n).padStart(2, '0')}-${step}-${theme}.png`);
        await page.screenshot({ path: file, animations: 'disabled' });
        console.log(`  screenshot: ${path.relative(repoRoot, file)}`);
      },
      check: (cond, what) => { if (!cond) throw new Error(`${name} (${theme}): ${what}`); console.log(`  ok: ${what}`); },
    };
    try {
      await mod.default(ctx);
    } catch (e) {
      await page.screenshot({ path: path.join(outDir, `${name}-FAILED-${theme}.png`) }).catch(() => {});
      throw e;
    }
    for (const frame of page.frames()) {
      const v = await frame.evaluate(() => window.__violations ?? []).catch(() => []);
      for (const x of v) problems.push(`CSP violation in ${frame.url()}: ${x}`);
    }
    if (problems.length) throw new Error(`${name} (${theme}): ${problems.length} problem(s):\n    ${problems.join('\n    ')}`);
  } finally {
    await context.close();
    await host?.close();
  }
}

let failed = 0;
const srv = await bootServer({ cwd: repoRoot, entry: 'harness/playwright/serve.mjs', sandbox: { dirs: { ATLAS_HARNESS_DIR: 'world' } } });
const browser = await launchBrowser({ headless: true });
try {
  for (const name of names) {
    for (const theme of ['light', 'dark']) {
      console.log(`▶ ${name} (${theme})`);
      try { await runOnce(name, theme, srv, browser); console.log(`✔ ${name} (${theme})`); } catch (e) { failed++; console.log(`✖ ${e.message}`); }
    }
  }
} finally {
  await browser.close();
  await srv.close();
}
console.log(failed ? `\n${failed} scenario run(s) FAILED` : `\nall ${names.length} scenario(s) passed in light and dark`);
process.exit(failed ? 1 : 0);
