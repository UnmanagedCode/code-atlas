// The cross-project atlas, `$CONDUCTOR_PLUGIN_DATA_DIR/cross/`, over node:fs: the data dir is always on cc's machine.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ATLAS_FILE_BYTES_MAX, ATLAS_MAX_BYTES } from '../limits.js';
import { Refusal } from '../refusals.js';
import { ATLAS_FILE_RE } from './files.js';

/** The store for the cross atlas under `dataDir`, with execStore.js's interface. */
export function fsStore(dataDir) {
  const root = () => {
    if (!dataDir || !path.isAbsolute(dataDir)) throw new Refusal('STORE_UNCONFIGURED', 'CONDUCTOR_PLUGIN_DATA_DIR is unset or not absolute: the cross-project atlas needs it');
    return path.join(dataDir, 'cross');
  };
  const check = (rel) => {
    if (!ATLAS_FILE_RE.test(rel)) throw new Refusal('STORE_FAILED', `'${rel}' is not an atlas file name`);
  };
  return {
    /** 'in-tree' when the cross atlas's directory exists, else 'absent' (execStore.js presence). */
    async presence() {
      return fs.existsSync(root()) ? 'in-tree' : 'absent';
    },
    async readAll() {
      const dir = root();
      if (!fs.existsSync(dir)) return { root: dir, mode: 'absent', ignored: false, main: null, files: [] };
      const real = fs.realpathSync(dir);
      const rels = ['atlas.json'];
      for (const sub of ['elements', 'views', 'transitions']) {
        let names = [];
        try { names = fs.readdirSync(path.join(dir, sub)); } catch { /* absent */ }
        for (const n of names.sort()) rels.push(`${sub}/${n}`);
      }
      // Stat everything first, so the whole read is refused before any byte is read when it would pass ATLAS_MAX_BYTES.
      const planned = [];
      let total = 0;
      for (const rel of rels) {
        if (!ATLAS_FILE_RE.test(rel)) continue;
        let target;
        try { target = fs.realpathSync(path.join(dir, rel)); } catch { continue; }
        if (!target.startsWith(real + path.sep)) { planned.push({ rel, escaped: true }); continue; }
        const st = fs.statSync(target);
        if (!st.isFile()) continue;
        if (st.size > ATLAS_FILE_BYTES_MAX) { planned.push({ rel, size: st.size, tooLarge: true }); continue; }
        total += st.size;
        planned.push({ rel, target });
      }
      if (total > ATLAS_MAX_BYTES) throw new Refusal('ATLAS_TOO_LARGE', `the cross-project atlas holds ${total} bytes; at most ${ATLAS_MAX_BYTES} are read`);
      const files = planned.map(({ target, ...f }) => (target ? { rel: f.rel, text: fs.readFileSync(target, 'utf8') } : f));
      return { root: dir, mode: 'in-tree', ignored: false, main: null, files };
    },
    async write(rel, text) {
      check(rel);
      const dir = root();
      const dest = path.join(dir, rel);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      // As ops.sh: a symlinked elements/, views/ or transitions/, or a symlink at the destination, is refused wherever it points.
      const sub = path.dirname(dest);
      if (sub !== dir) {
        if (fs.lstatSync(sub, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Refusal('STORE_FAILED', `${path.dirname(rel)}/ in the cross-project atlas is a symlink`);
        fs.mkdirSync(sub, { recursive: true, mode: 0o700 });
      }
      if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Refusal('STORE_FAILED', `${rel} in the cross-project atlas is a symlink`);
      const tmp = path.join(path.dirname(dest), `.code-atlas-${randomBytes(6).toString('hex')}`);
      try {
        fs.writeFileSync(tmp, text, { mode: 0o600 });
        fs.renameSync(tmp, dest);
      } catch (e) {
        fs.rmSync(tmp, { force: true });
        throw new Refusal('STORE_FAILED', `writing ${rel} in the cross-project atlas: ${e.code ?? e.message}`);
      }
    },
    async remove(rels) {
      const dir = root();
      for (const rel of rels) {
        check(rel);
        // As write: never follow a symlinked layout directory out of the atlas. A symlinked file is removed itself.
        const sub = path.dirname(path.join(dir, rel));
        if (sub !== dir && fs.lstatSync(sub, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Refusal('STORE_FAILED', `${path.dirname(rel)}/ in the cross-project atlas is a symlink`);
        fs.rmSync(path.join(dir, rel), { force: true });
      }
    },
    async head() { return { commit: null, dirty: null }; },
    async commitStates(shas) { return new Map(shas.map((s) => [s, null])); },
    async readSources() {
      // Every cross-atlas anchor names its project, so its sources are read through that project's store.
      throw new Refusal('INTERNAL', 'the cross-project atlas has no checkout of its own to read sources from');
    },
    async readBlobs() {
      throw new Refusal('INTERNAL', 'the cross-project atlas has no checkout of its own to read blobs from');
    },
  };
}
