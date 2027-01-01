// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { MusicSong } from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';
import { musicVisualizers } from '../../music/visualizers';
import MusicStage from './MusicStage.vue';
import { requestMusicLyrics } from './useMusicLyrics';

const uiStubs = {
  UiSelect: {
    props: ['modelValue', 'options'],
    emits: ['update:modelValue'],
    template:
      '<select class="stub-select" :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><option v-for="opt in options" :key="opt.value" :value="opt.value">{{ opt.label }}</option></select>',
  },
  UiIconButton: {
    emits: ['click'],
    template: '<button class="stub-icon-btn" v-bind="$attrs" @click="$emit(\'click\')"><slot /></button>',
  },
  UiSliderField: {
    props: ['modelValue', 'label', 'min', 'max', 'step', 'valueText'],
    emits: ['update:modelValue'],
    template:
      '<input class="stub-slider" type="range" :aria-label="label" :min="min" :max="max" :step="step" :value="modelValue" @input="$emit(\'update:modelValue\', Number($event.target.value))" />',
  },
  UiSwitch: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template:
      '<input class="stub-switch" type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />',
  },
};

function makeSong(): MusicSong {
  return {
    ref: 'netease:1',
    sourceId: 'netease',
    sourceSongId: '1',
    title: 'Test Song',
    artists: [{ name: 'Artist' }],
    availability: 'playable',
  };
}

