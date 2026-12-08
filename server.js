import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from './src/app.js';
import { DEFAULT_DIST, uiBuilt } from './src/http/static.js';
import { readConfig } from './src/config.js';

// A just-restarted backend may find the old listening socket lingering briefly (code-wiki's listenWithRetry).
function listenWithRetry(server, port, host, { tries = 40, delayMs = 100 } = {}) {
  return new Promise((resolve, reject) => {
    const attempt = (left) => {
      const onErr = (e) => {
        server.off('listening', onOk);
        if (e.code === 'EADDRINUSE' && left > 0) setTimeout(() => attempt(left - 1), delayMs);
        else reject(e);
      };
      const onOk = () => { server.off('error', onErr); resolve(undefined); };
      server.once('error', onErr);
      server.once('listening', onOk);
      server.listen(port, host);
    };
    attempt(tries);
  });
}

/** Starts the backend on loopback only: its MCP endpoint has no authentication (docs/security.md). */
export async function start({ port, ccUrl, dataDir, searchPath, distDir = DEFAULT_DIST } = readConfig()) {
  // Start regardless, so the tools and health stay up; the page itself answers 503 until the UI is built.
  if (!(await uiBuilt(distDir))) console.error(`code-atlas: ${distDir}/index.html is missing: the viewer is not built (run npm install or npm run prepare)`);
  const server = createServer({ ccUrl, dataDir, distDir, searchPath });
  await listenWithRetry(server, port, '127.0.0.1');
  const addr = server.address();
  console.log(`code-atlas listening on http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : port}`);
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((e) => { console.error(e); process.exit(1); });
}
