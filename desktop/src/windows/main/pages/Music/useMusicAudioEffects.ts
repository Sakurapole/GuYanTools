import { ref, shallowRef } from 'vue';
import type {
  MusicAudioDevice,
  MusicAudioEffectPresetId,
  MusicAudioEffectSnapshot,
  MusicAudioEffectsChain,
  MusicAudioEffectsConfig,
  MusicAudioEngineMode,
  MusicAudioEngineStatus,
  MusicDspConfig,
  MusicHostApi,
} from '@/contracts/music';
import { createMusicAudioPreset, normalizeMusicDspConfig } from '@/contracts/music_audio_effects';

const DSP_UPDATE_INTERVAL = 24;
type AudioEffectsApi = Pick<
  MusicHostApi,
  | 'getDspConfig'
  | 'setDspConfig'
  | 'listAudioDevices'
  | 'setAudioDevice'
  | 'getAudioEngineStatus'
  | 'setAudioEngineMode'
>;

export function frequencyToSlider(hz: number, min: number, max: number) {
  return (100 * Math.log(Math.min(max, Math.max(min, hz)) / min)) / Math.log(max / min);
}

export function sliderToFrequency(value: number, min: number, max: number) {
  return Math.round(min * Math.pow(max / min, Math.min(100, Math.max(0, value)) / 100));
}

export function formatFrequency(hz: number) {
  return hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} kHz`;
}

function isCustom(id: MusicAudioEffectPresetId): id is 'custom-1' | 'custom-2' {
  return id === 'custom-1' || id === 'custom-2';
}

export function useMusicAudioEffects(api?: AudioEffectsApi) {
  const config = shallowRef(normalizeMusicDspConfig());
  const devices = shallowRef<MusicAudioDevice[]>([]);
  const engine = shallowRef<MusicAudioEngineStatus>();
  const busy = ref(false);
  const ready = ref(false);
  const error = ref('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | undefined;
  let dirty = false;
  let lastSent = -Infinity;
  let refreshId = 0;

  async function refreshHardware() {
    if (!api) return;
    const id = ++refreshId;
    const [available, status] = await Promise.all([
      api.listAudioDevices(),
      api.getAudioEngineStatus(),
    ]);
    if (id !== refreshId) return;
    devices.value = available;
    engine.value = status;
  }

  async function load() {
    if (!api || busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      await flush();
      const [saved] = await Promise.all([api.getDspConfig(), refreshHardware()]);
      config.value = normalizeMusicDspConfig(saved);
      ready.value = true;
    } catch {
      error.value = '无法读取音频设置';
    } finally {
      busy.value = false;
    }
  }

  function send() {
    if (!api || !dirty || inFlight) return;
    dirty = false;
    lastSent = Date.now();
    const snapshot = config.value;
    inFlight = api
      .setDspConfig(snapshot)
      .then((saved) => {
        if (config.value === snapshot) config.value = normalizeMusicDspConfig(saved);
        error.value = '';
      })
      .catch(() => {
        error.value = '无法保存音频设置';
      })
      .finally(() => {
        inFlight = undefined;
        schedule();
      });
  }

  function schedule() {
    if (!api || !dirty || inFlight || timer !== undefined) return;
    const delay = DSP_UPDATE_INTERVAL - (Date.now() - lastSent);
    if (delay <= 0) send();
    else {
      timer = setTimeout(() => {
        timer = undefined;
        send();
      }, delay);
    }
  }

  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    while (inFlight || (api && dirty)) {
      if (!inFlight) {
        clearTimeout(timer);
        timer = undefined;
        send();
      }
      await inFlight;
    }
  }

  function update(patch: Partial<MusicDspConfig>, immediate = false) {
    config.value = normalizeMusicDspConfig({ ...config.value, ...patch });
    dirty = true;
    if (immediate) void flush();
    else schedule();
  }

  function setEnabled(enabled: boolean) {
    update({ effectsConfig: { ...config.value.effectsConfig, enabled } }, true);
  }

  function selectPreset(activePreset: MusicAudioEffectPresetId) {
    const effectsConfig = config.value.effectsConfig;
    const snapshot = isCustom(activePreset)
      ? effectsConfig.customPresets[activePreset]
      : createMusicAudioPreset(activePreset);
    update({ effectsConfig: { ...effectsConfig, ...snapshot, activePreset } }, true);
  }

  function updateSnapshot(snapshot: MusicAudioEffectSnapshot, immediate = false) {
    const current = config.value.effectsConfig;
    const effectsConfig: MusicAudioEffectsConfig = { ...current, ...snapshot };
    if (isCustom(current.activePreset)) {
      effectsConfig.customPresets = { ...current.customPresets, [current.activePreset]: snapshot };
    }
    update({ effectsConfig }, immediate);
  }

  function reset() {
    updateSnapshot(createMusicAudioPreset(config.value.effectsConfig.activePreset), true);
  }

  function setBand(index: number, gain: number) {
    if (!Number.isInteger(index) || index < 0 || index >= 10) return;
    const { effects, eqBands } = config.value.effectsConfig;
    const bands: MusicAudioEffectSnapshot['eqBands'] = [...eqBands];
    bands[index] = Math.round(gain * 2) / 2;
    updateSnapshot({ effects, eqBands: bands });
  }

  function setEffect(key: keyof MusicAudioEffectsChain, value: number) {
    const { effects, eqBands } = config.value.effectsConfig;
    updateSnapshot({ eqBands, effects: { ...effects, [key]: value } });
  }

  async function setHardware(change: (api: AudioEffectsApi) => Promise<void>) {
    if (!api || busy.value) return;
    busy.value = true;
    try {
      await flush();
      error.value = '';
      await change(api);
    } catch {
      error.value = '无法应用音频设备或引擎设置';
    } finally {
      busy.value = false;
    }
  }

  function setDevice(id: string | null) {
    return setHardware(async (host) => {
      config.value = normalizeMusicDspConfig(await host.setAudioDevice(id));
      await refreshHardware();
    });
  }

  function setEngine(mode: MusicAudioEngineMode) {
    return setHardware(async (host) => {
      engine.value = await host.setAudioEngineMode(mode);
      await refreshHardware();
    });
  }

  return {
    config,
    devices,
    engine,
    busy,
    ready,
    error,
    load,
    flush,
    refreshHardware,
    setEnabled,
    selectPreset,
    reset,
    setBand,
    setEffect,
    update,
    setDevice,
    setEngine,
  };
}
