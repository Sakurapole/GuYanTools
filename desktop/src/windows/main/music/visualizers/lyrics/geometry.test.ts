// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import type { MusicSong } from '@/contracts/music';
import type { MusicVisualizerContext } from '@/contracts/music_visualizer';
import { lyricsVisualizer } from './index';
import {
  DEFAULT_ARC_CURVATURE_DEG,
  MAX_ARC_CURVATURE_DEG,
  MIN_ARC_CURVATURE_DEG,
  computeLineHighlightProgress,
  computeLyricItemPose,
  computeWordFillProgress,
  normalizeLyricsSettings,
} from './geometry';

function makeSong(): MusicSong {
  return {
    ref: 'netease:101',
    sourceId: 'netease',
    sourceSongId: '101',
    title: '失温症 (洛天依 ver.)',
    artists: [{ name: '洛天依' }, { name: '路灯' }],
    album: { name: '失温症' },
    durationMs: 186000,
    availability: 'playable',
  };
}

describe('lyrics visualizer geometry', () => {
  it('normalizes raw settings with defaults and clamps arc curvature', () => {
    expect(normalizeLyricsSettings({})).toEqual({
      lyricLayout: 'arc',
      arcCurvature: DEFAULT_ARC_CURVATURE_DEG,
      showTranslation: true,
    });
    expect(
      normalizeLyricsSettings({
        lyricLayout: 'straight',
        arcCurvature: 99,
        showTranslation: false,
      })
    ).toEqual({
      lyricLayout: 'straight',
      arcCurvature: MAX_ARC_CURVATURE_DEG,
      showTranslation: false,
    });
    expect(normalizeLyricsSettings({ lyricLayout: 'invalid', arcCurvature: -2 })).toEqual({
      lyricLayout: 'arc',
      arcCurvature: MIN_ARC_CURVATURE_DEG,
      showTranslation: true,
    });
  });

  it('computes straight layout with zero horizontal shift and rotation', () => {
    const above = computeLyricItemPose({
      offset: -2,
      layout: 'straight',
      curvatureDeg: 4,
      lineSpacing: 60,
    });
    const below = computeLyricItemPose({
      offset: 3,
      layout: 'straight',
      curvatureDeg: 4,
      lineSpacing: 60,
    });
    expect(above.x).toBe(0);
    expect(above.y).toBe(-120);
    expect(above.rotateDeg).toBe(0);
    expect(below.x).toBe(0);
    expect(below.y).toBe(180);
    expect(below.rotateDeg).toBe(0);
  });

  it('computes arc layout fanning symmetrically around the active line', () => {
    const center = computeLyricItemPose({
      offset: 0,
      layout: 'arc',
      curvatureDeg: 2.8,
      lineSpacing: 60,
    });
    const upper = computeLyricItemPose({
      offset: -2,
      layout: 'arc',
      curvatureDeg: 2.8,
      lineSpacing: 60,
    });
    const lower = computeLyricItemPose({
      offset: 2,
      layout: 'arc',
      curvatureDeg: 2.8,
      lineSpacing: 60,
    });
    const steeper = computeLyricItemPose({
      offset: 2,
      layout: 'arc',
      curvatureDeg: 5.0,
      lineSpacing: 60,
    });

    expect(center.x).toBe(0);
    expect(center.y).toBe(0);
    expect(center.rotateDeg).toBe(0);
    expect(center.opacity).toBe(1);
    expect(center.blurPx).toBe(0);

    expect(upper.x).toBeLessThan(0);
    expect(upper.rotateDeg).toBeLessThan(0);
    expect(lower.x).toBeLessThan(0);
    expect(lower.rotateDeg).toBeGreaterThan(0);
    expect(Math.abs(upper.x - lower.x)).toBeLessThan(1e-6);
    expect(steeper.rotateDeg).toBeGreaterThan(lower.rotateDeg);
    expect(steeper.x).toBeLessThan(lower.x);

    const browsing = computeLyricItemPose({
      offset: 3,
      layout: 'arc',
      curvatureDeg: 2.8,
      lineSpacing: 60,
      isBrowsing: true,
    });
    expect(browsing.blurPx).toBe(0);
  });

  it('computes clamped line and word highlight progress', () => {
    expect(computeLineHighlightProgress({ startTime: 10, fullText: 'line' }, 14, 60, 9)).toBe(0);
    expect(computeLineHighlightProgress({ startTime: 10, fullText: 'line' }, 14, 60, 12)).toBe(0.5);
    expect(computeLineHighlightProgress({ startTime: 10, fullText: 'line' }, 14, 60, 20)).toBe(1);

    expect(computeWordFillProgress({ text: 'hi', startTime: 2, endTime: 4 }, 3)).toBe(0.5);
    expect(computeWordFillProgress({ text: 'hi', startTime: 2, endTime: 4 }, 1)).toBe(0);
    expect(computeWordFillProgress({ text: 'hi', startTime: 2, endTime: 4 }, 5)).toBe(1);
  });
});

describe('lyricsVisualizer component', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('renders left metadata without playback controls, switches layout live, and seeks on click', async () => {
    let settings: Record<string, unknown> = { lyricLayout: 'arc', arcCurvature: 3.0 };
    const listeners = new Set<() => void>();
    const seek = vi.fn();
    const ctx: MusicVisualizerContext = {
      song: makeSong(),
      lines: [
        { startTime: 0, endTime: 4, fullText: '第一句歌词', translation: 'Line 1' },
        { startTime: 4, endTime: 8, fullText: '第二句歌词', translation: 'Line 2' },
        { startTime: 8, endTime: 12, fullText: '第三句歌词' },
      ],
      staticMode: true,
      staticLineIndex: 1,
      lyricTime: { get: () => 5.5 },
      audio: {
        getPower: () => 0,
        getBands: () => ({ bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 }),
        getSpectrum: () => null,
      },
      getDuration: () => 186,
      getLineIndex: () => 1,
      isPaused: () => true,
      getSettings: () => settings,
      seek,
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      onLyricTime: () => () => undefined,
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const dispose = lyricsVisualizer.mount(container, ctx);
    await nextTick();

    expect(container.querySelector('.meta-title')?.textContent).toBe('失温症 (洛天依 ver.)');
    expect(container.querySelector('.meta-artist')?.textContent).toBe('洛天依 / 路灯');
    expect(container.querySelector('.meta-album')?.textContent).toBe('失温症');
    // Confirm no progress bars or playback controls exist inside the visualizer.
    expect(container.querySelector('input[type="range"], progress, gt-range')).toBeNull();

    const column = container.querySelector('.lyric-column')!;
    expect(column.classList.contains('lyric-column--straight')).toBe(false);

    settings = { lyricLayout: 'straight', showTranslation: false };
    listeners.forEach((fn) => fn());
    await nextTick();
    expect(column.classList.contains('lyric-column--straight')).toBe(true);
    expect(container.querySelector('.lyric-translation')).toBeNull();

    const activeBtn = container.querySelector('.lyric-item--active') as HTMLButtonElement;
    expect(activeBtn).not.toBeNull();
    activeBtn.click();
    expect(seek).toHaveBeenCalledWith(4);

    if (typeof dispose === 'function') dispose();
    expect(container.children).toHaveLength(0);
  });
});
