export type MusicAudioEngineMode = 'native' | 'chromium';
export interface MusicAudioEngineStatus {
  configured: MusicAudioEngineMode;
  active: MusicAudioEngineMode;
  fallbackReason?: 'native-unavailable' | 'native-initialization-failed' | 'native-busy';
}

export interface MusicAudioDevice {
  id: string;
  name: string;
  isDefault: boolean;
  sampleRate?: number;
}

export const MUSIC_AUDIO_PRESETS = [
  { id: 'flat', label: '水平' },
  { id: 'lofi', label: 'Lo-Fi' },
  { id: 'radio', label: '收音机' },
  { id: 'hall', label: '大厅' },
  { id: 'vocal', label: '人声' },
  { id: 'bass-boost', label: '低音增强' },
  { id: 'custom-1', label: '自定义 1' },
  { id: 'custom-2', label: '自定义 2' },
] as const;

export type MusicAudioEffectPresetId = (typeof MUSIC_AUDIO_PRESETS)[number]['id'];
export const MUSIC_AUDIO_BANDS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

// Each parameter's minimum, maximum and default, shared by the host and UI.
export const MUSIC_AUDIO_EFFECT_LIMITS = {
  highPassHz: [20, 2000, 20],
  lowPassHz: [500, 20000, 20000],
  saturation: [0, 100, 0],
  bitcrush: [0, 100, 0],
  wowFlutter: [0, 100, 0],
  vinylNoise: [0, 100, 0],
  stereoWidth: [0, 200, 100],
  reverb: [0, 100, 0],
  compressor: [0, 100, 0],
} as const;

export type MusicAudioEffectsChain = Record<keyof typeof MUSIC_AUDIO_EFFECT_LIMITS, number>;
const effectKeys = Object.keys(MUSIC_AUDIO_EFFECT_LIMITS) as (keyof MusicAudioEffectsChain)[];

export interface MusicAudioEffectSnapshot {
  eqBands: [number, number, number, number, number, number, number, number, number, number];
  effects: MusicAudioEffectsChain;
}

export interface MusicAudioEffectsConfig extends MusicAudioEffectSnapshot {
  enabled: boolean;
  activePreset: MusicAudioEffectPresetId;
  customPresets: Record<'custom-1' | 'custom-2', MusicAudioEffectSnapshot>;
}

export interface MusicDspConfig {
  outputDeviceId?: string | null;
  replayGainMode: 'off' | 'track' | 'album';
  preampDb: number;
  gapless: boolean;
  crossfadeSec: number;
  effectsConfig: MusicAudioEffectsConfig;
}

const flat: MusicAudioEffectSnapshot['eqBands'] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const presets: Record<
  MusicAudioEffectPresetId,
  [MusicAudioEffectSnapshot['eqBands'], Partial<MusicAudioEffectsChain>]
