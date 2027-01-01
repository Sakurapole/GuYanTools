import { spawn as nodeSpawn } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  AndroidDevice,
  AndroidMirrorInput,
  AndroidMirrorStats,
  AndroidSession,
  AndroidSessionEvent,
  AndroidVideoCodec,
} from '@/contracts/android-tools';
import type { AdbDeviceService } from './adb_service';
import type { AndroidToolchainManager } from './toolchain';
import { buildAudioArgs, buildMirrorArgs, buildOtgArgs, selectTurboCodec } from './scrcpy_args';

interface ScrcpyChild {
  pid?: number;
  stdout: EventEmitter;
  stderr: EventEmitter;
  on(event: 'spawn', listener: () => void): void;
  on(event: 'close' | 'exit', listener: (code: number | null) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  kill: (signal?: NodeJS.Signals | number) => boolean;
}

interface ScrcpySessionServiceOptions {
  spawn?: (
    file: string,
    args: string[],
    options: {
      env: NodeJS.ProcessEnv;
      shell: false;
      windowsHide: boolean;
      detached: boolean;
      stdio: ['ignore', 'pipe', 'pipe'];
    }
  ) => ScrcpyChild;
}

type SessionInput = { deviceSerial: string };

function assertDevice(device: AndroidDevice | null): asserts device is AndroidDevice {
  if (!device) throw new Error('ANDROID_DEVICE_NOT_FOUND');
  if (device.state === 'unauthorized') throw new Error('ANDROID_DEVICE_UNAUTHORIZED');
  if (device.state === 'offline') throw new Error('ANDROID_DEVICE_OFFLINE');
  if (device.state !== 'device') throw new Error('ANDROID_DEVICE_NOT_FOUND');
}

interface ActiveProcess {
  child: ScrcpyChild;
  closed: Promise<void>;
  timeout: NodeJS.Timeout;
}

export class ScrcpySessionService {
  private readonly spawnProcess: NonNullable<ScrcpySessionServiceOptions['spawn']>;
  private readonly sessions = new Map<string, AndroidSession>();
  private readonly active = new Map<string, ActiveProcess>();
  private readonly codecs = new WeakMap<AndroidDevice, AndroidVideoCodec>();
  private readonly emitter = new EventEmitter();
  private unwatch?: () => void;
  private disposed = false;

  constructor(
    private readonly toolchain: AndroidToolchainManager,
    private readonly devices: AdbDeviceService,
    options: ScrcpySessionServiceOptions = {}
  ) {
    this.spawnProcess =
      options.spawn ?? ((file, args, spawnOptions) => nodeSpawn(file, args, spawnOptions));
  }

  async startMirror(input: AndroidMirrorInput, ownerPluginId?: string) {
    const device = this.devices.getDevice(input.deviceSerial);
    assertDevice(device);
    const mirror: AndroidMirrorInput = {
      ...input,
      profile: input.profile ?? (device.transport === 'adb-tcpip' ? 'smooth' : 'balanced'),
      audio: device.sdkLevel !== undefined && device.sdkLevel < 30 ? false : input.audio,
    };
    const keyboard = input.control === false ? 'disabled' : (input.keyboard ?? 'uhid');
    const mouse = input.control === false ? 'disabled' : (input.mouse ?? 'uhid');
    const auto = mirror.profile === 'turbo' && (!mirror.codec || mirror.codec === 'auto');
    if (auto) mirror.codec = this.codecs.get(device);
    return this.startProcess({
      deviceSerial: device.serial,
      mode: 'mirror-control',
      keyboard,
      mouse,
      args:
        auto && !mirror.codec
          ? [`--serial=${device.serial}`, '--list-encoders']
          : buildMirrorArgs(mirror),
      ownerPluginId,
      mirror,
    });
  }

  async startAudio(input: SessionInput & { duplicateOnDevice?: boolean }, ownerPluginId?: string) {
    const device = this.devices.getDevice(input.deviceSerial);
    assertDevice(device);
    if (device.sdkLevel !== undefined && device.sdkLevel < 30) {
      throw new Error('ANDROID_AUDIO_UNSUPPORTED');
    }
    const args = buildAudioArgs({
      deviceSerial: device.serial,
      sdkLevel: device.sdkLevel,
      duplicateOnDevice: input.duplicateOnDevice,
    });
    return this.startProcess({
      deviceSerial: device.serial,
      mode: 'audio-only',
      keyboard: 'disabled',
      mouse: 'disabled',
      args,
      ownerPluginId,
    });
  }

  async startOtg(
    input: SessionInput & { keyboard?: boolean; mouse?: boolean },
    ownerPluginId?: string
  ) {
    const device = this.devices.getDevice(input.deviceSerial);
    assertDevice(device);
    if (device.usb !== true || device.transport !== 'adb-usb') {
      throw new Error('ANDROID_USB_CONFLICT');
    }
    return this.startProcess({
      deviceSerial: device.serial,
      mode: 'otg',
      keyboard: input.keyboard === false ? 'disabled' : 'aoa',
      mouse: input.mouse === false ? 'disabled' : 'aoa',
      args: buildOtgArgs(input),
      ownerPluginId,
    });
  }

