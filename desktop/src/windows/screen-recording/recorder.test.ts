import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScreenRecordingSetup } from '@/contracts/screen_recording';
import { formatTime, recordingBitrate, RegionRecorder, videoCrop } from './recorder';

const setup: ScreenRecordingSetup = {
  displayWidth: 2560,
  displayHeight: 1440,
  region: { x: 200, y: 95, width: 501, height: 281 },
  theme: 'dark',
  canSave: true,
};
const options = { fps: 30 as const, systemAudio: false, microphone: false };

function track(kind: 'audio' | 'video') {
  return {
    kind,
    contentHint: '',
    enabled: true,
    stop: vi.fn(),
    requestFrame: vi.fn(),
    onended: null as (() => void) | null,
  };
}

class Stream {
  constructor(readonly tracks: ReturnType<typeof track>[]) {}
  getTracks() {
    return this.tracks;
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  addTrack(t: ReturnType<typeof track>) {
    this.tracks.push(t);
  }
}

function fixture() {
  vi.useFakeTimers();
  const display = track('video');
  const system = track('audio');
  const microphone = track('audio');
  const canvas = track('video');
  const mixed = track('audio');
  const output = new Stream([canvas]);
  const drawImage = vi.fn();
  const drawing = { drawImage, imageSmoothingEnabled: true };
  const getContext = vi.fn(() => drawing);
  const supports = vi.fn(() => true);
  const startEncoder = vi.fn((ready: () => void) => ready());
  const encoders = vi.fn<(options: MediaRecorderOptions) => void>();
  const getDisplayMedia = vi.fn(
    async ({ audio }: DisplayMediaStreamOptions) =>
      new Stream(audio ? [display, system] : [display])
  );
  const getUserMedia = vi.fn(async () => new Stream([microphone]));
  const source = vi.fn();
  const close = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia, getUserMedia } });
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal(
    'AudioContext',
    class {
      createMediaStreamSource(stream: Stream) {
        source(stream.tracks[0]);
        return { connect: (gain: AudioNode) => gain };
      }
      createGain() {
        return { gain: { value: 0 }, connect: vi.fn() };
      }
      createMediaStreamDestination() {
        return { stream: new Stream([mixed]) };
      }
      resume() {}
      close = close;
    }
  );
  vi.stubGlobal(
    'MediaRecorder',
    class {
      static isTypeSupported = supports;
      constructor(_stream: Stream, opts: MediaRecorderOptions) {
        encoders(opts);
      }
      state = 'inactive';
      onstart: () => void;
      ondataavailable: (event: { data: Blob }) => void;
      onstop: () => void;
      start() {
        this.state = 'recording';
        startEncoder(this.onstart);
      }
      pause() {
        this.state = 'paused';
      }
      resume() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable({ data: new Blob(['final frame']) });
        this.onstop();
      }
    }
  );
  const video = {
    muted: false,
    play: vi.fn(),
    videoWidth: 2560,
    videoHeight: 1440,
    requestVideoFrameCallback: vi.fn((cb: VideoFrameRequestCallback) =>
      window.setTimeout(() => cb(performance.now(), {} as VideoFrameCallbackMetadata), 34)
    ),
    cancelVideoFrameCallback: window.clearTimeout,
  };
  const element = { getContext, captureStream: () => output };
  vi.stubGlobal('document', {
    createElement: (name: string) => (name === 'video' ? video : element),
  });
  return {
    display,
    system,
    microphone,
    canvas,
    mixed,
    source,
    close,
    getDisplayMedia,
    getUserMedia,
    getContext,
    drawing,
    supports,
    startEncoder,
    encoders,
    drawImage,
    output,
    video,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('region recording', () => {
  it('maps an odd-sized crop to the video stream without applying desktop origin or DPI twice', () => {
    expect(videoCrop(setup, 1280, 720)).toEqual({ x: 100, y: 47.5, width: 250.5, height: 140.5 });
    expect(() => videoCrop(setup, 1440, 2560)).toThrow('分辨率');
    expect(formatTime(3661999)).toBe('01:01:01');
  });

  it('keeps integer pixel edges when monitor bounds round out at fractional DPI', () => {
    const display = { ...setup, displayWidth: 2562 };
    expect(videoCrop(display, 2560, 1440)).toEqual(setup.region);
    const region = { x: 2061, y: 1159, width: 501, height: 281 };
    expect(videoCrop({ ...display, region }, 2560, 1440)).toEqual({ ...region, x: 2059 });
  });

  it('budgets for desktop detail and caps large high-rate captures', () => {
    expect(recordingBitrate(320, 200, 15)).toBe(4_000_000);
    expect(recordingBitrate(1920, 1080, 30)).toBe(27_993_600);
    expect(recordingBitrate(1920, 1080, 60)).toBe(55_987_200);
    expect(recordingBitrate(3840, 2160, 60)).toBe(64_000_000);
  });

  it('draws frames while waiting for the encoder to start before enabling stop', async () => {
    const f = fixture();
    f.startEncoder.mockImplementationOnce((): void => {});
    const recording = new RegionRecorder(setup, options, vi.fn());
    const active = vi.fn();
    const started = recording.start().then(active);
    await vi.advanceTimersByTimeAsync(500);
    expect(f.drawImage).toHaveBeenCalled();
    expect(active).not.toHaveBeenCalled();
    f.startEncoder.mock.calls[0][0]();
    await started;
    expect(active).toHaveBeenCalledOnce();
    await recording.stop();
  });

  it('can release the screen when closed before the encoder is ready', async () => {
    const f = fixture();
    f.startEncoder.mockImplementationOnce((): void => {});
    const recording = new RegionRecorder(setup, options, vi.fn());
    const started = recording.start();
    await vi.advanceTimersByTimeAsync(100);
    recording.dispose();
    await expect(started).rejects.toThrow('取消');
    expect(f.display.stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [501, 280],
    [500, 281],
    [501, 281],
    [500, 280],
  ])(
    'avoids implicit chroma resizing at %i × %i without changing the output size',
    async (width, height) => {
      const f = fixture();
      const region = { ...setup.region, width, height };
      const recording = new RegionRecorder({ ...setup, region }, options, vi.fn());
      await recording.start();
      expect(f.getContext).toHaveBeenCalledWith('2d', {
        alpha: false,
        willReadFrequently: width % 2 === 1 || height % 2 === 1,
      });
      expect(f.drawing.imageSmoothingEnabled).toBe(false);
      expect(f.drawImage).toHaveBeenCalledWith(
        f.video,
        200,
        95,
        width,
        height,
        0,
        0,
        width,
        height
      );
      await recording.stop();
    }
  );

  it.each(['unsupported', 'constructor'] as const)(
    'falls back to VP8 with audio for %s VP9',
    async (cause) => {
      const f = fixture();
      if (cause === 'unsupported') f.supports.mockReturnValue(false);
      else
        f.encoders.mockImplementationOnce(() => {
          throw new DOMException('VP9', 'NotSupportedError');
        });
      const recording = new RegionRecorder(setup, { ...options, systemAudio: true }, vi.fn());
      await recording.start();
      expect(f.encoders).toHaveBeenLastCalledWith({
        mimeType: 'video/webm;codecs=vp8,opus',
        videoBitsPerSecond: 4_000_000,
      });
      await recording.stop();
    }
  );

  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    'records exactly the requested sources (system %s, microphone %s)',
    async (systemAudio, microphone) => {
      const f = fixture();
      const recording = new RegionRecorder(setup, { ...options, systemAudio, microphone }, vi.fn());
      await recording.start();
      expect(f.getDisplayMedia).toHaveBeenCalledWith(
        expect.objectContaining({
          audio: systemAudio ? expect.objectContaining({ echoCancellation: false }) : false,
          video: {
            width: { ideal: 2560 },
            height: { ideal: 1440 },
            frameRate: { ideal: 30, max: 30 },
            resizeMode: 'none',
          },
        })
      );
      expect(f.display.contentHint).toBe('detail');
      expect(f.canvas.contentHint).toBe('text');
      expect(f.encoders).toHaveBeenCalledWith({
        mimeType: 'video/webm;codecs=vp9' + (systemAudio || microphone ? ',opus' : ''),
        videoBitsPerSecond: 4_000_000,
      });
      expect(f.getUserMedia).toHaveBeenCalledTimes(microphone ? 1 : 0);
      expect(f.drawImage).toHaveBeenCalledWith(f.video, 200, 95, 501, 281, 0, 0, 501, 281);
      if (systemAudio && microphone) {
        expect(f.source.mock.calls.map(([t]) => t)).toEqual([f.system, f.microphone]);
        expect(f.output.getAudioTracks()).toEqual([f.mixed]);
      } else {
        expect(f.output.getAudioTracks()).toEqual(
          systemAudio ? [f.system] : microphone ? [f.microphone] : []
        );
      }
      const blob = await recording.stop();
      expect(blob.size).toBeGreaterThan(0);
      expect(blob.type).toBe('video/webm');
      expect(f.display.stop).toHaveBeenCalledOnce();
      expect(f.canvas.stop).toHaveBeenCalledOnce();
      expect(f.system.stop).toHaveBeenCalledTimes(systemAudio ? 1 : 0);
      expect(f.microphone.stop).toHaveBeenCalledTimes(microphone ? 1 : 0);
      expect(f.close).toHaveBeenCalledTimes(systemAudio && microphone ? 1 : 0);
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it('freezes the clock, silences inputs and skips buffered frames on resume, then stops while paused', async () => {
    const f = fixture();
    const recording = new RegionRecorder(setup, { ...options, microphone: true }, vi.fn());
    await recording.start();
    vi.advanceTimersByTime(1500);
    expect(recording.stats.fps).toBe(30);
    recording.pause();
    expect(f.microphone.enabled).toBe(false);
    expect(f.display.enabled).toBe(false);
    f.drawImage.mockClear();
    vi.advanceTimersByTime(8000);
    expect(recording.stats).toEqual({ elapsed: 1500, fps: 0 });
    recording.resume();
    expect(f.microphone.enabled).toBe(true);
    vi.advanceTimersByTime(35);
    expect(f.drawImage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(965);
    expect(f.drawImage).toHaveBeenCalled();
    recording.pause();
    await recording.stop();
    expect(recording.stats.elapsed).toBe(2500);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases the screen if microphone access fails instead of silently recording without it', async () => {
    const f = fixture();
    f.getUserMedia.mockRejectedValue(new Error('denied'));
    const recording = new RegionRecorder(
      setup,
      { ...options, systemAudio: true, microphone: true },
      vi.fn()
    );
    await expect(recording.start()).rejects.toThrow('麦克风');
    expect(f.display.stop).toHaveBeenCalledOnce();
    expect(f.system.stop).toHaveBeenCalledOnce();
    expect(f.drawImage).not.toHaveBeenCalled();
  });

  it('stops a track that arrived after the toolbar closed', async () => {
    const f = fixture();
    const recording = new RegionRecorder(setup, options, vi.fn());
    const started = recording.start();
    recording.dispose();
    await expect(started).rejects.toThrow('已取消');
    expect(f.display.stop).toHaveBeenCalledOnce();
  });
});
