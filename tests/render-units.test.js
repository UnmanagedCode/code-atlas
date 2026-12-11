import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { mkTmp } from './_fixtures.js';
import { INSTALL_HINT, PATH_BROWSERS, createBrowserPool, launchChromium, resolveOnPath } from '../src/render/browser.js';
import { RENDER_MARGIN, renderSize, visualTokens } from '../src/render/budget.js';
import { createCapture, pngSize } from '../src/render/capture.js';
import { RENDER_FILE_RE, writeRender } from '../src/render/files.js';
import { HOST_ASSET_RE, hostAssetUrl } from '../src/render/hostAssets.js';
import { CANVAS_CSP } from '../src/http/canvasDoc.js';
import { snapshotResponder } from '../src/render/snapshot.js';
import { RENDERS_KEEP, RENDER_MAX_EDGE, RENDER_MAX_TOKENS, RENDER_MIN_SCALE } from '../src/limits.js';

const sep = path.delimiter;

test('resolveOnPath: the first name found in the first PATH directory holding it; null when none', () => {
  const have = new Set(['/b/chromium-browser', '/a/google-chrome', '/b/google-chrome']);
  const exe = (f) => have.has(f);
  assert.equal(resolveOnPath(PATH_BROWSERS, `/a${sep}/b`, exe), '/b/chromium-browser', 'name order beats directory order');
  assert.equal(resolveOnPath(['google-chrome'], `/a${sep}/b`, exe), '/a/google-chrome');
  assert.equal(resolveOnPath(PATH_BROWSERS, `/c${sep}`, exe), null);
});

/** A playwright-core stand-in whose launch results come from `outcomes` (an Error to throw, else the browser). */
const fakePlaywright = (outcomes) => {
  const launches = [];
  return { launches, load: async () => ({ chromium: { launch: async (opts) => { launches.push(opts); const o = outcomes.shift(); if (o instanceof Error) throw o; return o; } } }) };
};
const NOT_FOUND = new Error("browserType.launch: Executable doesn't exist at /x/chrome");

test('launchChromium: the managed build is tried first, with no executablePath', async () => {
  const browser = { id: 1 };
  const pw = fakePlaywright([browser]);
  assert.equal(await launchChromium({ loadPlaywright: pw.load, pathVar: '' }), browser);
  assert.equal(pw.launches.length, 1);
  assert.equal(pw.launches[0].executablePath, undefined);
  assert.equal(pw.launches[0].headless, true);
});

test('launchChromium: a missing managed build falls back to the first PATH browser', async () => {
  const browser = { id: 2 };
  const pw = fakePlaywright([NOT_FOUND, browser]);
  const got = await launchChromium({ loadPlaywright: pw.load, pathVar: '/bin', executable: (f) => f === '/bin/google-chrome-stable' || f === '/bin/google-chrome' });
  assert.equal(got, browser);
  assert.equal(pw.launches[1].executablePath, '/bin/google-chrome-stable');
});

test('launchChromium: nothing installed refuses RENDER_UNAVAILABLE naming what was tried and the install command', async () => {
  const pw = fakePlaywright([NOT_FOUND]);
  await assert.rejects(launchChromium({ loadPlaywright: pw.load, pathVar: '/bin', executable: () => false }), (e) => {
    assert.equal(e.code, 'RENDER_UNAVAILABLE');
    assert.equal(e.details.install, INSTALL_HINT);
    assert.equal(e.details.tried.length, 1 + PATH_BROWSERS.length);
    for (const n of PATH_BROWSERS) assert.ok(e.details.tried.some((t) => t.includes(n)), n);
    return true;
  });
});

test('launchChromium: a launch failure that is not "not installed" is RENDER_UNAVAILABLE with the log, and no PATH fallback', async () => {
  const pw = fakePlaywright([new Error('libnss3.so: cannot open shared object file')]);
  await assert.rejects(launchChromium({ loadPlaywright: pw.load, pathVar: '/bin', executable: () => true }), (e) => {
    assert.equal(e.code, 'RENDER_UNAVAILABLE');
    assert.match(e.details.log, /libnss3/);
    return true;
  });
  assert.equal(pw.launches.length, 1);
});

