import { afterEach, expect, it, vi } from 'vitest';
import { multiDeviceClipboardService } from './service';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: (): Electron.BrowserWindow[] => [] },
}));
vi.mock('@guyantools/core', () => ({ JsMultiDeviceClipboardHost: class {} }));
vi.mock('@/core/database', () => ({ dbManager: {} }));
vi.mock('@/main/app-config/manager', () => ({ appConfigManager: {} }));
vi.mock('./clipboard_platform_adapter', () => ({ clipboardPlatformAdapter: {} }));
vi.mock('./window', () => ({ showMultiDeviceClipboardWindow: vi.fn() }));

const host = {
  registerEventSink: vi.fn<(listener: (payload: string) => void) => void>(),
  unregisterEventSink: vi.fn(),
  stopDiscovery: vi.fn(),
  startDiscovery: vi.fn(),
};
const service = multiDeviceClipboardService as unknown as {
  host: typeof host;
  ensureServer(): Promise<void>;
  ensureLocalDevice(): Promise<{ name: string }>;
  startDiscovery(
    localDevice: { id: string; name: string },
    feature: { networkInterfacePriority: string[] }
  ): void;
  startPolling(): void;
  handleNativeEvent(payload: string): void;
  applyConfig(config: { features: { multiDeviceClipboard: { enabled: boolean } } }): Promise<void>;
};
const enable = (enabled: boolean) =>
  service.applyConfig({ features: { multiDeviceClipboard: { enabled } } });

afterEach(async () => {
  await multiDeviceClipboardService.dispose();
  vi.restoreAllMocks();
});

it('drops stale callbacks and pending starts across disable, re-enable and disposal', async () => {
  service.host = host;
  vi.spyOn(service, 'ensureServer').mockResolvedValue(undefined);
  const device = vi.spyOn(service, 'ensureLocalDevice').mockResolvedValue({ name: 'test' });
  vi.spyOn(service, 'startDiscovery').mockImplementation(() => undefined);
  vi.spyOn(service, 'startPolling').mockImplementation(() => undefined);
  const receive = vi.spyOn(service, 'handleNativeEvent').mockImplementation(() => undefined);

  await enable(true);
  const first = host.registerEventSink.mock.calls[0][0];
  await enable(false);
  expect(host.unregisterEventSink).toHaveBeenCalledOnce();
  await enable(true);
  const second = host.registerEventSink.mock.calls[1][0];
  first('old');
  second('current');
  expect(receive.mock.calls).toEqual([['current']]);

  let complete!: (device: { name: string }) => void;
  device.mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve;
    })
  );
  const starting = enable(true);
  await Promise.resolve();
  await multiDeviceClipboardService.dispose();
  complete({ name: 'late' });
  await starting;
  second('after dispose');
  expect(receive).toHaveBeenCalledOnce();
  expect(host.registerEventSink).toHaveBeenCalledTimes(2);
  expect(host.unregisterEventSink).toHaveBeenCalledTimes(2);
});

it('uses mDNS-only discovery by default', () => {
  service.host = host;

  service.startDiscovery({ id: 'local-device', name: 'test' }, { networkInterfacePriority: [] });

  expect(host.startDiscovery).toHaveBeenCalledWith(
    expect.objectContaining({
      probeLocalAddresses: [],
      httpProbeEnabled: false,
    })
  );
});
