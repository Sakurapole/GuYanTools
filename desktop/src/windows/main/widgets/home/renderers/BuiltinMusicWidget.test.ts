import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { useElementSize } from '@vueuse/core';
import { shallowRef } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MusicLyrics, MusicQueueSnapshot, MusicSong } from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';
import type { GridItem } from '../../../types/grid';
import UiRange from '../../../components/ui/UiRange.vue';
import BuiltinMusicWidget from './BuiltinMusicWidget.vue';
import BuiltinMusicQueueWidget from './BuiltinMusicQueueWidget.vue';

const push = vi.hoisted(() => vi.fn());
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('@vueuse/core', async (importOriginal) => {
  const vueUse = await importOriginal<typeof import('@vueuse/core')>();
  return { ...vueUse, useElementSize: vi.fn(vueUse.useElementSize) };
});

enableAutoUnmount(afterEach);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  push.mockClear();
});

function item(colSpan: number, rowSpan: number): GridItem {
  return {
    id: 'card',
    label: '音乐',
    sourceType: 'builtin',
    widgetType: 'music',
    colSpan,
    rowSpan,
    col: 1,
    row: 1,
    preferredCol: 1,
    preferredRow: 1,
    priority: 1,
    color: '',
    hidden: false,
    isDragging: false,
  };
}

const songs: MusicSong[] = ['甲', '乙', '丙'].map((title, index) => ({
  ref: 'test:' + index,
  sourceId: 'test',
  sourceSongId: String(index),
  title,
  artists: [{ name: '歌手' }],
  availability: 'playable',
  coverUrl: '/song.jpg',
  album: { name: '专辑', coverUrl: '/album.jpg' },
}));
const lines = ['第一句', '第二句', '第三句', '第四句', '第五句'].map((fullText, index) => ({
  fullText,
  startTime: index * 10,
}));

function playback() {
  let queue: MusicQueueSnapshot = { currentIndex: 1, items: songs, loopMode: 'off', version: 1 };
  let state: PlaybackState = {
    playerId: 'player',
    sourceRevision: 1,
    sequence: 1,
    status: 'paused',
    position: 24,
    duration: 120,
    seekable: true,
    rate: 1,
    volume: 0.55,
    muted: false,
    sampledAt: Date.now(),
  };
  const stateListeners = new Set<(state: PlaybackState) => void>();
  const queueListeners = new Set<(queue: MusicQueueSnapshot) => void>();
  const api = {
    getPlaybackState: async () => ({ state, queue, preview: false }),
    onPlaybackState(listener: (state: PlaybackState) => void) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    onQueueChange(listener: (value: MusicQueueSnapshot) => void) {
      queueListeners.add(listener);
      return () => queueListeners.delete(listener);
    },
    onPlaybackError: () => () => {},
    getLyrics: vi.fn(async (): Promise<MusicLyrics | null> => ({ lines })),
    queue: vi.fn(),
    command: vi.fn(),
    seek: vi.fn(),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    setQuality: vi.fn(async () => ({ state, queue, preview: false })),
  };
  vi.stubGlobal('musicApi', api);
  return {
    api,
    stateListeners,
    queueListeners,
    update(patch: Partial<PlaybackState>) {
      state = { ...state, ...patch, sequence: state.sequence + 1 };
      stateListeners.forEach((notify) => notify(state));
    },
    select(currentIndex: number, items = songs) {
      queue = { ...queue, items, currentIndex, version: queue.version + 1 };
      queueListeners.forEach((notify) => notify(queue));
    },
    setMode(loopMode: MusicQueueSnapshot['loopMode']) {
      queue = { ...queue, loopMode, version: queue.version + 1 };
      queueListeners.forEach((notify) => notify(queue));
    },
  };
}

function card(cols: number, rows: number, interactive = true) {
  return mount(BuiltinMusicWidget, { props: { item: item(cols, rows), interactive } });
}

