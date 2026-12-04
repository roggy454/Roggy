import { defineConfig } from 'vite';

// Offline builds (npm run build:offline) bundle the model pack from public/models
// and drop the web-font link so the page has no third-party requests at all.
export default defineConfig(({ mode }) => ({
  base: './',
  server: { host: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 6000,
    assetsInlineLimit: 0,
  },
  plugins: [
    {
      name: 'roggy-offline-html',
      transformIndexHtml(html) {
        if (mode !== 'offline') return html;
        return html.replace(/\s*<link rel="preconnect"[^>]*>/g, '').replace(/\s*<link href="https:\/\/fonts\.googleapis\.com[^>]*>/g, '');
      },
    },
  ],
}));
