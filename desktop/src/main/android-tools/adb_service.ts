import { execFile as nodeExecFile, spawn as nodeSpawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type {
  AndroidDevice,
  AndroidDeviceEvent,
  AndroidWirelessPairInput,
} from '@/contracts/android-tools';
import { parseAdbDevices } from './adb_parser';
import type { AndroidToolchainManager } from './toolchain';

type Execute = (args: string[], stdin?: string) => Promise<{ stdout: string; stderr: string }>;

interface TrackerProcess {
  stdout: EventEmitter;
  stderr?: EventEmitter;
  on: (event: 'close' | 'error', listener: () => void) => TrackerProcess;
  kill: () => boolean | void;
}

interface AdbDeviceServiceOptions {
  execute?: Execute;
  spawn?: (
    file: string,
    args: string[],
    options: { windowsHide: boolean; stdio: ['ignore', 'pipe', 'pipe'] }
  ) => TrackerProcess;
}

type Version = Pick<AndroidDevice, 'sdkLevel' | 'androidVersion'>;

export class AdbDeviceService {
  private readonly executeCommand: Execute;
  private readonly spawnTracker: NonNullable<AdbDeviceServiceOptions['spawn']>;
  private readonly emitter = new EventEmitter();
  private readonly abort = new AbortController();
  private readonly versions = new Map<string, Promise<Version>>();
  private devices: AndroidDevice[] = [];
  private snapshot: Promise<AndroidDevice[]> = Promise.resolve([]);
  private tracker: TrackerProcess | null = null;
  private trackerPath = '';
  private retryTimer?: NodeJS.Timeout;
  private revision = 0;
  private disposed = false;

  constructor(
    private readonly toolchain: AndroidToolchainManager,
    options: AdbDeviceServiceOptions = {}
  ) {
    this.executeCommand =
      options.execute ??
      ((args, stdin) =>
        new Promise((resolve, reject) => {
          const child = nodeExecFile(
            this.toolchain.getToolPath('adb'),
            args,
            {
              windowsHide: true,
              shell: false,
              signal: this.abort.signal,
              timeout: args.includes('getprop') ? 3500 : 15_000,
              maxBuffer: 512 * 1024,
            },
            (error, stdout, stderr) => {
              if (error) reject(error);
              else resolve({ stdout, stderr });
            }
          );
          // adb pair reads the code interactively. Keep it out of argv.
          child.stdin?.on('error', reject);
          child.stdin?.end(stdin);
        }));
    this.spawnTracker =
      options.spawn ?? ((file, args, spawnOptions) => nodeSpawn(file, args, spawnOptions));
  }

  async initialize() {
    if (this.disposed) throw new Error('ANDROID_SERVICE_DISPOSED');
    await this.executeCommand(['start-server']);
  }

  async pairWireless({ address, code }: AndroidWirelessPairInput) {
    if (this.disposed) throw new Error('ANDROID_SERVICE_DISPOSED');
    const result = await this.executeCommand(['pair', address], code + '\n').catch(
      (): null => null
    );
    if (!result || !/Successfully paired to /i.test(result.stdout + result.stderr)) {
      throw new Error('ANDROID_WIRELESS_PAIR_FAILED');
    }
  }

  async connectWireless(address: string) {
    if (this.disposed) throw new Error('ANDROID_SERVICE_DISPOSED');
    const result = await this.executeCommand(['connect', address]).catch((): null => null);
    const output = result ? result.stdout + '\n' + result.stderr : '';
    if (/failed to authenticate|unauthorized/i.test(output))
      throw new Error('ANDROID_DEVICE_UNAUTHORIZED');
    // adb connect can return exit code 0 even when the target refused the connection.
    if (!/^(?:already )?connected to /im.test(output))
      throw new Error('ANDROID_WIRELESS_CONNECT_FAILED');
    const devices = await this.listDevices(address);
    if (!devices.some((device) => device.serial === address))
      throw new Error('ANDROID_WIRELESS_CONNECT_FAILED');
    return devices;
  }

  async disconnectWireless(serial: string) {
    const device = this.getDevice(serial);
    if (!device || device.transport !== 'adb-tcpip' || /^emulator-\d+$/.test(serial)) {
      throw new Error('ANDROID_DEVICE_NOT_FOUND');
    }
    const result = await this.executeCommand(['disconnect', serial]).catch((): null => null);
    if (!result || !/^disconnected /im.test(result.stdout + '\n' + result.stderr)) {
      throw new Error('ANDROID_WIRELESS_DISCONNECT_FAILED');
    }
    return this.listDevices();
  }

  async listDevices(waitForSerial?: string) {
    if (this.disposed) throw new Error('ANDROID_SERVICE_DISPOSED');
    if (this.emitter.listenerCount('devices-changed')) this.startTracking();
    // USB enumeration and newly authenticated TCP transports may still be settling.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const revision = this.revision;
      const result = await this.executeCommand(['devices', '-l']);
      const next = parseAdbDevices(result.stdout);
      const ready = waitForSerial
        ? next.some((device) => device.serial === waitForSerial && device.state === 'device')
        : next.length > 0;
      if (ready || attempt === 2) {
        if (revision !== this.revision) return this.snapshot;
        return this.updateDevices(next);
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
    }
    return this.devices;
  }

  getDevice(serial: string) {
    return this.devices.find((device) => device.serial === serial) ?? null;
  }

  onDevicesChanged(listener: (event: AndroidDeviceEvent) => void) {
    this.emitter.on('devices-changed', listener);
    this.startTracking();
    return () => {
      this.emitter.off('devices-changed', listener);
      if (!this.emitter.listenerCount('devices-changed')) this.stopTracking();
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    this.stopTracking();
    this.emitter.removeAllListeners();
  }

  private stopTracking() {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    const tracker = this.tracker;
    this.tracker = null;
    tracker?.kill();
    this.versions.clear();
    this.revision++;
    this.snapshot = Promise.resolve(this.devices);
  }

  private startTracking() {
    if (this.disposed) return;
    const file = this.toolchain.getToolPath('adb');
    if (this.tracker && this.trackerPath === file) return;
    this.stopTracking();
    this.trackerPath = file;
    const tracker = this.spawnTracker(file, ['track-devices', '-l'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.tracker = tracker;
    let pending = Buffer.alloc(0);
    tracker.stderr?.on('data', () => undefined);
    tracker.stdout.on('data', (chunk: Buffer | string) => {
      if (this.tracker !== tracker) return;
      // adb prefixes each UTF-8 snapshot with four hex bytes. Windows adds
      // CRs after counting the bytes, and a pipe may split even the header.
      const bytes = Buffer.from(chunk);
      pending = Buffer.concat([
        pending,
        bytes.includes(13) ? bytes.filter((b) => b !== 13) : bytes,
      ]);
      while (pending.length >= 4) {
        const header = pending.toString('ascii', 0, 4);
        if (!/^[\da-f]{4}$/i.test(header)) {
          pending = Buffer.alloc(0);
          return;
        }
        const end = 4 + Number.parseInt(header, 16);
        if (pending.length < end) return;
        const frame = pending.toString('utf8', 4, end);
        pending = pending.subarray(end);
        void this.updateDevices(parseAdbDevices(frame));
      }
    });
    const closed = (restart: boolean) => {
      if (this.tracker !== tracker) return;
      this.tracker = null;
      this.versions.clear();
      if (restart && !this.disposed && this.emitter.listenerCount('devices-changed')) {
        this.retryTimer = setTimeout(() => this.startTracking(), 1500);
        this.retryTimer.unref();
      }
    };
    tracker.on('close', () => closed(true));
    // A missing binary is retried on the next explicit enumeration after installation.
    tracker.on('error', () => closed(false));
  }

  private readVersion(serial: string) {
    let pending = this.versions.get(serial);
    if (!pending) {
      const read = (prop: string) =>
        this.executeCommand(['-s', serial, 'shell', 'getprop', prop]).then(
          ({ stdout }) => stdout.trim(),
          () => ''
        );
      pending = Promise.all([read('ro.build.version.sdk'), read('ro.build.version.release')]).then(
        ([sdk, release]) => ({
          ...(/^\d{1,3}$/.test(sdk) ? { sdkLevel: Number(sdk) } : {}),
          ...(release ? { androidVersion: release.slice(0, 48) } : {}),
        })
      );
      this.versions.set(serial, pending);
    }
    return pending;
  }

  private updateDevices(next: AndroidDevice[]) {
    this.snapshot = this.enrichDevices(next);
    return this.snapshot;
  }

  private async enrichDevices(next: AndroidDevice[]): Promise<AndroidDevice[]> {
    const revision = ++this.revision;
    const online = new Set(
      next.filter((device) => device.state === 'device').map((device) => device.serial)
    );
    for (const serial of this.versions.keys()) {
      if (!online.has(serial)) this.versions.delete(serial);
    }
    const enriched = await Promise.all(
      next.map(async (device) => {
        if (device.state !== 'device') return device;
        const version = await this.readVersion(device.serial);
        if (!version.sdkLevel && this.revision === revision) this.versions.delete(device.serial);
        return { ...device, ...version };
      })
    );
    if (this.disposed) return [];
    if (this.revision !== revision) return this.snapshot;
    if (JSON.stringify(this.devices) !== JSON.stringify(enriched)) {
      this.devices = enriched;
      const event: AndroidDeviceEvent = { devices: enriched, timestamp: new Date().toISOString() };
      this.emitter.emit('devices-changed', event);
    }
    return this.devices;
  }
}