> = {
  flat: [flat, {}],
  lofi: [
    [2, 1.5, 1, 0, -1, -1.5, -2, -3, -4, -5],
    {
      highPassHz: 90,
      lowPassHz: 4500,
      saturation: 18,
      bitcrush: 12,
      wowFlutter: 25,
      vinylNoise: 22,
      compressor: 20,
    },
  ],
  radio: [
    [-8, -6, -3, 1, 3, 4, 3, 0, -5, -8],
    {
      highPassHz: 320,
      lowPassHz: 3400,
      saturation: 22,
      stereoWidth: 30,
      compressor: 35,
    },
  ],
  hall: [[2, 1.5, 0.5, 0, 0, 0, 0.5, 1, 1.5, 2], { stereoWidth: 125, reverb: 48, compressor: 10 }],
  vocal: [
    [-2, -1, 0, 1.5, 2.5, 3, 2.5, 1.5, 0, -1],
    {
      highPassHz: 80,
      compressor: 25,
      reverb: 10,
    },
  ],
  'bass-boost': [[6, 5, 3.5, 1.5, 0, 0, 0, 0.5, 1, 1], { saturation: 12, compressor: 15 }],
  'custom-1': [flat, {}],
  'custom-2': [flat, {}],
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: unknown, min: number, max: number, fallback: number) {
  return finite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function normalizeEffects(value: unknown, defaults?: MusicAudioEffectsChain) {
  const effects = record(value);
  return Object.fromEntries(
    effectKeys.map((key) => {
      const [min, max, fallback] = MUSIC_AUDIO_EFFECT_LIMITS[key];
      return [key, clamp(effects[key], min, max, defaults?.[key] ?? fallback)];
    })
  ) as MusicAudioEffectsChain;
}

export function createMusicAudioPreset(id: MusicAudioEffectPresetId): MusicAudioEffectSnapshot {
  const [eqBands, effects] = presets[id];
  return { eqBands: [...eqBands], effects: normalizeEffects(effects) };
}

function normalizeSnapshot(value: unknown, fallback = createMusicAudioPreset('flat')) {
  const input = record(value);
  const eq = Array.isArray(input.eqBands) ? input.eqBands : [];
  return {
    eqBands: fallback.eqBands.map((band, index) =>
      clamp(eq[index], -12, 12, band)
    ) as MusicAudioEffectSnapshot['eqBands'],
    effects: normalizeEffects(input.effects, fallback.effects),
  };
}

function isPreset(value: unknown): value is MusicAudioEffectPresetId {
  return MUSIC_AUDIO_PRESETS.some(({ id }) => id === value);
}

function isReplayGainMode(value: unknown): value is MusicDspConfig['replayGainMode'] {
  return value === 'off' || value === 'track' || value === 'album';
}

export function isMusicAudioDeviceId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= 1024 && !/\p{Cc}/u.test(value)
  );
}

export function normalizeMusicDspConfig(value?: unknown): MusicDspConfig {
  const input = record(value);
  const config = record(input.effectsConfig);
  const slots = record(config.customPresets);
  const customPresets = {
    'custom-1': normalizeSnapshot(slots['custom-1']),
    'custom-2': normalizeSnapshot(slots['custom-2']),
  };
  const activePreset = isPreset(config.activePreset) ? config.activePreset : 'flat';
  const fallback =
    activePreset === 'custom-1' || activePreset === 'custom-2'
      ? customPresets[activePreset]
      : createMusicAudioPreset(activePreset);
  return {
    outputDeviceId: isMusicAudioDeviceId(input.outputDeviceId) ? input.outputDeviceId : null,
    replayGainMode: isReplayGainMode(input.replayGainMode) ? input.replayGainMode : 'off',
    preampDb: clamp(input.preampDb, -12, 12, 0),
    gapless: typeof input.gapless === 'boolean' ? input.gapless : true,
    crossfadeSec: clamp(input.crossfadeSec, 0, 12, 0),
    effectsConfig: {
      ...normalizeSnapshot(config, fallback),
      enabled: config.enabled === true,
      activePreset,
      customPresets,
    },
  };
}

/** Validate updates at IPC. Finite out-of-range values are clamped by normalization. */
export function isMusicDspConfig(value: unknown): value is MusicDspConfig {
  const input = record(value);
  const config = record(input.effectsConfig);
  const slots = record(config.customPresets);
  const isSnapshot = (value: unknown) => {
    const { eqBands, effects } = record(value);
    const chain = record(effects);
    return (
      Array.isArray(eqBands) &&
      eqBands.length === 10 &&
      Array.from(eqBands).every(finite) &&
      effectKeys.every((key) => finite(chain[key]))
    );
  };
  return (
    (input.outputDeviceId == null || isMusicAudioDeviceId(input.outputDeviceId)) &&
    isReplayGainMode(input.replayGainMode) &&
    finite(input.preampDb) &&
    finite(input.crossfadeSec) &&
    typeof input.gapless === 'boolean' &&
    typeof config.enabled === 'boolean' &&
    isPreset(config.activePreset) &&
    isSnapshot(config) &&
    isSnapshot(slots['custom-1']) &&
    isSnapshot(slots['custom-2'])
  );
}
