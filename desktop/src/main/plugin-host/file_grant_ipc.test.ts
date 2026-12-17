import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPluginApi } from '@guyantools/plugin-sdk';
import { HostServiceRegistry } from './host_services';
import { registerPluginHostIpcHandlers } from './ipc';

const { handlers, showOpenDialog, db } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  showOpenDialog: vi.fn(),
  db: { createFileGrant: vi.fn(), revokeFileGrant: vi.fn() },
}));
vi.mock('electron', () => ({
  dialog: { showOpenDialog },
  ipcMain: { handle: (key: string, fn: (...args: unknown[]) => Promise<unknown>) => handlers.set(key, fn), on: vi.fn() },
  app: { getPath: () => os.tmpdir() },
  safeStorage: { isEncryptionAvailable: () => false },
  shell: {},
  BrowserWindow: class {},
}));
vi.mock('../windows', () => ({ showNotification: vi.fn() }));
vi.mock('../../core/database', () => ({ dbManager: { getDatabase: () => db } }));
vi.mock('./android_service', () => ({ AndroidHostService: class {} }));
vi.mock('../android-tools', () => ({
  androidAdbService: { onDevicesChanged: vi.fn() },
  androidScrcpyService: { onSessionEvent: vi.fn() },
}));
vi.mock('./knowledge_editor_sessions', () => ({ knowledgeEditorSessions: {} }));
vi.mock('../app-config/manager', () => ({ appConfigManager: {} }));
vi.mock('./index', () => ({
  pluginHost: { getRuntimeContext: () => context, getHostServices: () => services },
}));

const services = new HostServiceRegistry();
const context = { pluginId: 'example.reader', runtime: 'ui', permissions: ['files.read', 'system.dialog'] };
const mainFrame = {};
const api = createPluginApi((channel, ...args) => handlers.get(channel)!({ sender: { id: 11,mainFrame }, senderFrame: mainFrame }, ...args));
let root: string;

beforeAll(async () => {
  registerPluginHostIpcHandlers(() => null);
  root = await mkdtemp(path.join(os.tmpdir(), 'guyan-reader-'));
  await writeFile(path.join(root, 'clip.ogg'), Buffer.from([0, 255, 123]));
});
afterAll(async () => { await rm(root, { recursive: true, force: true }); });
beforeEach(() => {
  vi.clearAllMocks();
  context.permissions = ['files.read', 'system.dialog'];
  showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [root] });
});

describe('plugin file grants through the SDK and runtime routes', () => {
  it('reads binary data and revokes a read-only grant without write permission', async () => {
    const grant = await api.files.pickDirectoryGrant('read');
    expect(showOpenDialog).toHaveBeenCalledWith({ title: '选择读取目录', properties: ['openDirectory'] });
    expect(grant?.accessMode).toBe('read');
    expect(db.createFileGrant).toHaveBeenCalledWith(expect.objectContaining({ accessMode: 'read' }));
    const id = grant!.id;
    await expect(api.files.read(id, 'clip.ogg')).resolves.toBe('AP97');
    await expect(api.files.write(id, 'clip.ogg', '')).rejects.toThrow('PERMISSION_DENIED');
    await expect(services.media.writeTags(context.pluginId, id, 'clip.ogg', {})).rejects.toThrow('PLUGIN_FILE_ACCESS_DENIED');
    await api.files.revoke(id);
    expect(db.revokeFileGrant).toHaveBeenCalledWith(context.pluginId, id);
    await expect(api.files.read(id, 'clip.ogg')).rejects.toThrow('FILE_NOT_GRANTED');
  });

  it('requires a dialog permission and validates the requested mode before selection', async () => {
    await expect(api.files.pickDirectoryGrant('write')).rejects.toThrow('PERMISSION_DENIED');
    await expect(api.files.pickDirectoryGrant('read-write')).rejects.toThrow('PERMISSION_DENIED');
    await expect(api.files.pickDirectoryGrant('unknown' as never)).rejects.toThrow('INVALID_INPUT');
    context.permissions = ['files.read'];
    await expect(api.files.pickDirectoryGrant('read')).rejects.toThrow('PERMISSION_DENIED');
    expect(showOpenDialog).not.toHaveBeenCalled();
    const data = await api.files.createDataGrant('read');
    await api.files.revoke(data.id);
  });

  it('honors cancellation and limits implicit mode to approved permissions', async () => {
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await api.files.pickDirectoryGrant()).toBeNull();
    expect(db.createFileGrant).not.toHaveBeenCalled();
    context.permissions = ['files.write', 'system.dialog'];
    const output = await api.files.pickDirectoryGrant();
    expect(output?.accessMode).toBe('write');
    context.permissions.push('files.read');
    await expect(api.files.read(output!.id, 'clip.ogg')).rejects.toThrow('FILE_NOT_GRANTED');
    expect((await api.files.pickDirectoryGrant())?.accessMode).toBe('read-write');
    await api.files.revoke(output!.id);
  });
});
