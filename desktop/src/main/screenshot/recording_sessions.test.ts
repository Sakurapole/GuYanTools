import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { screen } from 'electron';
import {
  NATIVE_SCREENSHOT_CHANNELS as channels,
  type NativeRecordingOpen,
} from '@/contracts/native_screenshot';
import { RecordingSessions } from './recording_sessions';
import type { RecordingFile } from './recording_files';

const mocks = vi.hoisted(() => ({ appPath: vi.fn(), display: vi.fn(), window: vi.fn() }));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    app: { getPath: mocks.appPath },
    screen: Object.assign(new EventEmitter(), { getAllDisplays: mocks.display }),
  };
});
vi.mock('./recording_window', () => ({ createRecordingWindow: mocks.window }));

const bounds = { x: -800, y: 20, width: 800, height: 480 };
const selection = {
  sessionId: 'current',
  assetId: 'last',
  display: {
    id: 11,
    scaleFactor: 1,
    rotation: 0,
    physicalBounds: bounds,
    logicalBounds: bounds,
    workArea: bounds,
  },
  region: { x: 10, y: 30, width: 640, height: 360 },
};
const access = { theme: 'dark', canSave: () => true } as const;
const runtime = { generation: 3, invoke: vi.fn() };
let directory: string;
let recordings: RecordingSessions;
let closed: Promise<void>[];
let players: EventEmitter[];

function fragment() {
  return Buffer.concat(
    ['ftyp', 'moov', 'moof', 'mdat'].map((type) => {
      const data = Buffer.alloc(12);
      data.writeUInt32BE(12);
      data.write(type, 4);
      return data;
    })
  );
}

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-recording-'));
  mocks.appPath.mockReturnValue(directory);
  mocks.display.mockReturnValue([{ id: 11, scaleFactor: 1, rotation: 0, bounds }]);
  runtime.invoke.mockResolvedValue({ accepted: true });
  closed = [];
  players = [];
  mocks.window.mockImplementation((file: RecordingFile) => {
    const window = new EventEmitter();
    players.push(window);
    return {
      window,
      ready: Promise.resolve(),
      preserve: () => {
        closed.push(file.close(false));
        window.emit('closed');
      },
    };
  });
  recordings = new RecordingSessions();
});
afterEach(async () => {
  recordings.dispose();
  await Promise.all(closed);
  vi.resetAllMocks();
  await fs.rm(directory, { recursive: true, force: true });
});

async function start() {
  const index = runtime.invoke.mock.calls.length;
  await recordings.open(selection, runtime, access, () => true);
  expect(runtime.invoke.mock.calls[index][0]).toBe(channels.recordOpen);
  return runtime.invoke.mock.calls[index][1] as NativeRecordingOpen;
}

describe('recording grants', () => {
  it('rejects a half-turn even when the display bounds have not changed', async () => {
    mocks.display.mockReturnValueOnce([{ id: 11, scaleFactor: 1, rotation: 180, bounds }]);
    await expect(start()).rejects.toThrow('SCREENSHOT_DISPLAY_UNAVAILABLE');
    expect(runtime.invoke).not.toHaveBeenCalled();
    expect(recordings.busy).toBe(false);
  });
  it('refuses a changed monitor, a second live capture, and an untrusted completion path', async () => {
    mocks.display.mockReturnValueOnce([{ id: 11, bounds, scaleFactor: 2 }]);
    await expect(start()).rejects.toThrow('DISPLAY');
    const grant = await start();
    expect(grant.hasRecovery).toBe(false);
    await expect(start()).rejects.toThrow('BUSY');
    expect(mocks.window).not.toHaveBeenCalled();
    const event = {
      action: 'completed',
      sessionId: grant.sessionId,
      recordingId: grant.recordingId,
      width: 640,
      height: 360,
      durationMs: 3400,
      outputPath: 'D:/other.mp4',
    } as const;
    await expect(recordings.event({ ...event, width: -1 }, 3)).rejects.toThrow('INVALID');
    await fs.writeFile(grant.outputPath, fragment());
    const done = recordings.event(event, 3);
    await expect(recordings.event(event, 3)).rejects.toThrow('INVALID');
    await done;
    expect(mocks.window).toHaveBeenCalledOnce();
    expect(mocks.window.mock.calls[0][0].slot.file).toBe(grant.outputPath);
    expect((await start()).hasRecovery).toBe(false);
    await recordings.shutdown();
    recordings.dispose();
    await Promise.all(closed);
    expect(await fs.readFile(grant.outputPath)).toEqual(fragment());
  });

  it('stops the matching display once on rotation, releases listeners and retains recovery data on shutdown', async () => {
    const grant = await start();
    const changed = (id: number, metrics: string[]) =>
      (screen as EventEmitter).emit('display-metrics-changed', {}, { id }, metrics);
    changed(99, ['bounds']);
    changed(11, ['workArea']);
    expect(runtime.invoke).toHaveBeenCalledOnce();
    changed(11, ['rotation']);
    changed(11, ['scaleFactor']);
    expect(runtime.invoke).toHaveBeenCalledTimes(2);
    expect(runtime.invoke).toHaveBeenLastCalledWith(
      channels.recordStop,
      { recordingId: grant.recordingId, reason: expect.any(String) },
      6000
    );
    await fs.writeFile(grant.outputPath, fragment());
    await recordings.shutdown();
    expect((screen as EventEmitter).listenerCount('display-removed')).toBe(0);
    expect((screen as EventEmitter).listenerCount('display-metrics-changed')).toBe(0);
    const next = await start();
    expect(next.hasRecovery).toBe(true);
    await recordings.event(
      { sessionId: next.sessionId, recordingId: next.recordingId, action: 'recover' },
      3
    );
    expect(mocks.window.mock.calls[0][0].slot.id).toBe(grant.recordingId);
    expect(mocks.window.mock.calls[0][0].recovered).toBe(true);
    await expect(fs.stat(path.dirname(next.outputPath))).rejects.toHaveProperty('code', 'ENOENT');
  });

  it('permits retry after the player failed to open, and does not delete the only copy', async () => {
    const grant = await start();
    await fs.writeFile(grant.outputPath, fragment());
    const input = {
      action: 'completed',
      sessionId: grant.sessionId,
      recordingId: grant.recordingId,
      width: 640,
      height: 400,
      durationMs: 1000,
    } as const;
    mocks.window.mockImplementationOnce(() => {
      throw new Error('no renderer');
    });
    await expect(recordings.event(input, 3)).rejects.toThrow('no renderer');
    expect(recordings.busy).toBe(true);
    expect(await fs.readFile(grant.outputPath)).toEqual(fragment());
    await recordings.event(input, 3);
    expect(recordings.busy).toBe(false);
    expect(players.length).toBe(1);
  });
});
