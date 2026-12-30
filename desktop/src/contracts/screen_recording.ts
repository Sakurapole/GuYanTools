import type { AppTheme } from './app_config';
import type { ScreenshotRect } from './screenshot';

export const SCREEN_RECORDING_CHANNELS = {
  setup: 'screen-recording:setup',
  toolbarReady: 'screen-recording:toolbar-ready',
  preview: 'screen-recording:preview',
  displayChanged: 'screen-recording:display-changed',
} as const;

export interface ScreenRecordingSetup {
  /** Display-local physical pixels from the registered native crop. */
  region: ScreenshotRect;
  displayWidth: number;
  displayHeight: number;
  theme: AppTheme;
  canSave: boolean;
}

export interface ScreenRecordingApi {
  setup(): Promise<ScreenRecordingSetup>;
  toolbarReady(): void;
  preview(): Promise<void>;
  onDisplayChanged(listener: () => void): () => void;
}
