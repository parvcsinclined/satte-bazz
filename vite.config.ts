import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  root: path.resolve(import.meta.dirname, 'client'),
  plugins: [react(), { name: 'address', transformIndexHtml: (html) => (process.env.HOSTED ? html.replaceAll('%ADDRESS%', `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL ?? ''}`) : html) }],
  server: { port: 5199, proxy: { '/socket.io': { target: 'http://127.0.0.1:5200', ws: true }, '/api': 'http://127.0.0.1:5200', '/media': 'http://127.0.0.1:5200' } },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 900,
    // Phones from about 2021 on. What they lack beyond the language itself is in client/src/old.ts.
    target: ['safari15', 'chrome94', 'firefox93'],
  },
  define: { __HOSTED__: JSON.stringify(!!process.env.HOSTED), __DEV__: JSON.stringify(command === 'serve') },
}));
