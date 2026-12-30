import { randomUUID } from 'node:crypto';
import type { PlaybackRequest, PlaybackSource, PlaybackState } from '@/contracts/plugin_media';
import type { MusicReplayGain } from '@/contracts/music';
import {
  SharedPlaybackOutput,
  type PlaybackAnalysisFrame,
  type PlaybackOutput,
  type PlaybackSample,
  type PlaybackStream,
} from './playback_output';
import {
  resolvePlaybackSource,
  validateSource,
  type AuthorizedAudio,
  type PlaybackContext,
  type PlaybackSources,
} from './playback_source';

export type { PlaybackContext } from './playback_source';
export const PLAYBACK_STATE_CHANNEL = 'plugin-runtime:media:playback-state';
export interface PlaybackHooks extends PlaybackSources {
  send(runtimeId: number, channel: typeof PLAYBACK_STATE_CHANNEL, state: PlaybackState): void;
  analysis?(runtimeId: number, frame: PlaybackAnalysisFrame): void;
  /** Optional if the activation manager uses hasActivePlayback directly. */
  lease?(runtimeId: number, active: boolean): void;
  output?: PlaybackOutput;
}

type Player = {
  owner: PlaybackContext;
  state: PlaybackState;
  source: PlaybackSource;
  audio?: AuthorizedAudio;
  authorization?: AbortController;
  stream?: PlaybackStream;
  expiry?: ReturnType<typeof setTimeout>;
  watchdog?: ReturnType<typeof setTimeout>;
  leased: boolean;
};

interface HostPlaybackSource {
  replayGain?: MusicReplayGain;
  prepared?: AuthorizedAudio;
  initialPosition?: number;
}

