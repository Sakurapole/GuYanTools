import { mount, enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HomeWallpaperApi, HomeWallpaperStream } from '@/contracts/home_wallpaper';
import HomeWallpaperSurface from './HomeWallpaperSurface.vue';

enableAutoUnmount(afterEach);
const source = { mode: 'project', projectId: 'f'.repeat(64) } as const;

function setup() {
  const capture = vi.fn();
  const play = vi.spyOn(HTMLVideoElement.prototype, 'play').mockResolvedValue(undefined);
  const off = vi.fn();
  let refresh: (id: string) => void;
  const start = vi
    .fn<HomeWallpaperApi['start']>()
    .mockResolvedValue({ sourceId: 'window:2456:0', projectId: source.projectId });
  const stop = vi.fn<HomeWallpaperApi['stop']>().mockResolvedValue(undefined);
  vi.stubGlobal('homeWallpaperApi', {
    start,
    stop,
    onRefresh: (fn: typeof refresh) => {
      refresh = fn;
      return off;
    },
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: capture },
  });
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  capture.mockResolvedValue(stream);
  return {
    start,
    stop,
    capture,
    play,
    off,
    track,
    stream,
    refresh: () => refresh(start.mock.calls[0][0]),
  };
}

beforeEach(() => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

it('captures a single muted window and releases the source while the page is hidden', async () => {
  const { start, capture, stop, track, play, off } = setup();
  const widget = mount(HomeWallpaperSurface, { props: { source } });
  await flushPromises();
  const lease = start.mock.calls[0][0];
  expect(start).toHaveBeenCalledWith(lease, source);
  expect(capture).toHaveBeenCalledWith({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: 'window:2456:0',
        maxFrameRate: 30,
      },
    },
  });
  expect(play).toHaveBeenCalledOnce();
  expect(widget.emitted('ready')?.at(-1)).toEqual([true]);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  await flushPromises();
  expect(stop).toHaveBeenCalledWith(lease);
  expect(track.stop).toHaveBeenCalledOnce();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  await flushPromises();
  expect(start).toHaveBeenCalledTimes(2);
  widget.unmount();
  expect(stop).toHaveBeenCalledTimes(2);
  expect(off).toHaveBeenCalledOnce();
});

it('ignores a previous category that resolves after a newer request', async () => {
  const { start, capture, stop } = setup();
  let finish!: (stream: HomeWallpaperStream) => void;
  start.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const widget = mount(HomeWallpaperSurface, { props: { source } });
  await flushPromises();
  await widget.setProps({ source: { mode: 'sync', monitor: 'Monitor1' } });
  await flushPromises();
  finish({ sourceId: 'window:1:0', projectId: source.projectId });
  await flushPromises();
  expect(stop).toHaveBeenCalledExactlyOnceWith(start.mock.calls[0][0]);
  expect(capture).toHaveBeenCalledOnce();
  expect(widget.emitted('ready')?.at(-1)).toEqual([true]);
});

it('never captures a display as a fallback and offers to restore the original background', async () => {
  const { start, capture, stop } = setup();
  start.mockResolvedValueOnce({ sourceId: 'screen:0:0', projectId: source.projectId });
  const widget = mount(HomeWallpaperSurface, { props: { source } });
  await flushPromises();
  expect(capture).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledOnce();
  await widget.get('.home-wallpaper-error').trigger('click');
  expect(widget.emitted('configure')).toHaveLength(1);
});

it('replaces the old stream on playlist changes, without reacting to stale events', async () => {
  const { start, capture, track, refresh } = setup();
  const widget = mount(HomeWallpaperSurface, {
    props: { source: { mode: 'sync', monitor: 'Monitor0' } },
  });
  await flushPromises();
  refresh();
  await flushPromises();
  refresh();
  await flushPromises();
  expect(start).toHaveBeenCalledTimes(2);
  expect(capture).toHaveBeenCalledTimes(2);
  expect(track.stop).toHaveBeenCalledOnce();
  track.dispatchEvent(new Event('ended'));
  await flushPromises();
  expect(widget.emitted('ready')?.at(-1)).toEqual([false]);
});

it('reconnects after a lost renderer and cancels a pending reconnect when leaving Home', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { start, track } = setup();
  const widget = mount(HomeWallpaperSurface, { props: { source } });
  await flushPromises();
  track.dispatchEvent(new Event('ended'));
  await vi.advanceTimersByTimeAsync(1050);
  await flushPromises();
  expect(start).toHaveBeenCalledTimes(2);
  expect(widget.emitted('ready')?.at(-1)).toEqual([true]);
  track.dispatchEvent(new Event('ended'));
  widget.unmount();
  await vi.advanceTimersByTimeAsync(5000);
  expect(start).toHaveBeenCalledTimes(2);
});
