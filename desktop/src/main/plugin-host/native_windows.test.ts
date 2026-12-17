import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';

vi.mock('electron', () => ({
  app: { getPath: () => process.cwd(), getAppPath: () => process.cwd(), isPackaged: false },
  BrowserWindow: class {},
  safeStorage: {},
}));
vi.mock('../app-config/manager', () => ({
  appConfigManager: {
    getCachedConfig: () => ({
      appearance: { theme: 'light' },
      plugins: { unloadAfterMinutes: 10 },
    }),
  },
}));
vi.mock('../../core/plugin_core/plugin_manager', () => ({ default: class {} }));
vi.mock('../../core/database', () => ({ dbManager: { getDatabase: () => ({}) } }));
vi.mock('../windows', () => ({ showNotification: vi.fn(), showScreenshotWindow: vi.fn() }));
vi.mock('./plugin_registry', () => ({
  PluginRegistry: class {
    private readonly records = new Map<string, InstalledPluginRecord>();
    get(id: string) {
      return this.records.get(id);
    }
    list() {
      return [...this.records.values()];
    }
    async upsert(record: InstalledPluginRecord) {
      this.records.set(record.manifest.id, record);
    }
    async updateStatus(id: string, status: string, enabled: boolean) {
      Object.assign(this.get(id)!, { status, enabled });
    }
    async updateStartFailures() {}
  },
}));
vi.mock('./runtime_router', () => ({
  PluginRuntimeRouter: class {
    configureExecutions = vi.fn();
    async warmHostOverlay() {}
    async stopAll() {}
    async stopWorker() {}
    hasWorkerCommand() {
      return false;
    }
    async unmountUiPage() {}
    async unmountKnowledgeEditorsForPlugin() {}
  },
}));

// Opt-in because these tests open real Windows GUI processes, never a user's database.
describe.runIf(process.env.GUYANTOOLS_TEST_NATIVE_WINDOWS === '1' && process.platform === 'win32')(
  'native Windows applications',
  () => {
    it.each(['desktop-lyrics', 'text-editor', 'image-viewer'])(
      'opens, hides, restores and reopens %s',
      async (app) => {
        const { PluginHost } = await import('./index');
        const { listVisibleWindowsNative } = await import('@guyantools/core');
        const id = 'guyantools.' + app;
        const host = new PluginHost();
        const visible = async () =>
          (JSON.parse(await listVisibleWindowsNative()) as { processName: string }[]).some(
            (window) => window.processName.toLowerCase() === app + '.exe'
          );
        const waitVisibility = (shown: boolean) =>
          vi.waitFor(async () => expect(await visible()).toBe(shown), {
            timeout: 8000,
            interval: 100,
          });
        const control = (action: 'show' | 'hide' | 'focus' | 'close') =>
          host.controlNativeWindow(123, id, action);
        try {
          await host['registerBuiltinNativePlugins']();
          host.bindMainWindow({
            webContents: { id: 123, send: vi.fn(), isDestroyed: () => false },
          } as unknown as BrowserWindow);
          await expect(control('show')).rejects.toThrow('NATIVE_TOOL_UNAVAILABLE');
          await host.enablePlugin(id);
          expect(host.listNativeRuntimes()).toHaveLength(0);
          await expect(host.controlNativeWindow(456, id, 'show')).rejects.toThrow(
            'NATIVE_WINDOW_ACTION_INVALID'
          );
          await Promise.all([control('show'), control('focus')]);
          await waitVisibility(true);
          const first = host.listNativeRuntimes();
          expect(first).toHaveLength(1);
          expect(first[0].state).toBe('visible');
          host['nativeRuntimes'].broadcast('theme.changed', {
            mode: 'dark',
            tokensVersion: '1.0.0',
            tokenSnapshotId: 'test',
          });
          await control('hide');
          await waitVisibility(false);
          await host.executePluginCommand(id, id + '.open');
          await waitVisibility(true);
          expect(host.listNativeRuntimes()[0].generation).toBe(first[0].generation);
          await control('close');
          await vi.waitFor(() => expect(host.listNativeRuntimes()).toHaveLength(0), {
            timeout: 5000,
          });
          await control('show');
          await waitVisibility(true);
          expect(host.listNativeRuntimes()[0].generation).toBeGreaterThan(first[0].generation);
          await host.disablePlugin(id);
          await waitVisibility(false);
          await expect(control('show')).rejects.toThrow('NATIVE_TOOL_UNAVAILABLE');
        } finally {
          await host.dispose();
        }
      },
      40000
    );
  }
);
