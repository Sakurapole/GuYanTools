import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPluginApi } from '@guyantools/plugin-sdk';
import type { PluginRuntimeContext } from '@/contracts/plugin_host';
import type { createRuntimeDispatch } from './execution/dispatch';
import { requireRestrictedChannel } from './execution/worker_consent';

const autoHotkey = {
  getStatus: vi.fn(),
  pickInterpreter: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
};
const context: PluginRuntimeContext = {
  pluginId: 'example.clock',
  runtime: 'worker',
  pageId: '__worker__',
  trustLevel: 'sandboxed',
  permissions: [],
};
const sender = { id: 21, isDestroyed: () => false, getOSProcessId: () => 123, send: vi.fn() };
type Dispatch = ReturnType<typeof createRuntimeDispatch>['dispatch'];
let dispatch: Dispatch;
const api = createPluginApi((channel, ...args) => dispatch(sender, channel, args));

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: class {},
  webContents: {},
}));
vi.mock('../android-tools', () => ({
  androidAdbService: { onDevicesChanged: vi.fn() },
  androidScrcpyService: { onSessionEvent: vi.fn() },
}));
vi.mock('./knowledge_editor_sessions', () => ({ knowledgeEditorSessions: {} }));
vi.mock('../app-config/manager', () => ({ appConfigManager: {} }));
vi.mock('./index', () => ({
  pluginHost: {
    getRuntimeContext: (id: number) => (id === sender.id ? context : undefined),
    getHostServices: () => ({ autoHotkey }),
    setWorkerDispatch: (handler: Dispatch) => {
      dispatch = handler;
    },
  },
}));

beforeAll(async () => {
  const { registerPluginHostIpcHandlers } = await import('./ipc');
  registerPluginHostIpcHandlers(() => null);
});
beforeEach(() => {
  vi.clearAllMocks();
  context.permissions = ['autohotkey.execute'];
  context.pageId = '__worker__';
});

describe('AutoHotkey worker routes', () => {
  it('requires the independent grant on every route, including stop and status', async () => {
    context.permissions = ['process.execute', 'system.dialog'];
    const denied = { code: 'PERMISSION_DENIED' };
    await expect(api.autoHotkey.getStatus()).rejects.toMatchObject(denied);
    await expect(api.autoHotkey.pickInterpreter()).rejects.toMatchObject(denied);
    await expect(api.autoHotkey.start({ scriptId: 'clock' })).rejects.toMatchObject(denied);
    await expect(api.autoHotkey.stop('clock')).rejects.toMatchObject(denied);
    for (const fn of Object.values(autoHotkey)) expect(fn).not.toHaveBeenCalled();
  });

  it('binds all operations to the logical worker, never the physical pool process', async () => {
    const owner = { pluginId: context.pluginId, runtimeId: sender.id };
    await expect(api.autoHotkey.pickInterpreter()).rejects.toThrow('system.dialog');
    expect(autoHotkey.pickInterpreter).not.toHaveBeenCalled();
    context.permissions.push('system.dialog');
    await api.autoHotkey.pickInterpreter();
    await api.autoHotkey.getStatus();
    await api.autoHotkey.start({ scriptId: 'clock' });
    await api.autoHotkey.stop('clock');
    expect(autoHotkey.getStatus).toHaveBeenCalledWith(owner);
    expect(autoHotkey.pickInterpreter).toHaveBeenCalledWith(owner);
    expect(autoHotkey.start).toHaveBeenCalledWith(owner, { scriptId: 'clock' });
    expect(autoHotkey.stop).toHaveBeenCalledWith(owner, 'clock');
  });

  it('denies page contexts and restricted workers', async () => {
    context.pageId = 'main';
    await expect(api.autoHotkey.start({ scriptId: 'clock' })).rejects.toThrow('WORKER_REQUIRED');
    expect(autoHotkey.start).not.toHaveBeenCalled();
    for (const op of ['status', 'pick-interpreter', 'start', 'stop'])
      expect(() => requireRestrictedChannel('plugin-runtime:autohotkey:' + op, [])).toThrow(
        'RESTRICTED_WORKER'
      );
  });
});
