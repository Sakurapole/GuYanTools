import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeWallpaperService } from './service';
import type { HomeWallpaperSelection } from '@/contracts/home_wallpaper';
import type { WallpaperProject } from './library';

const native = vi.hoisted(() => ({
  running: vi.fn(),
  open: vi.fn(),
  monitors: vi.fn(),
  discover: vi.fn(),
  verify: vi.fn(),
  watch: vi.fn(),
}));

vi.mock('./player', () => ({ runningPlayer: native.running, createWallpaperWindow: native.open }));
vi.mock('./library', async (original) => {
  const actual = await original<typeof import('./library')>();
  return {
    ...actual,
    discoverProjects: native.discover,
    readMonitors: native.monitors,
    validateProject: native.verify,
  };
});
vi.mock('node:fs', () => ({ watch: native.watch }));

const key = 'a'.repeat(64);
const project: WallpaperProject = {
  info: { id: key, title: '灯光', kind: 'scene', origin: 'local', preview: false },
  manifest: 'demo/project.json',
};
const selected: HomeWallpaperSelection = { mode: 'project', projectId: key };
const first = '00000000-0000-0000-0000-000000000001',
  second = '00000000-0000-0000-0000-000000000002';

beforeEach(() => {
  vi.useFakeTimers();
  native.running.mockResolvedValue({ root: 'demo', pid: 21 });
  native.discover.mockResolvedValue(new Map([[key, project]]));
  native.verify.mockResolvedValue(project);
  native.monitors.mockResolvedValue([{ id: 'Monitor0', projectId: key }]);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});
describe('home wallpaper lifetime', () => {
  it('rejects paths, forged identifiers and other window handles before starting a process', async () => {
    const service = new HomeWallpaperService(vi.fn());
    await expect(
      service.start(first, { mode: 'project', projectId: 'D:/game/project.json' })
    ).rejects.toThrow('无效');
    await expect(service.start(first, { mode: 'sync', monitor: 'window:123:0' })).rejects.toThrow(
      '无效'
    );
    expect(native.running).not.toHaveBeenCalled();
    await expect(
      service.start(first, { mode: 'project', projectId: '0'.repeat(64) })
    ).rejects.toThrow('未找到');
    expect(native.open).not.toHaveBeenCalled();
  });

  it('does not open a superseded project or let a stale release close a new window', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    native.open.mockReturnValue({ source: Promise.resolve('window:200:0'), close });
    const service = new HomeWallpaperService(vi.fn());
    const stale = service.start(first, selected);
    const current = service.start(second, selected);
    await expect(stale).rejects.toThrow('切换');
    expect(await current).toEqual({ sourceId: 'window:200:0', projectId: key });
    expect(native.open).toHaveBeenCalledOnce();
    await service.stop(first);
    expect(close).not.toHaveBeenCalled();
    await service.dispose();
    await service.stop(second);
    expect(close).toHaveBeenCalledOnce();
  });

  it('waits for the previous rendering window to close before switching projects', async () => {
    const service = new HomeWallpaperService(vi.fn());
    let finish!: () => void;
    const close = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    const closeNext = vi.fn().mockResolvedValue(undefined);
    native.open.mockReturnValueOnce({ source: Promise.resolve('window:200:0'), close });
    native.open.mockReturnValueOnce({ source: Promise.resolve('window:201:0'), close: closeNext });
    await service.start(first, selected);
    const switched = service.start(second, selected);
    await vi.advanceTimersByTimeAsync(1200);
    expect(close).toHaveBeenCalledOnce();
    expect(native.open).toHaveBeenCalledOnce();
    finish();
    expect((await switched).sourceId).toBe('window:201:0');
    expect(native.open).toHaveBeenCalledTimes(2);
    await service.dispose();
    expect(closeNext).toHaveBeenCalledOnce();
  });

  it('cleans up the render window after a failed launch and can start again', async () => {
    const service = new HomeWallpaperService(vi.fn());
    const close = vi.fn().mockResolvedValue(undefined);
    native.open.mockImplementationOnce(() => ({
      source: Promise.reject(new Error('unavailable')),
      close,
    }));
    await expect(service.start(first, selected)).rejects.toThrow('unavailable');
    expect(close).toHaveBeenCalledOnce();
    native.open.mockReturnValueOnce({ source: Promise.resolve('window:88:0'), close });
    expect((await service.start(second, selected)).sourceId).toBe('window:88:0');
    await service.dispose();
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('debounces changes, refreshes only when the followed display changes and disconnects both watchers', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const unwatch = vi.fn();
    native.watch.mockReturnValue({ close: unwatch, on: vi.fn() });
    native.open.mockReturnValue({ source: Promise.resolve('window:200:0'), close });
    const refresh = vi.fn();
    const service = new HomeWallpaperService(refresh);
    await service.start(first, { mode: 'sync', monitor: 'Monitor0' });
    const changed = native.watch.mock.calls[1][2];
    changed('change', 'other.bin');
    await vi.advanceTimersByTimeAsync(550);
    expect(native.monitors).toHaveBeenCalledOnce();
    changed('change', 'playliststate.bin');
    await vi.advanceTimersByTimeAsync(550);
    expect(refresh).not.toHaveBeenCalled();
    native.monitors.mockResolvedValue([{ id: 'Monitor0', projectId: 'b'.repeat(64) }]);
    changed('change', 'playliststate.bin');
    changed('rename', 'playliststate.bin');
    await vi.advanceTimersByTimeAsync(500);
    expect(refresh).toHaveBeenCalledExactlyOnceWith(first);
    changed('change', 'playliststate.bin');
    await service.dispose();
    await vi.advanceTimersByTimeAsync(500);
    expect(unwatch).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });
});
