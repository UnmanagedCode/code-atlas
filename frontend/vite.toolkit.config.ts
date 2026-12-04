// The canvas toolkit: one classic script (toolkit/atlas.js) and one stylesheet (toolkit/atlas.css) the composed canvas
// document loads (docs/canvas.md). Built after the viewer, into the same dist.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: here,
  base: './',
  cacheDir: path.join(here, '.vite-cache'),
  resolve: { alias: { '@': path.join(here, 'src'), '@shared': path.join(path.dirname(here), 'src') } },
  build: {
    outDir: path.join(here, 'dist', 'toolkit'),
    emptyOutDir: false,
    lib: { entry: path.join(here, 'src/toolkit/atlas.ts'), formats: ['iife'], name: 'codeAtlasToolkit', fileName: () => 'atlas.js', cssFileName: 'atlas' },
  },
});
