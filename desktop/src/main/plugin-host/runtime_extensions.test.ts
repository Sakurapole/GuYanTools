import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { InstalledPluginRecord, PluginRuntimeContext } from '@/contracts/plugin_host';
import type { HostServiceRegistry } from './host_services';
import { FileGrantService } from './services/file_grant_service';
import { PluginRuntimeExtensions } from './runtime_extensions';
import { emitPluginDomainEvent } from './domain_events';

async function fixture() {
  const files = new FileGrantService();
  const context: PluginRuntimeContext = {
    pluginId: 'demo',
    trustLevel: 'sandboxed',
    runtime: 'hybrid',
    pageId: 'main',
    permissions: [
      'files.read',
      'system.clipboard',
      'system.metrics.read',
      'settings.self',
      'network.fetch',
      'ui.contribute',
    ],
  };
  const record = {
    enabled: true,
    status: 'enabled',
    approvedPermissions: [...context.permissions],
    manifest: {
      id: 'demo',
      displayName: 'Demo',
      permissions: context.permissions,
      contributes: { widgets: [{ id: 'w', dataCommandId: 'demo.read' }] },
    },
  } as InstalledPluginRecord;
  const send = vi.fn(),
    confirmClipboard = vi.fn(async () => true),
    readClipboard = vi.fn(async () => 'example'),
    writeClipboard = vi.fn(),
    runtimeActive = vi.fn(() => true),
    desktop = vi.fn(async () => 'owned'),
    refreshDesktop = vi.fn(async (): Promise<void> => {}),
    refresh = vi.fn();
  const getResourceUsage = vi.fn(() => ({ sampledAt: 1000, cpuPercent: null, memoryPercent: 32 }));
  const services = {
    system: { getResourceUsage },
    files,
    workspace: {
      getCurrentWorkspace: async () => ({ workspaceKey: 'w1' }),
      requireWidgetOwner: vi.fn(),
    },
    settings: { set: vi.fn() },
  } as unknown as HostServiceRegistry;
  const ext = new PluginRuntimeExtensions({
    services,
    send,
    record: () => record,
    locale: () => 'zh',
    runtimeActive,
    confirmClipboard,
    readClipboard,
    writeClipboard,
    refresh,
    desktop,
    refreshDesktop,
    settingChanged: vi.fn(),
    workspaceChanged: vi.fn(),
    onPublished: vi.fn(),
    log: vi.fn(),
  });
  await ext.initialize();
  return {
    files,
    record,
    context,
    getResourceUsage,
    send,
    confirmClipboard,
    readClipboard,
    writeClipboard,
    runtimeActive,
    refresh,
    desktop,
    refreshDesktop,
    ext,
    call: (channel: string, ...args: unknown[]) =>
      ext.dispatch(7, context, 'plugin-runtime:' + channel, args),
  };
}

