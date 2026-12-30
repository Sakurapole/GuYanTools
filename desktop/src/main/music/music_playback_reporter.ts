import { randomBytes } from 'node:crypto';
import type {
  MusicAudioQuality,
  MusicPlaybackEndReason,
  MusicPlaybackReport,
  MusicSong,
} from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';

export interface MusicPlaybackReporterOptions {
  now?: () => number;
  heartbeatMs?: number;
}

type ActiveSession = {
  song: MusicSong;
  sessionId: string;
  startedReported: boolean;
  endedReported: boolean;
  lastHeartbeatAt: number;
  accumulatedPlayedMs: number;
  activeSince?: number;
  lastPositionSec: number;
  durationSec?: number;
  quality?: MusicAudioQuality;
};

function generateSessionId(): string {
  return randomBytes(8).toString('hex').toUpperCase();
}

/**
 * Host-owned playback session tracker and reporter shared by all music sources.
 * Tracks true active listening duration (excluding pauses and seeks), emits a
 * single `started` report, throttled `playing` heartbeats, and exactly one
 * `ended` settlement on natural end, track switch, stop, or shutdown.
 */
export class MusicPlaybackReporter {
  private readonly now: () => number;
  private readonly heartbeatMs: number;
  private current?: ActiveSession;

  constructor(
    private readonly send: (
      song: MusicSong,
      report: Omit<MusicPlaybackReport, 'song'>
    ) => Promise<void>,
    options: MusicPlaybackReporterOptions = {}
  ) {
    this.now = options.now ?? (() => Date.now());
    this.heartbeatMs = options.heartbeatMs ?? 15_000;
  }

  onPlaybackState(
    song: MusicSong | null | undefined,
    state: PlaybackState,
    quality?: MusicAudioQuality
  ): void {
    if (!song || song.sourceId === 'local') {
      if (this.current) this.flushCurrent('switched');
      return;
    }

    if (this.current && this.current.song.ref !== song.ref) {
      this.flushCurrent('switched');
    }

    const now = this.now();
    if (!this.current) {
      this.current = {
        song,
        sessionId: generateSessionId(),
        startedReported: false,
        endedReported: false,
        lastHeartbeatAt: 0,
        accumulatedPlayedMs: 0,
        lastPositionSec: Math.max(0, state.position),
        durationSec:
          state.duration ?? (song.durationMs ? song.durationMs / 1000 : undefined),
        quality,
      };
    }

    const session = this.current;
    session.song = song;
    session.lastPositionSec = Math.max(0, state.position);
    if (state.duration !== undefined && Number.isFinite(state.duration) && state.duration >= 0) {
      session.durationSec = state.duration;
    } else if (session.durationSec === undefined && song.durationMs) {
      session.durationSec = song.durationMs / 1000;
    }
    if (quality !== undefined) session.quality = quality;

    switch (state.status) {
      case 'playing': {
        this.settleActiveWindow(session, now);
        session.activeSince = now;
        if (!session.startedReported) {
          session.startedReported = true;
          session.lastHeartbeatAt = now;
          this.dispatch(session, 'started');
        } else if (now - session.lastHeartbeatAt >= this.heartbeatMs) {
          session.lastHeartbeatAt = now;
          this.dispatch(session, 'playing');
        }
        break;
      }
      case 'paused':
      case 'loading':
      case 'error': {
        this.settleActiveWindow(session, now);
        break;
      }
      case 'stopped': {
        this.flushCurrent('stopped');
        break;
      }
      case 'ended': {
        this.flushCurrent('completed');
        break;
      }
      default:
        break;
    }
  }

  flushCurrent(reason: MusicPlaybackEndReason): void {
    const session = this.current;
    if (!session) return;
    this.settleActiveWindow(session, this.now());
    this.current = undefined;
    if (!session.startedReported || session.endedReported) return;
    session.endedReported = true;
    this.dispatch(session, 'ended', reason);
  }

  private settleActiveWindow(session: ActiveSession, now: number): void {
    if (session.activeSince === undefined) return;
    session.accumulatedPlayedMs += Math.max(0, now - session.activeSince);
    session.activeSince = undefined;
  }

  private dispatch(
    session: ActiveSession,
    state: MusicPlaybackReport['state'],
    endReason?: MusicPlaybackEndReason
  ): void {
    const playedSec = Math.round(session.accumulatedPlayedMs / 1000);
    const report: Omit<MusicPlaybackReport, 'song'> = {
      sessionId: session.sessionId,
      progress: session.lastPositionSec,
      playedSec,
      ...(session.durationSec !== undefined ? { duration: session.durationSec } : {}),
      state,
      ...(endReason !== undefined ? { endReason } : {}),
      ...(session.quality !== undefined ? { quality: session.quality } : {}),
    };
    void this.send(session.song, report).catch((): void => undefined);
  }
}
