import type { AppLanguage, AppSurfaceMode, AppTheme } from './app_config';
import type {
  PluginStartupAnimationEffect,
  PluginStartupAnimationContribution,
} from '@guyantools/plugin-sdk';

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
  surfaceMode?: AppSurfaceMode;
  language?: AppLanguage;
  animationMode?: SplashAnimationSelectionMode;
  animationId?: string;
}

export type SplashAnimationSelectionMode = 'random' | 'specific';

export interface SplashAnimationDescriptor extends PluginStartupAnimationContribution {
  source: 'builtin' | 'plugin';
  pluginId?: string;
}

export interface SplashAnimationCatalogPayload {
  mode: SplashAnimationSelectionMode;
  animationId?: string;
  animations: SplashAnimationDescriptor[];
}

export type { PluginStartupAnimationEffect };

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
  getAnimationCatalog: () => Promise<SplashAnimationCatalogPayload>;
  onAnimationCatalog: (listener: (payload: SplashAnimationCatalogPayload) => void) => () => void;
}

// Binary IPC copies the project between sandbox and main. Bound each transfer.
export const SPLASH_PROJECT_MAX_BYTES = 128 * 1024 * 1024;

/** The startup window is always read-only. Editing uses a bound Remote UI session. */
export interface SplashProjectApi {
  maxBytes: number;
  read: () => Promise<Uint8Array | null>;
  sample: (id: string, type: 'image' | 'video') => Promise<Uint8Array>;
}

/** Trusted renderer to main only. Never expose paths or project bytes to plugin Workers. */
export type MotionProjectRequest =
  | { action: 'read' }
  | { action: 'sample'; id: string; type: 'image' | 'video' }
  | { action: 'save'; bytes: Uint8Array }
  | { action: 'export'; name: string; bytes: Uint8Array };
export type MotionProjectResult = Uint8Array | null | boolean;
export type MotionProjectAccess = (
  sessionId: string,
  nodeId: number,
  request: MotionProjectRequest
) => Promise<MotionProjectResult>;

declare global {
  interface Window {
    splashApi?: SplashApi;
    splashProjectApi?: SplashProjectApi;
  }
}
