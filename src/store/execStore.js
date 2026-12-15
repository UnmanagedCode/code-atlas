// A project atlas (`<checkout>/.atlas/`) over cc's exec, so local and remote Systems behave alike.
import { ATLAS_FILE_BYTES_MAX, ATLAS_MAX_BYTES, CC_EXEC_OUTPUT_MAX, EXEC_TIMEOUT_MS, PRESENCE_TIMEOUT_MS, SOURCES_PER_READ_MAX, SOURCE_MAX_BYTES } from '../limits.js';
import { parseAtlasFrames, parseCommitStates, parseFileFrames, parseHead, parsePresence, runOp } from './opsScript.js';

/**
 * The store for `target` = `{project, worktree}` (worktree null = the main checkout). Every method is one or more
 * ops.sh runs; see fsStore.js for the same interface over the plugin's data dir.
 */
export function execStore(ccUrl, target) {
  const run = (op, args, opts = {}) => runOp(ccUrl, target, op, args, { timeoutMs: EXEC_TIMEOUT_MS, maxOutputBytes: ATLAS_MAX_BYTES, ...opts });
  return {
    /** What `.atlas` is, never resolved: 'in-tree' | 'out-of-tree' (a link, dangling included) | 'absent'. One short exec under `timeoutMs`, no retry. */
    async presence(timeoutMs = PRESENCE_TIMEOUT_MS) {
      return parsePresence(await run('presence', [], { timeoutMs, maxOutputBytes: 1024 }));
    },
    /** `{root, mode, ignored, main, files}`: root = the checkout's absolute path on its System; main = the main checkout from the `L` frame, else null. */
    async readAll() {
      return parseAtlasFrames(await run('read-atlas', [String(ATLAS_FILE_BYTES_MAX)], { retry: true }));
    },
    async write(rel, text) {
      await run('write', [rel], { stdin: text, maxOutputBytes: 64 * 1024 });
    },
    async remove(rels) {
      if (rels.length) await run('delete', rels, { maxOutputBytes: 64 * 1024 });
    },
    /** `{commit, dirty}`: the checkout's HEAD sha (null outside git) and which of the checkout-relative `paths` have uncommitted changes (null outside git). */
    async head(paths = []) {
      return parseHead(await run('head', paths, { retry: true, maxOutputBytes: 64 * 1024 }), paths);
    },
    /** `Map<sha, 'reachable' | 'unreachable' | null>`: whether each commit is an ancestor of HEAD (null: no git here). */
    async commitStates(shas) {
      const states = new Map();
      if (!shas.length) return states;
      const out = parseCommitStates(await run('commits', shas, { retry: true, maxOutputBytes: 64 * 1024 }), shas.length);
      shas.forEach((s, i) => states.set(s, out[i]));
      return states;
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
    /** Git blobs by id → `{root, results: Map<id, result>}`, as readSources; a result is also `{status: 'no-git'}` where there is no git. */
    async readBlobs(ids) {
      const results = new Map();
      let root = null;
      for (let i = 0; i < ids.length; i += SOURCES_PER_READ_MAX) {
        const batch = ids.slice(i, i + SOURCES_PER_READ_MAX);
        const maxOutputBytes = Math.min(CC_EXEC_OUTPUT_MAX, 4096 + batch.length * (SOURCE_MAX_BYTES + 64));
        const out = parseFileFrames(await run('read-blobs', [String(SOURCE_MAX_BYTES), ...batch], { retry: true, maxOutputBytes }), batch.length, { blobs: true, ids: batch });
        root = out.root;
        batch.forEach((b, j) => results.set(b, out.results[j]));
      }
      return { root, results };
    },
  };
}
