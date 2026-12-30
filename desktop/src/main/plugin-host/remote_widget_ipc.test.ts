import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createPluginApi, type RemoteHostApi, type RemoteMountInput } from '@guyantools/plugin-sdk';
import { RemoteWidgetSessions } from './remote_widget_sessions';
import { PluginQuotaService } from './quota';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
const navigate = vi.fn();
const resolvePageTarget = vi.fn(() => ({ mode: 'main', routePath: '/plugins/demo/main' }));
const hostBus = new EventEmitter(),
  workerBus = new EventEmitter();
const host = {
  id: 1,
  mainFrame: {},
  isDestroyed: () => false,
  send: (name: string, data: unknown) => hostBus.emit(name, {}, data),
};
const worker = {
  id: 2,
  mainFrame: {},
  isDestroyed: () => false,
  send: (name: string, data: unknown) => workerBus.emit(name, data),
};
const detachedHost = {
  id: 3,
  mainFrame: {},
  isDestroyed: () => false,
  send: (name: string, data: unknown) => hostBus.emit(name, {}, data),
};
function transport(sender: typeof host) {
  return async (channel: string, ...args: unknown[]) =>
    handlers.get(channel)!({ sender, senderFrame: sender.mainFrame }, ...args);
}
vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, value: unknown) => {
      if (name === 'pluginHostApi') hostApi = value as RemoteHostApi;
    },
  },
  ipcMain: { handle: (key: string, handler: never) => handlers.set(key, handler), on: vi.fn() },
  get ipcRenderer() {
    return Object.assign(hostBus, { invoke: transport(host) });
  },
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
    remoteWidgets: sessions,
    getPageHostWebContents: (id: number) => {
      if (id === host.id) return host;
      if (id === detachedHost.id) return detachedHost;
      throw new Error('PLUGIN_PAGE_HOST_INVALID');
    },
    getRuntimeContext: (id: number) => (id === worker.id ? context : null),
    getHostServices: () => ({ navigation: { openRoute: navigate } }),
    resolvePluginPageTarget: resolvePageTarget,
  },
}));
let hostApi: RemoteHostApi;
const context = {
  pluginId: 'demo',
  pageId: '__worker__',
  runtime: 'worker',
  permissions: ['ui.contribute'],
};
const sessions = new RemoteWidgetSessions({
  host: () => host,
  hosts: () => [detachedHost],
  worker: () => worker,
  workspaceKey: () => 'workspace',
  workspace: { requireActive: vi.fn(), requireWidgetOwner: vi.fn() },
  record: () =>
    ({
      enabled: true,
      status: 'enabled',
      approvedPermissions: ['ui.contribute'],
      manifest: {
        runtime: 'worker',
        id: 'demo',
        entry: { worker: 'dist/worker.html' },
        permissions: ['ui.contribute'],
        contributes: {
          widgets: [
            {
              id: 'w',
              render: 'remote',
              entry: 'dist/widget.js',
              target: 'home',
              remoteUiVersion: 1,
            },
          ],
        },
      },
    }) as InstalledPluginRecord,
  appearance: () => ({ theme: 'light', surfaceMode: 'normal', locale: 'en' }),
  activation: { acquire: async () => vi.fn<() => void>() },
  quota: new PluginQuotaService(),
  audit: { record: vi.fn() },
});

it('connects the shell preload and SDK through registered IPC with a trusted top frame on each side', async () => {
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  try {
    const { registerPluginHostIpcHandlers } = await import('./ipc');
    registerPluginHostIpcHandlers(
      () => ({ webContents: host }) as unknown as Electron.BrowserWindow
    );
    await import('../../preload');
    const api = createPluginApi(transport(worker), (channel, callback) => {
      workerBus.on(channel, callback);
      return () => workerBus.off(channel, callback);
    });
    await api.navigation.openPage('main', 'source:a&other=1');
    expect(resolvePageTarget).toHaveBeenCalledWith('demo', 'main', 'main');
    expect(navigate).toHaveBeenCalledWith('/plugins/runtime/demo/main?pluginTarget=source%3Aa%26other%3D1');
    await expect(api.navigation.openPage('main', 'x'.repeat(257))).rejects.toThrow();
    const messages = vi.fn(),
      frames = vi.fn();
    const stopWorker = api.remoteUI.onMessage(messages),
      stopHost = hostApi.onRemoteWidgetFrame(frames);
    const input: RemoteMountInput = {
      pluginId: 'demo',
      widgetId: 'w',
      instanceId: 'one',
      width: 120,
      height: 110,
      colSpan: 1,
      rowSpan: 1,
    };
    await expect(transport(worker)('plugin-host:remote-ui:mount', input)).rejects.toThrow(
      'PLUGIN_PAGE_HOST_INVALID'
    );
    const detachedSessionId = await handlers.get('plugin-host:remote-ui:mount')!(
      { sender: detachedHost, senderFrame: detachedHost.mainFrame },
      input
    );
    expect(detachedSessionId).toEqual(expect.any(String));
    expect(() =>
      handlers.get('plugin-host:remote-ui:mount')!({ sender: host, senderFrame: {} }, input)
    ).toThrow('REMOTE_FRAME_DENIED');
    const sessionId = await hostApi.mountRemoteWidget(input);
    expect(messages).toHaveBeenCalledWith(expect.objectContaining({ type: 'mount', sessionId }));
    const frame = {
      type: 'snapshot' as const,
      sessionId,
      revision: 1,
      root: { id: 1, tag: 'div' },
    };
    await expect(
      handlers.get('plugin-runtime:remote-ui:frame')!({ sender: worker, senderFrame: {} }, frame)
    ).rejects.toThrow('REMOTE_FRAME_DENIED');
    context.permissions = [];
    await expect(api.remoteUI.send(frame)).rejects.toThrow('PERMISSION_DENIED');
    context.permissions = ['ui.contribute'];
    await api.remoteUI.send(frame);
    expect(frames).toHaveBeenCalledWith(frame);
    await expect(hostApi.readRemoteWidgetAsset(sessionId, 'asset:dist/a.png')).rejects.toThrow(
      'REMOTE_SESSION_DENIED'
    );
    const ack = { type: 'ack' as const, sessionId, revision: 1 };
    await hostApi.sendRemoteWidget(ack);
    expect(messages).toHaveBeenCalledWith(ack);
    sessions.dispose();
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error', sessionId }));
    stopWorker();
    stopHost();
    expect(workerBus.listenerCount('plugin-runtime:remote-ui:message')).toBe(0);
    expect(hostBus.listenerCount('plugin-host:remote-ui:frame')).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
