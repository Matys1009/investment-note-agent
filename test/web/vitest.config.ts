import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  test: {
    name: 'web',
    environment: 'jsdom',
    setupFiles: ['./setup.tsx'],
    include: ['./**/*.test.{ts,tsx}'],
    coverage: {
      include: ['../../web/src/**/*.{ts,tsx}'],
      exclude: ['../../web/src/vite-env.d.ts', '../../web/src/main.tsx', '../../web/src/**/*.test.{ts,tsx}'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '../../web/src'),
    },
  },
});
