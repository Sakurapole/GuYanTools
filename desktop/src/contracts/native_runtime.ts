import type { AppMotionPreference, AppSurfaceMode } from './app_config';
import type { PluginThemeDescriptor } from './plugin_host';

export const NATIVE_RUNTIME_PROTOCOL_VERSION = 1 as const;
/** Native core request with a null payload and a boolean response for its owner's grant. */
export const NATIVE_CORE_NETWORK_ACCESS_CHANNEL = 'runtime.host.network.is-unrestricted';

export interface NativeRuntimeThemeDescriptor extends PluginThemeDescriptor {
  surfaceMode: AppSurfaceMode;
  motionPreference: AppMotionPreference;
}

export type NativeWindowAction = 'show' | 'hide' | 'focus' | 'close';

export type NativeRuntimeMessageType =
  'request' | 'response' | 'event' | 'cancel' | 'ping' | 'pong';
export type NativeRuntimeState =
  | 'starting'
  | 'handshaking'
  | 'ready'
  | 'visible'
  | 'hidden'
  | 'draining'
  | 'stopped'
  | 'crashed'
  | 'disabled';

export interface NativeRuntimeErrorPayload {
  code: string;
  message: string;
  retryable: boolean;
}

export interface NativeRuntimeMessage {
  version: typeof NATIVE_RUNTIME_PROTOCOL_VERSION;
  type: NativeRuntimeMessageType;
  id?: string;
  channel?: string;
  sequence?: number;
  ok?: boolean;
  payload?: unknown;
  error?: NativeRuntimeErrorPayload;
}

export interface NativeRuntimeHandshakePayload {
  pluginId: string;
  generation: number;
  protocolVersion: number;
  tokensVersion: string;
  sessionToken: string;
}

export interface NativeRuntimeWindowPolicy {
  id: string;
  role: 'desktop-widget' | 'overlay' | 'tool-window';
  alwaysOnTop?: boolean;
  frameless?: boolean;
  transparent?: boolean;
  clickThrough?: boolean;
  persistBounds?: boolean;
}

export interface NativeRuntimeManifest {
  backend: 'slint' | 'wgpu' | 'gpui';
  protocolVersion: number;
  tokensVersion: string;
  entry: Record<string, string>;
  windows: NativeRuntimeWindowPolicy[];
}

export interface NativeRuntimeHandleSummary {
  pluginId: string;
  startedOnStartup?: boolean;
  generation: number;
  backend: NativeRuntimeManifest['backend'];
  state: NativeRuntimeState;
  pid?: number;
}

export interface NativeRuntimeApi {
  list: () => Promise<NativeRuntimeHandleSummary[]>;
  stop: (pluginId: string) => Promise<void>;
  onChanged: (listener: (summary: NativeRuntimeHandleSummary[]) => void) => () => void;
}
