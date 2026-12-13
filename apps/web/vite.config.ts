import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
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
  server: {
    ...local, port: 5173,
    fs: {
      allow: ['.', '../../packages/shared', '../../node_modules', '../../assets/cg/places'].map(here),
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/config.json', '**/*.db', '**/content/**'],
    },
  },
  preview: { ...local, port: 4173 },
  build: { target: 'es2022', assetsInlineLimit: 2048 },
});
