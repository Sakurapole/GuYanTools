import { describe, expect, it } from 'vitest';
import { validatePluginManifest } from './manifest_resolver';

function manifest(openMode: 'main' | 'window' | 'both', withWindow = true) {
  return {
    schemaVersion: '1.1',
    id: 'example.plugin',
    name: 'example',
    displayName: 'Example',
    version: '1.0.0',
    description: '',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.2.0',
    trustLevel: 'sandboxed',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
    permissions: ['ui.contribute'],
    capabilities: [] as string[],
    contributes: {
      pages: [{ id: 'main', title: 'Main', openMode }],
      windows: withWindow ? [{ id: 'main', title: 'Main', pageId: 'main' }] : [],
    },
  };
}

describe('plugin page open policy', () => {
  it('accepts main, window and both policies when the declaration is compatible', () => {
    expect(() => validatePluginManifest(manifest('main', false))).not.toThrow();
    expect(() => validatePluginManifest(manifest('window'))).not.toThrow();
    expect(() => validatePluginManifest(manifest('both'))).not.toThrow();
  });

  it('requires a standalone window for window-capable pages and rejects main-only windows', () => {
    expect(() => validatePluginManifest(manifest('window', false))).toThrow('window pages require');
    expect(() => validatePluginManifest(manifest('main', true))).toThrow('main-only pages cannot');
  });
});
