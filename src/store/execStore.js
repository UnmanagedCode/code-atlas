// A project atlas (`<checkout>/.atlas/`) over cc's exec, so local and remote Systems behave alike.
import { ATLAS_FILE_BYTES_MAX, ATLAS_MAX_BYTES, CC_EXEC_OUTPUT_MAX, EXEC_TIMEOUT_MS, SOURCES_PER_READ_MAX, SOURCE_MAX_BYTES } from '../limits.js';
import { parseAtlasFrames, parseFileFrames, runOp } from './opsScript.js';

/**
 * The store for `target` = `{project, worktree}` (worktree null = the main checkout). Every method is one or more
 * ops.sh runs; see fsStore.js for the same interface over the plugin's data dir.
 */
export function execStore(ccUrl, target) {
  const run = (op, args, opts = {}) => runOp(ccUrl, target, op, args, { timeoutMs: EXEC_TIMEOUT_MS, maxOutputBytes: ATLAS_MAX_BYTES, ...opts });
  return {
    /** `{root, mode, ignored, files}`: root = the checkout's absolute path on its System. */
    async readAll() {
      return parseAtlasFrames(await run('read-atlas', [String(ATLAS_FILE_BYTES_MAX)], { retry: true }));
    },
    async write(rel, text) {
      await run('write', [rel], { stdin: text, maxOutputBytes: 64 * 1024 });
    },
    async remove(rels) {
      if (rels.length) await run('delete', rels, { maxOutputBytes: 64 * 1024 });
    },
    /** The checkout's HEAD sha, or null outside git. */
    async head() {
      return (await run('head', [], { retry: true, maxOutputBytes: 64 * 1024 })).toString('utf8').trim() || null;
    },
    /** Source files by checkout-relative path → `{root, results: Map<path, result>}` (opsScript.js parseFileFrames). */
    async readSources(paths) {
      const results = new Map();
      let root = null;
      for (let i = 0; i < paths.length; i += SOURCES_PER_READ_MAX) {
        const batch = paths.slice(i, i + SOURCES_PER_READ_MAX);
        const maxOutputBytes = Math.min(CC_EXEC_OUTPUT_MAX, 4096 + batch.length * (SOURCE_MAX_BYTES + 64));
        const out = parseFileFrames(await run('read-files', [String(SOURCE_MAX_BYTES), ...batch], { retry: true, maxOutputBytes }), batch.length);
        root = out.root;
        batch.forEach((p, j) => results.set(p, out.results[j]));
      }
      return { root, results };
    },
  };
}
