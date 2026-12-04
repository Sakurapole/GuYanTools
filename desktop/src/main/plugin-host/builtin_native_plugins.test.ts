import { describe, expect, it } from 'vitest';
import type { PluginManifest } from '@/contracts/plugin_host';
import { isAllowedBuiltinNativeManifest } from './builtin_native_plugins';

function manifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    schemaVersion: '1.1',
    id: 'guyantools.screenshot-native',
    name: 'guyantools.screenshot-native',
    version: '0.1.0',
    displayName: 'Native Screenshot',
    description: 'Host-owned screenshot UI',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '*',
    trustLevel: 'trusted',
    runtime: 'native-ui',
    entry: {},
    permissions: ['ui.native-window'],
    capabilities: [],
    contributes: {},
    nativeUi: {
      backend: 'slint',
      protocolVersion: 1,
      tokensVersion: '1.0.0',
      entry: { win32: 'bin/screenshot-native.exe' },
      windows: [{ id: 'capture', role: 'overlay', frameless: true, transparent: true }],
    },
    ...overrides,
  } as PluginManifest;
}

describe('host-owned native screenshot registration', () => {
  it('accepts only the fixed trusted Slint screenshot plugin identity', () => {
    expect(isAllowedBuiltinNativeManifest(manifest())).toBe(true);
    expect(isAllowedBuiltinNativeManifest(manifest({ id: 'guyantools.anything-native' }))).toBe(
      false
    );
    expect(isAllowedBuiltinNativeManifest(manifest({ trustLevel: 'sandboxed' }))).toBe(false);
    expect(isAllowedBuiltinNativeManifest(manifest({ runtime: 'native-hybrid' }))).toBe(false);
    expect(
      isAllowedBuiltinNativeManifest(
        manifest({ nativeUi: { ...manifest().nativeUi!, backend: 'gpui' } })
      )
    ).toBe(false);
  });
});
