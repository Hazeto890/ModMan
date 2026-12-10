import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Tests import core straight from source, so they never depend on a prior build.
export default defineConfig({
  resolve: { alias: { '@modmanager/core': path.resolve(__dirname, '../core/src/index.ts') } },
});
