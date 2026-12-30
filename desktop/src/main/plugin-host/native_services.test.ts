import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { InstalledPluginRecord, PluginPermission } from '@/contracts/plugin_host';
import type { HostServiceRegistry } from './host_services';
import { JobService } from './services/job_service';
import { NativePlayback } from './native_playback';
import { NativeServices } from './native_services';
import { clipboard, dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import { shortcutService } from '../shortcuts/service';

vi.mock('electron', () => ({
  dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
  clipboard: { readText: vi.fn(async () => '原文'), writeText: vi.fn() },
}));
vi.mock('node:fs/promises', () => ({ writeFile: vi.fn() }));
vi.mock('../shortcuts/service', () => ({
  shortcutService: { syncFeatureShortcuts: vi.fn(), clearFeatureShortcuts: vi.fn() },
}));

const id = 'guyantools.demo';
const permissions: PluginPermission[] = [
  'system.clipboard',
  'system.shortcuts',
  'system.notifications',
  'storage.self',
  'files.read',
  'files.write',
  'system.dialog',
  'commands.execute',
  'jobs.manage',
  'network.fetch',
  'media.preview',
  'observability.logs',
];
function record(declared = permissions, approved = permissions): InstalledPluginRecord {
  return {
    manifest: {
      id,
      permissions: declared,
      contributes: { commands: [{ id: id + '.open', title: '打开' }] },
    },
    approvedPermissions: approved,
  } as InstalledPluginRecord;
}
function setup() {
  const services = {
    commands: { execute: vi.fn(async () => true) },
    system: { showNotification: vi.fn() },
    logs: { append: vi.fn() },
    quota: { allowLog: vi.fn(() => true) },
    network: {
      fetch: vi.fn(async (_input: { maxBytes: number }) => ({ status: 200, body: 'ok' })),
    },
    storage: {
      getPluginState: vi.fn(async () => 42),
      setPluginState: vi.fn(),
      deletePluginState: vi.fn(),
    },
  };
  const db = {
    getPluginJob: vi.fn(async (jobId: string) => ({
      id: jobId,
      pluginId: jobId === 'mine' ? id : 'other',
    })),
    createPluginJob: vi.fn(async (input: unknown) => input),
    updatePluginJob: vi.fn(async () => ({ id: 'mine', status: 'cancelled' })),
    retryPluginJob: vi.fn(),
    listPluginJobs: vi.fn(),
  };
  const jobs = new JobService(db);
  const host = new NativeServices(services as unknown as HostServiceRegistry, () => jobs, vi.fn());
  const request = (channel: string, payload: unknown) =>
    host.request(record(), 1, channel, payload);
  return { host, request, db, ...services };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('NativeServices', () => {
  it('uses only manifest endpoints for the trusted native app', async () => {
    const { host, network } = setup();
    const local = record();
    local.manifest.id = 'guyantools.lyric-island';
    local.manifest.trustLevel = 'trusted';
    local.manifest.nativeUi = {
      backend: 'slint',
      protocolVersion: 1,
      tokensVersion: '1.0.0',
      entry: { win32: 'bin/lyric-island.exe' },
      windows: [{ id: 'island', role: 'desktop-widget' }],
      publicHttpsEndpoints: ['https://music.163.com/api/search/get'],
    };
    local.installSource = { type: 'local', value: 'fixture' };
    const url = 'https://music.163.com/api/search/get';
    await host.request(local, 1, 'network.fetch', { url });
    expect(network.fetch).toHaveBeenCalledWith(
      expect.objectContaining({ url }),
      local.manifest.id,
      expect.arrayContaining([url])
    );
    await expect(
      host.request(local, 1, 'network.fetch', { url, publicHttpsEndpoints: [url] })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it.each([
    ['storage.get', 'storage.self'],
    ['clipboard.read', 'system.clipboard'],
    ['commands.execute', 'commands.execute'],
    ['files.open', 'system.dialog'],
    ['files.open', 'files.read'],
    ['files.save', 'files.write'],
    ['files.save', 'system.dialog'],
    ['network.fetch', 'network.fetch'],
    ['notifications.show', 'system.notifications'],
    ['jobs.cancel', 'jobs.manage'],
    ['media.get-state', 'media.preview'],
    ['media.get-artwork', 'media.preview'],
    ['shortcuts.register', 'system.shortcuts'],
  ])('requires declaration and approval on %s for %s', async (channel, permission) => {
    const { host } = setup();
    const without = permissions.filter((p) => p !== permission);
    for (const plugin of [record(without, permissions), record(permissions, without)]) {
      await expect(host.request(plugin, 1, channel, {})).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    }
  });
  it.each(['toString', 'runtime.host.get-theme', 'capabilities.call', 'storage.clear'])(
    'denies unknown route %s',
    async (channel) => {
      await expect(setup().request(channel, {})).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    }
  );
  it.each([
    ['storage.get', { key: 'x', pluginId: 'other' }],
    ['storage.set', { key: 'x' }],
    ['storage.delete', []],
    ['files.open', { kind: 'exe' }],
    ['files.save', { name: '../x', text: '' }],
    ['files.save', { name: 'a', path: 'C:/x', text: '' }],
    ['files.save', { name: 'C:\\x', text: '' }],
    ['clipboard.read', { text: 'x' }],
    ['clipboard.write', { text: 42 }],
    ['network.fetch', { url: 'https://example.org', headers: { x: 42 } }],
    ['network.fetch', { url: 'x', method: 'PATCH' }],
    ['notifications.show', { title: 'x', message: 'y', imageSource: { path: 'x' } }],
    ['commands.execute', { commandId: '' }],
    ['jobs.get', null],
    ['jobs.create', { kind: 'x' }],
    ['jobs.create', { kind: ' ' }],
    ['shortcuts.register', { accelerator: '', commandId: id + '.open' }],
    ['media.get-state', { pluginId: 'other' }],
    ['media.get-artwork', { pluginId: 'other' }],
  ])('rejects malformed %s', async (channel, data) => {
    await expect(setup().request(channel, data)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(dialog.showSaveDialog).not.toHaveBeenCalled();
  });
  it('keeps storage private and preserves explicit null', async () => {
    const { request, storage } = setup();
    await request('storage.set', { key: 'x', value: null });
    expect(storage.setPluginState).toHaveBeenCalledWith(id, 'x', null);
    expect(await request('storage.get', { key: 'x' })).toBe(42);
    expect(storage.getPluginState).toHaveBeenCalledWith(id, 'x');
    await request('storage.delete', { key: 'x' });
    expect(storage.deletePluginState).toHaveBeenCalledWith(id, 'x');
  });
  it('only lets the user select a folder and rejects caller-supplied paths', async () => {
    const { request } = setup();
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
      canceled: false,
      filePaths: ['D:/文档/项目'],
    });
    await expect(request('files.open', { kind: 'folder' })).resolves.toEqual({
      name: '项目',
      path: 'D:/文档/项目',
    });
    expect(dialog.showOpenDialog).toHaveBeenCalledWith({ properties: ['openDirectory'] });
    await expect(request('files.open', { kind: 'folder', path: 'D:/' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });
  it('uses only user-selected paths, handles cancellation and writes UTF-8', async () => {
    const { request } = setup();
    vi.mocked(dialog.showOpenDialog)
      .mockResolvedValueOnce({ canceled: false, filePaths: ['D:/文档/歌.lrc'] })
      .mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await request('files.open', { kind: 'lyrics' })).toEqual({
      name: '歌.lrc',
      path: 'D:/文档/歌.lrc',
    });
    expect(await request('files.open', { kind: 'image' })).toBeNull();
    vi.mocked(dialog.showSaveDialog)
      .mockResolvedValueOnce({ canceled: true, filePath: '' })
      .mockResolvedValueOnce({ canceled: false, filePath: 'D:/选定.txt' });
    const data = { name: '草稿.txt', text: '正文' };
    expect(await request('files.save', data)).toBeNull();
    expect(await request('files.save', data)).toEqual({ name: '选定.txt', path: 'D:/选定.txt' });
    expect(writeFile).toHaveBeenCalledExactlyOnceWith('D:/选定.txt', '正文', 'utf8');
  });
  it('blocks delayed writes after plugin disposal even on reopen', async () => {
    const { host, request } = setup();
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({
      canceled: false,
      filePath: 'D:/a.txt',
    });
    const saving = request('files.save', { name: 'x', text: 'Y' });
    host.disposePlugin(id);
    void host.request(record(), 2, 'storage.get', { key: 'x' });
    await expect(saving).rejects.toMatchObject({ code: 'PLUGIN_DISABLED' });
    expect(writeFile).not.toHaveBeenCalled();
  });
  it('forwards clipboard, notifications and bounded network requests with SDK response types', async () => {
    const { request, system, network } = setup();
    expect(await request('clipboard.read', {})).toBe('原文');
    expect(await request('clipboard.write', { text: '' })).toBeNull();
    expect(clipboard.writeText).toHaveBeenCalledWith('');
    expect(await request('notifications.show', { title: '标题', message: '正文' })).toBeNull();
    expect(system.showNotification).toHaveBeenCalledWith({
      type: 'text',
      size: 'sm',
      title: '标题',
      message: '正文',
    });
    const data = { url: 'https://example.org', method: 'GET', responseType: 'text', maxBytes: 256 };
    expect(await request('network.fetch', data)).toMatchObject({ status: 200 });
    expect(network.fetch).toHaveBeenCalledWith(data, id);
    await request('network.fetch', { url: data.url, maxBytes: 8000000 });
    expect(network.fetch.mock.calls[1][0].maxBytes).toBeLessThan(1024 * 1024);
  });
  it('collects native plugin logs after the observability grant is approved', async () => {
    const { request, logs, host, quota } = setup();
    await expect(
      request('logger.info', { message: '原生插件已启动', meta: { accessToken: 'secret' } })
    ).resolves.toBeNull();
    expect(logs.append).toHaveBeenCalledWith(id, 'native', 'info', '原生插件已启动', {
      accessToken: 'secret',
    });
    await expect(
      host.request(
        record(
          permissions,
          permissions.filter((value) => value !== 'observability.logs')
        ),
        1,
        'logger.error',
        { message: 'failed' }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(
      host.request(
        record(permissions.filter((value) => value !== 'observability.logs')),
        1,
        'logger.info',
        { message: 'undeclared' }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    vi.mocked(quota.allowLog).mockReturnValue(false);
    await expect(request('logger.error', { message: 'over quota' })).rejects.toMatchObject({
      code: 'QUOTA_EXCEEDED',
    });
  });
  it('rejects oversized escaped JSON before the runtime drops a response', async () => {
    const { request, network } = setup();
    network.fetch.mockResolvedValueOnce({ status: 200, body: '\n'.repeat(530000) });
    await expect(request('network.fetch', { url: 'https://example.org' })).rejects.toThrow(
      'NATIVE_RUNTIME_MESSAGE_TOO_LARGE'
    );
  });
  it('limits command dispatch to fully qualified manifest ids', async () => {
    const { request, commands } = setup();
    expect(await request('commands.execute', { commandId: id + '.open', payload: 42 })).toBe(true);
    expect(commands.execute).toHaveBeenCalledWith(id, id + '.open', 42);
    for (const commandId of ['open', id + '.unknown', 'other.open']) {
      await expect(request('commands.execute', { commandId })).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      await expect(
        request('shortcuts.register', { accelerator: 'Ctrl+A', commandId })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    }
    expect(commands.execute).toHaveBeenCalledTimes(1);
  });
  it('uses JobService ownership checks including parent jobs before creation', async () => {
    const { request, db } = setup();
    const data = { kind: 'index', input: { file: 1 } };
    await expect(request('jobs.create', { ...data, parentJobId: 'other' })).rejects.toMatchObject({
      code: 'OWNER_MISMATCH',
    });
    await expect(request('jobs.cancel', { id: 'other' })).rejects.toMatchObject({
      code: 'OWNER_MISMATCH',
    });
    await expect(request('jobs.get', { id: 'other' })).rejects.toMatchObject({
      code: 'OWNER_MISMATCH',
    });
    expect(db.createPluginJob).not.toHaveBeenCalled();
    expect(db.updatePluginJob).not.toHaveBeenCalled();
    expect(await request('jobs.create', { ...data, parentJobId: null })).toMatchObject({
      pluginId: id,
      kind: 'index',
      inputJson: '{"file":1}',
    });
    expect(await request('jobs.get', { id: 'mine' })).toMatchObject({ id: 'mine' });
    expect(await request('jobs.cancel', { id: 'mine' })).toMatchObject({ status: 'cancelled' });
  });
  it('registers and releases only this plugin’s shortcuts and invalidates stale callbacks', async () => {
    const { host, request, commands } = setup();
    const sync = vi.mocked(shortcutService.syncFeatureShortcuts);
    sync.mockImplementation(async (_owner, bindings) =>
      bindings.map(({ id, accelerator }) => ({
        id,
        accelerator,
        status: 'registered',
        message: '',
      }))
    );
    const data = { accelerator: 'Ctrl+Shift+A', commandId: id + '.open' };
    expect(await request('shortcuts.register', data)).toBe(true);
    const [owner, [binding]] = sync.mock.calls[0];
    expect(owner).toBe('native:' + id);
    binding.action();
    expect(commands.execute).toHaveBeenCalledWith(id, id + '.open');
    expect(await request('shortcuts.unregister', { accelerator: data.accelerator })).toBe(true);
    binding.action();
    expect(await request('shortcuts.unregister', { accelerator: data.accelerator })).toBe(false);
    await request('shortcuts.register', data);
    host.disposePlugin(id);
    sync.mock.calls.at(-1)[1][0].action();
    expect(commands.execute).toHaveBeenCalledTimes(1);
    expect(shortcutService.clearFeatureShortcuts).toHaveBeenCalledExactlyOnceWith(owner);
  });
  it('subscribes only with media.preview, never reuses a previous generation, and cannot restart after shutdown', async () => {
    const { host, request } = setup();
    const subscribe = vi.spyOn(NativePlayback.prototype, 'subscribe').mockResolvedValue(null);
    const release = vi.spyOn(NativePlayback.prototype, 'disposePlugin');
    await expect(host.request(record([], []), 1, 'media.get-state', {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(subscribe).not.toHaveBeenCalled();
    expect(await request('media.get-state', {})).toBeNull();
    expect(subscribe).toHaveBeenCalledWith(id, 1);
    await host.request(record(), 2, 'media.get-state', {});
    expect(subscribe).toHaveBeenCalledWith(id, 2);
    host.dispose();
    expect(release).toHaveBeenCalledTimes(2);
    await expect(request('media.get-state', {})).rejects.toMatchObject({ code: 'PLUGIN_DISABLED' });
  });
});
