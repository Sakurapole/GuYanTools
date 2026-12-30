import type { MusicAnalysisFrame, MusicLyricLine, MusicSong } from './music';

export interface MusicVisualizerClock {
  get(): number;
}

export interface MusicVisualizerAudio {
  getPower(): number;
  getBands(): MusicAnalysisFrame['bands'];
  getSpectrum(): Uint8Array | null;
}

export interface MusicVisualizerThemeSnapshot {
  readonly name: string;
  readonly description?: string;
  readonly backgroundColor: string;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly secondaryColor: string;
  readonly coverColors: readonly string[];
  readonly representativeColors: readonly string[];
  readonly isDaylight: boolean;
  readonly variant: number;
}

export interface MusicVisualizerContext {
  readonly song: MusicSong | null;
  readonly lines: readonly MusicLyricLine[];
  readonly staticMode: boolean;
  readonly staticLineIndex: number | null;
  readonly lyricTime: MusicVisualizerClock;
  readonly audio: MusicVisualizerAudio;
  getDuration(): number;
  getLineIndex(): number;
  isPaused(): boolean;
  getSettings(): Readonly<Record<string, unknown>>;
  getTheme?(): MusicVisualizerThemeSnapshot | null;
  seek?(seconds: number): void;
  onChange(listener: () => void): () => void;
  onLyricTime(listener: (seconds: number) => void): () => void;
}

export interface MusicVisualizerSettingCondition {
  key: string;
  value: string | boolean;
}

export type MusicVisualizerSetting =
  | {
      key: string;
      type: 'number';
      label: string;
      defaultValue: number;
      min: number;
      max: number;
      step: number;
      unit?: string;
      visibleWhen?: MusicVisualizerSettingCondition;
    }
  | {
      key: string;
      type: 'boolean';
      label: string;
      defaultValue: boolean;
      visibleWhen?: MusicVisualizerSettingCondition;
    }
  | {
      key: string;
      type: 'select';
      label: string;
      defaultValue: string;
      options: Array<{ value: string; label: string }>;
      visibleWhen?: MusicVisualizerSettingCondition;
    };

export interface MusicVisualizerDefinition {
  id: string;
  label: string;
  order?: number;
  interactive?: boolean;
  settings?: readonly MusicVisualizerSetting[];
  mount: (container: HTMLElement, context: MusicVisualizerContext) => void | (() => void);
}
