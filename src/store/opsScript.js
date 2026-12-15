import fs from 'node:fs';
import { exec } from '../cc/exec.js';
import { Refusal } from '../refusals.js';

// The helper every project-tree operation runs on the target (src/store/ops.sh), read once.
// Sent on stdin behind BOOTSTRAP, followed by the op's payload, with cwd = the target checkout.
export const OPS_SCRIPT = fs.readFileSync(new URL('./ops.sh', import.meta.url), 'utf8');

// The argv script: reads the first <n> stdin lines (the helper), evals them, and leaves the rest of stdin to the op.
// `read` never consumes past a newline, so the payload stays unread. $0 = code-atlas and $1 = the op, as ops.sh expects.
export const BOOTSTRAP = [
  'ca_n=$1; shift; ca_s=',
  'while [ "$ca_n" -gt 0 ] && IFS= read -r ca_l; do ca_s="$ca_s$ca_l',
  '"; ca_n=$((ca_n - 1)); done',
  `[ "$ca_n" -eq 0 ] || { printf 'code-atlas: the ops script arrived %s lines short\\n' "$ca_n" >&2; exit 70; }`,
  'unset ca_l ca_n',
  'eval "$ca_s"',
].join('\n');

/** The one invocation of a helper op: `{argv, stdin}` with the script (never in argv or env) and `payload` on stdin. */
export function opsInvocation(script, op, args, payload = undefined) {
  const text = script.endsWith('\n') ? script : `${script}\n`;
  const lines = text.split('\n').length - 1;
  return {
    argv: ['sh', '-c', BOOTSTRAP, 'code-atlas', String(lines), op, ...args],
    stdin: Buffer.concat([Buffer.from(text), payload === undefined ? Buffer.alloc(0) : Buffer.from(payload)]),
  };
}

// The helper's exit codes → refusals (docs/protocol.md → ops.sh contract). Single table.
export const EXIT_REFUSALS = {
  65: ['STORE_FAILED', '.atlas is not a directory (or is a dangling link)'],
  66: ['STORE_FAILED', 'the atlas path leads outside the atlas directory'],
  67: ['STORE_FAILED', 'this path cannot be used (outside the atlas layout, .git, or the root /)'],
  68: ['STORE_FAILED', 'permission denied'],
  69: ['STORE_FAILED', 'a required tool is missing on the project’s System'],
};

const tail = (buf, n) => buf.subarray(Math.max(0, buf.length - n)).toString('utf8').trim();

/** Runs one helper op in `target`'s checkout through cc. Resolves the stdout Buffer on exit 0; any other exit throws. */
export async function runOp(ccUrl, target, op, args, { stdin = undefined, timeoutMs, maxOutputBytes, retry = false }) {
  const { argv, stdin: input } = opsInvocation(OPS_SCRIPT, op, args, stdin);
  const { exitCode, stdout, stderr } = await exec(ccUrl, target, argv, {
    env: { LC_ALL: 'C' }, stdin: input, timeoutMs, maxOutputBytes, retry,
  });
  if (exitCode === 0) return stdout;
  const mapped = EXIT_REFUSALS[exitCode];
  const where = target.worktree ? `${target.project}/${target.worktree}` : target.project;
  if (!mapped) throw new Refusal('STORE_FAILED', `ops.sh ${op} failed in ${where} (exit ${exitCode}): ${tail(stderr, 300)}`);
  throw new Refusal(mapped[0], `${op} in ${where}: ${mapped[1]}${exitCode === 69 ? `: ${tail(stderr, 100)}` : ''}`);
}

/** A cursor over a framed reply: header lines up to '\n', then raw byte runs. */
function reader(buf) {
  let pos = 0;
  const bad = () => new Refusal('INTERNAL', 'ops.sh answered a malformed frame');
  return {
    done: () => pos >= buf.length,
    line() {
      const nl = buf.indexOf(0x0a, pos);
      if (nl === -1) throw bad();
      const s = buf.subarray(pos, nl).toString('utf8');
      pos = nl + 1;
      return s;
    },
    bytes(n) {
      if (pos + n + 1 > buf.length || buf[pos + n] !== 0x0a) throw bad();
      const b = buf.subarray(pos, pos + n);
      pos += n + 1;
      return b;
    },
    /** The unread bytes, with no separator. */
    rest: () => buf.subarray(pos),
    bad,
  };
}

const sizeOf = (s, r) => {
  if (!/^\d+$/.test(s)) throw r.bad();
  return Number(s);
};