test('launchChromium: a PATH browser that fails to launch is RENDER_UNAVAILABLE with the log', async () => {
  const pw = fakePlaywright([NOT_FOUND, new Error('crashed on start')]);
  await assert.rejects(launchChromium({ loadPlaywright: pw.load, pathVar: '/bin', executable: (f) => f === '/bin/chromium' }), (e) => e.code === 'RENDER_UNAVAILABLE' && /crashed/.test(e.details.log) && e.details.tried.includes('/bin/chromium'));
});

/** A fake browser: records `close`, lets a test fire `disconnected`. */
const fakeBrowser = () => {
  const b = { closed: 0, handlers: [], on: (ev, fn) => { if (ev === 'disconnected') b.handlers.push(fn); }, close: async () => { b.closed++; } };
  b.disconnect = () => b.handlers.forEach((h) => h());
  return b;
};
/** A manual timer: `fire()` runs what was scheduled; `cleared` counts the cancellations. */
const manualTimers = () => {
  const m = { pending: new Map(), cleared: 0, next: 1, delays: [] };
  m.set = (fn, ms) => { const id = m.next++; m.delays.push(ms); m.pending.set(id, fn); return id; };
  m.clear = (id) => { if (m.pending.delete(id)) m.cleared++; };
  m.fire = () => { const fns = [...m.pending.values()]; m.pending.clear(); fns.forEach((f) => f()); };
  return m;
};
const flush = () => new Promise((r) => setImmediate(r));

test('pool: two runs share one launch', async () => {
  const launched = [];
  const pool = createBrowserPool({ launch: async () => { const b = fakeBrowser(); launched.push(b); return b; }, idleMs: 5, ...(() => { const m = manualTimers(); return { setTimer: m.set, clearTimer: m.clear }; })() });
  const seen = [];
  await pool.run(async (b) => seen.push(b));
  await pool.run(async (b) => seen.push(b));
  assert.equal(launched.length, 1);
  assert.equal(seen[0], seen[1]);
});

test('pool: a disconnected browser is relaunched by the next run', async () => {
  const launched = [];
  const m = manualTimers();
  const pool = createBrowserPool({ launch: async () => { const b = fakeBrowser(); launched.push(b); return b; }, idleMs: 5, setTimer: m.set, clearTimer: m.clear });
  await pool.run(async () => {});
  launched[0].disconnect();
  await pool.run(async () => {});
  assert.equal(launched.length, 2);
});

test('pool: the browser closes after idleMs without a run, and a run in between postpones that', async () => {
  const launched = [];
  const m = manualTimers();
  const pool = createBrowserPool({ launch: async () => { const b = fakeBrowser(); launched.push(b); return b; }, idleMs: 777, setTimer: m.set, clearTimer: m.clear });
  await pool.run(async () => {});
  assert.deepEqual(m.delays, [777]);
  await pool.run(async () => {});
  assert.equal(m.cleared, 1, 'the second run cancels the first idle timer');
  assert.equal(launched[0].closed, 0);
  m.fire();
  await flush();
  assert.equal(launched[0].closed, 1);
  await pool.run(async () => {});
  assert.equal(launched.length, 2, 'a run after the idle close launches again');
});

test('pool: close() closes the browser and cancels the idle timer; a second close is harmless', async () => {
  const launched = [];
  const m = manualTimers();
  const pool = createBrowserPool({ launch: async () => { const b = fakeBrowser(); launched.push(b); return b; }, idleMs: 5, setTimer: m.set, clearTimer: m.clear });
  await pool.run(async () => {});
  await pool.close();
  await pool.close();
  assert.equal(launched[0].closed, 1);
  assert.equal(m.pending.size, 0);
});

test('pool: runs are serialised, and a queued run whose signal aborted never runs', { timeout: 3000 }, async () => {
  const m = manualTimers();
  const pool = createBrowserPool({ launch: async () => fakeBrowser(), idleMs: 5, setTimer: m.set, clearTimer: m.clear });
  const order = [];
  let release;
  const first = pool.run(async () => { order.push('first start'); await new Promise((r) => { release = r; }); order.push('first end'); });
  await flush();
  const abort = new AbortController();
  const second = pool.run(async () => { order.push('second'); }, { signal: abort.signal });
  const third = pool.run(async () => { order.push('third'); });
  await flush();
  assert.deepEqual(order, ['first start'], 'the others wait for the first');
  abort.abort(new Error('gave up'));
  release();
  await first;
  await assert.rejects(second, /gave up/);
  await third;
  assert.deepEqual(order, ['first start', 'first end', 'third']);
});

