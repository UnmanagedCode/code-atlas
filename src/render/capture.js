// One screenshot of one view's stage, as the viewer draws it in a headless Chromium (docs/architecture.md → Rendering).
import { RENDER_TIMEOUT_MS } from '../limits.js';
import { Refusal } from '../refusals.js';
import { HOST_ASSET_RE, hostAssetUrl } from './hostAssets.js';

const STAGE = '.atlas-view-stage';
const SETTLED = `${STAGE}[data-atlas-render="ready"], ${STAGE}[data-atlas-render="error"]`;
// Expressions run in the page (this module has no DOM types).
const FONTS_READY = 'document.fonts.ready.then(() => true)';
const CANVAS_OVERFLOWS = 'document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth';

/** Width and height from a PNG's IHDR chunk. */
export const pngSize = (png) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

/** True when cc answers its theme sheet with 200: only then are cc's tokens and fonts borrowed. */
async function ccServesTheme(fetchHost, ccUrl) {
  try { return (await fetchHost(hostAssetUrl(ccUrl, '/pluginTheme.css'))).status === 200; } catch { return false; }
}

/** Fulfils the page's requests for cc's host assets from cc itself; any failure there falls through to the backend's 404. */
async function routeHostAssets(context, origin, ccUrl, fetchHost) {
  await context.route((u) => u.origin === origin && HOST_ASSET_RE.test(u.pathname), async (route) => {
    try {
      const res = await fetchHost(hostAssetUrl(ccUrl, new URL(route.request().url()).pathname));
      if (res.status !== 200) return await route.fallback();
      return await route.fulfill({ status: 200, headers: { 'content-type': res.headers.get('content-type') ?? 'application/octet-stream' }, body: Buffer.from(await res.arrayBuffer()) });
    } catch {
      return await route.fallback();
    }
  });
}

/**
 * `capture({url, viewport: {width, height}, theme, ccUrl})` → `{png, width, height, state, overflow, fonts}`: the stage
 * of the viewer page at `url`, once it reports `ready` or `error`. `overflow` is for a canvas only (null otherwise).
 * Refuses RENDER_FAILED (`details.phase`) when `timeoutMs` runs out or the browser fails mid-render.
 */
export function createCapture({ pool, fetchHost = fetch, timeoutMs = RENDER_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  return async function capture({ url, viewport, theme, ccUrl }) {
    const abort = new AbortController();
    let phase = 'queue';
    let context = null;
    const timer = setTimer(() => {
      abort.abort(new Refusal('RENDER_FAILED', `the render did not finish within ${timeoutMs} ms (stopped at: ${phase})`, { phase }));
      context?.close().catch(() => {});
    }, timeoutMs);
    const timedOut = new Promise((_, reject) => abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true }));
    timedOut.catch(() => {});

    const render = async (browser) => {
      phase = 'load';
      const origin = new URL(url).origin;
      const fonts = ccUrl && (await ccServesTheme(fetchHost, ccUrl)) ? 'cc' : 'fallback';
      context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: theme, reducedMotion: 'reduce' });
      context.setDefaultTimeout(0);
      if (fonts === 'cc') await routeHostAssets(context, origin, ccUrl, fetchHost);
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'load' });
      phase = 'settle';
      const stage = page.locator(STAGE);
      await page.waitForSelector(SETTLED);
      const state = await stage.getAttribute('data-atlas-render');
      const canvas = page.frames().find((f) => f.url().includes('/canvas?'));
      await page.evaluate(FONTS_READY);
      let overflow = null;
      if (canvas) {
        await canvas.evaluate(FONTS_READY);
        overflow = await canvas.evaluate(CANVAS_OVERFLOWS);
      }
      phase = 'capture';
      const png = await stage.screenshot({ animations: 'disabled', caret: 'hide' });
      return { png, ...pngSize(png), state, overflow, fonts };
    };

    try {
      return await Promise.race([pool.run(render, { onPhase: (p) => { phase = p; }, signal: abort.signal }), timedOut]);
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw new Refusal('RENDER_FAILED', `the render failed while ${phase}: ${String(e?.message ?? e).split('\n')[0]}`, { phase });
    } finally {
      clearTimer(timer);
      await context?.close().catch(() => {});
    }
  };
}
