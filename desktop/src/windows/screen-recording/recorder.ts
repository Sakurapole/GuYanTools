import type { ScreenRecordingSetup } from '@/contracts/screen_recording';

export const frameRates = [15, 24, 30, 60] as const;

export interface RecordingOptions {
  fps: (typeof frameRates)[number];
  systemAudio: boolean;
  microphone: boolean;
}

export function formatTime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

// Dense text and thin strokes need more bits per frame than camera footage.
// Budget in physical pixels, with a ceiling for high-refresh UHD captures.
export function recordingBitrate(width: number, height: number, fps: number) {
  return Math.max(4_000_000, Math.min(64_000_000, Math.round(width * height * fps * 0.45)));
}

function createEncoder(stream: MediaStream, videoBitsPerSecond: number) {
  const audio = stream.getAudioTracks().length > 0 ? ',opus' : '';
  const vp9 = 'video/webm;codecs=vp9' + audio;
  if (MediaRecorder.isTypeSupported(vp9)) {
    try {
      return new MediaRecorder(stream, { mimeType: vp9, videoBitsPerSecond });
    } catch (error) {
      // Some devices advertise VP9 support but cannot encode this particular stream.
      if (!(error instanceof DOMException && error.name === 'NotSupportedError')) throw error;
    }
  }
  return new MediaRecorder(stream, {
    mimeType: 'video/webm;codecs=vp8' + audio,
    videoBitsPerSecond,
  });
}

// Windows may round the logical bounds of a scaled monitor out by a pixel at
// either edge. Avoid resampling the entire crop to compensate for that rounding.
export function videoCrop(setup: ScreenRecordingSetup, width: number, height: number) {
  const { region, displayWidth, displayHeight } = setup;
  if (
    Math.abs(width - displayWidth) <= 2 &&
    Math.abs(height - displayHeight) <= 2 &&
    region.width <= width &&
    region.height <= height
  ) {
    return {
      ...region,
      x: Math.min(region.x, width - region.width),
      y: Math.min(region.y, height - region.height),
    };
  }
  // Preserve crop alignment if a capture device only supplies a scaled stream.
  const sx = width / displayWidth;
  const sy = height / displayHeight;
  if (!width || !height || Math.abs(sx - sy) > 2 / Math.min(displayWidth, displayHeight))
    throw new Error('屏幕分辨率已改变，请重新框选');
  return {
    x: region.x * sx,
    y: region.y * sy,
    width: region.width * sx,
    height: region.height * sy,
  };
}

export class RegionRecorder {
  private readonly video = document.createElement('video');
  private readonly tracks = new Set<MediaStreamTrack>();
  private readonly pausedTracks = new Set<MediaStreamTrack>();
  private context?: AudioContext;
  private recorder?: MediaRecorder;
  private result?: Promise<Blob>;
  private disposed = false;
  private timer?: number;
  private pendingFrame?: number;
  private draw?: () => void;
  private startedAt?: number;
  private elapsed = 0;
  private sampleStart = 0;
  private frames = 0;
  private measuredFps = 0;

  constructor(
    private readonly setup: ScreenRecordingSetup,
    private readonly options: RecordingOptions,
    private readonly interrupted: (reason: string) => void
  ) {}

  private keep(stream: MediaStream) {
    for (const track of stream.getTracks()) {
      if (this.disposed) track.stop();
      else {
        this.tracks.add(track);
        track.onended = () =>
          this.interrupted(track.kind === 'video' ? '屏幕共享已停止' : '音频设备已断开');
      }
    }
    if (this.disposed) throw new Error('已取消录制');
    return stream;
  }

  async start() {
    const { displayWidth, displayHeight, region } = this.setup;
    const { fps, systemAudio, microphone } = this.options;
    try {
      // Ask Chromium for the monitor's unscaled surface. Resampling a reduced
      // desktop back to the original crop size cannot recover fine text.
      const video = {
        width: { ideal: displayWidth },
        height: { ideal: displayHeight },
        frameRate: { ideal: fps, max: fps },
        resizeMode: 'none',
      };
      // Make the display request directly in the start button's user gesture.
      const screen = this.keep(
        await navigator.mediaDevices.getDisplayMedia({
          video,
          // Loopback already contains the playback signal. Speech processing can
          // cancel it or boost quiet passages before it reaches the mixer.
          audio: systemAudio && {
            echoCancellation: false,
            autoGainControl: false,
            noiseSuppression: false,
            channelCount: { ideal: 2 },
          },
        })
      );
      const source = screen.getVideoTracks()[0];
      if (!source) throw new Error('未获取到屏幕画面，请重新录制');
      source.contentHint = 'detail';
      const audio: MediaStreamTrack[] = [];
      if (systemAudio) {
        const track = screen.getAudioTracks()[0];
        if (!track) throw new Error('系统声音不可用，请检查播放设备或取消勾选');
        audio.push(track);
      }
      if (microphone) {
        const stream = await navigator.mediaDevices
          .getUserMedia({ audio: true, video: false })
          .catch(() => {
            throw new Error('麦克风不可用，请检查设备和麦克风权限');
          });
        const track = this.keep(stream).getAudioTracks()[0];
        if (!track) throw new Error('未找到可用的麦克风');
        audio.push(track);
      }

      this.video.muted = true;
      this.video.srcObject = screen;
      await this.video.play();
      if (this.disposed) throw new Error('已取消录制');
      const { videoWidth, videoHeight } = this.video;
      const crop = videoCrop(this.setup, videoWidth, videoHeight);
      const canvas = document.createElement('canvas');
      canvas.width = region.width;
      canvas.height = region.height;
      // Chromium's accelerated 4:2:0 readback can rescale odd dimensions on
      // the way to the encoder. Use CPU readback for those crops so no row
      // or column needs to be dropped, padded or stretched.
      const oddSize = canvas.width % 2 !== 0 || canvas.height % 2 !== 0;
      const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: oddSize });
      if (!ctx) throw new Error('无法创建录屏画布，请缩小选区');
      ctx.imageSmoothingEnabled = false;
      const output = this.keep(canvas.captureStream(0));
      const videoTrack = output.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
      videoTrack.contentHint = 'text';
      this.draw = () => {
        if (this.video.videoWidth !== videoWidth || this.video.videoHeight !== videoHeight) {
          this.interrupted('屏幕分辨率已改变');
          return;
        }
        ctx.drawImage(
          this.video,
          crop.x,
          crop.y,
          crop.width,
          crop.height,
          0,
          0,
          canvas.width,
          canvas.height
        );
        videoTrack.requestFrame();
      };

