import sunrise from './art/0.webp';
import dusk from './art/1.webp';
import spring from './art/2.webp';
import moon from './art/3.webp';
import winter from './art/4.webp';
import amber from './art/5.webp';

const BUILTIN_ARTWORKS = [sunrise, dusk, spring, moon, winter, amber] as const;

const BUILTIN_SEED_INDEX = new Map<string, number>([
  ['favorites', 0],
  ['recent', 1],
  ['local', 2],
  ['queue', 4],
  ['search', 3],
  ['create', 5],
]);

/** Resolve the deterministic fallback artwork asset URL for a track or collection seed. */
export function resolveMusicFallbackArtwork(seed: string): string {
  const index =
    BUILTIN_SEED_INDEX.get(seed) ?? [...seed].reduce((hash, char) => hash + char.charCodeAt(0), 0);
  return BUILTIN_ARTWORKS[Math.abs(index) % BUILTIN_ARTWORKS.length];
}