  listSessions() {
    return Array.from(this.sessions.values()).map((session) => ({ ...session }));
  }

  onSessionEvent(listener: (event: AndroidSessionEvent) => void) {
    this.emitter.on('session', listener);
    return () => this.emitter.off('session', listener);
  }

  onMirrorStats(listener: (stats: AndroidMirrorStats) => void) {
    this.emitter.on('mirror-stats', listener);
    return () => this.emitter.off('mirror-stats', listener);
  }

  isBusy(serial: string) {
    return Array.from(this.sessions.values()).some(
      (session) => session.deviceSerial === serial && this.active.has(session.sessionId)
    );
  }

  async stopSession(sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('ANDROID_SESSION_NOT_FOUND');
    const process = this.active.get(sessionId);
    if (!process) return;
    if (session.status !== 'stopping') {
      session.status = 'stopping';
      clearTimeout(process.timeout);
      this.emit('stopped', session);
      process.child.kill();
    }
    await process.closed;
  }

  async stopSessionsForOwner(ownerPluginId: string | undefined) {
    const owned = this.listSessions().filter((session) => session.ownerPluginId === ownerPluginId);
    await Promise.all(owned.map((session) => this.stopSession(session.sessionId)));
  }

  async dispose() {
    this.disposed = true;
    this.unwatch?.();
    this.unwatch = undefined;
    await Promise.all(Array.from(this.active.keys(), (id) => this.stopSession(id)));
    this.emitter.removeAllListeners();
    this.sessions.clear();
  }

  private startProcess(
    input: Pick<
      AndroidSession,
      'deviceSerial' | 'mode' | 'keyboard' | 'mouse' | 'ownerPluginId'
    > & {
      args: string[];
      mirror?: AndroidMirrorInput;
    }
  ) {
    if (this.disposed) throw new Error('ANDROID_SERVICE_DISPOSED');
    const { args, mirror, ...details } = input;
    if (this.isBusy(details.deviceSerial)) throw new Error('ANDROID_DEVICE_BUSY');
    this.unwatch ??= this.devices.onDevicesChanged(({ devices }) => {
      for (const session of this.sessions.values()) {
        // OTG can take over the USB interface, legitimately removing it from ADB.
        if (
          session.mode === 'otg' ||
          !this.active.has(session.sessionId) ||
          session.status === 'stopping'
        )
          continue;
        if (devices.some((item) => item.serial === session.deviceSerial && item.state === 'device'))
          continue;
        session.errorCode = 'ANDROID_DEVICE_OFFLINE';
        session.errorMessage = '设备连接已断开，请重新连接后再试。';
        void this.stopSession(session.sessionId);
      }
    });
    const session: AndroidSession = {
      ...details,
      sessionId: crypto.randomUUID(),
      status: 'starting',
      startedAt: new Date().toISOString(),
    };
    this.sessions.set(session.sessionId, session);
    this.emit('created', session);
    this.spawnForSession(session, args, mirror);
    return { ...session };
  }

