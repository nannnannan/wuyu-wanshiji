import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
// Offline verification can exercise the atlas fallback without scanning private paintings or replacing a normal build.
const isolated = process.env.WUYU_ISOLATED_BUILD === '1' ? mkdtempSync(join(tmpdir(), 'wuyu-web-')) : undefined;
const places = isolated ? join(isolated, 'places') : here('../../assets/cg/places');
const port = Number(process.env.WUYU_PORT ?? process.env.PORT ?? 3721);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('请检查 WUYU_PORT');

// Preserve the browser's Host, Origin and Referer together for the server's localOnly guard.
const local = {
  host: '127.0.0.1',
  strictPort: true,
  cors: false,
  proxy: { '/api': { target: 'http://127.0.0.1:' + port, changeOrigin: false } },
  headers: { 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' },
};

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@place-art': places.replaceAll('\\', '/') } },
  server: {
    ...local, port: 5173,
    fs: {
      allow: [...['.', '../../packages/shared', '../../node_modules'].map(here), places],
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/config.json', '**/*.db', '**/content/**'],
    },
  },
  preview: { ...local, port: 4173 },
  build: {
    target: 'es2022', assetsInlineLimit: 2048,
    // Keep stable runtime code cacheable when a narrative panel or the local art index changes.
    rollupOptions: { output: { manualChunks(id) {
      if (/[/\\]node_modules[/\\](?:react|react-dom|scheduler)[/\\]/u.test(id)) return 'react';
    } } },
    ...(isolated ? { outDir: join(isolated, 'dist'), emptyOutDir: false } : {}),
  },
});
