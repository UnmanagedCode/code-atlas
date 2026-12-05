import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(here);
// `npm run dev` proxies the REST and canvas routes to the backend running standalone (`npm start`).
const backend = process.env.PLUGIN_BACKEND || 'http://127.0.0.1:7470';

export default defineConfig({
  root: here,
  base: './',
  cacheDir: path.join(here, '.vite-cache'),
  plugins: [react(), tailwindcss()],
  // `@shared` is the backend's pure model modules (src/model, src/anchors/drift.js, src/sketch/config.js, families.js and edges.js): one vocabulary for both sides.
  resolve: { alias: { '@': path.join(here, 'src'), '@shared': path.join(repoRoot, 'src') } },
  build: { outDir: path.join(here, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 4096 },
  server: {
    fs: { allow: [repoRoot] },
    proxy: { '/api': { target: backend }, '/canvas': { target: backend }, '/toolkit': { target: backend } },
  },
});
