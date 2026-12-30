export type TerminalRendererMode = 'auto' | 'standard' | 'webgl';
export type TerminalViewMode = 'classic' | 'cards';
export type TerminalLayoutMode =
  'tabbed' | 'split-horizontal' | 'split-vertical' | 'master-stack' | 'dwindle' | 'grid';
export type TerminalSessionStatus = 'running' | 'terminating' | 'exited' | 'failed';
export type DetachedTerminalSessionKind = 'local' | 'ssh';

export interface TerminalProfile {
  id: string;
  label: string;
  command: string;
  args: string[];
  isDefault: boolean;
  source?: 'system' | 'custom';
  cwd?: string;
  env?: Record<string, string>;
  configFilePath?: string;
  background?: TerminalBackgroundConfig;
  icon?: string;
  admin?: boolean;
  appearance?: TerminalProfileAppearance;
}

export interface TerminalBackgroundConfig {
  type: 'color' | 'image' | 'video';
  color: string;
  image: string;
  video: string;
  style: import('./background').BackgroundStyleConfig;
}

export interface TerminalProfileAppearance {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  backgroundMode?: 'global' | 'profile';
  background: TerminalBackgroundConfig;
}

export interface LocalTerminalProfileConfig {
  id: string;
  label: string;
  command: string;
  args: string[];
  cwd?: string;
  env: Record<string, string>;
  configFilePath?: string;
  background: TerminalBackgroundConfig;
  icon?: string;
  admin?: boolean;
  appearance?: TerminalProfileAppearance;
}

export interface TerminalSshProfileGroupConfig {
  id: string;
  label: string;
  parentId?: string;
  sortOrder: number;
  createdAt: number;
}

export interface TerminalSessionDescriptor {
  sessionId: string;
  profileId: string;
  profileLabel: string;
  cwd?: string;
  attachedTarget: string;
  status: TerminalSessionStatus | string;
  processId?: number;
}

export interface CreateTerminalSessionPayload {
  profileId?: string;
  profileLabel?: string;
  command?: string;
  cwd?: string;
  args?: string[];
  env?: Record<string, string>;
  admin?: boolean;
  rows: number;
  cols: number;
  pixelWidth: number;
  pixelHeight: number;
  attachedTarget?: string;
}

export interface ResizeTerminalSessionPayload {
  sessionId: string;
  rows: number;
  cols: number;
  pixelWidth: number;
  pixelHeight: number;
}

export interface TerminalEventEnvelope {
  eventType: 'data' | 'exit' | 'state' | 'error' | string;
  sessionId: string;
  data?: string;
  status?: TerminalSessionStatus | string;
  attachedTarget?: string;
  message?: string;
  processId?: number;
  exitCode?: number;
  signal?: string;
}

export interface TerminalFeatureConfig {
  defaultProfileId?: string;
  defaultCwd?: string;
  env: Record<string, string>;
  localProfiles: LocalTerminalProfileConfig[];
  systemProfileOverrides: LocalTerminalProfileConfig[];
  sshProfileGroups: TerminalSshProfileGroupConfig[];
  sshProfileGroupMap: Record<string, string>;
  rendererMode: TerminalRendererMode;
  viewMode: TerminalViewMode;
  /** Only launchers survive restarts. Live session IDs belong to the current workspace. */
  profileCardPlacements: Record<string, import('./app_config').AppCardPlacement>;
  /** How multiple local/SSH sessions are arranged in the classic view. */
  layoutMode: TerminalLayoutMode;
  /** Whether BEL/control-sequence terminal sound is allowed */
  enableBell: boolean;
  enableSixel: boolean;
  detachToWindowByDefault: boolean;
  /** Max automatic SSH reconnect attempts before waiting for manual input */
  sshReconnectMaxAttempts: number;
  /** Active terminal color scheme identifier */
  colorSchemeId: string;
  /** Viewport background type: color, image, or video */
  viewportBgType: 'color' | 'image' | 'video';
  /** Viewport background color / gradient CSS value */
  viewportBgColor: string;
  /** Viewport background image (data-URL or file path) */
  viewportBgImage: string;
  /** Viewport background video (data-URL or file path) */
  viewportBgVideo: string;
  /** Viewport background style overrides */
  viewportBgStyle: import('./background').BackgroundStyleConfig;
}

export interface TerminalProfileImageResult {
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface TerminalApi {
  listProfiles: () => Promise<TerminalProfile[]>;
  listSessions: () => Promise<TerminalSessionDescriptor[]>;
  createSession: (payload: CreateTerminalSessionPayload) => Promise<TerminalSessionDescriptor>;
  getBuffer: (sessionId: string) => Promise<string>;
  clearBuffer: (sessionId: string) => Promise<void>;
  write: (sessionId: string, data: string) => Promise<void>;
  resizeSession: (payload: ResizeTerminalSessionPayload) => Promise<void>;
  killSession: (sessionId: string) => Promise<void>;
  attachSession: (sessionId: string, target: string) => Promise<void>;
  attachToMain: (sessionId: string) => Promise<void>;
  detachToWindow: (
    sessionId: string,
    kind?: DetachedTerminalSessionKind,
    label?: string
  ) => Promise<void>;
  returnDetachedToMain: (
    sessionId: string,
    target: string,
    kind?: DetachedTerminalSessionKind
  ) => Promise<void>;
  readClipboardText: () => Promise<string>;
  writeClipboardText: (text: string) => Promise<void>;
  selectProfileImage: () => Promise<TerminalProfileImageResult | null>;
  onEvent: (listener: (event: TerminalEventEnvelope) => void) => () => void;
}

declare global {
  interface Window {
    terminalApi: TerminalApi;
  }
}
