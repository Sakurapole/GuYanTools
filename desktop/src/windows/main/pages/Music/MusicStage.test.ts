// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { MusicSong } from '@/contracts/music';
import { musicVisualizers } from '../../music/visualizers';
import MusicStage from './MusicStage.vue';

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
