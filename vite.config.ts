import { defineConfig } from 'vitest/config';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import wasm from 'vite-plugin-wasm';
import { resolve } from 'node:path';

/** Content hash of every file under `public/models` and `public/textures`, keyed by URL path (see `assetUrl`). */
function hashPublicAssets(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const e of readdirSync(resolve(import.meta.dirname, 'public', dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else {
        const bytes = readFileSync(resolve(import.meta.dirname, 'public', rel));
        out[`/${rel}`] = createHash('sha1').update(bytes).digest('hex').slice(0, 10);
      }
    }
  };
  walk('models');
  walk('textures');
  return out;
}

export default defineConfig({
  define: { __ASSET_HASHES__: JSON.stringify(hashPublicAssets()) },
  plugins: [react(), wasm()],
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        privacy: resolve(import.meta.dirname, 'privacy.html'),
        terms: resolve(import.meta.dirname, 'terms.html'),
      },
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three/')) return 'three';
          if (id.includes('@dimforge/rapier3d')) return 'rapier';
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react';
          return undefined;
        },
      },
    },
  },
  server: { port: 5173 },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // Rapier ships ESM with a WASM import and only a `module` field: run it through Vite (vite-plugin-wasm).
    server: { deps: { inline: [/@dimforge\/rapier3d/] } },
    alias: { '@dimforge/rapier3d': resolve(import.meta.dirname, 'node_modules/@dimforge/rapier3d/rapier.js') },
  },
});
