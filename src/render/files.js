// The PNGs render_view writes under the plugin data dir, and their pruning.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { RENDERS_KEEP } from '../limits.js';

export const RENDERS_DIR = 'renders';
/** The names this module writes: epoch ms, four hex digits, the view id, the theme. Only these are ever pruned. */
export const RENDER_FILE_RE = /^\d{13}-[0-9a-f]{4}-[a-z0-9-]+-(?:light|dark)\.png$/;

/** `view` must already be a validated view id, which keeps the name inside the directory. */
export const renderFileName = (view, theme, nowMs, rand = () => crypto.randomBytes(2).toString('hex')) => `${String(nowMs).padStart(13, '0')}-${rand()}-${view}-${theme}.png`;

/** Writes `png` into `<dataDir>/renders/`, prunes it to the newest RENDERS_KEEP, and returns the absolute path. A prune failure is logged, not thrown. */
export async function writeRender(dataDir, { view, theme, png, nowMs, keep = RENDERS_KEEP }) {
  const dir = path.join(dataDir, RENDERS_DIR);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, renderFileName(view, theme, nowMs));
  // Written under a name RENDER_FILE_RE does not match, then renamed: a failed write never leaves a truncated render.
  const partial = `${file}.partial`;
  try {
    await fs.writeFile(partial, png);
    await fs.rename(partial, file);
  } catch (e) {
    await fs.rm(partial, { force: true }).catch(() => {});
    throw e;
  }
  try {
    const names = (await fs.readdir(dir)).filter((n) => RENDER_FILE_RE.test(n)).sort();
    for (const n of names.slice(0, Math.max(0, names.length - keep))) await fs.rm(path.join(dir, n), { force: true });
  } catch (e) {
    console.error('code-atlas: pruning renders failed:', e);
  }
  return file;
}