describe('home music cards', () => {
  it.each([2, 3])(
    'locates the current queue index in 4 × %i without starting playback',
    async (rows) => {
      const { api, select } = playback();
      const rowHeight = rows === 2 ? 38 : 48;
      const height = rowHeight * rows;
      const scrollTo = vi.fn();
      vi.mocked(useElementSize).mockReturnValueOnce({
        height: shallowRef(height),
        width: shallowRef(312),
        stop: vi.fn(),
      });
      select(
        2500,
        Array.from({ length: 5000 }, () => songs[0])
      );
      const widget = mount(BuiltinMusicQueueWidget, {
        props: { item: { ...item(4, rows), widgetType: 'music_queue' }, interactive: true },
        global: {
          stubs: { UiScrollbar: { methods: { scrollTo }, template: '<div><slot /></div>' } },
        },
      });
      await flushPromises();
      scrollTo.mockClear();
      await widget.get('.order + [aria-label="定位当前播放歌曲"]').trigger('click');
      expect(scrollTo).toHaveBeenCalledWith({ top: 2500 * rowHeight - (height - rowHeight) / 2 });
      expect(api.queue).not.toHaveBeenCalled();
      expect(api.command).not.toHaveBeenCalled();
      expect(api.seek).not.toHaveBeenCalled();
    }
  );

  it('uses absolute word timings for the active line and follows a backwards seek', async () => {
    const { api, update } = playback();
    api.getLyrics.mockResolvedValueOnce({
      lines: [
        { startTime: 10, fullText: '前一句' },
        {
          startTime: 20,
          fullText: '甲乙丙',
          words: [
            { text: '甲乙', startTime: 20, endTime: 22 },
            { text: '丙', startTime: 23, endTime: 25 },
          ],
        },
        { startTime: 28, fullText: '后一句' },
      ],
    });
    const widget = card(4, 3);
    await flushPromises();
    const timing = () =>
      widget
        .findAll<HTMLElement>('.lyric-char')
        .map(({ element }) => [
          element.textContent,
          element.style.getPropertyValue('--start'),
          element.style.getPropertyValue('--length'),
        ]);
    expect(timing()).toEqual([
      ['甲', '20', '1'],
      ['乙', '21', '1'],
      ['丙', '23', '2'],
    ]);
    expect(widget.findAll('.lyric-sweep')).toHaveLength(1);
    expect(widget.get('.current').text()).toBe('甲乙丙');
    const clock = () =>
      widget.get<HTMLElement>('.lyrics').element.style.getPropertyValue('--lyric-time');
    expect(clock()).toBe('24');
    update({ position: 20.5 });
    await widget.vm.$nextTick();
    expect(clock()).toBe('20.5');
    update({ position: 11 });
    await widget.vm.$nextTick();
    expect(widget.get('.current').text()).toBe('前一句');
    expect(widget.find('.line:not(.current) .lyric-char').exists()).toBe(false);
  });

  it('distributes line-only lyrics across graphemes and leaves fallback metadata plain', async () => {
    const { api, update } = playback();
    api.getLyrics.mockResolvedValueOnce({
      lines: [
        { startTime: 20, fullText: '甲🌙乙' },
        { startTime: 26, fullText: '下一句' },
      ],
    });
    const widget = card(4, 2);
    await flushPromises();
    const chars = widget.findAll<HTMLElement>('.lyric-char');
    expect(chars.map((part) => part.text())).toEqual(['甲', '🌙', '乙']);
    expect(chars.map((part) => part.element.style.getPropertyValue('--start'))).toEqual([
      '20',
      '22',
      '24',
    ]);
    update({ position: 0 });
    await widget.vm.$nextTick();
    expect(widget.find('.lyric-sweep').exists()).toBe(false);
    expect(widget.get('.current').text()).toContain('歌手');
  });

  it('keeps a long queue virtual, selects the full index and cycles playback modes', async () => {
    const { api, select, setMode } = playback();
    const tracks = Array.from({ length: 5000 }, (_, i) => ({ ...songs[0], title: '曲目' + i }));
    select(0, tracks);
    const widget = mount(BuiltinMusicQueueWidget, {
      props: { item: { ...item(4, 3), widgetType: 'music_queue' }, interactive: true },
      global: { stubs: { UiScrollbar: { template: '<div class="viewport"><slot /></div>' } } },
    });
    await flushPromises();
    const viewport = document.createElement('div');
    viewport.scrollTop = 450 * 48;
    const scroll = new Event('scroll');
    viewport.dispatchEvent(scroll);
    widget.get('.viewport').element.dispatchEvent(new CustomEvent('scroll', { detail: scroll }));
    await flushPromises();
    expect(widget.findAll('[role="listitem"]').length).toBeLessThan(20);
    await widget.get('[aria-posinset="451"] .track-play').trigger('click');
    expect(api.queue).toHaveBeenCalledWith({ action: 'play', index: 450 });
    select(450, tracks);
    await flushPromises();
    expect(widget.get('[aria-current="true"]').text()).toContain('曲目450');
    expect(api.getLyrics).not.toHaveBeenCalled();
    for (const next of ['shuffle', 'one', 'off'] as const) {
      await widget.get('.order').trigger('click');
      expect(api.queue).toHaveBeenLastCalledWith({ action: 'loop', mode: next });
      setMode(next);
      await widget.vm.$nextTick();
    }
  });

  it.each([
    [2, 2],
    [4, 2],
    [4, 3],
  ])('opens the full-screen stage from %i × %i without changing playback', async (cols, rows) => {
    const { api } = playback();
    const widget = card(cols, rows);
    await flushPromises();
    await widget.get('[aria-label="打开全屏播放器"]').trigger('click');
    expect(push).toHaveBeenCalledExactlyOnceWith({
      path: '/music',
      query: { player: 'fullscreen' },
    });
    expect(api.command).not.toHaveBeenCalled();
    expect(api.queue).not.toHaveBeenCalled();
    await widget.setProps({ interactive: false });
    expect(widget.find('.open-stage').exists()).toBe(false);
  });

  it('opens a volume slider, converts percentages, handles the wheel and closes on song change', async () => {
    const { api, select } = playback();
    const widget = card(2, 2);
    await flushPromises();
    const anchor = widget.get('.volume');
    await anchor.trigger('mouseenter');
    await flushPromises();
    const slider = widget.getComponent(UiRange);
    expect(slider.props('modelValue')).toBe(55);
    expect(slider.attributes('aria-orientation')).toBe('vertical');
    slider.vm.$emit('change', 60);
    expect(api.setVolume).toHaveBeenCalledWith(0.6);
    await anchor.trigger('wheel', { deltaY: -100 });
    expect(api.setVolume).toHaveBeenLastCalledWith(0.61);
    await widget.get('[aria-label="静音"]').trigger('click');
    expect(api.setMuted).toHaveBeenCalledWith(true);
    select(0);
    await flushPromises();
    expect(document.querySelector('.music-widget-volume')).toBeNull();
  });

  it('keeps the slider open across the hover gap and closes after a trailing wheel event', async () => {
    playback();
    const widget = card(4, 3);
    await flushPromises();
    vi.useFakeTimers();
    const anchor = widget.get('.volume');
    await anchor.trigger('mouseenter');
    const panel = document.querySelector<HTMLElement>('.music-widget-volume')!;
    await anchor.trigger('mouseleave');
    await vi.advanceTimersByTimeAsync(80);
    panel.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);
    expect(panel.isConnected).toBe(true);

    panel.dispatchEvent(new MouseEvent('mouseleave'));
    panel.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 }));
    await vi.advanceTimersByTimeAsync(400);
    expect(document.querySelector('.music-widget-volume')).toBeNull();
  });

  it('offers the host quality choices for streamed tracks only', async () => {
    const { api, select } = playback();
    const widget = card(4, 2);
    await flushPromises();
    await widget.get('.music-quality-trigger').trigger('click');
    const options = widget.findAll('gt-menu-item');
    expect(options).toHaveLength(4);
    await options[2].trigger('gt-click');
    expect(api.setQuality).toHaveBeenCalledWith('lossless');
    select(0, [{ ...songs[0], sourceId: 'local', ref: 'local:1' }]);
    await flushPromises();
    expect(widget.get('.music-quality-trigger').element).toHaveProperty('disabled', true);
  });

  it('uses track artwork and the shared transport without loading lyrics in 2 × 2', async () => {
    const { api, update, select } = playback();
    const widget = card(2, 2);
    await flushPromises();
    expect(widget.get('img').attributes('src')).toBe('/song.jpg');
    expect(api.getLyrics).not.toHaveBeenCalled();
    expect(widget.find('.lyrics').exists()).toBe(false);
    expect(widget.find('.progress').exists()).toBe(false);

    await widget.get('[aria-label="上一首"]').trigger('click');
    await widget.get('[aria-label="播放"]').trigger('click');
    update({ status: 'playing' });
    await flushPromises();
    await widget.get('[aria-label="暂停"]').trigger('click');
    await widget.get('[aria-label="下一首"]').trigger('click');
    expect(api.command.mock.calls).toEqual([['play'], ['pause']]);
    expect(api.queue.mock.calls).toEqual([[{ action: 'previous' }], [{ action: 'next' }]]);
    expect(push).not.toHaveBeenCalled();
    select(0);
    await flushPromises();
    expect(widget.get('[aria-label="上一首"]').element).toHaveProperty('disabled', true);
    await widget.get('.open').trigger('click');
    expect(push).toHaveBeenCalledWith('/music');
  });

  it('uses the album art, tracks the playhead, and switches lyric layouts by actual grid span', async () => {
    const { api, update } = playback();
    const widget = card(4, 2);
    await flushPromises();
    expect(widget.get('img').attributes('src')).toBe('/album.jpg');
    expect(widget.findAll('.line')).toHaveLength(1);
    expect(widget.get('.current').text()).toBe('第三句');
    const slider = widget.getComponent(UiRange);
    expect(slider.props()).toMatchObject({ modelValue: 24, max: 120, disabled: false });
    vi.useFakeTimers();
    slider.vm.$emit('change', 38);
    await vi.advanceTimersByTimeAsync(60);
    expect(api.seek).toHaveBeenCalledWith(38);
    update({ position: 38, seekable: false });
    await widget.setProps({ item: item(4, 3) });
    expect(widget.get('.current').text()).toBe('第四句');
    expect(slider.props('disabled')).toBe(true);
    update({ position: 20 });
    await widget.vm.$nextTick();
    expect(widget.findAll('.line').map((line) => line.text())).toEqual(
      lines.map((l) => l.fullText)
    );
    expect(widget.get('.current').text()).toBe('第三句');
    expect(api.getLyrics).toHaveBeenCalledTimes(1);
  });

  it('shares an in-flight lookup, ignores stale replies and releases subscriptions', async () => {
    const { api, select, update, stateListeners, queueListeners } = playback();
    let finish!: (value: MusicLyrics) => void;
    api.getLyrics.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const standard = card(4, 2);
    const expanded = card(4, 3);
    await flushPromises();
    expect(api.getLyrics).toHaveBeenCalledTimes(1);
    select(2);
    update({ position: 11 });
    await flushPromises();
    finish({ lines: [{ fullText: '上一首的歌词', startTime: 0 }] });
    await flushPromises();
    expect(standard.get('.current').text()).toBe('第二句');
    expect(expanded.get('.current').text()).toBe('第二句');
    standard.unmount();
    expanded.unmount();
    expect(stateListeners.size).toBe(0);
    expect(queueListeners.size).toBe(0);
  });

  it('falls back to metadata or the library and keeps previews inert', async () => {
    const { api, select } = playback();
    api.getLyrics.mockRejectedValueOnce(new Error('unavailable'));
    const widget = card(4, 3, false);
    await flushPromises();
    expect(widget.get('.current').text()).toContain('乙');
    expect(widget.get('.console').attributes()).toHaveProperty('inert');
    await widget.get('.open').trigger('click');
    expect(push).not.toHaveBeenCalled();
    select(0, [{ ...songs[0], ref: 'local:1', sourceId: 'local', album: undefined }]);
    await flushPromises();
    expect(api.getLyrics).toHaveBeenCalledTimes(1);
    expect(widget.get('img').attributes('src')).toBe('/song.jpg');
    expect(widget.get('.current').text()).toContain('甲');
    select(-1, []);
    await widget.setProps({ interactive: true });
    expect(widget.find('.console').exists()).toBe(false);
    expect(widget.text()).toContain('打开音乐库');
    await widget.get('.open').trigger('keydown.enter');
    expect(push).toHaveBeenCalledWith('/music');
  });
});
