import type { BeatFxEvent } from './clock';

const EMPTY_EVENTS: readonly BeatFxEvent[] = [];
const IDLE_HEARD: Readonly<{ key: string | null; time: number | null }> = {
  key: null,
  time: null,
};
const IDLE_INTENSITIES: Readonly<{ beat: number; downbeat: number }> = {
  beat: 0,
  downbeat: 0,
};
const IDLE_COUNTS: Readonly<{ beats: number; downbeats: number }> = {
  beats: 0,
  downbeats: 0,
};

export const getBeatEffectStrength = (_id: string): number => 0;
export const isBeatEffectPlaying = (_id: string): boolean => false;
export const isBeatFxReady = (): boolean => false;
export const getBeatFxHeard = (): Readonly<{ key: string | null; time: number | null }> => IDLE_HEARD;
export const getBeatFxEvents = (): readonly BeatFxEvent[] => EMPTY_EVENTS;
export const getBeatFxBeatPeriod = (): number => 0;
export const getBeatFxTrackScale = (): number => 1;
export const getBeatFxIntensities = (): Readonly<{ beat: number; downbeat: number }> =>
  IDLE_INTENSITIES;
export const getBeatFxFiredCounts = (): Readonly<{ beats: number; downbeats: number }> =>
  IDLE_COUNTS;
export const getBeatFxLastBeat = (): BeatFxEvent | null => null;
export const getBeatFxLastDownbeat = (): BeatFxEvent | null => null;
