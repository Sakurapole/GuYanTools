import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { ScrcpySessionService } from './scrcpy_service';
import { buildMirrorArgs } from './scrcpy_args';

function createChild(pid = 1234) {
  const child = new EventEmitter() as EventEmitter & {
    pid: number;
    stdout: EventEmitter;
    stderr: EventEmitter;
    kill: () => boolean;
  };
  child.pid = pid;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn(() => child.emit('close', null));
  return child;
}

function createService(
  device: { serial: string; state: string; transport: string; usb: boolean; sdkLevel?: number } = {
    serial: 'ABC',
    state: 'device',
    transport: 'adb-usb',
    usb: true,
    sdkLevel: 33,
  }
) {
  const child = createChild();
  const spawn = vi.fn(() => child);
  const devices = { getDevice: vi.fn(() => device), onDevicesChanged: vi.fn(() => vi.fn()) };
  const toolchain = { getToolPath: vi.fn(() => 'C:/tools/scrcpy.exe') };
  const service = new ScrcpySessionService(toolchain as any, devices as any, { spawn });
  return { child, spawn, devices, toolchain, service };
}

describe('ScrcpySessionService', () => {
  it('detects software-only AVC once per attached device and uses VP8 for turbo', async () => {
    const { service, child: probe, spawn } = createService();
    const first = createChild(1201);
    const second = createChild(1202);
    spawn.mockReturnValueOnce(probe).mockReturnValueOnce(first).mockReturnValueOnce(second);
    const input = { deviceSerial: 'ABC', profile: 'turbo' as const, codec: 'auto' as const };
    const s = await service.startMirror(input);
    expect(spawn).toHaveBeenNthCalledWith(
      1,
      expect.any(String),
      ['--serial=ABC', '--list-encoders'],
      expect.anything()
    );
    probe.stdout.emit('data', '--video-codec=h264 --video-encoder=android.avc (sw)\n--video-co');
    probe.stdout.emit('data', 'dec=vp8 --video-encoder=android.vp8 (sw)\n');
    probe.emit('close', 0);
    expect(service.listSessions()[0]).toMatchObject({
      sessionId: s.sessionId,
      status: 'starting',
      pid: 1201,
    });
    const args = buildMirrorArgs({ ...input, codec: 'vp8' });
    expect(spawn).toHaveBeenNthCalledWith(2, expect.any(String), args, expect.anything());
    first.stdout.emit('data', 'INFO: Texture: 432x960\n');
    await service.stopSession(s.sessionId);
    await service.startMirror(input);
    expect(spawn).toHaveBeenCalledTimes(3);
    expect(spawn).toHaveBeenLastCalledWith(expect.any(String), args, expect.anything());
    await service.dispose();
  });

  it('falls back to AVC only on a VP8 encoder error and preserves video-only settings', async () => {
    const { service, child, spawn } = createService();
    const replacement = createChild(500);
    spawn.mockReturnValueOnce(child).mockReturnValueOnce(replacement);
    const input = {
      deviceSerial: 'ABC',
      codec: 'vp8' as const,
      profile: 'turbo' as const,
      audio: false,
      control: false,
      bufferMs: 16 as const,
    };
    await service.startMirror(input);
    child.stderr.emit('data', 'ERROR: unsupported video codec vp8');
    child.emit('close', 1);
    expect(spawn).toHaveBeenLastCalledWith(
      expect.any(String),
      buildMirrorArgs({ ...input, codec: 'h264' }),
      expect.anything()
    );
    replacement.stderr.emit('data', 'ERROR: video encoder failed');
    replacement.emit('close', 1);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(service.listSessions()[0].status).toBe('failed');
  });

  it('cancels an encoder probe without a later auto launch', async () => {
    const { service, child, spawn } = createService();
    const s = await service.startMirror({ deviceSerial: 'ABC', profile: 'turbo' });
    await service.stopSession(s.sessionId);
    child.emit('close', 0);
    expect(spawn).toHaveBeenCalledOnce();
    expect(service.listSessions()[0].status).toBe('exited');
  });

  it('finishes an explicit stop even if a descendant retains a stdio pipe', async () => {
    const { service, child } = createService();
    child.kill = vi.fn(() => child.emit('exit', null));
    const ended = vi.fn();
    service.onSessionEvent(({ type }) => {
      if (type === 'exited') ended();
    });
    const session = await service.startMirror({ deviceSerial: 'ABC' });
    await service.stopSession(session.sessionId);
    expect(service.isBusy('ABC')).toBe(false);
    child.emit('close', null);
    expect(ended).toHaveBeenCalledOnce();
  });

  it('starts a mirror session with explicit device and input modes', async () => {
    const { service, spawn, child } = createService();

    const session = await service.startMirror({ deviceSerial: 'ABC' });

    expect(spawn).toHaveBeenCalledWith(
      'C:/tools/scrcpy.exe',
      buildMirrorArgs({ deviceSerial: 'ABC' }),
      expect.objectContaining({ shell: false, windowsHide: true })
    );
    expect(session).toMatchObject({
      deviceSerial: 'ABC',
      mode: 'mirror-control',
      keyboard: 'uhid',
      mouse: 'uhid',
      status: 'starting',
      pid: 1234,
    });
    child.stdout.emit('data', 'INFO: Texture: 720x1600\r\n');
    expect(service.listSessions()[0].status).toBe('running');
  });

  it('parses split frame counters and reports real samples without accepting stale process output', async () => {
    const { service, child, spawn } = createService({
      serial: 'ABC',
      state: 'device',
      transport: 'adb-tcpip',
      usb: false,
      sdkLevel: 29,
    });
    const listener = vi.fn();
    service.onMirrorStats(listener);
    const session = await service.startMirror({ deviceSerial: 'ABC', control: false, maxFps: 120 });
    expect(session).toMatchObject({ keyboard: 'disabled', mouse: 'disabled', status: 'starting' });
    expect(spawn).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining(['--max-size=1280', '--max-fps=120', '--no-audio', '--no-control']),
      expect.objectContaining({
        env: expect.objectContaining({
          ADB: expect.any(String),
          SCRCPY_SERVER_PATH: expect.any(String),
        }),
      })
    );
    child.stdout.emit('data', 'INFO: Texture: 576x1280\r\nINFO: 5');
    child.stdout.emit('data', '9 fps (+1 frames skipped)\r\nINFO: 0 fps\n');
    expect(listener).toHaveBeenNthCalledWith(1, {
      sessionId: session.sessionId,
      codec: 'h264',
      fps: 59,
      skipped: 1,
      width: 576,
      height: 1280,
    });
    expect(listener).toHaveBeenNthCalledWith(2, expect.objectContaining({ fps: 0, skipped: 0 }));
    await service.stopSession(session.sessionId);
    child.stdout.emit('data', 'INFO: 30 fps\n');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('rejects overlapping launches and closes on unplug without falling back or double terminal events', async () => {
    const { service, child, devices, spawn } = createService();
    const changed = vi.fn();
    devices.onDevicesChanged.mockImplementation((listener?: (event: { devices: [] }) => void) => {
      changed.mockImplementation(() => listener?.({ devices: [] }));
      return vi.fn();
    });
    const events = vi.fn();
    service.onSessionEvent(events);
    await service.startMirror({ deviceSerial: 'ABC' });
    await expect(service.startAudio({ deviceSerial: 'ABC' })).rejects.toThrow(
      'ANDROID_DEVICE_BUSY'
    );
    changed();
    child.emit('close', 1);
    expect(child.kill).toHaveBeenCalledOnce();
    expect(spawn).toHaveBeenCalledOnce();
    expect(events).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'device-disconnected' })
    );
    expect(service.listSessions()[0]).toMatchObject({
      status: 'failed',
      errorCode: 'ANDROID_DEVICE_OFFLINE',
    });
  });

  it('does not retry a launch failure unrelated to UHID or leak a pending session', async () => {
    const { service, child, spawn } = createService();
    await service.startMirror({ deviceSerial: 'ABC' });
    child.emit('error', new Error('spawn ENOENT'));
    child.emit('close', 1);
    expect(service.listSessions()[0]).toMatchObject({
      status: 'failed',
      errorMessage: 'spawn ENOENT',
    });
    expect(spawn).toHaveBeenCalledOnce();
    expect(service.isBusy('ABC')).toBe(false);
  });

  it('terminates a stalled launch, including when a window closes during startup', async () => {
    vi.useFakeTimers();
    try {
      const { service, child } = createService();
      await service.startMirror({ deviceSerial: 'ABC' });
      await vi.advanceTimersByTimeAsync(20_001);
      expect(child.kill).toHaveBeenCalledOnce();
      expect(service.listSessions()[0]).toMatchObject({
        status: 'failed',
        errorCode: 'ANDROID_SESSION_START_FAILED',
      });
      await service.dispose();
      expect(service.listSessions()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts an audio-only session and rejects unsupported duplication', async () => {
    const { service } = createService({
      serial: 'ABC',
      state: 'device',
      transport: 'adb-usb',
      usb: true,
      sdkLevel: 32,
    });

    await expect(service.startAudio({ deviceSerial: 'ABC' })).resolves.toMatchObject({
      mode: 'audio-only',
    });
    await expect(
      service.startAudio({ deviceSerial: 'ABC', duplicateOnDevice: true })
    ).rejects.toThrow('ANDROID_AUDIO_UNSUPPORTED');
  });

  it('stops a session and emits a lifecycle event', async () => {
    const { service, child } = createService();
    const events: unknown[] = [];
    service.onSessionEvent((event) => events.push(event));
    const session = await service.startMirror({ deviceSerial: 'ABC' });
    child.stdout.emit('data', 'INFO: Texture: 720x1600\n');

    await service.stopSession(session.sessionId);

    expect(child.kill).toHaveBeenCalled();
    expect(service.listSessions()[0]).toMatchObject({
      sessionId: session.sessionId,
      status: 'exited',
    });
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'created' }),
        expect.objectContaining({ type: 'started' }),
        expect.objectContaining({ type: 'stopped' }),
      ])
    );
  });

  it('surfaces scrcpy stderr when an audio session fails', async () => {
    const { service, child } = createService();
    const events: any[] = [];
    service.onSessionEvent((event) => events.push(event));
    const session = await service.startAudio({ deviceSerial: 'ABC' });
    child.stderr.emit(
      'data',
      Buffer.from('ERROR: audio capture is not supported on this device\n')
    );
    child.emit('close', 1);

    expect(events.at(-1)).toMatchObject({
      type: 'failed',
      session: {
        sessionId: session.sessionId,
        errorMessage: 'ERROR: audio capture is not supported on this device',
      },
    });
  });

  it('retries a failed UHID launch once with SDK input', async () => {
    const first = createChild(100);
    const second = createChild(200);
    const spawn = vi
      .fn()
      .mockReturnValueOnce(first as any)
      .mockReturnValueOnce(second as any);
    const service = new ScrcpySessionService(
      { getToolPath: () => 'C:/tools/scrcpy.exe' } as any,
      {
        onDevicesChanged: () => vi.fn(),
        getDevice: () => ({
          serial: 'ABC',
          state: 'device',
          transport: 'adb-usb',
          usb: true,
          sdkLevel: 33,
        }),
      } as any,
      { spawn }
    );
    const input = {
      deviceSerial: 'ABC',
      profile: 'smooth' as const,
      audio: false,
      maxFps: 90 as const,
    };
    const sessionPromise = service.startMirror(input);
    first.stderr.emit('data', 'ERROR: Failed to open /dev/uhid\n');
    first.emit('close', 1);
    const session = await sessionPromise;

    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'C:/tools/scrcpy.exe',
      buildMirrorArgs({ ...input, keyboard: 'sdk', mouse: 'sdk' }),
      expect.anything()
    );
    expect(session).toMatchObject({
      keyboard: 'uhid',
      mouse: 'uhid',
      pid: 100,
      status: 'starting',
    });
    first.emit('close', 1);
    second.stdout.emit('data', 'INFO: Texture: 576x1280\n');
    expect(service.listSessions()[0]).toMatchObject({
      keyboard: 'sdk',
      mouse: 'sdk',
      pid: 200,
      status: 'running',
    });
  });

  it('requires an online device and USB transport for OTG', async () => {
    const offline = createService({
      serial: 'ABC',
      state: 'offline',
      transport: 'adb-usb',
      usb: true,
    });
    await expect(offline.service.startMirror({ deviceSerial: 'ABC' })).rejects.toThrow(
      'ANDROID_DEVICE_OFFLINE'
    );

    const tcp = createService({
      serial: 'ABC',
      state: 'device',
      transport: 'adb-tcpip',
      usb: false,
    });
    await expect(tcp.service.startOtg({ deviceSerial: 'ABC' })).rejects.toThrow(
      'ANDROID_USB_CONFLICT'
    );
  });
});
