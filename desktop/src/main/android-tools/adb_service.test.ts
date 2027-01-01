import { describe, expect, it, vi } from 'vitest';
import { EventEmitter, once } from 'node:events';
import { AdbDeviceService } from './adb_service';

function createToolchain() {
  return {
    getToolPath: vi.fn(() => 'C:/tools/adb.exe'),
  } as any;
}

function createTracker() {
  const tracker = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    kill: () => boolean;
  };
  tracker.stdout = new EventEmitter();
  tracker.stderr = new EventEmitter();
  tracker.kill = vi.fn(() => true);
  return tracker;
}

function frame(output: string) {
  return Buffer.from(
    Buffer.byteLength(output).toString(16).padStart(4, '0') + output.replace(/\n/g, '\r\n')
  );
}

describe('AdbDeviceService', () => {
  it('starts the adb server and returns the current device snapshot', async () => {
    const execute = vi
      .fn()
      .mockResolvedValue({ stdout: '', stderr: '' })
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
      .mockResolvedValueOnce({
        stdout: 'List of devices attached\nABC\tdevice usb:1-1 model:Pixel_8\n',
        stderr: '',
      });
    const service = new AdbDeviceService(createToolchain(), { execute });

    await service.initialize();

    expect(execute).toHaveBeenNthCalledWith(1, ['start-server']);
    await expect(service.listDevices()).resolves.toEqual([
      { serial: 'ABC', state: 'device', transport: 'adb-usb', model: 'Pixel 8', usb: true },
    ]);
  });

  it('retries device enumeration while adb is still warming up', async () => {
    const execute = vi
      .fn()
      .mockResolvedValue({ stdout: '', stderr: '' })
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
      .mockResolvedValueOnce({ stdout: 'List of devices attached\n', stderr: '' })
      .mockResolvedValueOnce({
        stdout: 'List of devices attached\nABC\tdevice usb:1-1 model:Pixel_8\n',
        stderr: '',
      });
    const service = new AdbDeviceService(createToolchain(), { execute });

    await service.initialize();
    await expect(service.listDevices()).resolves.toHaveLength(1);
    expect(execute.mock.calls.filter(([args]) => args[0] === 'devices')).toHaveLength(2);
  });

  it('emits changed snapshots from track-devices and stops tracking on dispose', async () => {
    const tracker = createTracker();
    const execute = vi.fn().mockResolvedValue({ stdout: '', stderr: '' });
    const service = new AdbDeviceService(createToolchain(), {
      execute,
      spawn: vi.fn(() => tracker as any),
    });
    const listener = vi.fn();

    service.onDevicesChanged(listener);
    const buffer = frame('XYZ\tunauthorized usb:2-1\n');
    tracker.stdout.emit('data', buffer.subarray(0, 2));
    tracker.stdout.emit('data', buffer.subarray(2, 9));
    expect(listener).not.toHaveBeenCalled();
    tracker.stdout.emit('data', buffer.subarray(9));
    await vi.waitFor(() => expect(listener).toHaveBeenCalledOnce());

    expect(listener).toHaveBeenCalledWith({
      devices: [{ serial: 'XYZ', state: 'unauthorized', transport: 'adb-usb', usb: true }],
      timestamp: expect.any(String),
    });

    tracker.stdout.emit('data', Buffer.from('0000'));
    await vi.waitFor(() =>
      expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ devices: [] }))
    );
    service.dispose();
    expect(tracker.kill).toHaveBeenCalled();
  });

  it('removes listeners without stopping a tracker used by other consumers', () => {
    const tracker = createTracker();
    const service = new AdbDeviceService(createToolchain(), {
      execute: vi.fn().mockResolvedValue({ stdout: '', stderr: '' }),
      spawn: vi.fn(() => tracker as any),
    });
    const unsubscribe = service.onDevicesChanged(() => undefined);
    const removeOther = service.onDevicesChanged(() => undefined);

    unsubscribe();

    expect(tracker.kill).not.toHaveBeenCalled();
    removeOther();
    expect(tracker.kill).toHaveBeenCalledOnce();
    service.dispose();
  });

  it('loads fixed version properties once for online devices and preserves USB metadata on tracked frames', async () => {
    const row = 'ABC device model:Pixel_8 transport_id:6\nDEF unauthorized transport_id:7\n';
    const tracker = createTracker();
    const execute = vi.fn(async (args: string[]) => ({
      stdout:
        args[0] === 'devices' ? row : args.at(-1) === 'ro.build.version.sdk' ? '34\n' : '14\n',
      stderr: '',
    }));
    const service = new AdbDeviceService(createToolchain(), { execute, spawn: () => tracker });
    const event = new EventEmitter();
    const changed = once(event, 'change');
    service.onDevicesChanged((payload) => event.emit('change', payload));
    tracker.stdout.emit('data', frame(row));
    await changed;
    expect(service.getDevice('ABC')).toMatchObject({
      androidVersion: '14',
      sdkLevel: 34,
      model: 'Pixel 8',
      transport: 'adb-usb',
    });
    await service.listDevices();
    expect(execute.mock.calls.filter(([args]) => args[0] === '-s')).toEqual([
      [['-s', 'ABC', 'shell', 'getprop', 'ro.build.version.sdk']],
      [['-s', 'ABC', 'shell', 'getprop', 'ro.build.version.release']],
    ]);
    service.dispose();
  });

  it('does not resurrect a removed device when getprop completes after an unplug', async () => {
    const tracker = createTracker();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const execute = vi.fn(async (args: string[]) => {
      if (args[0] === 'devices') return { stdout: 'ABC device transport_id:1\n', stderr: '' };
      await wait;
      return { stdout: '36', stderr: '' };
    });
    const service = new AdbDeviceService(createToolchain(), { execute, spawn: () => tracker });
    service.onDevicesChanged(() => undefined);
    const result = service.listDevices();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(3));
    tracker.stdout.emit('data', frame(''));
    release();
    await expect(result).resolves.toEqual([]);
    expect(service.getDevice('ABC')).toBeNull();
    service.dispose();
  });

  it('uses stdin for a pairing code, connects with the separate port, and only disconnects the named device', async () => {
    const address = '192.168.0.8:43210';
    const execute = vi.fn(async (args: string[]) => {
      const output: Record<string, string> = {
        pair: 'Enter pairing code: Successfully paired to 192.168.0.8:40771 [guid=adb-a]',
        connect: 'connected to ' + address,
        devices: address + ' device transport_id:7\nABC device transport_id:2',
        disconnect: 'disconnected ' + address,
      };
      return { stdout: output[args[0]] ?? '', stderr: '' };
    });
    const service = new AdbDeviceService(createToolchain(), { execute });
    await service.pairWireless({ address: '192.168.0.8:40771', code: '001234' });
    expect(execute).toHaveBeenCalledWith(['pair', '192.168.0.8:40771'], '001234\n');
    await service.connectWireless(address);
    expect(execute).toHaveBeenCalledWith(['connect', address]);
    await expect(service.disconnectWireless('ABC')).rejects.toThrow('ANDROID_DEVICE_NOT_FOUND');
    await service.disconnectWireless(address);
    expect(execute).toHaveBeenCalledWith(['disconnect', address]);
  });

  it('rejects adb failures reported on exit 0 and never returns the pairing secret', async () => {
    const execute = vi
      .fn()
      .mockRejectedValueOnce(new Error('012345'))
      .mockResolvedValue({ stdout: 'failed to connect to 10.0.0.2:5555', stderr: '' });
    const service = new AdbDeviceService(createToolchain(), { execute });
    await expect(
      service.pairWireless({ address: '10.0.0.2:37373', code: '012345' })
    ).rejects.toThrow(/^ANDROID_WIRELESS_PAIR_FAILED$/);
    await expect(service.connectWireless('10.0.0.2:5555')).rejects.toThrow(
      'ANDROID_WIRELESS_CONNECT_FAILED'
    );
  });
});
