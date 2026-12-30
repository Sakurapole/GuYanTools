import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerProcessManagerIpcHandlers } from './ipc';

type Handler = (event: unknown, pid?: number) => Promise<unknown>;
const { handle, getAppMetrics, getAllWindows } = vi.hoisted(() => ({
  handle: vi.fn<(channel: string, handler: Handler) => void>(),
  getAppMetrics: vi.fn(),
  getAllWindows: vi.fn(),
}));
vi.mock('electron', () => ({
  ipcMain: { handle },
  app: { getAppMetrics },
  BrowserWindow: { getAllWindows },
}));

const imageLabel = '共享插件宿主 · image-1 · 2 个上下文';
const mediaLabel = '共享媒体播放';
const pluginLabels = vi.fn(() => new Map<number, string>());
const metric = (pid: number, type = 'Tab') => ({
  pid,
  type,
  cpu: { percentCPUUsage: 3 },
  memory: { workingSetSize: 2048 },
});
const mockWindow = (pid: number) => ({
  id: 100 + pid,
  isDestroyed: () => false,
  getTitle: () => '工具箱',
  webContents: { getOSProcessId: () => pid, getURL: () => 'app://tools/' },
  destroy: vi.fn(),
});

function invoke(channel: 'list' | 'kill', pid?: number) {
  const handler = handle.mock.calls.find(([name]) => name === 'process-manager:' + channel)?.[1];
  if (!handler) throw new Error('Missing handler: ' + channel);
  return handler({}, pid);
}

beforeAll(() => {
  registerProcessManagerIpcHandlers(pluginLabels, {
    isTaskManager: (id) => id === 77,
    samplePluginResources: () => ({
      rows: [
        {
          pluginId: 'demo',
          displayName: 'Demo',
          status: 'running',
          pids: [10, 11],
          lastError: 'sensitive',
          runtimeCount: 1,
          processCount: 2,
          partial: false,
          sharedProcessCount: 1,
          remoteSessionCount: 0,
          remoteSessions: [],
          sampledAt: 1,
          canToggleSuspension: false,
        },
      ],
      externalUsage: new Map([[11, { cpuPercent: 0, workingSetKiB: 2400, creationTime: 1 }]]),
    }),
  });
  registerProcessManagerIpcHandlers(pluginLabels);
});

beforeEach(() => {
  vi.spyOn(process, 'kill').mockReturnValue(true);
  pluginLabels.mockReset();
  getAppMetrics.mockReset().mockReturnValue([]);
  getAllWindows.mockReset().mockReturnValue([]);
});
afterEach(() => vi.restoreAllMocks());

