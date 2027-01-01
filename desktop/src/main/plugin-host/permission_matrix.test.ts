import { describe, expect, it } from 'vitest';
import {
  PLUGIN_PERMISSION_META,
  getDefaultApprovedSuggestions,
  getAllowedPermissionsForTrust,
  getPermissionTier,
  diffPermissionSets,
} from './permission_matrix';
import { PluginPermissionManager } from './permission_manager';
import type { PluginManifest } from '@/contracts/plugin_host';

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: '1.1',
    id: 'guyantools.example',
    name: 'example',
    displayName: 'Example',
    version: '1.0.0',
    description: 'fixture',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.1.0',
    trustLevel: 'sandboxed',
    runtime: 'ui',
    entry: { ui: 'dist/index.html' },
    permissions: [],
    capabilities: [],
    contributes: {},
    ...overrides,
  } as unknown as PluginManifest;
}

describe('permission matrix', () => {
  it('classifies permissions into default/elevated/builtin tiers', () => {
    expect(getPermissionTier('models.execute')).toBe('elevated');
    expect(getPermissionTier('system.metrics.read')).toBe('elevated');
    expect(getPermissionTier('desktop.instances.manage')).toBe('elevated');
    expect(getAllowedPermissionsForTrust('sandboxed')).toContain('desktop.instances.manage');
    expect(getDefaultApprovedSuggestions(['ui.contribute', 'desktop.instances.manage'])).toEqual([
      'ui.contribute',
    ]);
    expect(getAllowedPermissionsForTrust('sandboxed')).toContain('system.metrics.read');
    expect(getDefaultApprovedSuggestions(['ui.contribute', 'system.metrics.read'])).toEqual(['ui.contribute']);
    expect(getPermissionTier('process.execute')).toBe('elevated');
    expect(getPermissionTier('autohotkey.execute')).toBe('elevated');
    expect(getAllowedPermissionsForTrust('sandboxed')).toContain('autohotkey.execute');
    expect(getDefaultApprovedSuggestions(['autohotkey.execute', 'ui.contribute'])).toEqual([
      'ui.contribute',
    ]);
    expect(getPermissionTier('ui.native-window')).toBe('elevated');
    expect(getPermissionTier('ui.main-window')).toBe('elevated');
    expect(getDefaultApprovedSuggestions(['ui.main-window'])).toEqual([]);
    expect(getDefaultApprovedSuggestions(['ui.native-window'])).toEqual([]);
    expect(getAllowedPermissionsForTrust('sandboxed')).not.toContain('ui.native-window');
    expect(getPermissionTier('workspace.read')).toBe('default');
    expect(getPermissionTier('network.fetch')).toBe('default');
    expect(getPermissionTier('files.write')).toBe('elevated');
    expect(getPermissionTier('android.fastboot.reboot')).toBe('elevated');
    expect(getPermissionTier('data.project.write')).toBe('builtin');
  });

  it('restricts sandboxed plugins from builtin permissions', () => {
    const sandboxed = getAllowedPermissionsForTrust('sandboxed');
    const trusted = getAllowedPermissionsForTrust('trusted');
    expect(sandboxed).not.toContain('data.project.write');
    expect(sandboxed).not.toContain('data.settings.write');
    expect(trusted).toContain('data.project.write');
    expect(sandboxed).toContain('files.write');
    expect(sandboxed).toContain('android.sessions.control');
  });

  it('pre-selects all sandbox-allowed declared permissions in install dialog suggestions', () => {
    const declared = ['workspace.read', 'files.write', 'android.fastboot.reboot'] as const;
    expect(getDefaultApprovedSuggestions(declared)).toEqual([
      'workspace.read',
      'files.write',
      'android.fastboot.reboot',
    ]);
  });

  it('requires separate playback approval even with preview or Android audio', () => {
    expect(getPermissionTier('media.playback')).toBe('elevated');
    expect(getAllowedPermissionsForTrust('sandboxed')).toContain('media.playback');
    const existing = ['media.preview', 'android.audio.playback'] as const;
    const next = [...existing, 'media.playback'] as const;
    expect(getDefaultApprovedSuggestions(next)).toEqual(existing);
    expect(diffPermissionSets(next, existing)).toEqual(['media.playback']);
  });

  it('requires explicit opt-in to run a bundled EXE', () => {
    expect(getDefaultApprovedSuggestions(['process.execute', 'files.read'])).toEqual(['files.read']);
  });

  it('offers unrestricted network access to sandboxed plugins as a separate opt-in', () => {
    const permissions = ['network.fetch', 'network.unrestricted'] as const;
    expect(getPermissionTier('network.unrestricted')).toBe('elevated');
    expect(getAllowedPermissionsForTrust('sandboxed')).toContain('network.unrestricted');
    expect(getDefaultApprovedSuggestions(permissions)).toEqual(['network.fetch']);
    expect(diffPermissionSets(permissions, ['network.fetch'])).toEqual(['network.unrestricted']);
  });

  it('requires an explicit opt-in to remain resident', () => {
    expect(getDefaultApprovedSuggestions(['background.run', 'background.resident'])).toEqual(['background.run']);
  });

  it('diffs newly declared permissions for re-approval', () => {
    expect(
      diffPermissionSets(['workspace.read', 'storage.self', 'files.write'], ['workspace.read'])
    ).toEqual(['storage.self', 'files.write']);
    expect(diffPermissionSets(['workspace.read'], ['workspace.read', 'storage.self'])).toEqual([]);
  });

  it('covers every permission declared in contracts', () => {
    const manager = new PluginPermissionManager();
    const sandboxed = manager.getAllowedPermissions('sandboxed');
    const trusted = manager.getAllowedPermissions('trusted');
    expect(PLUGIN_PERMISSION_META).toHaveLength(sandboxed.length + 4);
    expect(sandboxed.length + 4).toBe(trusted.length);
  });
});

describe('PluginPermissionManager matrix enforcement', () => {
  it('rejects sandboxed manifests requesting builtin permissions', () => {
    const manager = new PluginPermissionManager();
    expect(() =>
      manager.validateManifest(manifest({ permissions: ['data.project.write'] }))
    ).toThrow('unsupported permissions');
  });

  it('allows elevated permissions for sandboxed manifests', () => {
    const manager = new PluginPermissionManager();
    expect(() =>
      manager.validateManifest(
        manifest({ permissions: ['files.write', 'android.sessions.control'] })
      )
    ).not.toThrow();
  });

  it('rejects approved permissions outside the declared set', () => {
    const manager = new PluginPermissionManager();
    const m = manifest({ permissions: ['workspace.read'] });
    expect(() => manager.validateApprovedPermissions(m, ['files.write'])).toThrow(
      'PLUGIN_APPROVED_PERMISSION_INVALID'
    );
  });

  it('accepts empty approved permissions as pending confirmation', () => {
    const manager = new PluginPermissionManager();
    const m = manifest({ permissions: ['workspace.read', 'files.write'] });
    expect(() => manager.validateApprovedPermissions(m, [])).not.toThrow();
  });

  it('validates host version against bumped HOST_VERSION', () => {
    const manager = new PluginPermissionManager();
    expect(() =>
      manager.validateCompatibility(manifest({ hostVersionRange: '>=1.0.0' }))
    ).not.toThrow();
    expect(() => manager.validateCompatibility(manifest({ hostVersionRange: '>=2.0.0' }))).toThrow(
      'PLUGIN_HOST_VERSION_UNSUPPORTED'
    );
  });
});
