import { describe, expect, it } from 'vitest';
import type { PluginManifest } from '@/contracts/plugin_host';
import { HOST_VERSION, PluginPermissionManager } from './permission_manager';

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: '1.1',
    id: 'guyantools.example',
    name: 'example',
    displayName: 'Example',
    version: '1.0.0',
    description: 'fixture',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.0.0',
    trustLevel: 'sandboxed',
    runtime: 'ui',
    entry: { ui: 'dist/index.html' },
    permissions: [],
    capabilities: [],
    contributes: {},
    ...overrides,
  } as unknown as PluginManifest;
}

describe('plugin UI API compatibility', () => {
  it('rejects an unsupported UI API version', () => {
    const manager = new PluginPermissionManager();

    expect(() => manager.validateCompatibility(manifest({ uiApiVersion: '2.0.0' }))).toThrow(
      'PLUGIN_UI_API_VERSION_UNSUPPORTED'
    );
  });
});

it('negotiates pooled protocol 1 independently from plugin and UI API versions', () => {
  const manager = new PluginPermissionManager();
  const input = {
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    hostVersionRange: '>=1.2.0',
    runtime: 'worker',
    entry: { worker: 'dist/worker.js' },
    permissions: ['media.playback'],
  };
  expect(HOST_VERSION).toBe('1.2.0');
  manager.validateManifest(manifest(input));
  manager.validateCompatibility(manifest(input));
  for (const change of [
    { hostVersionRange: '>=1.1.0' },
    { executionApiVersion: 2 },
    { workerRuntime: 'browser' },
  ])
    expect(() => manager.validateCompatibility(manifest({ ...input, ...change }))).toThrow(
      /PLUGIN_/
    );
});