test('pool: a failing launch rejects the run and the next run tries again', async () => {
  let n = 0;
  const m = manualTimers();
  const pool = createBrowserPool({ launch: async () => { if (++n === 1) throw new Error('no browser'); return fakeBrowser(); }, idleMs: 5, setTimer: m.set, clearTimer: m.clear });
  await assert.rejects(pool.run(async () => {}), /no browser/);
  await pool.run(async () => {});
  assert.equal(n, 2);
});

test('pool: onPhase reports queue, then launch', async () => {
  const m = manualTimers();
  const pool = createBrowserPool({ launch: async () => fakeBrowser(), idleMs: 5, setTimer: m.set, clearTimer: m.clear });
  const phases = [];
  await pool.run(async () => {}, { onPhase: (p) => phases.push(p) });
  assert.deepEqual(phases, ['queue', 'launch']);
});

test('writeRender keeps the newest RENDERS_KEEP renders by name and leaves foreign files alone', async (t) => {
  const dataDir = mkTmp(t);
  const dir = path.join(dataDir, 'renders');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine');
  fs.writeFileSync(path.join(dir, '1-abcd-old-light.png'), 'foreign shape');
  const keep = 3;
  const paths = [];
  for (let i = 0; i < 6; i++) paths.push(await writeRender(dataDir, { view: 'v', theme: 'dark', png: Buffer.from([i]), nowMs: 1_700_000_000_000 + i, keep }));
  const left = fs.readdirSync(dir).sort();
  assert.deepEqual(left.filter((n) => RENDER_FILE_RE.test(n)), paths.slice(3).map((p) => path.basename(p)));
  assert.ok(left.includes('notes.txt') && left.includes('1-abcd-old-light.png'));
  assert.ok(RENDERS_KEEP >= 1);
});

test('writeRender creates the renders directory and names files by time, view and theme', async (t) => {
  const dataDir = mkTmp(t);
  const file = await writeRender(dataDir, { view: 'my-view', theme: 'light', png: Buffer.from('x'), nowMs: 1_700_000_000_123 });
  assert.equal(path.dirname(file), path.join(dataDir, 'renders'));
  assert.match(path.basename(file), RENDER_FILE_RE);
  assert.ok(path.basename(file).startsWith('1700000000123-'));
  assert.ok(path.basename(file).endsWith('-my-view-light.png'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'x');
});

test('hostAssetUrl maps exactly the two host paths, and keeps a base path on cc', () => {
  assert.equal(hostAssetUrl('http://cc:1', '/pluginTheme.css'), 'http://cc:1/pluginTheme.css');
  assert.equal(hostAssetUrl('http://cc:1/', '/pluginTheme/fonts/a.woff2'), 'http://cc:1/pluginTheme/fonts/a.woff2');
  assert.equal(hostAssetUrl('http://cc:1/base', '/pluginTheme.css'), 'http://cc:1/base/pluginTheme.css');
  for (const p of ['/pluginBridge.js', '/assets/index.js', '/pluginTheme', '/pluginTheme/', '/pluginThemeX.css', '/x/pluginTheme.css', '/api/health']) {
    assert.equal(hostAssetUrl('http://cc:1', p), null, p);
    assert.equal(HOST_ASSET_RE.test(p), false, p);
  }
});

test('pngSize reads the IHDR dimensions', () => {
  const png = Buffer.alloc(33);
  png.writeUInt32BE(1630, 16);
  png.writeUInt32BE(950, 20);
  assert.deepEqual(pngSize(png), { width: 1630, height: 950 });
});

// A fake Chromium page/context for capture: records what it was asked (`log.steps` in order) and answers from its options.
// `picture` is what the stage publishes: null (none, as for a canvas), `<w>x<h>` (drawn at zoom 0.5, whole) or
// `{picture, zoom, cropped}`; an array gives one value per read, the last repeating.
function fakeStack({ ccStatus = 200, settle = async () => {}, frames = [], state = 'ready', newContext = null, picture = null } = {}) {
  const log = { context: null, closed: 0, routes: 0, handlers: [], pages: 0, gotos: [], screenshots: 0, steps: [] };
  const stage = { getAttribute: async () => state, screenshot: async () => { log.screenshots++; log.steps.push('screenshot'); const b = Buffer.alloc(33); b.writeUInt32BE(10, 16); b.writeUInt32BE(20, 20); return b; } };
  const page = {
    goto: async (u) => { log.gotos.push(u); }, locator: () => stage, waitForSelector: async (...a) => { log.steps.push('settle'); return settle(...a); },
    evaluate: async (expr) => {
      if (!/data-atlas-picture/.test(String(expr))) return true;
      log.pictureReads = (log.pictureReads ?? 0) + 1;
      const p = Array.isArray(picture) ? picture[Math.min(log.pictureReads, picture.length) - 1] : picture;
      return typeof p === 'string' ? { picture: p, zoom: '0.5', cropped: false } : p;
    },
    setViewportSize: async (size) => { log.steps.push(['viewport', size]); },
    reload: async () => { log.steps.push('reload'); },
    frames: () => frames,
  };
  const context = { setDefaultTimeout() {}, route: async (match, handler) => { log.routes++; log.handlers.push(handler); (log.matchers ??= []).push(match); }, newPage: async () => { log.pages++; return page; }, close: async () => { log.closed++; } };
  const browser = { newContext: async (o) => { log.context = o; return newContext ? newContext(context) : context; } };
  const pool = { run: (fn, { onPhase, signal } = {}) => { onPhase?.('queue'); onPhase?.('launch'); return fn(browser); } };
  const fetchHost = async () => ({ status: ccStatus, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) });
  return { log, pool, fetchHost, browser, context };
}
const ARGS = { url: 'http://127.0.0.1:9/?project=p&view=v', viewport: { width: 1920, height: 1080 }, theme: 'dark', ccUrl: 'http://cc' };

