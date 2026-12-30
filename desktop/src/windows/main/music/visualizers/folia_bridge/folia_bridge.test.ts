// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import type { MusicLyricLine, MusicSong } from '@/contracts/music';
import type { MusicVisualizerContext } from '@/contracts/music_visualizer';
import { musicVisualizers } from '../index';
import { toFoliaLines } from './folia_lyrics';
import { buildFoliaDualTheme, createDeterministicRandom } from './folia_theme';

function makeSong(): MusicSong {
  return {
    ref: 'netease:42',
    sourceId: 'netease',
    sourceSongId: '42',
    title: 'Sample Track',
    artists: [{ name: 'Artist A' }, { name: 'Artist B' }],
    album: { name: 'Sample Album' },
    durationMs: 180000,
    availability: 'playable',
  };
}

function makeContext(overrides: Partial<MusicVisualizerContext> = {}): {
  ctx: MusicVisualizerContext;
  emitChange: () => void;
  emitTime: (seconds: number) => void;
} {
  let time = 1.2;
  const changeListeners = new Set<() => void>();
  const timeListeners = new Set<(seconds: number) => void>();
  const ctx: MusicVisualizerContext = {
    song: makeSong(),
    lines: [
      {
        startTime: 0,
        endTime: 3,
        fullText: 'First lyric line',
        translation: '第一句歌词',
      },
      {
        startTime: 3,
        fullText: 'Second lyric line',
      },
    ],
    staticMode: true,
    staticLineIndex: 0,
    lyricTime: { get: () => time },
    audio: {
      getPower: () => 0.3,
      getBands: () => ({ bass: 0.2, lowMid: 0.25, mid: 0.3, vocal: 0.35, treble: 0.15 }),
      getSpectrum: () => new Uint8Array(64),
    },
    getDuration: () => 180,
    getLineIndex: () => 0,
    isPaused: () => true,
    getSettings: () => ({}),
    seek: vi.fn(),
    onChange(listener) {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
    onLyricTime(listener) {
      timeListeners.add(listener);
      return () => timeListeners.delete(listener);
    },
    ...overrides,
  };

  return {
    ctx,
    emitChange: () => {
      for (const listener of changeListeners) listener();
    },
    emitTime: (seconds: number) => {
      time = seconds;
      for (const listener of timeListeners) listener(seconds);
    },
  };
}

describe('folia_bridge helpers', () => {
  it('converts MusicLyricLine entries into Folia Line objects with inferred end times', () => {
    const input: MusicLyricLine[] = [
      {
        startTime: 1,
        fullText: 'Line one',
        words: [
          { text: 'Line', startTime: 1, endTime: 1.5 },
          { text: '', startTime: 1.5, endTime: 1.6 },
          { text: 'one', startTime: 1.6, endTime: 2.2 },
        ],
        translation: '译文',
        romanization: 'Line one roma',
      },
      {
        startTime: 2.5,
        fullText: 'Background harmony',
        background: true,
      },
      {
        startTime: 5,
        fullText: 'Line two',
      },
    ];

    const result = toFoliaLines(input, 12);
    expect(result).toHaveLength(3);
    expect(result[0].endTime).toBe(5);
    expect(result[0].words).toHaveLength(2);
    expect(result[0].translation).toBe('译文');
    expect(result[0].romanization).toBe('Line one roma');
    expect(result[1].songPart).toBe('background');
    expect(result[2].endTime).toBe(11);
  });

  it('builds deterministic dual themes with populated lyrics icons', () => {
    const a = buildFoliaDualTheme('song-seed-1');
    const b = buildFoliaDualTheme('song-seed-1');
    expect(a.dark.backgroundColor).toBe(b.dark.backgroundColor);
    expect(a.light.accentColor).toBe(b.light.accentColor);
    expect(a.dark.lyricsIcons?.length).toBeGreaterThan(0);
    expect(a.light.lyricsIcons?.length).toBeGreaterThan(0);

    const rngA = createDeterministicRandom('x');
    const rngB = createDeterministicRandom('x');
    expect(rngA()).toBe(rngB());

    const variant = buildFoliaDualTheme('song-seed-1', ['#3366aa', '#cc5544'], 2);
    expect(variant.dark.lyricsIcons?.length).toBeGreaterThan(0);
    expect(variant.light.accentColor).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('Folia-backed visualizer mount/update/unmount lifecycle', () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
    }
    if (typeof window.matchMedia !== 'function') {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    }
    // Provide a minimal 2D drawing stub for Pretext and Pendolo 2D fallback while keeping WebGL unavailable.
    const mock2d = {
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      shadowBlur: 0,
      shadowColor: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      measureText: (text: string) => ({
        width: text.length * 10,
        actualBoundingBoxAscent: 12,
        actualBoundingBoxDescent: 4,
      }),
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      rect: vi.fn(),
      roundRect: vi.fn(),
      clip: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      arc: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      setLineDash: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      fillText: vi.fn(),
      strokeText: vi.fn(),
      setTransform: vi.fn(),
      resetTransform: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(4) })),
      putImageData: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      createConicGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    } as unknown as CanvasRenderingContext2D;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (contextId: string) => (contextId === '2d' ? mock2d : null) as never
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  for (const modeId of ['lumiere', 'nebbia', 'metaphor', 'pendolo', 'cappella'] as const) {
    it(`mounts, updates, and cleanly unmounts ${modeId}`, async () => {
      const def = musicVisualizers.get(modeId);
      expect(def).toBeDefined();

      const container = document.createElement('div');
      document.body.appendChild(container);
      const { ctx, emitChange, emitTime } = makeContext();

      let dispose: void | (() => void);
      await act(async () => {
        dispose = def!.mount(container, ctx);
      });

      expect(container.querySelector('.folia-visualizer-root')).not.toBeNull();

      await act(async () => {
        emitTime(3.2);
        emitChange();
      });

      await act(async () => {
        if (typeof dispose === 'function') dispose();
      });

      expect(container.children).toHaveLength(0);
    });
  }
});
