import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC keeps emitDecoratorMetadata, which Nest DI needs (esbuild drops it).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    environment: 'node',
    setupFiles: ['reflect-metadata'],
  },
});