describe('process manager IPC', () => {
  it('registers each channel once and reuses the handlers with fresh labels', async () => {
    expect(handle.mock.calls.map(([channel]) => channel).sort()).toEqual([
      'process-manager:gpu-info',
      'process-manager:kill',
      'process-manager:list',
      'process-manager:snapshot',
    ]);
    getAppMetrics.mockReturnValue([{ ...metric(11), name: 'Renderer' }]);
    pluginLabels.mockReturnValueOnce(new Map([[11, imageLabel]]));
    await expect(invoke('list')).resolves.toMatchObject([{ name: imageLabel }]);
    await expect(invoke('list')).resolves.toMatchObject([{ name: 'Renderer' }]);
    expect(pluginLabels).toHaveBeenCalledTimes(2);
    expect(getAppMetrics).toHaveBeenCalledTimes(2);
  });

  it('samples once per list and labels physical image and media PIDs without extra rows', async () => {
    pluginLabels.mockReturnValue(
      new Map([
        [11, imageLabel],
        [22, mediaLabel],
        [33, '已退出'],
      ])
    );
    getAppMetrics.mockReturnValue([
      { ...metric(11), name: 'Renderer' },
      { ...metric(22), serviceName: 'Audio' },
      { ...metric(44, 'Utility'), name: 'Network', serviceName: 'network.mojom' },
      { ...metric(55, 'Utility'), serviceName: 'Storage' },
      metric(66, 'GPU'),
    ]);
    await expect(invoke('list')).resolves.toMatchObject([
      { pid: 11, name: imageLabel, cpuPercent: 3, memoryWorkingSet: 2048 },
      { pid: 22, name: mediaLabel },
      { pid: 44, name: 'Network' },
      { pid: 55, name: 'Storage' },
      { pid: 66, name: 'GPU' },
    ]);
    expect(pluginLabels).toHaveBeenCalledTimes(1);
    expect(getAppMetrics).toHaveBeenCalledTimes(1);
    expect(getAllWindows).toHaveBeenCalledTimes(1);
  });

  it('shares one sample with the active task manager only and excludes debug details', async () => {
    const snapshot = handle.mock.calls.find(([name]) => name === 'process-manager:snapshot')![1];
    expect(() => snapshot({ sender: { id: 78 } })).toThrow('TASK_MANAGER_ONLY');
    pluginLabels.mockReturnValue(
      new Map([
        [10, imageLabel],
        [11, '原生插件 · Demo'],
      ])
    );
    getAppMetrics.mockReturnValue([metric(10)]);
    const result = await snapshot({ sender: { id: 77 } });
    expect(getAppMetrics).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      processes: [
        { pid: 10, pluginManaged: true },
        { pid: 11, memoryWorkingSet: 2400, cpuPercent: 0, pluginManaged: true },
      ],
      plugins: [{ displayName: 'Demo', pids: [10, 11] }],
    });
    expect(JSON.stringify(result)).not.toContain('sensitive');
  });

  it('maps live BrowserWindows by OS PID only for Tab metrics', async () => {
    const stale = mockWindow(11);
    stale.webContents.getOSProcessId = () => {
      throw new Error('disposed');
    };
    getAllWindows.mockReturnValue([
      stale,
      mockWindow(11),
      { ...mockWindow(22), isDestroyed: () => true },
      mockWindow(33),
    ]);
    getAppMetrics.mockReturnValue([metric(11), metric(22), metric(33, 'Utility')]);
    pluginLabels.mockReturnValue(new Map([[11, imageLabel]]));
    await expect(invoke('list')).resolves.toEqual([
      expect.objectContaining({
        pid: 11,
        name: imageLabel,
        windowId: 111,
        windowTitle: '工具箱',
        windowUrl: 'app://tools/',
      }),
      expect.not.objectContaining({ windowId: expect.anything() }),
      expect.not.objectContaining({ windowId: expect.anything() }),
    ]);
  });

  it.each([
    [11, imageLabel],
    [22, mediaLabel],
  ] as const)(
    'checks current ownership before attempting to end PID %i (%s)',
    async (pid, label) => {
      const win = mockWindow(pid);
      getAllWindows.mockReturnValue(pid === 11 ? [win] : []);
      getAppMetrics.mockReturnValue([metric(pid)]);
      await invoke('list');
      pluginLabels.mockReturnValue(new Map([[pid, label]]));
      await expect(invoke('kill', pid)).resolves.toMatchObject({
        ok: false,
        message: expect.stringContaining('共享'),
      });
      expect(pluginLabels).toHaveBeenCalledTimes(2);
      expect(getAppMetrics).toHaveBeenCalledTimes(1);
      expect(win.destroy).not.toHaveBeenCalled();
      expect(process.kill).not.toHaveBeenCalled();
    }
  );

  it('closes ordinary windows and uses the mocked kill only for a windowless PID', async () => {
    const win = mockWindow(44);
    getAllWindows.mockReturnValue([win]);
    pluginLabels.mockReturnValue(new Map([[11, imageLabel]]));
    await expect(invoke('kill', 44)).resolves.toEqual({ ok: true });
    expect(win.destroy).toHaveBeenCalledOnce();
    expect(process.kill).not.toHaveBeenCalled();
    await expect(invoke('kill', 55)).resolves.toEqual({ ok: true });
    expect(process.kill).toHaveBeenCalledExactlyOnceWith(55);
  });

  it.each([0, -1, 11.5, NaN, Infinity])(
    'rejects invalid PID %s before termination',
    async (pid) => {
      await expect(invoke('kill', pid)).resolves.toMatchObject({ ok: false });
      expect(getAllWindows).not.toHaveBeenCalled();
      expect(process.kill).not.toHaveBeenCalled();
    }
  );
});
