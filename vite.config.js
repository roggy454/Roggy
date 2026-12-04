import { defineConfig } from 'vite';

// `npm run build` makes the online build: models stream from GitHub, Poly Haven and
// other sites at runtime. `npm run build:offline` first downloads the model pack into
// public/models (scripts/fetch-models.mjs), which Vite copies into dist/ as is.
export default defineConfig({
  base: './',
  server: { host: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 6000,
    assetsInlineLimit: 0,
  },
});
