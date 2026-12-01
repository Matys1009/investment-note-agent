import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  test: {
    name: 'server',
    environment: 'node',
    setupFiles: ['./setup.ts'],
    include: ['./**/*.test.ts'],
    coverage: {
      include: ['../../server/src/**/*.ts'],
      exclude: ['../../server/src/**/*.dto.ts', '../../server/src/**/*.module.ts', '../../server/src/main.ts'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '../../web/src'),
    },
  },
});