function initialPosition(value?: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function requireInput(ok: unknown): asserts ok {
  if (!ok) throw new Error('PLAYBACK_INVALID_REQUEST');
}
function validateVolume(volume: number) {
  requireInput(Number.isFinite(volume) && volume >= 0 && volume <= 1);
}
function currentPosition(state: PlaybackState) {
  const elapsed =
    state.status === 'playing'
      ? (Math.max(0, Date.now() - state.sampledAt) * state.rate) / 1000
      : 0;
  return Math.min(state.position + elapsed, state.duration ?? Infinity);
}

export class PlaybackService {
  private readonly players = new Map<string, Player>();
  // Short bounded tombstones make repeated IPC disposal idempotent without
  // retaining authorization closures, streams or source descriptors.
  private readonly disposed = new Map<
    string,
    { runtimeId: number; pluginId: string; workspaceId: string; state: PlaybackState }
  >();
  private readonly output: PlaybackOutput;
  private focus?: Player;
  private pending?: Player;
  private closed = false;
  constructor(private readonly hooks: PlaybackHooks) {
    this.output = hooks.output ?? new SharedPlaybackOutput();
  }

  get outputProcessId() {
    return this.output.processId;
  }

  getRuntimeOutputEngine(runtimeId: number) {
    const focus = this.focus;
    return focus?.owner.runtimeId === runtimeId ? focus.stream?.engine : undefined;
  }

  hasActivePlayback(pluginId: string) {
    return [...this.players.values()].some((p) => p.owner.pluginId === pluginId && p.leased);
  }

  stopPlugin(pluginId: string) {
    for (const p of this.players.values()) {
      if (p.owner.pluginId !== pluginId || !p.stream) continue;
      this.detach(p);
      this.publish(p, { status: 'stopped', position: 0 });
    }
  }

  prepareAudio(
    context: PlaybackContext,
    source: PlaybackSource,
    replayGain?: MusicReplayGain,
    signal?: AbortSignal
  ): Promise<AuthorizedAudio> {
    return resolvePlaybackSource(
      this.hooks,
      {
        ...context,
        assertPermission(permission) {
          signal?.throwIfAborted();
          context.assertPermission(permission);
        },
      },
      source,
      signal
    ).then((audio) => ({ ...audio, replayGain }));
  }

  preloadNext(ctx: PlaybackContext, playerId: string, audio: AuthorizedAudio) {
    const player = this.focus;
    if (
      !player ||
      player.state.playerId !== playerId ||
      player.owner.runtimeId !== ctx.runtimeId ||
      player.owner.pluginId !== ctx.pluginId ||
      player.owner.workspaceId !== ctx.workspaceId
    )
      return false;
    return player.stream?.preloadNext?.(audio) ?? false;
  }

  pauseOutputs() {
    for (const player of this.players.values()) {
      if (player.stream) this.pause(player);
    }
  }

  async handle(
    ctx: PlaybackContext,
    request: PlaybackRequest,
    hostSource?: HostPlaybackSource
  ): Promise<PlaybackState> {
    requireInput(
      !this.closed &&
        request &&
        typeof request === 'object' &&
        Number.isSafeInteger(ctx.runtimeId) &&
        ctx.workspaceId &&
        ctx.pluginId
    );
    if (request.action === 'createPlayer') {
      ctx.assertPermission('media.playback');
      const options = request.options;
      requireInput(
        options && Object.keys(options).every((key) => ['source', 'volume', 'muted'].includes(key))
      );
      const { source, volume = 1, muted = false } = options;
      validateSource(source);
      validateVolume(volume);
      requireInput(typeof muted === 'boolean');
      if (
        this.players.size >= 64 ||
        [...this.players.values()].filter((p) => p.owner.pluginId === ctx.pluginId).length >= 4
      )
        throw new Error('PLAYBACK_LIMIT');
      const player: Player = {
        owner: { ...ctx },
        source: { ...source },
        leased: false,
        state: {
          playerId: randomUUID(),
          sourceRevision: 1,
          sequence: 0,
          status: 'loading',
          position: initialPosition(hostSource?.initialPosition),
          seekable: false,
          rate: 1,
          volume,
          muted,
          sampledAt: Date.now(),
        },
      };
      this.players.set(player.state.playerId, player);
      try {
        return await this.load(player, hostSource);
      } catch (error) {
        this.release(player);
        throw error;
      }
    }
    const p = this.players.get(request.playerId);
    if (!p && request.action === 'dispose') {
      const old = this.disposed.get(request.playerId);
      if (
        old &&
        old.runtimeId === ctx.runtimeId &&
        old.pluginId === ctx.pluginId &&
        old.workspaceId === ctx.workspaceId
      )
        return { ...old.state };
    }
    if (
      !p ||
      p.owner.pluginId !== ctx.pluginId ||
      p.owner.runtimeId !== ctx.runtimeId ||
      p.owner.workspaceId !== ctx.workspaceId ||
      p.owner.pluginRoot !== ctx.pluginRoot
    )
      throw new Error('PLAYBACK_HANDLE_DENIED');
    if (request.action === 'dispose') return this.release(p);
    try {
      ctx.assertPermission('media.playback');
      p.audio?.check();
    } catch {
      this.release(p, 'PERMISSION_DENIED');
      throw new Error('PLAYBACK_AUTHORIZATION_LOST');
    }
    switch (request.action) {
      case 'getState':
        return { ...p.state };
      case 'setSource': {
        validateSource(request.source);
        this.detach(p);
        p.authorization?.abort();
        clearTimeout(p.expiry);
        p.audio = undefined;
        p.source = { ...request.source };
        this.publish(p, {
          status: 'loading',
          sourceRevision: p.state.sourceRevision + 1,
          position: initialPosition(hostSource?.initialPosition),
          duration: undefined,
          seekable: false,
        });
        return this.load(p, hostSource);
      }
      case 'play': {
        if (p.stream) return { ...p.state };
        if (!p.audio) throw new Error('PLAYBACK_NOT_READY');
        if (this.pending && this.pending !== p) this.pause(this.pending, 'focus-lost');
        this.pending = p;
        const position = p.state.status === 'ended' ? 0 : p.state.position;
        this.publish(p, { status: 'loading', position });
        if (!this.players.has(p.state.playerId)) throw new Error('PLAYBACK_RUNTIME_LOST');
        this.watch(p);
        try {
          const stream = this.output.start(p.audio, position, (sample) => {
            // Each start has a fresh identity, even for replaying the same source.
            if (p.stream === stream) this.sample(p, sample);
          });
          p.stream = stream;
          this.lease(p, true);
        } catch {
          this.fail(p, 'PLAYBACK_OUTPUT_LOST');
          throw new Error('PLAYBACK_OUTPUT_LOST');
        }
        return { ...p.state };
      }
      case 'pause':
        return p.stream ? this.pause(p) : { ...p.state };
      case 'stop': {
        this.detach(p);
        return this.publish(p, { status: 'stopped', position: 0 });
      }
      case 'seek': {
        requireInput(
          Number.isFinite(request.position) &&
            request.position >= 0 &&
            p.state.seekable &&
            request.position <= p.state.duration!
        );
        p.stream?.seek(request.position);
        return this.publish(p, {
          position: request.position,
          ...(p.state.status === 'ended' ? { status: 'paused' as const } : {}),
        });
      }
      case 'setVolume':
        validateVolume(request.volume);
        if (this.focus === p) p.stream?.activate(request.volume, p.state.muted);
        return this.publish(p, { volume: request.volume });
      case 'setMuted':
        requireInput(typeof request.muted === 'boolean');
        if (this.focus === p) p.stream?.activate(p.state.volume, request.muted);
        return this.publish(p, { muted: request.muted });
      default:
        throw new Error('PLAYBACK_INVALID_REQUEST');
    }
  }

  private async load(p: Player, hostSource?: HostPlaybackSource) {
    if (!this.players.has(p.state.playerId)) throw new Error('PLAYBACK_RUNTIME_LOST');
    p.authorization = new AbortController();
    const { signal } = p.authorization;
    const revision = p.state.sourceRevision;
    const current = () => this.players.has(p.state.playerId) && revision === p.state.sourceRevision;
    try {
      const context: PlaybackContext = {
        ...p.owner,
        assertPermission: (permission) => {
          signal.throwIfAborted();
          p.owner.assertPermission(permission);
        },
      };
      // Ignore in-flight network results immediately on cancellation. The network
      // service owns its bounded request and enforces its own timeout.
      const audio = await Promise.race([
        hostSource?.prepared ??
          resolvePlaybackSource(this.hooks, context, p.source).then((audio) => {
            if (hostSource?.replayGain) audio.replayGain = hostSource.replayGain;
            return audio;
          }),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        ),
      ]);
      if (!current()) throw new Error('PLAYBACK_CANCELLED');
      audio.check();
      p.audio = audio;
      if (audio.expiresAt) {
        const expire = () => {
          if (!current()) return;
          const delay = audio.expiresAt! - Date.now();
          if (delay <= 0) {
            this.release(p, 'MEDIA_SOURCE_EXPIRED');
            return;
          }
          p.expiry = setTimeout(expire, Math.min(delay, 2147483647));
          p.expiry.unref?.();
        };
        expire();
        if (!current()) throw new Error('PLAYBACK_CANCELLED');
      }
      if (p.state.status === 'stopped') return { ...p.state };
      const ready = this.publish(p, { status: 'ready' });
      if (!current()) throw new Error('PLAYBACK_RUNTIME_LOST');
      return ready;
    } catch (error) {
      if (!current()) throw new Error('PLAYBACK_CANCELLED');
      if (!process.env.VITEST) {
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(
          `[playback] source authorization failed (${p.owner.pluginId}, ${p.source.kind}): ${reason}`
        );
      }
      this.fail(p, 'PLAYBACK_SOURCE_DENIED');
      throw new Error('PLAYBACK_SOURCE_DENIED');
    }
  }

  private sample(p: Player, sample: PlaybackSample) {
    try {
      p.audio!.check();
    } catch {
      this.release(p, 'PERMISSION_DENIED');
      return;
    }
    if (sample.type === 'error') return this.fail(p, sample.code);
    if (sample.type === 'analysis') {
      this.hooks.analysis?.(p.owner.runtimeId, sample.analysis);
      return;
    }
    if (sample.type === 'device-change') return this.pause(p, 'device-change');
    const { position, duration, seekable } = sample;
    if (
      !Number.isFinite(position) ||
      position < 0 ||
      (duration !== undefined && (!Number.isFinite(duration) || duration < 0))
    )
      return this.fail(p, 'PLAYBACK_DECODE_ERROR');
    const clock = { position, duration, seekable: !!seekable && !!duration };
    if (sample.type === 'ended') {
      this.detach(p);
      return this.publish(p, { ...clock, status: 'ended' });
    }
    if (sample.type === 'playing') {
      if (this.pending === p) {
        // The candidate remains muted until playback succeeds. Only now transfer focus.
        if (this.focus && this.focus !== p) this.pause(this.focus, 'focus-lost');
        this.focus = p;
        this.pending = undefined;
        p.stream!.activate(p.state.volume, p.state.muted);
      }
      this.watch(p);
      return this.publish(p, { ...clock, status: 'playing' });
    }
    if (sample.type === 'waiting' && p.state.status !== 'loading') this.watch(p);
    if (sample.type === 'time' && p.state.status === 'playing') this.watch(p);
    this.publish(p, {
      ...clock,
      ...(sample.type === 'waiting' ? { status: 'loading' as const } : {}),
    });
  }

  private watch(p: Player) {
    clearTimeout(p.watchdog);
    p.watchdog = setTimeout(() => this.fail(p, 'PLAYBACK_TIMEOUT'), 15000);
    p.watchdog.unref?.();
  }
  private lease(p: Player, active: boolean) {
    if (p.leased === active) return;
    p.leased = active;
    if (
      ![...this.players.values()].some(
        (other) => other !== p && other.leased && other.owner.runtimeId === p.owner.runtimeId
      )
    )
      this.hooks.lease?.(p.owner.runtimeId, active);
  }
  private detach(p: Player) {
    if (this.focus === p) this.focus = undefined;
    if (this.pending === p) this.pending = undefined;
    clearTimeout(p.watchdog);
    const stream = p.stream;
    p.stream = undefined;
    stream?.close();
    this.lease(p, false);
  }
  private publish(p: Player, patch: Partial<PlaybackState>) {
    p.state = {
      ...p.state,
      position: currentPosition(p.state),
      reason: undefined,
      error: patch.status ? undefined : p.state.error,
      ...patch,
      sequence: p.state.sequence + 1,
      sampledAt: Date.now(),
    };
    try {
      this.hooks.send(p.owner.runtimeId, PLAYBACK_STATE_CHANNEL, { ...p.state });
    } catch {
      // A disappearing runtime cannot prevent other players from being released.
      if (this.players.has(p.state.playerId)) {
        this.release(p);
        return { ...p.state };
      }
    }
    return { ...p.state };
  }
  private pause(p: Player, reason?: PlaybackState['reason']) {
    this.detach(p);
    return this.publish(p, { status: 'paused', reason });
  }
  private fail(p: Player, code: string) {
    this.detach(p);
    this.publish(p, { status: 'error', error: { code, message: code } });
  }
  private release(p: Player, code?: string) {
    if (!this.players.delete(p.state.playerId)) return { ...p.state };
    this.detach(p);
    p.authorization?.abort();
    clearTimeout(p.expiry);
    p.audio = undefined;
    const state = this.publish(p, {
      status: 'disposed',
      ...(code ? { error: { code, message: code } } : {}),
    });
    if (this.disposed.size >= 64) this.disposed.delete(this.disposed.keys().next().value!);
    const { runtimeId, pluginId, workspaceId } = p.owner;
    this.disposed.set(state.playerId, { runtimeId, pluginId, workspaceId, state });
    return state;
  }
  disposeRuntime(runtimeId: number) {
    for (const p of this.players.values()) if (p.owner.runtimeId === runtimeId) this.release(p);
  }
  disposePlugin(pluginId: string) {
    for (const p of this.players.values()) if (p.owner.pluginId === pluginId) this.release(p);
  }
  revokeGrant(pluginId: string, grantId: string) {
    for (const p of this.players.values())
      if (
        p.owner.pluginId === pluginId &&
        p.source.kind !== 'asset' &&
        p.source.grantId === grantId
      )
        this.release(p);
  }
  disposeWorkspace(workspaceId: string) {
    for (const p of this.players.values()) if (p.owner.workspaceId === workspaceId) this.release(p);
  }
  stopAll() {
    for (const p of this.players.values()) this.release(p);
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.stopAll();
    this.disposed.clear();
    this.output.dispose();
  }
}
