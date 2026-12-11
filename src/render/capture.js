// One screenshot of one view's stage, as the viewer draws it in a headless Chromium (docs/architecture.md → Rendering).
import { CC_FETCH_TIMEOUT_MS, RENDER_TIMEOUT_MS } from '../limits.js';
import { DATA_ROUTES } from '../http/rest.js';
import { Refusal } from '../refusals.js';
import { renderSize } from './budget.js';
import { HOST_ASSET_RE, hostAssetUrl } from './hostAssets.js';

const STAGE = '.atlas-view-stage';
const SETTLED = `${STAGE}[data-atlas-render="ready"], ${STAGE}[data-atlas-render="error"]`;
// Expressions run in the page (this module has no DOM types).
const FONTS_READY = 'document.fonts.ready.then(() => true)';
const CANVAS_OVERFLOWS = 'document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth';
// What a drawn map, flow or sketch publishes: its natural size (`<w>x<h>`), the zoom its fit drew at, and whether that
// fit could not show it whole (the viewer's minimum zoom). null for a canvas, an error, an empty map.
const PICTURE = `(() => {
  const e = document.querySelector('${STAGE} [data-atlas-picture]');
  return e ? { picture: e.getAttribute('data-atlas-picture'), zoom: e.getAttribute('data-atlas-zoom'), cropped: e.hasAttribute('data-atlas-cropped') } : null;
})()`;
const PICTURE_RE = /^([1-9]\d*)x([1-9]\d*)$/;
// Resize-and-reload passes a render may take: one, plus one more when the picture's size changed between loads.
const RESIZES_MAX = 2;

/** Width and height from a PNG's IHDR chunk. */
export const pngSize = (png) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

/** One GET of a host asset from cc, abandoned after `ms` (a cc that accepts but never answers must not stall a render). */
function ccGet(fetchHost, url, ms) {
  const signal = AbortSignal.timeout(ms);
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    fetchHost(url, { signal }).then(resolve, reject);
  });
}

/** True when cc answers its theme sheet with 200 in time: only then are cc's tokens and fonts borrowed. */
async function ccServesTheme(fetchHost, ccUrl, ms) {
  try { return (await ccGet(fetchHost, hostAssetUrl(ccUrl, '/pluginTheme.css'), ms)).status === 200; } catch { return false; }
}

/** Fulfils the page's requests for cc's host assets from cc itself; any failure or delay there falls through to the backend's 404. */
async function routeHostAssets(context, origin, ccUrl, fetchHost, ms) {
  await context.route((u) => u.origin === origin && HOST_ASSET_RE.test(u.pathname), async (route) => {
    try {
      const res = await ccGet(fetchHost, hostAssetUrl(ccUrl, new URL(route.request().url()).pathname), ms);
      if (res.status !== 200) return await route.fallback();
      return await route.fulfill({ status: 200, headers: { 'content-type': res.headers.get('content-type') ?? 'application/octet-stream' }, body: Buffer.from(await res.arrayBuffer()) });
    } catch {
      return await route.fallback();
    }
  });
}

/** Serves every backend data route from `respond(url)`; a null answer aborts the request, so no page request reaches a fresh read. */
async function routeData(context, origin, respond) {
  await context.route((u) => u.origin === origin && DATA_ROUTES.has(u.pathname), async (route) => {
    const r = respond(route.request().url());
    if (r) return await route.fulfill(r);
    return await route.abort();
  });
}

/**
 * `capture({url, viewport: {width, height}, theme, ccUrl, respond})` → `{png, width, height, state, overflow, fonts, scale}`: the
 * stage of the viewer page at `url`, once it reports `ready` or `error`. A stage that publishes its picture's size is
 * then resized to `renderSize` of it and reloaded, so its first fit happens at that size. The picture is read again
 * after each reload: a changed size is resized for once more, and one still changing is RENDER_FAILED. `scale` is the
 * zoom the page reports its fit drew at (null when the final page shows no picture). `overflow`: a canvas larger than
 * its frame, or a picture the fit could not show whole; null for a view with neither.
 * Refuses RENDER_FAILED (`details.phase`) when `timeoutMs` runs out or the browser fails mid-render. A cc that does not
 * answer within `hostTimeoutMs` counts as not serving its theme.
 */
export function createCapture({ pool, fetchHost = fetch, timeoutMs = RENDER_TIMEOUT_MS, hostTimeoutMs = CC_FETCH_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  return async function capture({ url, viewport, theme, ccUrl, respond }) {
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
      const fonts = ccUrl && (await ccServesTheme(fetchHost, ccUrl, hostTimeoutMs)) ? 'cc' : 'fallback';
      // This render owns its context: it closes it however it ends, including when the budget ran out while it was being made.
      const own = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: theme, reducedMotion: 'reduce' });
      context = own;
      try {
        abort.signal.throwIfAborted();
        own.setDefaultTimeout(0);
        if (fonts === 'cc') await routeHostAssets(own, origin, ccUrl, fetchHost, hostTimeoutMs);
        if (respond) await routeData(own, origin, respond);
        const page = await own.newPage();
        await page.goto(url, { waitUntil: 'load' });
        phase = 'settle';
        const stage = page.locator(STAGE);
        await page.waitForSelector(SETTLED);
        let state = await stage.getAttribute('data-atlas-render');
        let drawn = null;
        let sizedFor = null;
        for (let resizes = 0; ; resizes++) {
          drawn = state === 'ready' ? await page.evaluate(PICTURE) : null;
          const picture = drawn?.picture ?? '';
          const m = PICTURE_RE.exec(picture);
          if (!m) { drawn = null; break; }
          if (picture === sizedFor) break;
          if (resizes === RESIZES_MAX) throw new Refusal('RENDER_FAILED', `the picture's size kept changing between loads (${sizedFor}, then ${picture})`, { phase: 'settle' });
          const fit = renderSize({ width: Number(m[1]), height: Number(m[2]) });
          sizedFor = picture;
          await page.setViewportSize({ width: fit.width, height: fit.height });
          await page.reload({ waitUntil: 'load' });
          await page.waitForSelector(SETTLED);
          state = await stage.getAttribute('data-atlas-render');
        }
        const canvas = page.frames().find((f) => f.url().includes('/canvas?'));
        await page.evaluate(FONTS_READY);
        const scale = drawn ? Number(drawn.zoom) : null;
        if (drawn && !(scale > 0)) throw new Error(`the picture published no zoom (data-atlas-zoom ${JSON.stringify(drawn.zoom)})`);
        let overflow = drawn ? drawn.cropped : null;
        if (canvas) {
          await canvas.evaluate(FONTS_READY);
          overflow = await canvas.evaluate(CANVAS_OVERFLOWS);
        }
        phase = 'capture';
        const png = await stage.screenshot({ animations: 'disabled', caret: 'hide' });
        return { png, ...pngSize(png), state, overflow, fonts, scale };
      } finally {
        await own.close().catch(() => {});
      }
    };

    try {
      return await Promise.race([pool.run(render, { onPhase: (p) => { phase = p; }, signal: abort.signal }), timedOut]);
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw new Refusal('RENDER_FAILED', `the render failed while ${phase}: ${String(e?.message ?? e).split('\n')[0]}`, { phase });
    } finally {
      clearTimer(timer);
    }
  };
}
