import { randomUUID } from 'node:crypto';
import type { MusicSourceDescriptor } from '@guyantools/plugin-sdk';
import { isMusicSourceCapability, MusicSourceRegistry } from './music_source_registry';
import type {
  MusicAudioDescriptor,
  MusicCommentPage,
  MusicSourceHistory,
  MusicLyrics,
  MusicPage,
  MusicPageRequest,
  MusicSourceAuthState,
  MusicSourceCollection,
  MusicSourceCollectionDetail,
  MusicSourceCollectionKind,
  MusicSourceSection,
  MusicSourceSong,
} from '@/contracts/music';

type RuntimeContext = { pluginId: string };
type RuntimeSender = (runtimeId: number, channel: string, value: unknown) => void;
type SourceRegistration = MusicSourceDescriptor & { pluginId: string; runtimeId: number };

type PendingRequest = {
  runtimeId: number;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** Main-process bridge for source-plugin registration and host-to-plugin calls. */
export class MusicSourceRuntime {
  readonly registry = new MusicSourceRegistry();
  private readonly registrations = new Map<string, SourceRegistration>();
  private readonly pending = new Map<string, PendingRequest>();

  constructor(
    private readonly getContext: (runtimeId: number) => RuntimeContext | undefined,
    private readonly send: RuntimeSender,
    private readonly timeoutMs = 15_000
  ) {}

  register(runtimeId: number, descriptor: MusicSourceDescriptor) {
    const context = this.getContext(runtimeId);
    if (!context) throw new Error('MUSIC_SOURCE_RUNTIME_NOT_FOUND');
    if (!descriptor || !/^[a-z][a-z0-9-]{1,63}$/.test(descriptor.id))
      throw new Error('MUSIC_SOURCE_INVALID_ID');
    if (!descriptor.displayName || descriptor.displayName.length > 128)
      throw new Error('MUSIC_SOURCE_INVALID_DISPLAY_NAME');
    if (!Array.isArray(descriptor.capabilities) || descriptor.capabilities.length === 0)
      throw new Error('MUSIC_SOURCE_CAPABILITIES_REQUIRED');
    if (
      new Set(descriptor.capabilities).size !== descriptor.capabilities.length ||
      !descriptor.capabilities.every(isMusicSourceCapability)
    )
      throw new Error('MUSIC_SOURCE_CAPABILITY_INVALID');
    const { id, displayName, shortName, capabilities } = descriptor;
    if (
      capabilities.some((cap) => cap.startsWith('comments.')) &&
      !capabilities.includes('comments')
    )
      throw new Error('MUSIC_SOURCE_COMMENTS_MISSING');
    if (
      capabilities.some((cap) => cap.startsWith('recommendations.')) &&
      !capabilities.includes('recommendations')
    )
      throw new Error('MUSIC_SOURCE_RECOMMENDATIONS_MISSING');
    if (id === 'local' || this.registrations.has(id))
      throw new Error('MUSIC_SOURCE_CONFLICT: ' + id);
    const source = { id, displayName, shortName, capabilities: [...capabilities] };
    this.registrations.set(id, { ...source, pluginId: context.pluginId, runtimeId });
    this.registry.register({
      ...source,
      search: capabilities.includes('search')
        ? (query, page) =>
            this.invoke(id, 'search', [query, page]) as Promise<MusicPage<MusicSourceSong>>
        : undefined,
      getSong: capabilities.includes('songs')
        ? (songId) => this.invoke(id, 'getSong', [songId]) as Promise<MusicSourceSong | null>
        : undefined,
      getAudioSource: capabilities.includes('playback.audio')
        ? (song, quality) =>
            this.invoke(id, 'getAudioSource', [
              song,
              quality,
            ]) as Promise<MusicAudioDescriptor | null>
        : undefined,
      getLyrics: capabilities.includes('lyrics')
        ? (song) => this.invoke(id, 'getLyrics', [song]) as Promise<MusicLyrics | null>
        : undefined,
      getHistory: capabilities.some((cap) => cap.startsWith('history.'))
        ? (view) => this.invoke(id, 'getHistory', [view]) as Promise<MusicSourceHistory>
        : undefined,
      listComments: capabilities.includes('comments')
        ? (song, query) =>
            this.invoke(id, 'listComments', [song, query]) as Promise<MusicCommentPage>
        : undefined,
      mutateComment:
        capabilities.includes('comments.write') || capabilities.includes('comments.like')
          ? (song, change) => this.invoke(id, 'mutateComment', [song, change]) as Promise<void>
          : undefined,
      getFavoriteState: capabilities.includes('mutations')
        ? (songId) => this.invoke(id, 'getFavoriteState', [songId]) as Promise<boolean>
        : undefined,
      mutateCollection: capabilities.includes('mutations')
        ? (song, change) => this.invoke(id, 'mutateCollection', [song, change]) as Promise<void>
        : undefined,
      reportPlayback: capabilities.includes('reports')
        ? (report) => this.invoke(id, 'reportPlayback', [report]) as Promise<void>
        : undefined,
      getAuthState: capabilities.includes('auth')
        ? () => this.invoke(id, 'getAuthState') as Promise<MusicSourceAuthState>
        : undefined,
      login: capabilities.includes('auth')
        ? (method) => this.invoke(id, 'login', [method]) as Promise<MusicSourceAuthState>
        : undefined,
      logout: capabilities.includes('auth')
        ? () => this.invoke(id, 'logout') as Promise<void>
        : undefined,
      listCollections:
        capabilities.includes('library') ||
        capabilities.includes('catalog') ||
        capabilities.includes('recommendations')
          ? (section: MusicSourceSection, page?: MusicPageRequest) =>
              this.invoke(id, 'listCollections', [section, page]) as Promise<
                MusicPage<MusicSourceCollection>
              >
          : undefined,
      getCollectionDetail:
        capabilities.includes('library') ||
        capabilities.includes('catalog') ||
        capabilities.includes('recommendations')
          ? (collectionId: string, kind: MusicSourceCollectionKind, page?: MusicPageRequest) =>
              this.invoke(id, 'getCollectionDetail', [
                collectionId,
                kind,
                page,
              ]) as Promise<MusicSourceCollectionDetail | null>
          : undefined,
    });
    return { id: descriptor.id };
  }

  unregister(runtimeId: number, sourceId: string) {
    const current = this.registrations.get(sourceId);
    if (!current || current.runtimeId !== runtimeId) return false;
    this.registrations.delete(sourceId);
    this.registry.unregister(sourceId);
    this.rejectRuntime(runtimeId, new Error('MUSIC_SOURCE_UNREGISTERED'));
    return true;
  }

  changed(runtimeId: number, sourceId: string) {
    const current = this.registrations.get(sourceId);
    if (!current || current.runtimeId !== runtimeId) throw new Error('MUSIC_SOURCE_NOT_REGISTERED');
    return { ...current };
  }

  list(): MusicSourceDescriptor[] {
    return [...this.registrations.values()].map(
      ({ pluginId: _pluginId, runtimeId: _runtimeId, ...source }) => ({
        ...source,
        capabilities: [...source.capabilities],
      })
    );
  }

  get(sourceId: string) {
    const source = this.registrations.get(sourceId);
    return source ? { ...source, capabilities: [...source.capabilities] } : undefined;
  }

  invoke(sourceId: string, operation: string, args: unknown[] = []): Promise<unknown> {
    const source = this.registrations.get(sourceId);
    if (!source) return Promise.reject(new Error('MUSIC_SOURCE_NOT_FOUND: ' + sourceId));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('MUSIC_SOURCE_TIMEOUT: ' + sourceId + ':' + operation));
      }, this.timeoutMs);
      timer.unref?.();
      this.pending.set(requestId, { runtimeId: source.runtimeId, resolve, reject, timer });
      try {
        this.send(source.runtimeId, 'plugin-runtime:music:sources:invoke', {
          requestId,
          sourceId,
          operation,
          args,
        });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }

  resolve(
    runtimeId: number,
    requestId: string,
    result: { ok?: boolean; result?: unknown; error?: unknown }
  ) {
    const pending = this.pending.get(requestId);
    if (!pending || pending.runtimeId !== runtimeId) return false;
    this.pending.delete(requestId);
    clearTimeout(pending.timer);
    if (result?.ok) pending.resolve(result.result);
    else {
      const code = (result?.error as { code?: unknown } | undefined)?.code;
      pending.reject(
        new Error(
          typeof code === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(code)
            ? code
            : 'MUSIC_SOURCE_FAILED'
        )
      );
    }
    return true;
  }

  clearRuntime(runtimeId: number) {
    for (const [sourceId, source] of this.registrations) {
      if (source.runtimeId !== runtimeId) continue;
      this.registrations.delete(sourceId);
      this.registry.unregister(sourceId);
    }
    this.rejectRuntime(runtimeId, new Error('MUSIC_SOURCE_RUNTIME_CLOSED'));
  }

  clearPlugin(pluginId: string) {
    for (const [sourceId, source] of this.registrations) {
      if (source.pluginId !== pluginId) continue;
      this.registrations.delete(sourceId);
      this.registry.unregister(sourceId);
    }
    for (const [requestId, pending] of this.pending) {
      const source = [...this.registrations.values()].find(
        (item) => item.runtimeId === pending.runtimeId
      );
      if (!source) {
        clearTimeout(pending.timer);
        this.pending.delete(requestId);
        pending.reject(new Error('MUSIC_SOURCE_PLUGIN_CLOSED'));
      }
    }
  }

  dispose() {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('MUSIC_SOURCE_RUNTIME_DISPOSED'));
    }
    this.pending.clear();
    this.registrations.clear();
    this.registry.clear();
  }

  private rejectRuntime(runtimeId: number, error: Error) {
    for (const [requestId, pending] of this.pending) {
      if (pending.runtimeId !== runtimeId) continue;
      clearTimeout(pending.timer);
      this.pending.delete(requestId);
      pending.reject(error);
    }
  }
}
