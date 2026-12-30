import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent } from 'vue';
import type { MusicPlaybackSnapshot } from '@/contracts/music';
import { musicError, useMusicPlayback } from './useMusicPlayback';

describe('musicError', () => {
  it('exposes managed API failures instead of reducing them to a silent generic state', () => {
    expect(musicError(new Error('NETWORK_PRIVATE_DENIED'))).toContain('127.0.0.1');
    expect(musicError(new Error('PLUGIN_SERVICE_HEALTH_FAILED'))).toContain('健康检查失败');
    expect(musicError(new Error('PLUGIN_SERVICE_TIMEOUT'))).toContain('启动超时');
  });
});

describe('useMusicPlayback quality', () => {
  it('hydrates preferred and actual quality and updates them via setQuality', async () => {
    const snapshot: MusicPlaybackSnapshot = {
      song: null,
      state: null,
      preview: false,
      queue: { items: [], version: 1, currentIndex: -1, loopMode: 'off' as const },
      preferredQuality: 'high' as const,
      actualQuality: 'standard' as const,
    };
    const setQuality = vi.fn(async (quality: 'lossless') => ({
      ...snapshot,
      preferredQuality: quality,
      actualQuality: 'lossless' as const,
    }));
    Object.defineProperty(window, 'musicApi', {
      configurable: true,
      value: {
        getPlaybackState: vi.fn(async () => snapshot),
        onPlaybackError: vi.fn(() => () => {}),
        onQueueChange: vi.fn(() => () => {}),
        onPlaybackState: vi.fn(() => () => {}),
        setQuality,
      },
    });
    let controls!: ReturnType<typeof useMusicPlayback>;
    const Host = defineComponent({
      setup() {
        controls = useMusicPlayback();
        return (): null => null;
      },
    });
    mount(Host);
    await vi.waitFor(() => {
      expect(controls.preferredQuality.value).toBe('high');
      expect(controls.actualQuality.value).toBe('standard');
    });
    await controls.setQuality('lossless');
    expect(setQuality).toHaveBeenCalledWith('lossless');
    expect(controls.preferredQuality.value).toBe('lossless');
    expect(controls.actualQuality.value).toBe('lossless');
  });
});
