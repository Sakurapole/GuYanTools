const fs = require('node:fs');
const path = require('node:path');

const packageRoot = path.resolve(__dirname, '..');
const target = path.join(packageRoot, 'index.d.ts');

const content = `export class JsCreativeStore {
  constructor(path: string);
  snapshot(): string;
  apply(changesJson: string): void;
}
export function inspectCreativeImage(bytes: Buffer): Promise<{
  mime: string;
  width: number;
  height: number;
  preview: Buffer;
}>;

export function recognizeScreenshotUiBlocks(pngBytes: Buffer, optionsJson?: string): Promise<string>;
export function listVisibleWindowsNative(): Promise<string>;
export interface ProcessCounters {
  pid: number;
  creationMs: number;
  cpuMs: number;
  workingSetKib?: number;
  privateKib?: number;
}
export function readProcessCounters(pids: number[]): ProcessCounters[];

export interface AudioDeviceInfo {
  id: string;
  name: string;
  isDefault: boolean;
  sampleRate?: number;
}

export type AudioEffectPresetId =
  | 'flat' | 'lofi' | 'radio' | 'hall' | 'vocal' | 'bass-boost' | 'custom-1' | 'custom-2';
export type ReplayGainMode = 'off' | 'track' | 'album';
export interface ReplayGainInfo {
  trackGain?: number;
  albumGain?: number;
  trackPeak?: number;
  albumPeak?: number;
}
export interface AudioEffectsChain {
  highPassHz: number;
  lowPassHz: number;
  saturation: number;
  bitcrush: number;
  wowFlutter: number;
  vinylNoise: number;
  stereoWidth: number;
  reverb: number;
  compressor: number;
}
export interface AudioEffectSnapshot {
  eqBands: [number, number, number, number, number, number, number, number, number, number];
  effects: AudioEffectsChain;
}
export interface AudioEffectsConfig extends AudioEffectSnapshot {
  enabled: boolean;
  activePreset: AudioEffectPresetId;
  customPresets: Record<'custom-1' | 'custom-2', AudioEffectSnapshot>;
}
export interface DspConfig {
  outputDeviceId?: string | null;
  replayGainMode: ReplayGainMode;
  preampDb: number;
  gapless: boolean;
  crossfadeSec: number;
  effectsConfig: AudioEffectsConfig;
}

export interface AudioTrackMeta {
  trackId: string;
  mime: string;
  size: number;
  seekable: boolean;
  initialPosition: number;
  replayGain?: ReplayGainInfo;
}
export interface AudioChunkRequest {
  requestId: string;
  trackId: string;
  /** Inclusive byte offsets. */
  start: number;
  end: number;
}
export type AudioErrorCode = 'PLAYBACK_OUTPUT_LOST' | 'PLAYBACK_DECODE_ERROR' | 'PERMISSION_DENIED';
export type AudioEngineEvent =
  | { type: 'playing' | 'waiting' | 'time' | 'ended'; trackId: string; epoch: number;
      position: number; duration?: number; seekable: boolean }
  | { type: 'error'; trackId: string; epoch: number; code: AudioErrorCode }
  | { type: 'device-change' }
  | { type: 'smtc'; action: 'play' | 'pause' | 'next' | 'previous' | 'stop' }
  | { type: 'smtc'; action: 'seek'; positionSec: number }
  | { type: 'smtc'; action: 'seek'; offsetSec: number };
export interface AudioMediaMetadata {
  state: 'playing' | 'paused' | 'stopped';
  title?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  positionSec?: number;
  /** Base64 PNG or JPEG data URI, at most 4 MiB including the prefix. */
  coverDataUrl?: string;
}
export class JsAudioEngineHost {
  constructor();
  /** JSON-encoded AudioEngineEvent. */
  registerEventSink(callback: (payload: string) => void): void;
  unregisterEventSink(): void;
  /** JSON-encoded AudioChunkRequest. */
  registerChunkReader(callback: (payload: string) => void): void;
  unregisterChunkReader(): void;
  /** JSON-encoded AudioTrackMeta. */
  startTrack(metaJson: string): void;
  preloadNext(metaJson: string): void;
  clearPreload(): void;
  resolveChunk(requestId: string, bytes: Buffer): void;
  rejectChunk(requestId: string, code: string): void;
  activateTrack(trackId: string, volume: number, muted: boolean): void;
  seekTrack(trackId: string, positionSec: number, epoch: number): void;
  closeTrack(trackId: string): void;
  listOutputDevices(): AudioDeviceInfo[];
  setOutputDevice(deviceId?: string | null): void;
  getDspConfig(): DspConfig;
  /** JSON-encoded DspConfig. */
  setDspConfig(configJson: string): void;
  /** JSON-encoded AudioMediaMetadata. */
  updateMediaMetadata(metaJson: string): void;
  dispose(): void;
}

export class JsTerminalHost {
  constructor(...args: unknown[]);
  registerEventSink(callback: (payload: string) => void): void;
  unregisterEventSink(): void;
  [key: string]: any;
}

export class JsDatabase {
  constructor(path: string);
  static newInMemory(): JsDatabase;
  getAllTodoLists(): Promise<Array<{ id: string }>>;
  [key: string]: any;
}

export class JsSshHost {
  constructor(db: JsDatabase);
  registerEventSink(callback: (payload: string) => void): void;
  unregisterEventSink(): void;
  [key: string]: any;
}

export class JsFtpHost {
  constructor(db: JsDatabase);
  registerEventSink(callback: (payload: string) => void): void;
  unregisterEventSink(): void;
  [key: string]: any;
}

export class JsMultiDeviceClipboardHost {
  constructor(db: JsDatabase);
  registerEventSink(callback: (payload: string) => void): void;
  unregisterEventSink(): void;
  [key: string]: any;
}
`;

fs.writeFileSync(target, content);

// Cached native builds can omit the CLI's generated export list. Keep the
// CommonJS entry point consistent with the declarations in that case.
const bindingPath = path.join(packageRoot, 'index.js');
const binding = fs.readFileSync(bindingPath, 'utf8');
if (!binding.includes('module.exports.JsAudioEngineHost =')) {
  fs.appendFileSync(bindingPath, 'module.exports.JsAudioEngineHost = nativeBinding.JsAudioEngineHost\n');
}