test('capture: opens the page in a context with the theme and viewport, and returns the stage image with its size', async () => {
  const s = fakeStack();
  const r = await createCapture({ pool: s.pool, fetchHost: s.fetchHost })(ARGS);
  assert.deepEqual([s.log.context.colorScheme, s.log.context.viewport, s.log.context.deviceScaleFactor], ['dark', { width: 1920, height: 1080 }, 1]);
  assert.deepEqual([r.width, r.height, r.state, r.fonts, r.overflow], [10, 20, 'ready', 'cc', null]);
  assert.deepEqual(s.log.gotos, [ARGS.url]);
  assert.equal(s.log.closed, 1, 'the context is closed');
});

test('capture: cc theme routes are installed only when cc serves its theme sheet; else fonts are "fallback"', async () => {
  const up = fakeStack();
  await createCapture({ pool: up.pool, fetchHost: up.fetchHost })(ARGS);
  assert.equal(up.log.routes, 1);
  const down = fakeStack({ ccStatus: 404 });
  const r = await createCapture({ pool: down.pool, fetchHost: down.fetchHost })(ARGS);
  assert.deepEqual([down.log.routes, r.fonts], [0, 'fallback']);
  const throwing = fakeStack();
  const r2 = await createCapture({ pool: throwing.pool, fetchHost: async () => { throw new Error('ECONNREFUSED'); } })(ARGS);
  assert.equal(r2.fonts, 'fallback');
});

test('capture: the stage state is reported as the page marks it, and a canvas frame reports its overflow', async () => {
  const canvasFrame = (overflows) => ({ url: () => 'http://127.0.0.1:9/canvas?view=v', evaluate: async (fn) => (/scrollHeight/.test(String(fn)) ? overflows : true) });
  for (const overflows of [true, false]) {
    const s = fakeStack({ state: 'error', frames: [{ url: () => 'http://127.0.0.1:9/' }, canvasFrame(overflows)] });
    const r = await createCapture({ pool: s.pool, fetchHost: s.fetchHost })(ARGS);
    assert.deepEqual([r.state, r.overflow], ['error', overflows]);
  }
});

// Invariant: the image is taken at budget size after a fresh fit.
test('capture: a stage with a picture is resized to renderSize and reloaded before the screenshot', async () => {
  const s = fakeStack({ picture: '2453x2316' });
  await createCapture({ pool: s.pool, fetchHost: s.fetchHost })(ARGS);
  const fit = renderSize({ width: 2453, height: 2316 });
  assert.deepEqual(s.log.steps, ['settle', ['viewport', { width: fit.width, height: fit.height }], 'reload', 'settle', 'screenshot']);
});

