import type { AppAppearanceConfig, AppSurfaceMode, AppTheme } from './app_config';

export const SCREEN_RECORDING_CHANNELS = {
  setup: 'screen-recording:setup',
  save: 'screen-recording:save',
} as const;

export interface ScreenRecordingSetup {
  /** Session-local URL. Only the playback window can resolve it. */
  mediaUrl: string;
  width: number;
  height: number;
  durationMs: number;
  notice?: string;
  theme: AppTheme;
  surfaceMode?: AppSurfaceMode;
  canSave: boolean;
}

export interface ScreenRecordingApi {
  setup(): Promise<ScreenRecordingSetup>;
  save(): Promise<'saved' | 'cancelled'>;
  onAppearanceChanged(
    listener: (appearance: Pick<AppAppearanceConfig, 'theme' | 'surfaceMode'>) => void
  ): () => void;
}