      if (audio.length === 1) output.addTrack(audio[0]);
      if (audio.length === 2) {
        // MediaRecorder encodes one audio track. Mix into a private destination,
        // never into the speaker output (which is itself being captured).
        const context = new AudioContext();
        this.context = context;
        const destination = context.createMediaStreamDestination();
        for (const track of audio) {
          const gain = context.createGain();
          gain.gain.value = 0.5;
          context
            .createMediaStreamSource(new MediaStream([track]))
            .connect(gain)
            .connect(destination);
        }
        output.addTrack(this.keep(destination.stream).getAudioTracks()[0]);
        await context.resume();
        if (this.disposed) throw new Error('已取消录制');
      }

      const recorder = createEncoder(output, recordingBitrate(canvas.width, canvas.height, fps));
      this.recorder = recorder;
      const ready = Promise.withResolvers<void>();
      let starting = true;
      recorder.onstart = () => {
        starting = false;
        ready.resolve();
      };
      this.result = new Promise<Blob>((resolve) => {
        const chunks: Blob[] = [];
        recorder.ondataavailable = ({ data }) => {
          if (data.size) chunks.push(data);
        };
        recorder.onerror = () => {
          if (starting) ready.reject(new Error('无法启动视频编码器，请重新录制'));
          else if (!this.disposed) this.interrupted('编码中断，已保留录制的部分');
        };
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: 'video/webm' }));
          if (starting) ready.reject(new Error('录制已取消'));
          else if (!this.disposed) this.interrupted('录制已中断');
        };
      });
      // Chromium writes a seekable WebM with duration and cues when no timeslice
      // is requested. A streaming WebM initially reports an infinite duration.
      recorder.start();
      this.run();
      // High-resolution encoders can start asynchronously. Stopping before
      // the start event may produce a WebM containing just its header.
      await ready.promise;
      if (this.disposed) throw new Error('已取消录制');
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  // Schedule against a monotonic deadline so slow frames do not accumulate drift.
  // A still desktop must continue to produce frames for a silent recording.
  private run(waitForFreshFrame = false) {
    const interval = 1000 / this.options.fps;
    const start = performance.now();
    this.startedAt = start;
    this.sampleStart = start;
    let next = start;
    this.frames = 0;
    const tick = () => {
      if (this.startedAt === undefined) return;
      this.draw();
      if (this.startedAt === undefined) return;
      this.frames++;
      const now = performance.now();
      if (now - this.sampleStart >= 1000) {
        this.measuredFps = Math.min(
          this.options.fps,
          Math.round((this.frames * 1000) / (now - this.sampleStart))
        );
        this.frames = 0;
        this.sampleStart = now;
      }
      next = Math.max(next + interval, now);
      this.timer = window.setTimeout(tick, next - now);
    };
    if (!waitForFreshFrame) {
      tick();
      return;
    }
    // The last frame buffered by the video element may be from the pause.
    // Do not paint it into the first frame of the resumed recording.
    const freshFrame: VideoFrameRequestCallback = (now, metadata) => {
      if (now - start < 2 * interval || (metadata.captureTime ?? now) < start) {
        this.pendingFrame = this.video.requestVideoFrameCallback(freshFrame);
        return;
      }
      this.pendingFrame = undefined;
      next = performance.now();
      tick();
    };
    this.pendingFrame = this.video.requestVideoFrameCallback(freshFrame);
  }

  get stats() {
    return {
      elapsed:
        this.elapsed + (this.startedAt === undefined ? 0 : performance.now() - this.startedAt),
      fps: this.startedAt === undefined ? 0 : this.measuredFps,
    };
  }

  private freeze() {
    this.elapsed = this.stats.elapsed;
    this.startedAt = undefined;
    window.clearTimeout(this.timer);
    if (this.pendingFrame !== undefined) {
      this.video.cancelVideoFrameCallback(this.pendingFrame);
      this.pendingFrame = undefined;
    }
  }

  pause() {
    this.recorder.pause();
    this.freeze();
    for (const track of this.tracks) {
      if (track.enabled) {
        this.pausedTracks.add(track);
        track.enabled = false;
      }
    }
  }

  resume() {
    for (const track of this.pausedTracks) track.enabled = true;
    this.pausedTracks.clear();
    this.recorder.resume();
    this.run(true);
  }

  async stop() {
    this.dispose();
    const blob = await this.result;
    if (!blob?.size) throw new Error('没有可回放的画面，请重新录制');
    return blob;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.freeze();
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    for (const track of this.tracks) {
      track.onended = null;
      track.stop();
    }
    this.tracks.clear();
    this.pausedTracks.clear();
    this.video.srcObject = null;
    this.draw = undefined;
    void this.context?.close();
  }
}