// Invariant: the reported scale is the zoom the picture is drawn at (what the page's fit reports), and overflow says
// whether that fit could show it whole.
test('capture: scale is the zoom the page drew at; overflow is whether the picture was cropped', async () => {
  const whole = fakeStack({ picture: { picture: '1400x1132', zoom: '0.8875', cropped: false } });
  const a = await createCapture({ pool: whole.pool, fetchHost: whole.fetchHost })(ARGS);
  assert.deepEqual([a.scale, a.overflow], [0.8875, false]);
  assert.notEqual(a.scale, renderSize({ width: 1400, height: 1132 }).scale, 'the drawn zoom, not the planned one');
  const huge = fakeStack({ picture: { picture: '1600x12000', zoom: '0.2', cropped: true } });
  const b = await createCapture({ pool: huge.pool, fetchHost: huge.fetchHost })(ARGS);
  assert.deepEqual([b.scale, b.overflow], [0.2, true]);
  const silent = fakeStack({ picture: { picture: '1400x1132', zoom: null, cropped: false } });
  await assert.rejects(createCapture({ pool: silent.pool, fetchHost: silent.fetchHost })(ARGS), (e) => e.code === 'RENDER_FAILED');
});

// Invariant: the reported scale is the zoom of the final load, even when the picture changes size between loads.
test('capture: a picture whose size changed after the reload is resized for once more; one that keeps changing is RENDER_FAILED', async () => {
  const s = fakeStack({ picture: ['2453x2316', '2000x2000', { picture: '2000x2000', zoom: '0.95', cropped: false }] });
  const r = await createCapture({ pool: s.pool, fetchHost: s.fetchHost })(ARGS);
  const a = renderSize({ width: 2453, height: 2316 });
  const b = renderSize({ width: 2000, height: 2000 });
  assert.deepEqual(s.log.steps, ['settle', ['viewport', { width: a.width, height: a.height }], 'reload', 'settle', ['viewport', { width: b.width, height: b.height }], 'reload', 'settle', 'screenshot']);
  assert.equal(r.scale, 0.95);
  const unstable = fakeStack({ picture: ['2453x2316', '2000x2000', '1800x1800'] });
  await assert.rejects(createCapture({ pool: unstable.pool, fetchHost: unstable.fetchHost })(ARGS), (e) => e.code === 'RENDER_FAILED' && e.details.phase === 'settle');
  assert.equal(unstable.log.screenshots, 0);
});

// Invariant: a page that shows no picture after the reload reports no scale.
test('capture: a picture gone after the reload reports scale null', async () => {
  const s = fakeStack({ picture: ['2453x2316', null] });
  const r = await createCapture({ pool: s.pool, fetchHost: s.fetchHost })(ARGS);
  assert.equal(r.scale, null);
});

// Invariant: the image is taken at budget size after a fresh fit (only a stage that publishes a picture is resized).
test('capture: no picture means no resize', async () => {
  for (const opts of [{ picture: null }, { picture: '640x480', state: 'error' }]) {
    const s = fakeStack(opts);
    const r = await createCapture({ pool: s.pool, fetchHost: s.fetchHost })(ARGS);
    assert.deepEqual(s.log.steps, ['settle', 'screenshot']);
    assert.deepEqual([r.scale, r.overflow], [null, null]);
  }
});

// The last three are past the 0.005 grid: a ~1000-self-step flow, a square whose grid floor breaks the token cap, a strip.
const PICTURES = [[50, 30], [300, 200], [2453, 2316], [6000, 300], [400, 9000], [10000, 10000], [490, 416000], [380800, 380800], [1e9, 3]];

// Invariant: for any picture, the agent receives the image unscaled, sized to hold the picture at a positive scale.
test('renderSize always fits the image budget', () => {
  for (const [width, height] of PICTURES) {
    const r = renderSize({ width, height });
    assert.ok(r.width <= RENDER_MAX_EDGE && r.height <= RENDER_MAX_EDGE, `${width}x${height}: ${r.width}x${r.height}`);
    assert.ok(visualTokens(r.width, r.height) <= RENDER_MAX_TOKENS, `${width}x${height}: ${visualTokens(r.width, r.height)} tokens`);
    assert.ok(r.scale > 0, `${width}x${height}: scale ${r.scale}`);
    assert.deepEqual([r.width, r.height], [Math.ceil(width * r.scale + 2 * RENDER_MARGIN), Math.ceil(height * r.scale + 2 * RENDER_MARGIN)], `${width}x${height}: size for scale ${r.scale}`);
  }
});

