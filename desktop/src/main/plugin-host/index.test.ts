import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => 'C:/test-user-data' },
  BrowserWindow: class {},
}));

vi.mock('../app-config/manager', () => ({
  appConfigManager: {
    getCachedConfig: () => ({ plugins: { unloadAfterMinutes: 10 } }),
  },
}));

vi.mock('../../core/plugin_core/plugin_manager', () => ({ default: class {} }));
vi.mock('./plugin_registry', () => ({ PluginRegistry: class {} }));
vi.mock('./host_services', () => ({
  HostServiceRegistry: class {
    bindMainWindow() {}
  },
}));
vi.mock('./runtime_router', () => ({
  PluginRuntimeRouter: class {
    configureExecutions = vi.fn();
    warmHostOverlay = vi.fn();
  },
}));
vi.mock('./contribution_assembler', () => ({ PluginContributionAssembler: class {} }));
vi.mock('./lifecycle_manager', () => ({ PluginLifecycleManager: class {} }));
vi.mock('./manifest_resolver', () => ({ PluginManifestResolver: class {} }));
vi.mock('./permission_manager', () => ({ PluginPermissionManager: class {} }));
vi.mock('./marketplace_resolver', () => ({
  MarketplaceResolver: class {
    list(): unknown[] {
      return [];
    }
  },
}));
vi.mock('../../core/database', () => ({ dbManager: {} }));

import { PluginHost } from './index';
import { PluginStartupPolicy } from './safe_mode';

describe('startup animation discovery', () => {
  function fixture() {
    const host = new PluginHost();
    const initialize = vi.fn().mockResolvedValue(undefined);
    const makeRecord = (id: string) => ({
      enabled: true,
      status: 'enabled',
      approvedPermissions: ['ui.contribute'],
      installSource: { type: 'local' },
      manifest: {
        id,
        contributes: { splashAnimations: [{ id: id + '.main', entry: 'splash.html' }] },
      },
    });
    const records = [
      makeRecord('valid'),
      makeRecord('incompatible'),
      { ...makeRecord('disabled'), enabled: false },
      { ...makeRecord('errored'), status: 'errored' },
    ];
    const validateApprovedPermissions = vi.fn();
    const listSplashAnimationSources = vi.fn().mockReturnValue([]);
    Object.assign(host, {
      registry: { initialize, list: () => records },
      startup: new PluginStartupPolicy([]),
      permissionManager: {
        validateManifest: vi.fn(),
        validateCompatibility: (manifest: { id: string }) => {
          if (manifest.id === 'incompatible') throw new Error('incompatible');
        },
        validateApprovedPermissions,
      },
      contributionAssembler: { listSplashAnimationSources },
    });
    return { host, initialize, records, validateApprovedPermissions, listSplashAnimationSources };
  }

  it('shares a registry read, filters disabled and incompatible records, and checks grants', async () => {
    const { host, initialize, records, validateApprovedPermissions, listSplashAnimationSources } =
      fixture();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await Promise.all([host.prepareSplashAnimationSources(), host.prepareSplashAnimationSources()]);
      expect(initialize).toHaveBeenCalledOnce();
      expect(validateApprovedPermissions).toHaveBeenCalledWith(records[0].manifest, [
        'ui.contribute',
      ]);
      expect(listSplashAnimationSources).toHaveBeenCalledWith([records[0]]);
    } finally {
      warning.mockRestore();
    }
  });

  it('keeps external splash pages out of safe mode', async () => {
    const { host, listSplashAnimationSources } = fixture();
    Object.assign(host, { startup: new PluginStartupPolicy(['--plugin-safe-mode']) });
    await host.prepareSplashAnimationSources();
    expect(listSplashAnimationSources).toHaveBeenCalledWith([]);
  });

  it('allows the host to retry after a failed early read', async () => {
    const { host, initialize } = fixture();
    initialize.mockRejectedValueOnce(new Error('registry offline'));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(host.prepareSplashAnimationSources()).resolves.toEqual([]);
      await host.prepareSplashAnimationSources();
      expect(initialize).toHaveBeenCalledTimes(2);
    } finally {
      warning.mockRestore();
    }
  });
});

describe('plugin host installation progress', () => {
  it('reports a failed marketplace resolution to the renderer', async () => {
    const send = vi.fn();
    const host = new PluginHost();
    host.bindMainWindow({ webContents: { send } } as any);

    await expect(
      host.installFromMarketplace('missing-marketplace', 'guyantools.missing', [])
    ).rejects.toThrow('PLUGIN_MARKETPLACE_ENTRY_NOT_FOUND');

    expect(send).toHaveBeenLastCalledWith('plugin-host:install-progress', {
      phase: 'failed',
      progress: 1,
      pluginId: 'guyantools.missing',
      error: 'PLUGIN_MARKETPLACE_ENTRY_NOT_FOUND: missing-marketplace/guyantools.missing',
    });
  });
  it('does not report cancellation as failed update progress', async () => {
    const send = vi.fn();
    const host = new PluginHost();
    host.bindMainWindow({ webContents: { send } } as any);
    const updateLocal = vi
      .fn()
      .mockRejectedValueOnce(new Error('已取消插件安装'))
      .mockRejectedValueOnce(new Error('disk failure'));
    (host as any).registry = {
      get: vi.fn(() => ({
        manifest: { id: 'demo' },
        installSource: { type: 'local' },
        enabled: false,
      })),
    };
    (host as any).lifecycleManager = { updateLocal };

    await expect(host.updatePlugin('demo')).rejects.toThrow('已取消插件安装');
    expect(send).not.toHaveBeenCalled();

    await expect(host.updatePlugin('demo')).rejects.toThrow('disk failure');
    expect(send).toHaveBeenLastCalledWith('plugin-host:install-progress', {
      phase: 'failed',
      progress: 1,
      pluginId: 'demo',
      error: 'disk failure',
    });
  });
  it('clears the retired real-cugan record and private state without migrating it', async () => {
    const host = new PluginHost();
    const removePluginState = vi.fn(async () => {});
    const remove = vi.fn(async () => {});
    (host as any).hostServices = { storage: { removePluginState } };
    (host as any).registry = {
      get: vi.fn((id: string) =>
        id === 'guyantools.real-cugan' ? { manifest: { id: 'guyantools.real-cugan' } } : undefined
      ),
      remove,
    };

    await (host as any).clearLegacyBuiltinModelState();

    expect(removePluginState).toHaveBeenCalledOnce();
    expect(removePluginState).toHaveBeenCalledWith('guyantools.real-cugan');
    expect(remove).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith('guyantools.real-cugan');
  });
});
