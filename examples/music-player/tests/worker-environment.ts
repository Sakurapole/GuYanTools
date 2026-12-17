import type { Environment } from 'vitest/environments';

// Compile Vue client render functions, but provide no DOM globals to the worker.
export default {
  name: 'pooled-worker',
  viteEnvironment: 'client',
  setup: () => ({ teardown() {} }),
} satisfies Environment;
