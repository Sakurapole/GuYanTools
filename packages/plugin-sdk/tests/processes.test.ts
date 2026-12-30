import { describe, expect, it } from 'vitest';
import { validateBundledProcesses } from '../src/processes';

const base = {
  runtime: 'worker',
  workerRuntime: 'pooled',
  permissions: ['process.execute', 'network.fetch'],
};

describe('managed plugin services', () => {
  it('accepts a node-service declaration with a CJS entry', () => {
    expect(() => validateBundledProcesses({
      ...base,
      bundledProcesses: {
        api: { platforms: { 'node-service': 'bin/api.cjs' }, sha256: {} },
      },
    })).not.toThrow();
  });

  it('rejects a managed service that declares executable flags or another platform', () => {
    expect(() => validateBundledProcesses({
      ...base,
      bundledProcesses: {
        api: { platforms: { 'node-service': 'bin/api.cjs', 'win32-x64': 'bin/api.exe' }, sha256: {} },
      },
    })).toThrow('PLUGIN_PROCESS_INVALID');
    expect(() => validateBundledProcesses({
      ...base,
      bundledProcesses: {
        api: { platforms: { 'node-service': 'bin/api.cjs' }, sha256: {}, flags: ['--port'] },
      },
    })).toThrow('PLUGIN_PROCESS_INVALID');
  });
});
