import type { MusicLyricLine, MusicLyricWord } from '@/contracts/music';
import type { MusicVisualizerSetting } from '@/contracts/music_visualizer';

export type LyricLayoutMode = 'arc' | 'straight';

export interface LyricsVisualizerSettings {
  lyricLayout: LyricLayoutMode;
  arcCurvature: number;
  showTranslation: boolean;
}

export interface LyricItemPose {
  x: number;
  y: number;
  rotateDeg: number;
  scale: number;
  opacity: number;
  blurPx: number;
  activeWeight: number;
}

export const MIN_ARC_CURVATURE_DEG = 0.5;
export const MAX_ARC_CURVATURE_DEG = 6.0;
export const DEFAULT_ARC_CURVATURE_DEG = 2.8;

export const DEFAULT_LYRICS_SETTINGS: LyricsVisualizerSettings = {
  lyricLayout: 'arc',
  arcCurvature: DEFAULT_ARC_CURVATURE_DEG,
  showTranslation: true,
};

export const LYRICS_VISUALIZER_SETTINGS: readonly MusicVisualizerSetting[] = [
  {
    key: 'lyricLayout',
    type: 'select',
    label: '歌词排列',
    defaultValue: DEFAULT_LYRICS_SETTINGS.lyricLayout,
    options: [
      { value: 'arc', label: '圆弧排列' },
      { value: 'straight', label: '直线排列' },
    ],
  },
  {
    key: 'arcCurvature',
    type: 'number',
    label: '圆弧弧度',
    defaultValue: DEFAULT_LYRICS_SETTINGS.arcCurvature,
    min: MIN_ARC_CURVATURE_DEG,
    max: MAX_ARC_CURVATURE_DEG,
    step: 0.1,
    unit: '°',
    visibleWhen: { key: 'lyricLayout', value: 'arc' },
  },
  {
    key: 'showTranslation',
    type: 'boolean',
    label: '显示翻译',
    defaultValue: DEFAULT_LYRICS_SETTINGS.showTranslation,
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Normalize raw host settings into validated standard lyrics visualizer options. */
export function normalizeLyricsSettings(
  raw: Readonly<Record<string, unknown>>
): LyricsVisualizerSettings {
  const lyricLayout: LyricLayoutMode =
    raw.lyricLayout === 'straight' || raw.lyricLayout === 'arc'
      ? raw.lyricLayout
      : DEFAULT_LYRICS_SETTINGS.lyricLayout;

  const parsedCurvature =
    typeof raw.arcCurvature === 'number'
      ? raw.arcCurvature
      : typeof raw.arcCurvature === 'string'
        ? Number(raw.arcCurvature)
        : Number.NaN;
  const arcCurvature = Number.isFinite(parsedCurvature)
    ? clamp(Math.round(parsedCurvature * 10) / 10, MIN_ARC_CURVATURE_DEG, MAX_ARC_CURVATURE_DEG)
    : DEFAULT_LYRICS_SETTINGS.arcCurvature;

  const showTranslation =
    typeof raw.showTranslation === 'boolean'
      ? raw.showTranslation
      : DEFAULT_LYRICS_SETTINGS.showTranslation;

  return { lyricLayout, arcCurvature, showTranslation };
}

/** Compute GPU-friendly translation, rotation, scale, opacity, and blur for a lyric row. */
export function computeLyricItemPose(input: {
  offset: number;
  layout: LyricLayoutMode;
  curvatureDeg: number;
  lineSpacing: number;
  isBrowsing?: boolean;
}): LyricItemPose {
  const { offset, layout, curvatureDeg, lineSpacing, isBrowsing = false } = input;
  const dist = Math.abs(offset);

  let x = 0;
  let y = offset * lineSpacing;
  let rotateDeg = 0;

  if (layout === 'arc' && curvatureDeg > 0.05) {
    // Place the virtual circle center to the left of the lyric column so rows fan around the cover.
    const stepRad = (clamp(curvatureDeg, MIN_ARC_CURVATURE_DEG, MAX_ARC_CURVATURE_DEG) * Math.PI) / 180;
    const radius = lineSpacing / stepRad;
    const theta = clamp(offset * stepRad, -1.25, 1.25);
    x = radius * (Math.cos(theta) - 1);
    y = radius * Math.sin(theta);
    rotateDeg = (theta * 180) / Math.PI;
  }

  const activeWeight = clamp(1 - dist / 0.7, 0, 1);
  const scale = 0.94 + 0.1 * activeWeight;

  let opacity = 0;
  if (dist < 0.35) {
    opacity = 1;
  } else if (dist < 1) {
    const t = (dist - 0.35) / 0.65;
    opacity = 1 - t * 0.52;
  } else if (dist < 2) {
    const t = dist - 1;
    opacity = 0.48 - t * 0.14;
  } else if (dist < 3) {
    const t = dist - 2;
    opacity = 0.34 - t * 0.11;
  } else if (dist < 4) {
    const t = dist - 3;
    opacity = 0.23 - t * 0.09;
  } else if (dist < 5.5) {
    const t = (dist - 4) / 1.5;
    opacity = 0.14 * (1 - t);
  }

  const blurPx =
    isBrowsing || dist < 0.5 ? 0 : Math.min(1.6, ((dist - 0.5) / 4.2) * 1.6);

  return {
    x,
    y,
    rotateDeg,
    scale,
    opacity,
    blurPx,
    activeWeight,
  };
}

/** Return 0..1 highlight progress for a lyric line at the given playback timestamp. */
export function computeLineHighlightProgress(
  line: MusicLyricLine,
  nextStartTime: number | null,
  duration: number,
  currentTime: number
): number {
  const start = Number.isFinite(line.startTime) ? line.startTime : 0;
  let end: number;
  if (typeof line.endTime === 'number' && Number.isFinite(line.endTime) && line.endTime > start) {
    end = line.endTime;
  } else if (nextStartTime !== null && Number.isFinite(nextStartTime) && nextStartTime > start) {
    end = nextStartTime;
  } else if (Number.isFinite(duration) && duration > start) {
    end = Math.min(duration, start + 6);
  } else {
    end = start + 4;
  }
  return clamp((currentTime - start) / Math.max(0.08, end - start), 0, 1);
}

/** Return 0..1 fill progress for an individual timed word token. */
export function computeWordFillProgress(word: MusicLyricWord, currentTime: number): number {
  const start = Number.isFinite(word.startTime) ? word.startTime : 0;
  const end =
    Number.isFinite(word.endTime) && word.endTime > start ? word.endTime : start + 0.2;
  return clamp((currentTime - start) / Math.max(0.02, end - start), 0, 1);
}
