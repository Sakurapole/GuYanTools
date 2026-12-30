import { createRequire } from 'node:module';
import type { AudioMediaMetadata, JsAudioEngineHost } from '@guyantools/core';
import type { AppMusicConfig } from '@/contracts/app_config';
import type {
  MusicAudioEngineMode,
  MusicAudioEngineStatus,
  MusicDspConfig,
} from '@/contracts/music';
import { NativePlaybackOutput, type SmtcAction } from './native_playback_output';
import { SharedPlaybackOutput, type PlaybackOutput, type PlaybackStream } from './playback_output';

const requireNative = createRequire(import.meta.url);

interface PlaybackOutputFactoryOptions {
  getConfig(): AppMusicConfig;
  beforeSwitch(): void;
  onSmtcAction(action: SmtcAction): void;
  onDeviceChange(): void;
  loadHost?: () => typeof JsAudioEngineHost | undefined;
  createShared?: () => PlaybackOutput;
}

export class PlaybackOutputFactory implements PlaybackOutput {
  private status?: MusicAudioEngineStatus;
  private native?: NativePlaybackOutput;
  private shared?: PlaybackOutput;
  private closed = false;

  constructor(private readonly options: PlaybackOutputFactoryOptions) {}

  get processId() {
    return this.shared?.processId;
  }

  getStatus(): MusicAudioEngineStatus {
    this.initialize();
    return { ...this.status! };
  }

  setEngineMode(mode: MusicAudioEngineMode) {
    if (this.closed) throw new Error('PLAYBACK_OUTPUT_LOST');
    if (this.status?.configured !== mode) {
      this.options.beforeSwitch();
      this.releaseOutputs();
      this.initialize(mode);
      this.options.onDeviceChange();
    }
    return this.getStatus();
  }

  start(...args: Parameters<PlaybackOutput['start']>): PlaybackStream {
    this.initialize();
    const native = this.native;
    // Rust owns one audible track. An overlapping focus candidate can prepare in
    // Chromium without interrupting the incumbent before the service grants focus.
    if (native && !native.hasActiveTrack) {
      args[0].check();
      try {
        return native.start(...args);
      } catch {
        args[0].check();
        this.fallback('native-initialization-failed');
        this.options.onDeviceChange();
      }
    }
    return (this.shared ??= this.options.createShared?.() ?? new SharedPlaybackOutput()).start(
      ...args
    );
  }

  clearPreload() {
    this.native?.clearPreload();
  }

  listOutputDevices() {
    this.initialize();
    return this.native?.listOutputDevices() ?? [];
  }

  setOutputDevice(id: string | null) {
    this.initialize();
    if (id !== null && !this.native?.listOutputDevices().some((device) => device.id === id))
      throw new Error('MUSIC_AUDIO_DEVICE_UNAVAILABLE');
    this.native?.setOutputDevice(id);
  }

  setDspConfig(config: MusicDspConfig) {
    this.initialize();
    this.native?.setDspConfig(config);
  }

  updateMediaMetadata(metadata: AudioMediaMetadata) {
    try {
      this.native?.updateMediaMetadata(metadata);
    } catch {
      // System media controls can be unavailable independently of audio output.
    }
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.releaseOutputs();
  }

  private releaseOutputs() {
    this.native?.dispose();
    this.shared?.dispose();
    this.native = undefined;
    this.shared = undefined;
    this.status = undefined;
  }

  private initialize(mode?: MusicAudioEngineMode) {
    if (this.closed) throw new Error('PLAYBACK_OUTPUT_LOST');
    if (this.status) return;
    const config = this.options.getConfig();
    const configured = mode ?? config.audioEngine;
    this.status = { configured, active: 'chromium' };
    if (configured === 'chromium') return;
    let Host: typeof JsAudioEngineHost | undefined;
    try {
      Host = this.options.loadHost
        ? this.options.loadHost()
        : (requireNative('@guyantools/core') as typeof import('@guyantools/core'))
            .JsAudioEngineHost;
    } catch {
      this.fallback('native-unavailable');
      return;
    }
    if (typeof Host !== 'function') {
      this.fallback('native-unavailable');
      return;
    }
    try {
      this.native = new NativePlaybackOutput(
        new Host(),
        this.options.onSmtcAction,
        this.options.onDeviceChange
      );
      this.native.listOutputDevices();
      this.native.setDspConfig(config.dsp);
      this.status = { configured, active: 'native' };
    } catch {
      this.fallback('native-initialization-failed');
    }
  }

  private fallback(reason: NonNullable<MusicAudioEngineStatus['fallbackReason']>) {
    this.native?.dispose();
    this.native = undefined;
    this.status = { configured: 'native', active: 'chromium', fallbackReason: reason };
    console.warn('Native audio fell back to Chromium', reason);
  }
}
