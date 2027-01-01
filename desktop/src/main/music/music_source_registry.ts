import type {
  MusicSong,
  MusicSourceSong,
  MusicSourceAvailabilityChanged,
  MusicSourceDefinition,
} from '@/contracts/music';

export interface MusicSourceHandle {
  readonly id: string;
  unregister(): void;
}

/** Adds the stable host queue reference to a source-plugin song DTO. */
export function normalizeMusicSourceSong(song: MusicSourceSong): MusicSong {
  if (
    !song ||
    !/^[a-z][a-z0-9-]{1,63}$/.test(song.sourceId) ||
    typeof song.sourceSongId !== 'string' ||
    !song.sourceSongId ||
    song.sourceSongId.length > 256 ||
    typeof song.title !== 'string' ||
    !song.title.trim() ||
    song.title.length > 1024 ||
    !Array.isArray(song.artists) ||
    song.artists.some((artist) => typeof artist?.name !== 'string')
  )
    throw new Error('invalid-response');
  return {
    ...structuredClone(song),
    ref: `${song.sourceId}:${song.sourceSongId}`,
    availability: song.availability ?? 'unknown',
  };
}

/** Registry for source plugins. The registry owns discovery, availability and lifecycle only. */
export class MusicSourceRegistry {
  private readonly sources = new Map<string, MusicSourceDefinition>();
  private readonly listeners = new Set<(event: MusicSourceAvailabilityChanged) => void>();

  register(definition: MusicSourceDefinition): MusicSourceHandle {
    validateDefinition(definition);
    if (this.sources.has(definition.id)) throw new Error('MUSIC_SOURCE_CONFLICT: ' + definition.id);
    this.sources.set(definition.id, definition);
    this.notify({ sourceId: definition.id, available: true });
    let active = true;
    return {
      id: definition.id,
      unregister: () => {
        if (!active) return;
        active = false;
        this.unregister(definition.id);
      },
    };
  }

  unregister(sourceId: string): boolean {
    const removed = this.sources.delete(sourceId);
    if (removed) this.notify({ sourceId, available: false });
    return removed;
  }

  get(sourceId: string): MusicSourceDefinition | undefined {
    return this.sources.get(sourceId);
  }

  list(): MusicSourceDefinition[] {
    return [...this.sources.values()];
  }

  onAvailabilityChanged(listener: (event: MusicSourceAvailabilityChanged) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  clear(): void {
    for (const sourceId of [...this.sources.keys()]) this.unregister(sourceId);
  }

  private notify(event: MusicSourceAvailabilityChanged) {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // An observer must not interrupt source lifecycle changes.
      }
    }
  }
}

export function isMusicSourceCapability(value: unknown) {
  return (
    typeof value === 'string' &&
    /^(search|songs|playback\.audio|lyrics|auth|library|catalog|recommendations(?:\.(?:daily|daily-playlists|heart))?|mutations|reports|covers|history\.(?:day|week|month|year|total|song|playlist|album|video|voice|dj|radio|mv)|comments(?:\.(?:replies|write|like))?)$/.test(
      value
    )
  );
}

function validateDefinition(definition: MusicSourceDefinition) {
  if (!definition || !/^[a-z][a-z0-9-]{1,63}$/.test(definition.id))
    throw new Error('MUSIC_SOURCE_ID_INVALID');
  if (!definition.displayName || definition.displayName.length > 128)
    throw new Error('MUSIC_SOURCE_DISPLAY_NAME_INVALID');
  if (!Array.isArray(definition.capabilities) || definition.capabilities.length === 0)
    throw new Error('MUSIC_SOURCE_CAPABILITIES_REQUIRED');
  if (new Set(definition.capabilities).size !== definition.capabilities.length)
    throw new Error('MUSIC_SOURCE_CAPABILITIES_DUPLICATE');
  for (const capability of definition.capabilities) {
    if (!isMusicSourceCapability(capability)) throw new Error('MUSIC_SOURCE_CAPABILITY_INVALID');
  }
  if (definition.capabilities.includes('search') && !definition.search)
    throw new Error('MUSIC_SOURCE_SEARCH_MISSING');
  if (definition.capabilities.includes('songs') && !definition.getSong)
    throw new Error('MUSIC_SOURCE_SONGS_MISSING');
  if (definition.capabilities.includes('playback.audio') && !definition.getAudioSource)
    throw new Error('MUSIC_SOURCE_AUDIO_MISSING');
  if (
    definition.capabilities.includes('mutations') &&
    (!definition.getFavoriteState || !definition.mutateCollection)
  )
    throw new Error('MUSIC_SOURCE_MUTATIONS_MISSING');
  const caps = definition.capabilities;
  if (caps.some((cap) => cap.startsWith('history.')) && typeof definition.getHistory !== 'function')
    throw new Error('MUSIC_SOURCE_HISTORY_MISSING');
  if (
    caps.some((cap) => cap.startsWith('recommendations.')) &&
    (!caps.includes('recommendations') ||
      typeof definition.listCollections !== 'function' ||
      typeof definition.getCollectionDetail !== 'function')
  )
    throw new Error('MUSIC_SOURCE_RECOMMENDATIONS_MISSING');
  if (
    (caps.includes('comments') && typeof definition.listComments !== 'function') ||
    (caps.some((cap) => cap.startsWith('comments.')) && !caps.includes('comments')) ||
    ((caps.includes('comments.write') || caps.includes('comments.like')) &&
      typeof definition.mutateComment !== 'function')
  )
    throw new Error('MUSIC_SOURCE_COMMENTS_MISSING');
  if (definition.capabilities.includes('lyrics') && !definition.getLyrics)
    throw new Error('MUSIC_SOURCE_LYRICS_MISSING');
}