  private spawnForSession(session: AndroidSession, args: string[], mirror?: AndroidMirrorInput) {
    const { sessionId } = session;
    const probing = args.includes('--list-encoders');
    let encoders = '';
    let child: ScrcpyChild;
    try {
      child = this.spawnProcess(this.toolchain.getToolPath('scrcpy'), args, {
        env: {
          ...process.env,
          ADB: this.toolchain.getToolPath('adb'),
          SCRCPY_SERVER_PATH: this.toolchain.getToolPath('scrcpy-server'),
        },
        shell: false,
        windowsHide: true,
        detached: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      this.finish(
        session,
        'ANDROID_SESSION_START_FAILED',
        error instanceof Error ? error.message : String(error)
      );
      return;
    }
    session.pid = child.pid;
    let release!: () => void;
    const closed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const timeout = setTimeout(
      () => {
        if (this.active.get(sessionId)?.child !== child || session.status !== 'starting') return;
        if (probing) {
          child.kill();
          return;
        }
        session.errorCode = 'ANDROID_SESSION_START_FAILED';
        session.errorMessage = '设备未能在 20 秒内启动，请检查连接、解锁设备或降低画质。';
        void this.stopSession(sessionId);
      },
      probing ? 5000 : 20_000
    );
    timeout.unref();
    this.active.set(sessionId, { child, closed, timeout });
    const isCurrent = () => this.active.get(sessionId)?.child === child;
    const started = () => {
      if (!isCurrent() || session.status !== 'starting') return;
      clearTimeout(timeout);
      session.status = 'running';
      this.emit('started', session);
    };

    let stderr = '';
    let width: number | undefined;
    let height: number | undefined;
    let pending = '';
    if (session.mode === 'otg') child.on('spawn', started);
    child.stdout.on('data', (chunk: Buffer | string) => {
      if (!isCurrent()) return;
      if (probing) {
        encoders = (encoders + chunk.toString()).slice(0, 65536);
        return;
      }
      const lines = (pending + chunk.toString()).split(/\r?\n/);
      pending = (lines.pop() ?? '').slice(-4096);
      for (const line of lines) {
        if (session.mode === 'audio-only' && line.includes('INFO: Device:')) started();
        if (session.mode !== 'mirror-control') continue;
        const size = line.match(/INFO: Texture: (\d+)x(\d+)/);
        if (size) {
          width = Number(size[1]);
          height = Number(size[2]);
          started();
        }
        // scrcpy reports the rendered rate once per second, including zero
        // on static screens. No encoded frames enter the Electron process.
        const fps = line.match(/^INFO: (\d+) fps(?: \(\+(\d+) frames skipped\))?/);
        if (!fps || (fps[1] === '0' && !width)) continue;
        started();
        if (session.status === 'running') {
          this.emitter.emit('mirror-stats', {
            sessionId,
            codec: mirror?.codec === 'vp8' ? 'vp8' : 'h264',
            fps: Number(fps[1]),
            skipped: Number(fps[2] ?? 0),
            width,
            height,
          } satisfies AndroidMirrorStats);
        }
      }
    });
    child.stderr.on('data', (chunk: Buffer | string) => {
      if (isCurrent()) stderr = (stderr + chunk.toString()).replace(/\r/g, '').slice(-4096);
    });
    const exited = (code: number | null, error?: Error) => {
      if (!isCurrent()) return;
      clearTimeout(timeout);
      this.active.delete(sessionId);
      release();
      if (session.status === 'stopping') {
        this.finish(session, session.errorCode, session.errorMessage);
        return;
      }
      if (probing && mirror && !error && !this.disposed) {
        const codec = code === 0 ? selectTurboCodec(encoders) : 'h264';
        const device = this.devices.getDevice(session.deviceSerial);
        if (device && code === 0) this.codecs.set(device, codec);
        const input = { ...mirror, codec };
        this.spawnForSession(session, buildMirrorArgs(input), input);
        return;
      }
      if (code === 0) {
        this.finish(session);
        return;
      }
      if (mirror && session.status === 'starting' && !this.disposed && !error) {
        if ((session.keyboard === 'uhid' || session.mouse === 'uhid') && /uhid/i.test(stderr)) {
          session.keyboard = 'sdk';
          session.mouse = 'sdk';
          const input: AndroidMirrorInput = { ...mirror, keyboard: 'sdk', mouse: 'sdk' };
          this.spawnForSession(session, buildMirrorArgs(input), input);
          return;
        }
        if (
          mirror.codec === 'vp8' &&
          /vp8|video codec|video encoder|MediaCodec|video\/x-vnd.on2/i.test(stderr)
        ) {
          const device = this.devices.getDevice(session.deviceSerial);
          if (device) this.codecs.set(device, 'h264');
          const input: AndroidMirrorInput = { ...mirror, codec: 'h264' };
          this.spawnForSession(session, buildMirrorArgs(input), input);
          return;
        }
      }
      const message =
        error?.message ||
        stderr
          .trim()
          .split('\n')
          .filter((line) => !line.includes('file pushed'))
          .join('\n');
      this.finish(
        session,
        session.status === 'starting' ? 'ANDROID_SESSION_START_FAILED' : 'ANDROID_SESSION_EXITED',
        message || 'scrcpy 已异常退出，请检查设备连接。'
      );
    };
    child.on('error', (error) => exited(1, error));
    // ADB descendants can briefly keep inherited pipes open on Windows.
    // A requested stop only needs OS confirmation that scrcpy has exited.
    child.on('exit', (code) => {
      if (session.status === 'stopping') exited(code);
    });
    child.on('close', (code) => exited(code));
  }

  private finish(session: AndroidSession, errorCode?: string, errorMessage?: string) {
    session.status = errorCode ? 'failed' : 'exited';
    session.errorCode = errorCode;
    session.errorMessage = errorMessage;
    this.emit(
      errorCode === 'ANDROID_DEVICE_OFFLINE'
        ? 'device-disconnected'
        : errorCode
          ? 'failed'
          : 'exited',
      session
    );
    if (!this.active.size) {
      this.unwatch?.();
      this.unwatch = undefined;
    }
    // Keep recent failure diagnostics without retaining an unbounded process history.
    const ended = [...this.sessions.values()].filter(
      (item) => item.status === 'exited' || item.status === 'failed'
    );
    for (const item of ended.slice(0, -16)) this.sessions.delete(item.sessionId);
  }

  private emit(type: AndroidSessionEvent['type'], session: AndroidSession) {
    this.emitter.emit('session', {
      type,
      session: { ...session },
      timestamp: new Date().toISOString(),
    } satisfies AndroidSessionEvent);
  }
}