describe('MusicStage', () => {
  let wrapper: VueWrapper | undefined;

  afterEach(() => {
    wrapper?.unmount();
    wrapper = undefined;
    document.body.innerHTML = '';
    localStorage.clear();
    vi.restoreAllMocks();
    delete (window as { musicApi?: unknown }).musicApi;
  });

  it('migrates removed legacy visualizer ids to lyrics and lists all 6 modes', async () => {
    localStorage.setItem('music.visualizer.v1', 'aurora-lyrics');
    Object.assign(window, {
      musicApi: {
        getLyrics: vi.fn().mockResolvedValue({ lines: [] }),
        onAnalysis: vi.fn((): (() => void) => () => undefined),
      },
    });

    wrapper = mount(MusicStage, {
      props: {
        song: makeSong(),
        state: null,
        expanded: true,
        duration: 120,
        preview: false,
      },
      global: { stubs: uiStubs },
    });
    await flushPromises();

    expect(localStorage.getItem('music.visualizer.v1')).toBe('lyrics');
    const select = wrapper.get('select.stub-select');
    expect((select.element as HTMLSelectElement).value).toBe('lyrics');
    const labels = wrapper.findAll('option').map((opt) => opt.text());
    expect(labels).toEqual(['标准歌词', '绘光', '雾笺', '隐喻', '时计', '群唱']);
    expect(wrapper.find('.art').exists()).toBe(false);
    expect(wrapper.find('.lyric-links').exists()).toBe(false);
  });

  it('shows the next intro immediately after the last line and ignores late lyrics', async () => {
    const delayed = Promise.withResolvers<{ lines: { startTime: number; fullText: string }[] }>();
    const getLyrics = vi
      .fn()
      .mockResolvedValueOnce({
        lines: Array.from({ length: 100 }, (_, i) => ({ startTime: i, fullText: 'Previous ' + i })),
      })
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValueOnce({ lines: [{ startTime: 8, fullText: 'Next intro' }] });
    Object.assign(window, { musicApi: { getLyrics, onAnalysis: () => () => {} } });
    const state: PlaybackState = {
      playerId: 'player',
      sourceRevision: 1,
      sequence: 1,
      status: 'playing',
      position: 99,
      duration: 100,
      rate: 1,
      seekable: true,
      volume: 0.5,
      muted: false,
      sampledAt: Date.now(),
    };
    wrapper = mount(MusicStage, {
      props: { song: makeSong(), state, expanded: true, duration: 100, preview: false },
      global: { stubs: uiStubs },
    });
    await flushPromises();
    const visualizer = wrapper.get('.lyrics-stage').element;
    expect(wrapper.get('.lyric-item--active').text()).toBe('Previous 99');
    await wrapper.get('.lyric-column').trigger('wheel', { deltaY: -100 });
    const second = { ...makeSong(), ref: 'netease:2', sourceSongId: '2' };
    // The playlist also starts a lookup when the queue advances.
    const playlistLookup = requestMusicLyrics(second);
    await wrapper.setProps({ song: second, state: null });
    expect(getLyrics).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('Previous 99');
    await wrapper.setProps({
      song: { ...makeSong(), ref: 'netease:3', sourceSongId: '3', title: 'Next' },
      state: { ...state, sourceRevision: 3, sequence: 5, position: 0, status: 'loading' },
    });
    await flushPromises();
    expect(wrapper.get('.lyrics-stage').element).toBe(visualizer);
    expect(wrapper.get('.lyric-column').text()).toContain('Next intro');
    delayed.resolve({ lines: [{ startTime: 0, fullText: 'Late result' }] });
    await playlistLookup;
    await wrapper.setProps({
      state: { ...state, sourceRevision: 3, sequence: 6, position: 9, sampledAt: Date.now() },
    });
    await flushPromises();
    expect(wrapper.get('.lyric-item--active').text()).toBe('Next intro');
    expect(wrapper.text()).not.toContain('Late result');
    expect(getLyrics).toHaveBeenCalledTimes(3);
  });

  it('preserves mounted visualizer on song change and forwards seek events', async () => {
    const dispose = vi.fn();
    let capturedContext: { seek?: (s: number) => void } | undefined;
    const mountSpy = vi
      .spyOn(musicVisualizers.get('lyrics')!, 'mount')
      .mockImplementation((_el, ctx) => {
        capturedContext = ctx;
        return dispose;
      });
    Object.assign(window, {
      musicApi: {
        getLyrics: vi.fn().mockResolvedValue({ lines: [] }),
        onAnalysis: vi.fn((): (() => void) => () => undefined),
      },
    });

    wrapper = mount(MusicStage, {
      props: {
        song: makeSong(),
        state: null,
        expanded: true,
        duration: 120,
        preview: false,
      },
      global: { stubs: uiStubs },
    });
    await flushPromises();

    expect(mountSpy).toHaveBeenCalledTimes(1);
    await wrapper.setProps({
      song: { ...makeSong(), ref: 'netease:2', sourceSongId: '2', title: 'Next' },
    });
    await flushPromises();
    expect(mountSpy).toHaveBeenCalledTimes(1);

    capturedContext?.seek?.(42);
    expect(wrapper.emitted('seek')).toEqual([[42]]);

    wrapper.unmount();
    wrapper = undefined;
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('opens settings popover, updates and persists settings without remounting', async () => {
    const changeSpy = vi.fn();
    let capturedContext: {
      onChange: (listener: () => void) => () => void;
      getSettings: () => Readonly<Record<string, unknown>>;
    } | undefined;
    const mountSpy = vi
      .spyOn(musicVisualizers.get('lyrics')!, 'mount')
      .mockImplementation((_el, ctx) => {
        capturedContext = ctx;
        return ctx.onChange(changeSpy);
      });
    Object.assign(window, {
      musicApi: {
        getLyrics: vi.fn().mockResolvedValue({ lines: [] }),
        onAnalysis: vi.fn((): (() => void) => () => undefined),
      },
    });

    wrapper = mount(MusicStage, {
      props: {
        song: makeSong(),
        state: null,
        expanded: true,
        duration: 120,
        preview: false,
      },
      global: { stubs: uiStubs },
    });
    await flushPromises();

    const trigger = wrapper.get('button[aria-label="歌词样式设置"]');
    await trigger.trigger('click');
    await flushPromises();

    const popover = document.body.querySelector('.music-viz-popover');
    expect(popover).not.toBeNull();
    const slider = popover!.querySelector('input.stub-slider') as HTMLInputElement;
    expect(slider).not.toBeNull();

    slider.value = '4.5';
    slider.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(capturedContext?.getSettings().arcCurvature).toBe(4.5);
    expect(JSON.parse(localStorage.getItem('music.visualizer.settings.v1.lyrics') || '{}')).toMatchObject({
      arcCurvature: 4.5,
    });

    const layoutSelect = popover!.querySelector('select.stub-select') as HTMLSelectElement;
    layoutSelect.value = 'straight';
    layoutSelect.dispatchEvent(new Event('change'));
    await flushPromises();
    expect(capturedContext?.getSettings().lyricLayout).toBe('straight');
    // Arc curvature slider should hide in straight layout mode.
    expect(popover!.querySelector('input.stub-slider')).toBeNull();
    expect(mountSpy).toHaveBeenCalledTimes(1);
    expect(changeSpy).toHaveBeenCalled();
  });
});