/** `read-atlas` output → `{root, mode, ignored, main, files}` (`main`: `{root, hasAtlas, windows}` from the `L` frame, else null) in the shape src/store/files.js fromFiles takes. */
export function parseAtlasFrames(buf) {
  const r = reader(buf);
  const root = r.line().replace(/^R /, '');
  const mode = r.line().replace(/^M /, '');
  const ignored = r.line().replace(/^I /, '') === '1';
  const files = [];
  let main = null;
  while (!r.done()) {
    const h = r.line();
    const m = /^L ([01]) ([01]) (.+)$/.exec(h);
    if (m) { main = { root: m[3], hasAtlas: m[1] === '1', windows: m[2] === '1' }; continue; }
    const [tag, a, b] = h.split(' ');
    if (tag === 'F') files.push({ rel: b, text: r.bytes(sizeOf(a, r)).toString('utf8') });
    else if (tag === 'B') files.push({ rel: b, size: sizeOf(a, r), tooLarge: true });
    else if (tag === 'X') files.push({ rel: a, escaped: true });
    else throw r.bad();
  }
  return { root, mode, ignored, main, files };
}

/**
 * `read-files` output → `{root, results}`, one result per requested path in order:
 * `{status: 'ok', bytes}` | `{status: 'too-large', size}` | `{status: 'missing' | 'outside' | 'not-file'}`.
 * The layout is headers first: `R`, one header per path, then the bytes of every `F` concatenated, with nothing after them.
 * `read-blobs` parses the same with `blobs`: `N` then means no git (`no-git`), `X` does not occur, and each `F`'s bytes are a
 * `<size>\n<bytes>\n` record, or `<id> missing` (no bytes) for a blob gone since the check, which `ids` (the arguments, in order) lets it recognise.
 * A byte run that disagrees with the headers is a malformed frame.
 */
export function parseFileFrames(buf, count, { blobs = false, ids = [] } = {}) {
  const r = reader(buf);
  const root = r.line().replace(/^R /, '');
  const results = [];
  const sized = [];
  for (let i = 0; i < count; i++) {
    const [tag, a] = r.line().split(' ');
    if (tag === 'F') { sized.push(results.length); results.push({ status: 'ok', size: sizeOf(a, r) }); }
    else if (tag === 'B') results.push({ status: 'too-large', size: sizeOf(a, r) });
    else if (tag === 'M') results.push({ status: 'missing' });
    else if (tag === 'X') results.push({ status: 'outside' });
    else if (tag === 'N') results.push({ status: blobs ? 'no-git' : 'not-file' });
    else throw r.bad();
  }
  if (blobs) {
    for (const i of sized) {
      const { size } = results[i];
      const head = r.line();
      // A blob found by the check but gone at the read: git answers `<id> missing` with no bytes.
      if (ids[i] !== undefined && head === `${ids[i]} missing`) { results[i] = { status: 'missing' }; continue; }
      if (sizeOf(head, r) !== size) throw r.bad();
      results[i] = { status: 'ok', bytes: r.bytes(size) };
    }
    if (!r.done()) throw r.bad();
  } else {
    const run = r.rest();
    let at = 0;
    for (const i of sized) {
      const { size } = results[i];
      results[i] = { status: 'ok', bytes: run.subarray(at, at + size) };
      at += size;
    }
    if (at !== run.length) throw r.bad();
  }
  return { root, results };
}

/** `presence` output → 'in-tree' | 'out-of-tree' | 'absent'; anything but that one line is a malformed reply. */
export function parsePresence(buf) {
  const m = /^M (in-tree|out-of-tree|absent)\n$/.exec(buf.toString('utf8'));
  if (!m) throw new Refusal('INTERNAL', 'ops.sh answered a malformed presence reply');
  return m[1];
}

/** `head` output → `{commit, dirty}`: the HEAD sha (null outside git or without HEAD) and the `paths` with uncommitted changes (null when unknown). */
export function parseHead(buf, paths) {
  const lines = buf.toString('utf8').split('\n').filter((l) => l !== '');
  if (!lines.length) return { commit: null, dirty: null };
  const flags = lines.slice(1);
  if (flags.length !== paths.length || flags.some((f) => f !== 'D' && f !== 'C')) throw new Refusal('INTERNAL', 'ops.sh answered a malformed head reply');
  return { commit: lines[0], dirty: paths.filter((_, i) => flags[i] === 'D') };
}

/** `commits` output → one of 'reachable' | 'unreachable' | null (no git) per sha, in order. */
export function parseCommitStates(buf, count) {
  const tags = buf.toString('utf8').split('\n').filter((l) => l !== '');
  if (tags.length !== count || tags.some((t) => !'AUMN'.includes(t) || t.length !== 1)) throw new Refusal('INTERNAL', 'ops.sh answered a malformed commits reply');
  return tags.map((t) => (t === 'A' ? 'reachable' : t === 'N' ? null : 'unreachable'));
}
