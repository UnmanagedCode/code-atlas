// Ported from the code-editor plugin's src/cc/fetch.js; the cc URL is an argument instead of an env read.
import { Refusal } from '../refusals.js';

// What a cc restart or a dropped connection raises; nothing reached cc's handler, so a read may be repeated.
const CONNECTION_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET']);
export const RETRY_DELAYS_MS = [50, 150];

const isConnection = (e) => CONNECTION_CODES.has(e?.cause?.code ?? e?.code);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One HTTP exchange with cc at `ccUrl`. `retry: true` repeats a connection failure (never a timeout or an HTTP answer).
 * Resolves {res, text}; a transport failure or a missing `ccUrl` throws CONDUCTOR_UNAVAILABLE, and no answer within
 * `timeoutMs` throws `timeoutCode` (exec passes TIMEOUT: there the wait is on the project's System, not on cc).
 */
export async function ccFetch(ccUrl, path, { method = 'GET', headers = undefined, body = undefined } = {}, { timeoutMs, retry = false, timeoutCode = 'CONDUCTOR_UNAVAILABLE' }) {
  if (!ccUrl) throw new Refusal('CONDUCTOR_UNAVAILABLE', 'CONDUCTOR_URL is not set: run code-atlas inside code-conductor');
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(ccUrl + path, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
      return { res, text: await res.text() };
    } catch (e) {
      if (retry && isConnection(e) && attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      if (e?.name === 'TimeoutError') throw new Refusal(timeoutCode, `code-conductor ${method} ${path}: no answer within ${timeoutMs} ms`);
      throw new Refusal('CONDUCTOR_UNAVAILABLE', `code-conductor ${method} ${path}: ${e?.cause?.code ?? e?.message}`);
    }
  }
}

/** Parses a cc answer as JSON; null when it is not JSON. */
export function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}
