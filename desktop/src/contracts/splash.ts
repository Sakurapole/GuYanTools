import type { AppLanguage, AppTheme } from './app_config';

export type SplashStartupStageId =
  | 'database-config'
  | 'android-toolchain'
  | 'core-services'
  | 'plugin-host'
  | 'clipboard-shortcuts'
  | 'webview-updater'
  | 'main-window-load'
  | 'main-renderer-mount'
  | 'ready';

export interface SplashStartupProgressPayload {
  stage: SplashStartupStageId;
  percent: number;
  ready: boolean;
}

export interface SplashCreateOptions {
  theme: AppTheme;
  language?: AppLanguage;
}

export interface SplashStartupProgressUpdate {
  stage: SplashStartupStageId;
  percent?: number;
}

export interface SplashApi {
  getProgress: () => Promise<SplashStartupProgressPayload>;
  onProgress: (listener: (payload: SplashStartupProgressPayload) => void) => () => void;
  enterApp: () => void;
  onStartExit: (listener: () => void) => () => void;
  notifyExitFinished: () => void;
  reportMainRendererProgress: (percent: number) => void;
  notifyMainRendererReady: () => void;
}

declare global {
  interface Window {
    splashApi?: SplashApi;
  }
}
