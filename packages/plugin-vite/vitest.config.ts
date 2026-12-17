import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { environment: 'node' },
  resolve: {
    alias: {
      '@guyantools/plugin-sdk': fileURLToPath(
        new URL('../plugin-sdk/src/index.ts', import.meta.url)
      ),
    },
  },
});
