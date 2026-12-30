import type { AppAppearanceConfig, AppTheme } from './app_config';

export type HostOverlayAppearance = Pick<
  AppAppearanceConfig,
  'theme' | 'surfaceMode' | 'cardRadius' | 'fontFamily' | 'codeFontFamily' | 'baseFontSize'
>;

export interface HostOverlayTab {
  id: string;
  name: string;
  url: string;
  icon?: string;
  faviconUrl?: string;
  active: boolean;
  closable: boolean;
  kind: 'internal' | 'runtime';
}

export interface HostOverlayTaskSnapshot {
  tabPages: HostOverlayTab[];
  openedTabIds: string[];
  activationHistory: string[];
  openedTaskTabs: HostOverlayTab[];
  activeRoute: string;
  snapshots: Record<string, string>;
  theme: AppTheme;
}

export type HostOverlayState =
  | {
      kind: 'task-switcher';
      taskSnapshot: HostOverlayTaskSnapshot;
      appearance: HostOverlayAppearance;
    }
  | {
      kind: 'task-manager';
      panelStyle: Record<string, string>;
      appearance: HostOverlayAppearance;
    }
  | {
      kind: 'plugin-app-menu';
      position: { x: number; y: number };
      appearance: HostOverlayAppearance;
    };

export type HostOverlayAction =
  | { type: 'activate-tab'; url: string }
  | { type: 'close-tab'; tabId: string };

export interface HostOverlayApi {
  present: (state: HostOverlayState) => Promise<void>;
  publish: (state: HostOverlayState) => Promise<void>;
  ready: () => Promise<HostOverlayState | null>;
  finish: () => Promise<void>;
  dispatch: (action: HostOverlayAction) => Promise<void>;
  onState: (listener: (state: HostOverlayState | null) => void) => () => void;
  onAction: (listener: (action: HostOverlayAction) => void) => () => void;
}