describe('runtime extension ownership and cleanup', () => {
  it('binds desktop calls to the current runtime and requires a separate grant for layout writes', async () => {
    const { ext, record, call, context, runtimeActive, desktop, refreshDesktop, refresh } =
      await fixture();
    try {
      const channel = 'desktop:instances';
      await expect(call(channel, { op: 'list' })).resolves.toBe('owned');
      expect(desktop).toHaveBeenCalledWith('demo', { op: 'list' });
      await expect(call(channel, { op: 'list', pluginId: 'other' })).rejects.toThrow(
        'DESKTOP_INPUT_INVALID'
      );
      await expect(
        call(channel, { op: 'publish', instanceId: 'card-a', view: { url: 'x' } })
      ).rejects.toThrow('DESKTOP_INPUT_INVALID');
      const pin = { op: 'pin', widgetId: 'card' };
      await expect(call(channel, pin)).rejects.toThrow('desktop.instances.manage');
      context.permissions.push('desktop.instances.manage');
      await expect(call(channel, pin)).rejects.toThrow('desktop.instances.manage');
      record.approvedPermissions.push('desktop.instances.manage');
      await expect(call(channel, pin)).resolves.toBe('owned');
      record.manifest.contributes.desktopWidgets = [{ id: 'card', title: 'Card', render: 'card' }];
      await call('widgets:refresh', 'card', 'card-a');
      expect(refreshDesktop).toHaveBeenCalledWith('demo', 'card', 'card-a');
      await call('widgets:refresh', 'w');
      expect(refresh).toHaveBeenCalledOnce();
      runtimeActive.mockReturnValue(false);
      await expect(call(channel, pin)).rejects.toThrow('DESKTOP_INSTANCE_UNAVAILABLE');
      expect(desktop).toHaveBeenCalledTimes(2);
    } finally {
      await ext.dispose();
    }
  });

  it('checks each metrics read against runtime, manifest and live grants before sampling', async () => {
    const { ext, context, call, record, runtimeActive, getResourceUsage } = await fixture();
    const channel = 'system:get-resource-usage';
    try {
      await expect(call(channel)).resolves.toEqual({
        sampledAt: 1000,
        cpuPercent: null,
        memoryPercent: 32,
      });
      await expect(call(channel, { pid: 1 })).rejects.toThrow('SYSTEM_METRICS_INVALID_INPUT');
      runtimeActive.mockReturnValue(false);
      await expect(call(channel)).rejects.toThrow('expired');
      runtimeActive.mockReturnValue(true);
      record.manifest.permissions = ['ui.contribute'];
      await expect(call(channel)).rejects.toThrow('system.metrics.read');
      record.manifest.permissions = [...context.permissions];
      context.permissions = ['ui.contribute'];
      await expect(call(channel)).rejects.toThrow('system.metrics.read');
      context.permissions = [...record.manifest.permissions];
      record.approvedPermissions = [];
      await expect(call(channel)).rejects.toThrow('system.metrics.read');
      record.enabled = false;
      await expect(call(channel)).rejects.toThrow('PLUGIN_INACTIVE');
      expect(getResourceUsage).toHaveBeenCalledTimes(1);
    } finally {
      await ext.dispose();
    }
  });
  it('writes plain clipboard text only for a live plugin with the declared grant', async () => {
    const { ext, call, record, writeClipboard, runtimeActive } = await fixture();
    const link = 'https://example.com/file?name=a%2Bb';
    try {
      await call('system:write-clipboard-text', link);
      await expect(call('system:write-clipboard-text', { text: link })).rejects.toThrow(
        'PLUGIN_CLIPBOARD_TEXT_INVALID'
      );
      runtimeActive.mockReturnValue(false);
      await expect(call('system:write-clipboard-text', link)).rejects.toThrow('expired');
      runtimeActive.mockReturnValue(true);
      record.approvedPermissions = [];
      await expect(call('system:write-clipboard-text', link)).rejects.toThrow('system.clipboard');
      expect(writeClipboard).toHaveBeenCalledExactlyOnceWith(link);
    } finally {
      await ext.dispose();
    }
  });

  it('does not send clipboard text if approval expires during the asynchronous read', async () => {
    const { ext, call, record, readClipboard, send } = await fixture();
    try {
      await call('events:subscribe', 'clipboard.sent');
      readClipboard.mockImplementationOnce(async () => {
        record.approvedPermissions = [];
        return 'example';
      });
      await expect(call('system:request-clipboard-text')).rejects.toThrow('expired');
      await ext.events.flush();
      expect(send).not.toHaveBeenCalled();
    } finally {
      await ext.dispose();
    }
  });

  it('reads only after confirmation and a fresh permission check, without putting the text into the event', async () => {
    const { ext, call, record, send, readClipboard, confirmClipboard } = await fixture();
    try {
      await call('events:subscribe', 'clipboard.sent');
      confirmClipboard.mockResolvedValueOnce(false);
      expect(await call('system:request-clipboard-text')).toBeNull();
      expect(readClipboard).not.toHaveBeenCalled();
      expect(await call('system:request-clipboard-text')).toBe('example');
      await ext.events.flush();
      expect(send).toHaveBeenCalledExactlyOnceWith(
        7,
        expect.objectContaining({ name: 'clipboard.sent', pluginId: 'demo', data: {} })
      );
      confirmClipboard.mockImplementationOnce(async () => {
        record.approvedPermissions = [];
        return true;
      });
      await expect(call('system:request-clipboard-text')).rejects.toThrow('expired');
      expect(readClipboard).toHaveBeenCalledOnce();
    } finally {
      await ext.dispose();
    }
  });
  it('updates live settings subscribers after a workspace switch and detaches on navigation', async () => {
    const { ext, call, send, refresh } = await fixture();
    try {
      await call('events:subscribe', 'settings.changed');
      await call('events:subscribe', 'network.changed');
      emitPluginDomainEvent({ name: 'workspace.changed', workspaceKey: 'w2', data: {} });
      await call('settings:set', 'test', 'redacted', { kind: 'workspace' });
      emitPluginDomainEvent({ name: 'network.changed', data: { online: true } });
      await ext.events.flush();
      expect(send).toHaveBeenCalledWith(
        7,
        expect.objectContaining({
          name: 'settings.changed',
          data: { key: 'test', scope: 'workspace' },
        })
      );
      expect(send).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ name: 'network.changed', data: { online: true } })
      );
      await call('widgets:refresh', 'w', 'instance');
      expect(refresh).toHaveBeenCalledWith({
        pluginId: 'demo',
        widgetId: 'w',
        instanceId: 'instance',
      });
      await expect(call('widgets:refresh', 'wrong')).rejects.toThrow();
      ext.clearRuntime(7);
      send.mockClear();
      emitPluginDomainEvent({ name: 'network.changed', data: { online: false } });
      await ext.events.flush();
      expect(send).not.toHaveBeenCalled();
    } finally {
      await ext.dispose();
    }
  });
  it('observes real directory changes through explicit grants and stops on revocation', async () => {
    const { ext, call, files, send } = await fixture();
    const root = await mkdtemp(join(tmpdir(), 'gt-watch-'));
    try {
      const grant = files.create('demo', {
        rootPath: root,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        maxBytes: 1024,
        purpose: 'plugin-input',
        accessMode: 'read',
      });
      await call('events:subscribe', 'files.changed');
      await call('files:watch', grant.id);
      await writeFile(join(root, 'item.txt'), 'ok');
      await vi.waitFor(
        () =>
          expect(send).toHaveBeenCalledWith(
            7,
            expect.objectContaining({ name: 'files.changed', pluginId: 'demo' })
          ),
        { timeout: 2500 }
      );
      files.revoke('demo', grant.id);
      send.mockClear();
      await writeFile(join(root, 'other.txt'), 'ok');
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(send).not.toHaveBeenCalled();
      await expect(call('files:watch', grant.id)).rejects.toThrow();
    } finally {
      await ext.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });
});
