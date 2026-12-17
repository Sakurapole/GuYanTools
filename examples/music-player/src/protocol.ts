export const control = 'guyantools.music-player.control';

export type Action =
  | { action: 'state' | 'toggle'; value?: string }
  | { action: 'favorite'; value: string }
  | { action: 'step' | 'seek' | 'volume'; value: number }
  | { action: 'muted' | 'shuffle' | 'repeatOne' | 'onlyFavorites'; value: boolean };

export interface Snapshot {
  track: string;
  elapsed: number;
  progressRate: number;
  duration: number;
  playing: boolean;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeatOne: boolean;
  onlyFavorites: boolean;
  favorites: string[];
  error: string;
  storageError: boolean;
}