// Invariant: small views are no worse, with no blank frame.
test('renderSize never upscales and adds only the margin', () => {
  assert.deepEqual(renderSize({ width: 300, height: 200 }), { width: 300 + 2 * RENDER_MARGIN, height: 200 + 2 * RENDER_MARGIN, scale: 1 });
  for (const [width, height] of PICTURES) assert.ok(renderSize({ width, height }).scale <= 1);
});

// Invariant: it never shrinks more than needed.
test('renderSize is maximal', () => {
  const r = renderSize({ width: 2453, height: 2316 });
  const s = r.scale + 0.005;
  const w = Math.ceil(2453 * s + 2 * RENDER_MARGIN);
  const h = Math.ceil(2316 * s + 2 * RENDER_MARGIN);
  assert.ok(w > RENDER_MAX_EDGE || h > RENDER_MAX_EDGE || visualTokens(w, h) > RENDER_MAX_TOKENS);
});

// Invariant: today's largest real view stays legible (2453×2316 is the ELK layout of code-conductor's system-map).
test("a map the size of code-conductor's system-map draws at or above RENDER_MIN_SCALE", () => {
  assert.ok(renderSize({ width: 2453, height: 2316 }).scale >= RENDER_MIN_SCALE);
});

test('capture: a render that outlasts its budget is RENDER_FAILED naming the phase, and the context is closed', { timeout: 3000 }, async () => {
  const s = fakeStack({ settle: () => new Promise(() => {}) });
  let fire;
  const setTimer = (fn) => { fire = fn; return 1; };
  const pending = createCapture({ pool: s.pool, fetchHost: s.fetchHost, setTimer, clearTimer: () => {} })(ARGS);
  await flush();
  fire();
  await assert.rejects(pending, (e) => e.code === 'RENDER_FAILED' && e.details.phase === 'settle');
  assert.ok(s.log.closed >= 1);
});

test('capture: a browser error mid-render is RENDER_FAILED with the phase', async () => {
  const s = fakeStack({ settle: async () => { throw new Error('Target closed'); } });
  await assert.rejects(createCapture({ pool: s.pool, fetchHost: s.fetchHost })(ARGS), (e) => e.code === 'RENDER_FAILED' && e.details.phase === 'settle' && /Target closed/.test(e.message));
});

/** A real pool over a fake browser, with timers that never fire on their own. */
const poolOver = (browser) => { const m = manualTimers(); return createBrowserPool({ launch: async () => ({ ...browser, on() {}, close: async () => {} }), idleMs: 5, setTimer: m.set, clearTimer: m.clear }); };
const never = () => new Promise(() => {});

test('capture: a cc that never answers the theme sheet gives fonts "fallback", and the next render is not stuck behind it', { timeout: 3000 }, async () => {
  const s = fakeStack();
  const pool = poolOver(s.browser);
  const capture = createCapture({ pool, fetchHost: never, hostTimeoutMs: 5 });
  const first = await capture(ARGS);
  assert.deepEqual([first.fonts, s.log.routes], ['fallback', 0]);
  const second = await capture(ARGS);
  assert.equal(second.fonts, 'fallback');
});

test('capture: a cc that stops answering after its theme sheet makes a page request fall through, not hang', { timeout: 3000 }, async () => {
  const s = fakeStack();
  let calls = 0;
  const fetchHost = (u, o) => (++calls === 1 ? s.fetchHost(u, o) : never());
  const out = await createCapture({ pool: s.pool, fetchHost, hostTimeoutMs: 5 })(ARGS);
  assert.equal(out.fonts, 'cc');
  const fell = [];
  const route = { request: () => ({ url: () => 'http://127.0.0.1:9/pluginTheme.css' }), fallback: async () => { fell.push('fallback'); }, fulfill: async () => { fell.push('fulfill'); } };
  await s.log.handlers[0](route);
  assert.deepEqual(fell, ['fallback']);
});

