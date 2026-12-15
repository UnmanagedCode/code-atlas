// Ported from the code-editor plugin's src/cc/exec.js: cc's POST /api/exec, form A only.
import { Refusal } from '../refusals.js';
import { MAIN_CHECKOUT } from '../target.js';
import { ccFetch, parseJson } from './fetch.js';

// cc's codes for "the System behind this project cannot be asked".
const UNREACHABLE = new Set(['SYSTEMS_UNAVAILABLE', 'SYSTEM_NOT_REGISTERED', 'SYSTEM_NO_PROVIDER', 'SYSTEM_NO_REMOTES', 'SYSTEM_UNREACHABLE', 'REMOTE_NOT_FOUND']);

const b64 = (s) => Buffer.from(typeof s === 'string' ? s : '', 'base64');

/**
 * Runs `argv` in a cc project's tree. `target` is `{project, worktree}` (worktree null = the main checkout), so the
 * System is always the project's own. Resolves {exitCode, stdout: Buffer, stderr: Buffer} whatever the exit code;
 * every cc refusal becomes a Refusal. `retry` repeats a connection failure: reads only.
 */
export async function exec(ccUrl, target, argv, { env = undefined, stdin = undefined, timeoutMs, maxOutputBytes, retry = false }) {
  const body = {
    project: target.project,
    ...(target.worktree ? { worktree: target.worktree } : {}),
    argv,
    ...(env ? { env } : {}),
    ...(stdin !== undefined ? { stdinB64: Buffer.from(stdin).toString('base64') } : {}),
    encoding: 'base64',
    timeoutMs,
    maxOutputBytes,
  };
  const where = target.worktree ? `${target.project}/${target.worktree}` : target.project;
  // Past cc's own deadline, so cc reports EXEC_TIMEOUT first. No answer even then is the exec's TIMEOUT too: a hung
  // System must not read as cc being down (api/atlases leaves a TIMEOUT checkout out, but refuses on CONDUCTOR_UNAVAILABLE).
  const wait = timeoutMs + Math.min(10_000, timeoutMs);
  let reply;
  try {
    reply = await ccFetch(ccUrl, '/api/exec', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }, { timeoutMs: wait, retry, timeoutCode: 'TIMEOUT' });
  } catch (e) {
    if (e?.code === 'TIMEOUT') throw new Refusal('TIMEOUT', `code-conductor did not answer the operation in ${where} within ${wait} ms`);
    throw e;
  }
  const { res, text } = reply;
  const out = parseJson(text);
  if (!out || typeof out !== 'object') throw new Refusal('CONDUCTOR_UNAVAILABLE', `code-conductor /api/exec: HTTP ${res.status} with a non-JSON body`);
  if (res.status === 200) return { exitCode: out.exitCode, stdout: b64(out.stdout), stderr: b64(out.stderr) };
  const code = out.code;
  if (code === 'PROJECT_UNKNOWN') throw new Refusal(code, String(out.error ?? code));
  if (code === 'WORKTREE_UNKNOWN') throw new Refusal(code, `${out.error ?? code}: name a worktree of ${target.project} as cc lists it, or worktree: "${MAIN_CHECKOUT}" for its main checkout.`);
  if (UNREACHABLE.has(code)) throw new Refusal('SYSTEM_UNREACHABLE', `the System of ${where} is unreachable (${code})`);
  if (code === 'EXEC_TIMEOUT') throw new Refusal('TIMEOUT', `the operation did not finish within ${timeoutMs} ms in ${where}`);
  if (code === 'EXEC_OUTPUT_TOO_LARGE') throw new Refusal('ATLAS_TOO_LARGE', `the reply from ${where} exceeded ${out.limitBytes} bytes`);
  if (code === 'EXEC_SPAWN_FAILED') throw new Refusal('SYSTEM_UNREACHABLE', `sh could not start in ${where}`);
  if (res.status === 404 && !code) throw new Refusal('CONDUCTOR_UNAVAILABLE', 'this code-conductor does not serve POST /api/exec');
  console.error(`code-atlas: /api/exec answered HTTP ${res.status} ${code ?? ''}: ${out.error ?? ''}`);
  throw new Refusal('INTERNAL', `code-conductor refused the exec request (${code ?? `HTTP ${res.status}`})`);
}
