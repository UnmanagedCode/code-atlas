// The headless Chromium render_view drives: found (managed build, then PATH), launched lazily, shared, closed when idle.
import fs from 'node:fs';
import path from 'node:path';
import { RENDER_IDLE_MS } from '../limits.js';
import { Refusal } from '../refusals.js';

/** Browsers looked for on PATH when playwright-core's managed build is not installed, in order. */
export const PATH_BROWSERS = ['chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome'];
export const INSTALL_HINT = 'npx playwright-core install chromium-headless-shell (in the code-atlas checkout)';
const MANAGED = "playwright-core's managed chromium-headless-shell";
const LAUNCH_ARGS = ['--disable-dev-shm-usage'];
const LOG_TAIL = 2000;

const isExecutable = (file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } };

/** The full path of the first of `names` found as an executable in a directory of `pathVar`; null when none. */
export function resolveOnPath(names, pathVar, executable = isExecutable) {
  for (const name of names) {
    for (const dir of pathVar.split(path.delimiter)) {
      if (dir && executable(path.join(dir, name))) return path.join(dir, name);
    }
  }
  return null;
}

const notInstalled = (e) => /executable doesn't exist/i.test(String(e?.message));
const unavailable = (message, details) => new Refusal('RENDER_UNAVAILABLE', message, { install: INSTALL_HINT, ...details });
const tail = (e) => String(e?.message ?? e).slice(-LOG_TAIL);

/**
 * A launched headless Chromium: playwright-core's managed build, else the first PATH_BROWSERS entry on PATH.
 * Refuses RENDER_UNAVAILABLE (`details: {tried, install}`, plus `log` when a launch failed). `loadPlaywright` and
 * `executable` are the test seams; `pathVar` is the PATH to search.
 */
export async function launchChromium({ loadPlaywright = () => import('playwright-core'), pathVar, executable = isExecutable }) {
  const { chromium } = await loadPlaywright();
  const tried = [MANAGED];
  try {
    return await chromium.launch({ headless: true, args: LAUNCH_ARGS });
  } catch (e) {
    if (!notInstalled(e)) throw unavailable(`Chromium could not be launched: ${tail(e).split('\n')[0]}`, { tried, log: tail(e) });
  }
  const found = resolveOnPath(PATH_BROWSERS, pathVar, executable);
  if (!found) throw unavailable('render_view needs a Chromium on the host running the plugin backend: none is installed', { tried: [...tried, ...PATH_BROWSERS.map((n) => `${n} on PATH`)] });
  tried.push(found);
  try {
    return await chromium.launch({ headless: true, executablePath: found, args: LAUNCH_ARGS });
  } catch (e) {
    throw unavailable(`Chromium could not be launched from ${found}: ${tail(e).split('\n')[0]}`, { tried, log: tail(e) });
  }
}

/** `promise`, or a rejection with `signal.reason` as soon as `signal` aborts. */
function raceAbort(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * One shared browser for the backend. `run(fn, {onPhase, signal})` serialises renders: `fn(browser)` runs when the
 * ones before it have finished, with the browser launched on first use. The browser closes `idleMs` after the last
 * render, when it disconnects (the next run relaunches), and on `close()`.
 */
export function createBrowserPool({ launch, idleMs = RENDER_IDLE_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let browser = null;
  let launching = null;
  let generation = 0; // bumped by every dispose: a launch that resolves for an earlier one is closed, not installed
  let timer = null;
  let busy = false; // a run's work is in progress
  let waiting = 0; // runs awaiting a browser
  let chain = Promise.resolve();

  const stopTimer = () => { if (timer !== null) { clearTimer(timer); timer = null; } };
  const armIdle = () => {
    stopTimer();
    timer = setTimer(() => { chain = chain.then(dispose); }, idleMs);
    timer.unref?.();
  };
  const dispose = async () => {
    generation++;
    stopTimer();
    const b = browser;
    browser = null;
    if (b) await b.close().catch(() => {});
  };
  // One launch at a time, even when the run that asked for it gave up: the next run joins it. A launch begun before a
  // dispose is never joined: it is closed when it resolves.
  const get = () => {
    if (browser) return Promise.resolve(browser);
    if (launching && launching.generation === generation) return launching.promise;
    const mine = generation;
    const promise = launch().then(async (b) => {
      if (mine !== generation) {
        await b.close().catch(() => {});
        throw new Error('the browser pool was closed while this browser launched');
      }
      b.on?.('disconnected', () => { if (browser === b) browser = null; });
      browser = b;
      // Nobody may be running (the run that asked gave up): the idle timer still has to end this browser.
      if (!busy && waiting === 0) armIdle();
      return b;
    });
    const entry = { generation: mine, promise };
    launching = entry;
    const clear = () => { if (launching === entry) launching = null; };
    promise.then(clear, clear);
    return promise;
  };

  return {
    /**
     * Runs `fn(browser)` after the queued ones. `signal` aborting rejects the run with `signal.reason`, and frees the queue
     * at once even when the launch or `fn` is stuck: `fn` must then end its own work (a run that gave up is abandoned, not awaited).
     */
    run(fn, { onPhase = (_phase) => {}, signal = undefined } = {}) {
      onPhase('queue');
      const result = chain.then(async () => {
        stopTimer();
        signal?.throwIfAborted();
        onPhase('launch');
        waiting++;
        let b;
        try { b = await raceAbort(get(), signal); } finally { waiting--; }
        stopTimer();
        busy = true;
        try {
          return await raceAbort(fn(b), signal);
        } finally {
          busy = false;
          armIdle();
        }
      });
      chain = result.catch(() => {});
      return result;
    },
    /** Closes the browser after the renders queued now. */
    close() {
      chain = chain.then(dispose);
      return chain;
    },
  };
}
