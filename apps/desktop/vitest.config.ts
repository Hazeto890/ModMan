import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@modmanager/core': path.resolve(__dirname, '../../packages/core/src/index.ts'),
      '@modmanager/games': path.resolve(__dirname, '../../packages/games/src/index.ts'),
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});
