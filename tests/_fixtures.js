import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../src/app.js';
import { fakeCc } from './_fakeCc.js';

/** A fresh temp dir (realpath'd), removed after the test. */
export const mkTmp = (t, prefix = 'atlas-') => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

export const write = (root, rel, data) => {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};

export const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, stdio: 'pipe' }).toString().trim();

export const SOURCES = {
  'src/api.js': 'export function listItems(db) {\n  return db.all();\n}\n\nexport class Store {\n  get(id) { return id; }\n  put(id, v) { return v; }\n}\n\nexport const api = {\n  list() { return []; },\n};\n',
  'src/types.ts': 'export interface Item { id: string }\nexport type Id = string;\nexport enum Color { Red }\nexport namespace Util { export function f() {} }\n',
  'src/App.tsx': 'export function App() {\n  return <div/>;\n}\n',
  'app/service.py': 'LIMIT = 10\n\nclass Service:\n    def run(self):\n        return 1\n\n@cached\ndef helper():\n    return 2\n',
  'README.md': '# demo\n',
};

/** A committed git repo with SOURCES (plus `extra`) at `<base>/<name>`; returns its path. */
export function makeRepo(t, { name = 'app', extra = {}, base = mkTmp(t) } = {}) {
  const root = path.join(base, name);
  fs.mkdirSync(root);
  for (const [rel, data] of Object.entries({ ...SOURCES, ...extra })) write(root, rel, data);
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}

/** A worktree of `repo` on a new branch, at `<base>/<name>`. */
export function addWorktree(repo, dir, branch) {
  git(repo, 'worktree', 'add', '-q', '-b', branch, dir);
  return dir;
}

/**
 * A fake cc serving `projects` and the backend app on loopback, both closed after the test. `call(tool, args,
 * {caller, format})` posts an MCP envelope and resolves the parsed body; `raw` resolves `{status, body, headers}`; `now` is a
 * fixed clock; `presenceTimeoutMs` shortens api/atlases' probe deadline.
 */
export async function startApp(t, { projects = {}, dataDir = null, distDir = undefined, capture = undefined, pluginTheme = false, presenceTimeoutMs = undefined, now = () => new Date('2026-01-02T03:04:05.000Z') } = {}) {
  const fake = await fakeCc({ projects, pluginTheme });
  const server = createServer({ ccUrl: fake.url, dataDir, now, distDir, capture, presenceTimeoutMs });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await fake.close();
  });
  const raw = async (method, p, { headers, body } = {}) => {
    const res = await fetch(base + p, { method, headers, body });
    const text = await res.text();
    let parsed = text;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, body: parsed, headers: res.headers };
  };
  const call = async (tool, args = {}, { caller = {}, format = 'json' } = {}) => {
    const r = await raw('POST', '/api/mcp', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool, arguments: args, caller, format }) });
    return r.body;
  };
  return { fake, server, base, raw, call };
}