test('capture: a context made after the budget ran out is closed by its own render, and the pool is not wedged', { timeout: 3000 }, async () => {
  let release;
  let first = true;
  const s = fakeStack({ newContext: (context) => (first ? (first = false, new Promise((r) => { release = () => r(context); })) : context) });
  const pool = poolOver(s.browser);
  let fire;
  const stuck = createCapture({ pool, fetchHost: s.fetchHost, setTimer: (fn) => { fire = fn; return 1; }, clearTimer: () => {} })(ARGS);
  await flush();
  fire();
  await assert.rejects(stuck, (e) => e.code === 'RENDER_FAILED' && e.details.phase === 'load');
  const next = await createCapture({ pool, fetchHost: s.fetchHost })(ARGS);
  assert.equal(next.state, 'ready', 'the next render ran while the abandoned one was still pending');
  const closedBefore = s.log.closed;
  const pagesBefore = s.log.pages;
  release();
  await flush();
  assert.equal(s.log.closed, closedBefore + 1, 'the late context is closed');
  assert.equal(s.log.pages, pagesBefore, 'and never used');
});

test('pool: an aborted run frees the queue even when its work never settles', { timeout: 3000 }, async () => {
  const m = manualTimers();
  const pool = createBrowserPool({ launch: async () => fakeBrowser(), idleMs: 5, setTimer: m.set, clearTimer: m.clear });
  const abort = new AbortController();
  const stuck = pool.run(never, { signal: abort.signal });
  await flush();
  abort.abort(new Error('gave up'));
  await assert.rejects(stuck, /gave up/);
  assert.equal(await pool.run(async () => 'next'), 'next');
});

test('pool: a launch the caller gave up on is joined by the next run, never started twice', { timeout: 3000 }, async () => {
  let launches = 0;
  let finish;
  const m = manualTimers();
  const pool = createBrowserPool({ launch: () => { launches++; return new Promise((r) => { finish = () => r(fakeBrowser()); }); }, idleMs: 5, setTimer: m.set, clearTimer: m.clear });
  const abort = new AbortController();
  const first = pool.run(async () => {}, { signal: abort.signal });
  await flush();
  abort.abort(new Error('gave up'));
  await assert.rejects(first, /gave up/);
  const second = pool.run(async () => 'ok');
  await flush();
  finish();
  assert.equal(await second, 'ok');
  assert.equal(launches, 1);
});

test('writeRender: a failed write leaves no file matching RENDER_FILE_RE and no partial file', async (t) => {
  const dataDir = mkTmp(t);
  const fsp = (await import('node:fs/promises')).default;
  const real = fsp.writeFile;
  const spy = t.mock.method(fsp, 'writeFile', async (file, data) => { await real(file, Buffer.from(data).subarray(0, 1)); throw new Error('disk full'); });
  await assert.rejects(writeRender(dataDir, { view: 'v', theme: 'light', png: Buffer.from('abcdef'), nowMs: 1_700_000_000_000 }), /disk full/);
  assert.equal(spy.mock.callCount(), 1);
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'renders')), []);
});

test('pool: a launch abandoned by its run still gets an idle timer, which ends the browser', { timeout: 3000 }, async () => {
  const launched = [];
  let finish;
  const m = manualTimers();
  const pool = createBrowserPool({ launch: () => new Promise((r) => { finish = () => { const b = fakeBrowser(); launched.push(b); r(b); }; }), idleMs: 5, setTimer: m.set, clearTimer: m.clear });
  const abort = new AbortController();
  const run = pool.run(async () => {}, { signal: abort.signal });
  await flush();
  abort.abort(new Error('gave up'));
  await assert.rejects(run, /gave up/);
  assert.equal(m.pending.size, 0, 'no timer while the launch is in flight');
  finish();
  await flush();
  assert.equal(m.pending.size, 1, 'the late browser has an idle timer');
  m.fire();
  await flush();
  assert.equal(launched[0].closed, 1);
});

test('pool: a launch still in flight when the pool closes is closed when it resolves, and a later run launches a fresh browser', { timeout: 3000 }, async () => {
  const launched = [];
  const finishers = [];
  const m = manualTimers();
  const pool = createBrowserPool({ launch: () => new Promise((r) => { finishers.push(() => { const b = fakeBrowser(); launched.push(b); r(b); }); }), idleMs: 5, setTimer: m.set, clearTimer: m.clear });
  const abort = new AbortController();
  const first = pool.run(async () => {}, { signal: abort.signal });
  await flush();
  abort.abort(new Error('gave up'));
  await assert.rejects(first, /gave up/);
  await pool.close();
  const later = pool.run(async (b) => b);
  await flush();
  assert.equal(finishers.length, 2, 'a run after close starts its own launch instead of joining the old one');
  finishers[0]();
  await flush();
  assert.equal(launched[0].closed, 1, 'the launch begun before the close is closed');
  assert.equal(m.pending.size, 0, 'and arms nothing');
  finishers[1]();
  assert.equal(await later, launched[1]);
  assert.equal(launched[1].closed, 0);
});

