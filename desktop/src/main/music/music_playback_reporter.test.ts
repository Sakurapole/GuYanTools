import { describe, expect, it, vi } from 'vitest';
import type { MusicPlaybackReport, MusicSong } from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';
import { MusicPlaybackReporter } from './music_playback_reporter';

const songA: MusicSong = {
  ref: 'netease:1',
  sourceId: 'netease',
  sourceSongId: '1',
  title: 'Song A',
  artists: [{ name: 'Artist A' }],
  durationMs: 180_000,
  availability: 'playable',
};

const songB: MusicSong = {
  ref: 'qqmusic:2',
  sourceId: 'qqmusic',
  sourceSongId: '2',
  title: 'Song B',
  artists: [{ name: 'Artist B' }],
  durationMs: 200_000,
  availability: 'playable',
};

const localSong: MusicSong = {
  ref: 'local:3',
  sourceId: 'local',
  sourceSongId: '3',
  title: 'Local Track',
  artists: [],
  availability: 'playable',
};

function makeState(patch: Partial<PlaybackState> = {}): PlaybackState {
  return {
    playerId: 'p1',
    sequence: 1,
    sourceRevision: 1,
    status: 'playing',
    position: 0,
    duration: 180,
    seekable: true,
    rate: 1,
    sampledAt: 0,
    volume: 1,
    muted: false,
    ...patch,
  };
}

describe('MusicPlaybackReporter', () => {
  it('emits started once, throttles playing heartbeats, excludes pause and seek from playedSec, and settles on completion', () => {
    let clock = 1_000;
    const reports: Array<{ song: MusicSong; report: Omit<MusicPlaybackReport, 'song'> }> = [];
    const reporter = new MusicPlaybackReporter(
      async (song, report) => {
        reports.push({ song, report });
      },
      { now: () => clock, heartbeatMs: 15_000 }
    );

    reporter.onPlaybackState(songA, makeState({ position: 0 }), 'high');
    expect(reports).toHaveLength(1);
    expect(reports[0].report).toMatchObject({
      state: 'started',
      progress: 0,
      playedSec: 0,
      duration: 180,
      quality: 'high',
    });
    const sessionId = reports[0].report.sessionId;
    expect(sessionId).toMatch(/^[0-9A-F]{16}$/);

    // Within throttle window: no duplicate heartbeat.
    clock += 5_000;
    reporter.onPlaybackState(songA, makeState({ position: 5 }));
    expect(reports).toHaveLength(1);

    // Pause stops active listening timer.
    clock += 5_000;
    reporter.onPlaybackState(songA, makeState({ status: 'paused', position: 10 }));
    clock += 60_000; // Paused for 60s; must not count toward playedSec.

    // Resume and seek far forward; playedSec must stay based on real wall time (10s).
    reporter.onPlaybackState(songA, makeState({ status: 'playing', position: 120 }));
    expect(reports).toHaveLength(2);
    expect(reports[1].report).toMatchObject({
      sessionId,
      state: 'playing',
      progress: 120,
      playedSec: 10,
    });

    clock += 8_000;
    reporter.onPlaybackState(songA, makeState({ status: 'ended', position: 180 }));
    expect(reports).toHaveLength(3);
    expect(reports[2].report).toMatchObject({
      sessionId,
      state: 'ended',
      endReason: 'completed',
      progress: 180,
      playedSec: 18,
    });

    // Repeated flush after ended does not send a second ended report.
    reporter.flushCurrent('stopped');
    expect(reports).toHaveLength(3);
  });

  it('flushes previous session as switched when changing songs or stopping, and skips local tracks', () => {
    let clock = 10_000;
    const send = vi.fn(async () => undefined);
    const reporter = new MusicPlaybackReporter(send, { now: () => clock });

    reporter.onPlaybackState(localSong, makeState({ status: 'playing' }));
    reporter.flushCurrent('stopped');
    expect(send).not.toHaveBeenCalled();

    // Unstarted session should not emit ended on flush.
    reporter.onPlaybackState(songA, makeState({ status: 'loading' }));
    reporter.flushCurrent('stopped');
    expect(send).not.toHaveBeenCalled();

    reporter.onPlaybackState(songA, makeState({ status: 'playing', position: 2 }), 'lossless');
    clock += 20_000;
    reporter.onPlaybackState(songB, makeState({ status: 'playing', position: 0 }), 'standard');
    expect(send).toHaveBeenNthCalledWith(
      1,
      songA,
      expect.objectContaining({ state: 'started', playedSec: 0, quality: 'lossless' })
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      songA,
      expect.objectContaining({ state: 'ended', endReason: 'switched', playedSec: 20 })
    );
    expect(send).toHaveBeenNthCalledWith(
      3,
      songB,
      expect.objectContaining({ state: 'started', playedSec: 0, quality: 'standard' })
    );

    clock += 4_000;
    reporter.onPlaybackState(songB, makeState({ status: 'stopped', position: 4 }));
    expect(send).toHaveBeenNthCalledWith(
      4,
      songB,
      expect.objectContaining({ state: 'ended', endReason: 'stopped', playedSec: 4 })
    );
  });
});
