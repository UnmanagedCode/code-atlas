import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './_fixtures.js';

/** Tools ops.sh may use; a PATH holding only shims of these makes any other tool fail the run. */
export const OPS_TOOLS = ['realpath', 'cat', 'wc', 'mktemp', 'rm', 'mkdir', 'cp', 'git', 'head', 'uname', 'chmod', 'mv'];

/**
 * A directory of wrappers, one per tool in `tools`: each appends its name to `log` and execs the real binary (resolved once by absolute path).
 * Returns `{dir, log, counts()}`; `counts()` is `{tool: n}` for the calls so far. A tool the host lacks gets no wrapper.
 */
export function makeShim(t, tools = OPS_TOOLS) {
  const dir = mkTmp(t, 'atlas-shim-');
  const log = path.join(dir, 'calls.log');
  fs.writeFileSync(log, '');
  for (const tool of tools) {
    let real;
    try { real = execFileSync('sh', ['-c', `command -v ${tool}`]).toString().trim(); } catch { continue; }
    const wrapper = path.join(dir, tool);
    fs.writeFileSync(wrapper, `#!/bin/sh\nprintf '%s\\n' ${tool} >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  }
  const counts = () => {
    const out = {};
    for (const name of fs.readFileSync(log, 'utf8').split('\n').filter(Boolean)) out[name] = (out[name] ?? 0) + 1;
    return out;
  };
  return { dir, log, counts };
}