// Invariant: the responder answers only the exact shown target and view; anything else is null (so the caller aborts it).
test('snapshotResponder: matches the exact target and view, with or without a worktree and for the cross atlas', () => {
  const snapshot = { atlas: { atlas: 'A' }, view: { view: 'V' }, canvas: { id: 'c', title: 'C', tier: 'canvas', source: '<p>x</p>', atlas: {} } };
  const base = 'http://h';
  const answer = (query, view, url) => snapshotResponder({ query: new URLSearchParams(query), view, snapshot })(`${base}${url}`);
  const body = (r) => JSON.parse(r.body);
  assert.deepEqual(body(answer({ project: 'p' }, 'v', '/api/atlas?project=p')), { atlas: 'A' });
  assert.deepEqual(body(answer({ project: 'p', worktree: 'w' }, 'v', '/api/view?project=p&worktree=w&view=v')), { view: 'V' });
  assert.equal(answer({ project: 'p' }, 'v', '/api/atlas?project=p&worktree=w'), null, 'another worktree');
  assert.equal(answer({ project: 'p', worktree: 'w' }, 'v', '/api/atlas?project=p'), null, 'the main checkout when a worktree is shown');
  assert.equal(answer({ project: 'p' }, 'v', '/api/atlas?project=q'), null, 'another project');
  assert.equal(answer({ project: 'p' }, 'v', '/api/view?project=p&view=w'), null, 'another view');
  assert.deepEqual(body(answer({ atlas: 'cross' }, 'v', '/api/atlas?atlas=cross')), { atlas: 'A' });
  assert.equal(answer({ atlas: 'cross' }, 'v', '/api/atlas?project=p'), null);
  for (const route of ['/api/atlases', '/api/check?project=p', '/nothing?project=p']) assert.equal(answer({ project: 'p' }, 'v', route), null, route);
  const doc = answer({ project: 'p' }, 'v', '/canvas?project=p&view=v');
  assert.equal(doc.status, 200);
  assert.equal(doc.headers['content-security-policy'], CANVAS_CSP, 'the canvas keeps its own policy, not the viewer page\'s');
  assert.equal(snapshotResponder({ query: new URLSearchParams({ project: 'p' }), view: 'v', snapshot: { ...snapshot, canvas: null } })(`${base}/canvas?project=p&view=v`), null, 'a diagram has no canvas document');
});

// Invariant: with `respond`, every backend data route on the page's origin is fulfilled from it, or aborted when it answers null; nothing else is routed.
test('capture: data routes are fulfilled from respond, aborted when it answers null, and only those are routed', async () => {
  const s = fakeStack({ ccStatus: 404 });
  const asked = [];
  const respond = (url) => { asked.push(url); return url.includes('/api/atlas?') ? { status: 200, headers: { 'x-t': '1' }, body: '{}' } : null; };
  await createCapture({ pool: s.pool, fetchHost: s.fetchHost })({ ...ARGS, respond });
  assert.equal(s.log.routes, 1);
  const [match] = s.log.matchers;
  const origin = new URL(ARGS.url).origin;
  for (const p of ['/api/atlases', '/api/atlas', '/api/view', '/api/check', '/canvas']) assert.ok(match(new URL(`${origin}${p}?x=1`)), p);
  assert.ok(!match(new URL(`${origin}/assets/app.js`)));
  assert.ok(!match(new URL(`http://other.example/api/atlas`)));
  const route = (url) => { const out = {}; return { out, route: { request: () => ({ url: () => url }), fulfill: async (r) => { out.fulfilled = r; }, abort: async () => { out.aborted = true; } } }; };
  const hit = route(`${origin}/api/atlas?project=p`);
  await s.log.handlers[0](hit.route);
  assert.deepEqual(hit.out.fulfilled, { status: 200, headers: { 'x-t': '1' }, body: '{}' });
  const miss = route(`${origin}/api/check?project=p`);
  await s.log.handlers[0](miss.route);
  assert.equal(miss.out.aborted, true);
  assert.equal(miss.out.fulfilled, undefined);
});
