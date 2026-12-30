import { afterEach, describe, expect, it, vi } from 'vitest';
import { MUSIC_AUDIO_PRESETS, normalizeMusicDspConfig } from '@/contracts/music_audio_effects';
import type { MusicDspConfig } from '@/contracts/music';
import {
  formatFrequency,
  frequencyToSlider,
  sliderToFrequency,
  useMusicAudioEffects,
} from './useMusicAudioEffects';

function setup() {
  const setDspConfig = vi.fn(async (config: MusicDspConfig) => config);
  const controls = useMusicAudioEffects({
    getDspConfig: vi.fn(async () => normalizeMusicDspConfig()),
    setDspConfig,
    listAudioDevices: vi.fn(async () => []),
    setAudioDevice: vi.fn(),
    getAudioEngineStatus: vi.fn(async () => ({ configured: 'native', active: 'native' }) as const),
    setAudioEngineMode: vi.fn(),
  });
  return { controls, setDspConfig };
}

afterEach(() => vi.useRealTimers());

describe('useMusicAudioEffects', () => {
  it('loads device and engine state and applies all eight specified defaults', async () => {
    const { controls } = setup();
    await controls.load();
    expect(controls.ready.value).toBe(true);
    expect(controls.engine.value?.active).toBe('native');
    const defaults = [
      [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0], { highPassHz: 20, lowPassHz: 20000, stereoWidth: 100 }],
      [
        [2, 1.5, 1, 0, -1, -1.5, -2, -3, -4, -5],
        { highPassHz: 90, lowPassHz: 4500, vinylNoise: 22 },
      ],
      [[-8, -6, -3, 1, 3, 4, 3, 0, -5, -8], { highPassHz: 320, lowPassHz: 3400, stereoWidth: 30 }],
      [[2, 1.5, 0.5, 0, 0, 0, 0.5, 1, 1.5, 2], { stereoWidth: 125, reverb: 48 }],
      [[-2, -1, 0, 1.5, 2.5, 3, 2.5, 1.5, 0, -1], { highPassHz: 80, compressor: 25 }],
      [[6, 5, 3.5, 1.5, 0, 0, 0, 0.5, 1, 1], { saturation: 12, compressor: 15 }],
      [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0], { highPassHz: 20, lowPassHz: 20000, stereoWidth: 100 }],
      [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0], { highPassHz: 20, lowPassHz: 20000, stereoWidth: 100 }],
    ];
    MUSIC_AUDIO_PRESETS.forEach(({ id }, index) => {
      controls.selectPreset(id);
      const { activePreset, eqBands, effects } = controls.config.value.effectsConfig;
      expect(activePreset).toBe(id);
      expect(eqBands).toEqual(defaults[index][0]);
      expect(effects).toMatchObject(defaults[index][1]);
    });
    await controls.flush();
  });

  it('restores built-ins and saves and resets each custom slot independently', async () => {
    const { controls, setDspConfig } = setup();
    controls.selectPreset('lofi');
    controls.setEffect('highPassHz', 2000);
    controls.reset();
    expect(controls.config.value.effectsConfig.effects.highPassHz).toBe(90);
    controls.selectPreset('custom-1');
    controls.setBand(0, -5.3);
    controls.setEffect('reverb', 45);
    controls.selectPreset('custom-2');
    expect(controls.config.value.effectsConfig.eqBands[0]).toBe(0);
    controls.setBand(0, 8);
    controls.selectPreset('custom-1');
    expect(controls.config.value.effectsConfig).toMatchObject({ effects: { reverb: 45 } });
    expect(controls.config.value.effectsConfig.eqBands[0]).toBe(-5.5);
    controls.reset();
    await controls.flush();
    const { customPresets } = setDspConfig.mock.lastCall![0].effectsConfig;
    expect(customPresets['custom-1'].eqBands[0]).toBe(0);
    expect(customPresets['custom-1'].effects.reverb).toBe(0);
    expect(customPresets['custom-2'].eqBands[0]).toBe(8);
  });

  it('maps both filter limits logarithmically and formats units', () => {
    expect(sliderToFrequency(0, 20, 2000)).toBe(20);
    expect(sliderToFrequency(50, 20, 2000)).toBe(200);
    expect(sliderToFrequency(100, 500, 20000)).toBe(20000);
    expect(frequencyToSlider(4500, 500, 20000)).toBeGreaterThan(50);
    expect(sliderToFrequency(frequencyToSlider(3400, 500, 20000), 500, 20000)).toBe(3400);
    expect(formatFrequency(20)).toBe('20 Hz');
    expect(formatFrequency(2000)).toBe('2.0 kHz');
    expect(formatFrequency(20000)).toBe('20.0 kHz');
  });

  it('throttles drag updates to 24 ms and flushes the latest value without waiting for the next tick', async () => {
    vi.useFakeTimers();
    const { controls, setDspConfig } = setup();
    controls.setBand(0, 1);
    controls.setBand(0, 2);
    controls.setBand(0, 3);
    expect(controls.config.value.effectsConfig.eqBands[0]).toBe(3);
    await vi.advanceTimersByTimeAsync(23);
    expect(setDspConfig).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(setDspConfig.mock.lastCall![0].effectsConfig.eqBands[0]).toBe(3);
    controls.setBand(0, 4);
    controls.setBand(0, 5);
    await controls.flush();
    expect(setDspConfig).toHaveBeenCalledTimes(3);
    expect(setDspConfig.mock.lastCall![0].effectsConfig.eqBands[0]).toBe(5);
    await vi.runAllTimersAsync();
    expect(setDspConfig).toHaveBeenCalledTimes(3);
  });

  it('clamps all DSP fields and preserves a fixed ten-band snapshot', async () => {
    const { controls } = setup();
    controls.setBand(5, -42);
    controls.setEffect('stereoWidth', 999);
    controls.setEffect('lowPassHz', -1);
    controls.setEffect('highPassHz', Number.NaN);
    controls.setEffect('vinylNoise', 101);
    controls.update({ preampDb: 40, crossfadeSec: -1 });
    const config = controls.config.value;
    expect(config.effectsConfig.eqBands).toHaveLength(10);
    expect(config.effectsConfig.eqBands[5]).toBe(-12);
    expect(config.effectsConfig.effects).toMatchObject({
      stereoWidth: 200,
      lowPassHz: 500,
      highPassHz: 20,
      vinylNoise: 100,
    });
    expect(config).toMatchObject({ preampDb: 12, crossfadeSec: 0, gapless: true });
    await controls.flush();
  });
});
