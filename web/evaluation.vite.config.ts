import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';

function projectRoot(): string {
  return resolve(__dirname, '..');
}

function loadConfig(): {
  server?: { port?: number };
  web: { apiBaseUrl: string; devHost: string; https?: boolean };
} {
  const path = process.env.CONFIG_PATH ?? join(projectRoot(), 'etc', 'config.json');
  return JSON.parse(readFileSync(path, 'utf8')) as ReturnType<typeof loadConfig>;
}

const config = loadConfig();
const isE2E = process.env.E2E === 'true';
const useHttps = !isE2E && config.web.https !== false;
const apiBaseUrl = isE2E ? '/api' : config.web.apiBaseUrl;
const proxyTarget = config.web.apiBaseUrl.startsWith('http')
  ? new URL(config.web.apiBaseUrl).origin
  : `http://127.0.0.1:${config.server?.port ?? 3000}`;

export default defineConfig({
  root: resolve(__dirname, 'evaluation-console'),
  cacheDir: resolve(projectRoot(), 'node_modules', '.vite', 'evaluation'),
  plugins: useHttps ? [react(), basicSsl()] : [react()],
  server: {
    host: config.web.devHost,
    port: Number(process.env.EVALUATION_PORT ?? 5175),
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/api': { target: proxyTarget, changeOrigin: true },
    },
  },
  build: {
    outDir: resolve(__dirname, 'dist-evaluation'),
    emptyOutDir: true,
  },
  define: {
    __API_BASE_URL__: JSON.stringify(apiBaseUrl),
  },
});
