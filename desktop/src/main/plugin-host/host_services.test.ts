import { describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
vi.mock('../windows', () => ({ showNotification: vi.fn() }));
const { getPath, showOpenDialog, pickerOwner } = vi.hoisted(() => ({
  getPath: vi.fn(() => 'C:/test-user-data'),
  showOpenDialog: vi.fn(),
  pickerOwner: { isDestroyed: () => false },
}));
vi.mock('electron', () => ({
  app: { getPath },
  dialog: { showOpenDialog },
  safeStorage: { isAsyncEncryptionAvailable: async () => false },
  shell: {},
  BrowserWindow: { fromWebContents: () => pickerOwner },
  webContents: { fromId: (id: number) => (id === 7 ? { id } : undefined) },
}));
vi.mock('./android_service', () => ({ AndroidHostService: class {} }));
import { CommandService, HostServiceRegistry } from './host_services';
import { showNotification } from '../windows';
import { PluginCommandRouter } from './command_router';

describe('CommandService', () => {
  it('passes the original payload to a host command handler', async () => {
    const router = new PluginCommandRouter();
    router.register('example.plugin', 'example.plugin.run', (payload) => payload);
    const payload = { token: 'needed-by-plugin', nested: { password: 'original' } };
    await expect(
      new CommandService(router).executeHost('example.plugin', 'example.plugin.run', payload)
    ).resolves.toMatchObject({ accepted: true, result: payload });
  });

  it('opens a native picker that accepts a plugin directory or manifest file', async () => {
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(new HostServiceRegistry().system.pickLocalPluginPath()).resolves.toBeNull();
    expect(showOpenDialog).toHaveBeenLastCalledWith(
      expect.objectContaining({
        properties: ['openFile', 'openDirectory'],
        filters: [{ name: 'Plugin manifest', extensions: ['json'] }],
      })
    );
  });

  it('parents the Remote UI file picker and returns a revocable single-file grant', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'guyantools-remote-picker-'));
    try {
      const file = path.join(directory, 'document.txt');
      await writeFile(file, 'content');
      const host = new HostServiceRegistry();
      const authorize = vi.fn(async () => {});
      showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] });
      const [selection] = await host.pickRemoteFiles(
        'demo',
        7,
        { accept: '.txt', multiple: true },
        authorize
      );
      expect(showOpenDialog).toHaveBeenLastCalledWith(
        pickerOwner,
        expect.objectContaining({
          properties: ['openFile', 'multiSelections'],
          filters: expect.arrayContaining([expect.objectContaining({ extensions: ['txt'] })]),
        })
      );
      expect(selection).toEqual({ grantId: expect.any(String), name: 'document.txt', size: 7 });
      await expect(host.revokePluginDataGrant('demo', selection.grantId)).resolves.toMatchObject({
        revoked: true,
      });
      showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
      await expect(
        host.pickRemoteFiles('demo', 7, { accept: '', multiple: false }, authorize)
      ).resolves.toEqual([]);
      expect(authorize).toHaveBeenCalledTimes(2);
      await expect(
        host.pickRemoteFiles('demo', 8, { accept: '', multiple: false }, authorize)
      ).rejects.toThrow('REMOTE_FILE_HOST');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('forwards plugin notification payloads to the application notification service', async () => {
    await new HostServiceRegistry().system.showNotification({
      type: 'richText',
      size: 'md',
      tone: 'error',
      title: 'AI 图像处理工具 · 运行环境',
      message: '依赖安装失败',
    });
    expect(showNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        tone: 'error',
        message: '依赖安装失败',
      })
    );
  });
});

describe('local plugin picker directory', () => {
  it('remembers a selected directory across service instances and keeps it after cancellation', async () => {
    const userData = await mkdtemp(path.join(tmpdir(), 'guyantools-plugin-picker-'));
    const selected = path.join(userData, '示例插件');
    const other = path.join(userData, 'other');
    getPath.mockReturnValue(userData);
    try {
      await mkdir(selected);
      await mkdir(other);
      const cancel = { canceled: true, filePaths: [other] };
      showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [selected] });
      const picker = new HostServiceRegistry().system;
      await expect(picker.pickLocalPluginPath()).resolves.toBe(selected);
      expect(showOpenDialog.mock.lastCall?.[0]).not.toHaveProperty('defaultPath');

      showOpenDialog.mockResolvedValueOnce(cancel);
      await expect(picker.pickLocalPluginPath()).resolves.toBeNull();
      expect(showOpenDialog).toHaveBeenLastCalledWith(
        expect.objectContaining({ defaultPath: selected })
      );

      showOpenDialog.mockResolvedValueOnce(cancel);
      await expect(new HostServiceRegistry().system.pickLocalPluginPath()).resolves.toBeNull();
      expect(showOpenDialog).toHaveBeenLastCalledWith(
        expect.objectContaining({ defaultPath: selected })
      );

      showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [other] });
      await expect(picker.pickLocalPluginPath()).resolves.toBe(other);
      showOpenDialog.mockResolvedValueOnce(cancel);
      await new HostServiceRegistry().system.pickLocalPluginPath();
      expect(showOpenDialog).toHaveBeenLastCalledWith(
        expect.objectContaining({ defaultPath: other })
      );
    } finally {
      getPath.mockReset();
      await rm(userData, { recursive: true, force: true });
    }
  });

  it('remembers the manifest directory and falls back when it is no longer available', async () => {
    const userData = await mkdtemp(path.join(tmpdir(), 'guyantools-plugin-manifest-picker-'));
    const selected = path.join(userData, 'plugin');
    const manifest = path.join(selected, 'guyantools.plugin.json');
    getPath.mockReturnValue(userData);
    try {
      await mkdir(selected);
      await writeFile(manifest, '{}');
      showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [manifest] });
      await expect(new HostServiceRegistry().system.pickLocalPluginPath()).resolves.toBe(manifest);
      expect(showOpenDialog.mock.lastCall?.[0]).not.toHaveProperty('defaultPath');

      showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
      await new HostServiceRegistry().system.pickLocalPluginPath();
      expect(showOpenDialog).toHaveBeenLastCalledWith(
        expect.objectContaining({ defaultPath: selected })
      );

      const moved = path.join(userData, 'moved');
      await rename(selected, moved);
      showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
      await new HostServiceRegistry().system.pickLocalPluginPath();
      expect(showOpenDialog.mock.lastCall?.[0]).not.toHaveProperty('defaultPath');
    } finally {
      getPath.mockReset();
      await rm(userData, { recursive: true, force: true });
    }
  });
});
