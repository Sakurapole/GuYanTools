import { DEFAULT_SMART_BEAT_SETTINGS, type LyricRenderQuality, type SmartBeatSettings } from '../types';

export interface VisualizerSettingsState {
  lyricRenderQuality: LyricRenderQuality;
  smartBeat: SmartBeatSettings;
}

const DEFAULT_STATE: VisualizerSettingsState = {
  lyricRenderQuality: { scale: 1, antialias: 'auto' },
  smartBeat: DEFAULT_SMART_BEAT_SETTINGS,
};

export function useVisualizerSettingsStore<T>(selector: (state: VisualizerSettingsState) => T): T {
  return selector(DEFAULT_STATE);
}
