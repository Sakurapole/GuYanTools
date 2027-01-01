export type AndroidToolName = 'adb' | 'fastboot' | 'scrcpy' | 'scrcpy-server';
export type AndroidToolchainSource = 'configured' | 'managed' | 'bundled' | 'development';
export type AndroidTransport = 'adb-usb' | 'adb-tcpip' | 'fastboot-usb';
export type AndroidDeviceState =
  'device' | 'unauthorized' | 'offline' | 'bootloader' | 'no-permissions' | 'unknown';

export interface AndroidToolchainStatus {
  available: boolean;
  inputServiceAvailable?: boolean;
  platform: string;
  architecture: string;
  versions: { adb?: string; fastboot?: string; scrcpy?: string; scrcpyServer?: string };
  rootPath?: string;
  errorCode?: string;
  errorMessage?: string;
  checksums?: Partial<Record<AndroidToolName, string>>;
  source?: AndroidToolchainSource;
}

export type AndroidToolchainDownloadPhase =
  'idle' | 'downloading' | 'extracting' | 'verifying' | 'completed' | 'failed';

export interface AndroidToolchainDownloadProgress {
  phase: AndroidToolchainDownloadPhase;
  percent: number;
  current?: string;
  receivedBytes?: number;
  totalBytes?: number;
  errorMessage?: string;
}

export interface AndroidDevice {
  serial: string;
  state: AndroidDeviceState;
  transport: AndroidTransport;
  model?: string;
  product?: string;
  androidVersion?: string;
  sdkLevel?: number;
  usb?: boolean;
}

export const ANDROID_MIRROR_PROFILES = {
  turbo: { maxSize: 960, bitRateMbps: 4, defaultFps: 120 },
  smooth: { maxSize: 1280, bitRateMbps: 4, defaultFps: 60 },
  balanced: { maxSize: 1600, bitRateMbps: 8, defaultFps: 60 },
  hd: { maxSize: 1920, bitRateMbps: 12, defaultFps: 60 },
} as const;
export const ANDROID_MIRROR_FRAME_RATES = [30, 60, 90, 120] as const;
export const ANDROID_MIRROR_BUFFERS = [0, 16, 32] as const;
export type AndroidMirrorProfile = keyof typeof ANDROID_MIRROR_PROFILES;
export type AndroidMirrorFrameRate = (typeof ANDROID_MIRROR_FRAME_RATES)[number];
export type AndroidMirrorBuffer = (typeof ANDROID_MIRROR_BUFFERS)[number];
export type AndroidVideoCodec = 'h264' | 'vp8';

export interface AndroidMirrorInput {
  deviceSerial: string;
  keyboard?: 'uhid' | 'sdk';
  mouse?: 'uhid' | 'sdk';
  profile?: AndroidMirrorProfile;
  codec?: 'auto' | AndroidVideoCodec;
  maxFps?: AndroidMirrorFrameRate;
  bufferMs?: AndroidMirrorBuffer;
  audio?: boolean;
  control?: boolean;
  fullscreen?: boolean;
}

export function androidMirrorBitRate(
  profile: AndroidMirrorProfile,
  maxFps: AndroidMirrorFrameRate
) {
  const { bitRateMbps } = ANDROID_MIRROR_PROFILES[profile];
  return maxFps > 60 && profile !== 'turbo' ? bitRateMbps * 1.5 : bitRateMbps;
}

export interface AndroidMirrorStats {
  sessionId: string;
  codec: AndroidVideoCodec;
  fps: number;
  skipped: number;
  width?: number;
  height?: number;
}

export interface AndroidWirelessPairInput {
  address: string;
  code: string;
}

export interface AndroidSession {
  sessionId: string;
  deviceSerial: string;
  mode: 'mirror-control' | 'audio-only' | 'otg';
  keyboard: 'sdk' | 'uhid' | 'aoa' | 'disabled';
  mouse: 'sdk' | 'uhid' | 'aoa' | 'disabled';
  pid?: number;
  ownerPluginId?: string;
  status: 'starting' | 'running' | 'stopping' | 'exited' | 'failed';
  startedAt: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface AndroidSessionEvent {
  type: 'created' | 'started' | 'stopped' | 'exited' | 'failed' | 'device-disconnected';
  session: AndroidSession;
  timestamp: string;
}

export interface AndroidDeviceEvent {
  devices: AndroidDevice[];
  timestamp: string;
}

export type AndroidInputPlacement = 'left' | 'right' | 'top' | 'bottom';
export type AndroidInputState = 'windows' | 'entering' | 'android' | 'returning' | 'suspended';

export interface AndroidInputConfig {
  deviceSerial: string;
  placement: AndroidInputPlacement;
  androidWidth: number;
  androidHeight: number;
  edgeDelayMs: number;
  edgeThresholdPx: number;
  toggleShortcut: string;
  preserveWinKey: boolean;
  preserveAltTab: boolean;
  preserveVolumeKeys: boolean;
}

export interface AndroidInputStatus {
  state: AndroidInputState;
  running: boolean;
  deviceSerial: string;
  virtualCursor: { x: number; y: number };
  errorCode?: string;
  errorMessage?: string;
}

export interface AndroidToolsApi {
  getToolchainStatus: () => Promise<AndroidToolchainStatus>;
  listDevices: () => Promise<AndroidDevice[]>;
  pairWireless: (input: AndroidWirelessPairInput) => Promise<void>;
  connectWireless: (address: string) => Promise<AndroidDevice[]>;
  disconnectWireless: (deviceSerial: string) => Promise<AndroidDevice[]>;
  onDevicesChanged: (listener: (event: AndroidDeviceEvent) => void) => () => void;
  listSessions: () => Promise<AndroidSession[]>;
  startMirror: (input: AndroidMirrorInput) => Promise<AndroidSession>;
  onMirrorStats: (listener: (stats: AndroidMirrorStats) => void) => () => void;
  startAudio: (input: {
    deviceSerial: string;
    duplicateOnDevice?: boolean;
  }) => Promise<AndroidSession>;
  startOtg: (input: {
    deviceSerial: string;
    keyboard?: boolean;
    mouse?: boolean;
  }) => Promise<AndroidSession>;
  stopSession: (sessionId: string) => Promise<void>;
  getFastbootDevices: () => Promise<AndroidDevice[]>;
  fastbootGetVars: (deviceSerial: string, names: string[]) => Promise<Record<string, string>>;
  fastbootReboot: (deviceSerial: string, target?: 'system' | 'bootloader') => Promise<void>;
  onSessionEvent: (listener: (event: AndroidSessionEvent) => void) => () => void;
  getToolchainDownloadStatus: () => Promise<AndroidToolchainDownloadProgress>;
  downloadToolchain: () => Promise<AndroidToolchainStatus>;
  onToolchainDownloadProgress: (
    listener: (progress: AndroidToolchainDownloadProgress) => void
  ) => () => void;
  input?: AndroidInputApi;
}

export interface AndroidInputApi {
  getConfig: () => Promise<AndroidInputConfig>;
  updateConfig: (patch: Partial<AndroidInputConfig>) => Promise<AndroidInputConfig>;
  start: () => Promise<AndroidInputStatus>;
  stop: (reason?: string) => Promise<void>;
  toggle: () => Promise<AndroidInputStatus>;
  getStatus: () => Promise<AndroidInputStatus>;
  onStatus: (listener: (status: AndroidInputStatus) => void) => () => void;
}

declare global {
  interface Window {
    androidApi: AndroidToolsApi;
  }
}
