// The cross-project atlas, `$CONDUCTOR_PLUGIN_DATA_DIR/cross/`, over node:fs: the data dir is always on cc's machine.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ATLAS_FILE_BYTES_MAX } from '../limits.js';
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
    async readAll() {
      const dir = root();
      if (!fs.existsSync(dir)) return { root: dir, mode: 'absent', files: [] };
      const real = fs.realpathSync(dir);
      const files = [];
      const rels = ['atlas.json'];
      for (const sub of ['elements', 'views']) {
        let names = [];
        try { names = fs.readdirSync(path.join(dir, sub)); } catch { /* absent */ }
        for (const n of names.sort()) rels.push(`${sub}/${n}`);
      }
      for (const rel of rels) {
        if (!ATLAS_FILE_RE.test(rel)) continue;
        const p = path.join(dir, rel);
        let target;
        try { target = fs.realpathSync(p); } catch { continue; }
        if (!target.startsWith(real + path.sep)) { files.push({ rel, escaped: true }); continue; }
        const st = fs.statSync(target);
        if (!st.isFile()) continue;
        if (st.size > ATLAS_FILE_BYTES_MAX) files.push({ rel, size: st.size, tooLarge: true });
        else files.push({ rel, text: fs.readFileSync(target, 'utf8') });
      }
      return { root: dir, mode: 'in-tree', files };
    },
    async write(rel, text) {
      check(rel);
      const dest = path.join(root(), rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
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
      for (const rel of rels) {
        check(rel);
        fs.rmSync(path.join(root(), rel), { force: true });
      }
    },
    async head() { return null; },
    async readSources() {
      // Every cross-atlas anchor names its project, so its sources are read through that project's store.
      throw new Refusal('INTERNAL', 'the cross-project atlas has no checkout of its own to read sources from');
    },
  };
}
