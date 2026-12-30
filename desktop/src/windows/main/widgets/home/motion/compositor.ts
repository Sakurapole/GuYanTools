import type { MotionSettings, MotionTimeline } from '@guyantools/plugin-sdk';
import { arrange, clamp, drawInk, titleLayer, titleLayout } from './ink';
import { makeSurface, seekFrame, type Prepared } from './media';

// A normalized strip of opacity, path reveal and transform samples supplied by the Worker.
// Interpolation happens on the display clock; the wire carries no frame buffers.
export function sampleTracks(timeline: MotionTimeline, fraction: number) {
  const values = timeline.tracks;
  const count = values.length / 7;
  if (!Number.isInteger(count) || count < 2 || count > 144) throw new Error('无效的动画轨道。');
  const pos = clamp(fraction) * (count - 1);
  const a = Math.min(count - 2, Math.floor(pos));
  const at = (i: number, lo = 0, hi = 1) =>
    clamp(values[a * 7 + i] + (values[(a + 1) * 7 + i] - values[a * 7 + i]) * (pos - a), lo, hi);
  return {
    draw: at(0),
    ink: at(1),
    color: at(2),
    title: at(3),
    fade: at(4),
    zoom: at(5, 1, 2),
    flat: at(6),
  };
}

export class Compositor {
  readonly canvas: HTMLCanvasElement;
  readonly video?: HTMLVideoElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly lineLayer: CanvasRenderingContext2D;
  private cached = false;
  private paths: ReturnType<typeof arrange>;
  private layout: ReturnType<typeof titleLayout>;
  private ticking = 0;
  private seeking?: AbortController;
  time = 0;
  playing = false;
  constructor(
    readonly asset: Prepared,
    public settings: MotionSettings,
    readonly timeline: MotionTimeline,
    private present: () => void,
    private changed: () => void,
    private onEnd: () => void
  ) {
    this.canvas = makeSurface(asset.w, asset.h);
    this.ctx = this.canvas.getContext('2d', { alpha: false })!;
    this.lineLayer = makeSurface(asset.w, asset.h).getContext('2d', { alpha: false })!;
    this.paths = arrange(asset.contours, settings.detail);
    this.layout = titleLayout(this.ctx, settings, asset);
    this.video = asset.media instanceof HTMLVideoElement ? asset.media : undefined;
  }
  get anchor() {
    return this.layout.anchor;
  }
  get strokes() {
    return this.paths.length;
  }
  get duration() {
    return this.settings.duration;
  }
  get colorAt() {
    return this.duration * (this.strokes ? this.timeline.colorAt : 0);
  }
  configure(settings: MotionSettings) {
    const old = this.settings;
    const fraction = this.time / old.duration;
    this.settings = settings;
    if (old.detail !== settings.detail) this.paths = arrange(this.asset.contours, settings.detail);
    if (old.detail !== settings.detail || old.thickness !== settings.thickness) this.cached = false;
    if (
      old.title !== settings.title ||
      old.subtitle !== settings.subtitle ||
      old.position !== settings.position ||
      old.showTitle !== settings.showTitle
    )
      this.layout = titleLayout(this.ctx, settings, this.asset);
    this.pause();
    this.paint(this.duration * fraction);
  }
  private mediaTime(t: number) {
    return this.asset.duration
      ? (this.asset.offset + Math.max(0, t - this.colorAt)) % this.asset.duration
      : 0;
  }
  async seek(seconds: number, signal?: AbortSignal, notify = true) {
    this.pause();
    const job = (this.seeking = new AbortController());
    const t = clamp(seconds, 0, this.duration);
    try {
      if (this.video)
        await seekFrame(
          this.video,
          this.mediaTime(t),
          signal ? AbortSignal.any([signal, job.signal]) : job.signal
        );
      if (!job.signal.aborted) {
        this.paint(t);
        if (notify) this.changed();
      }
    } catch (e) {
      if (!job.signal.aborted) throw e;
    }
  }
  paint(seconds: number, original = false) {
    const { ctx, asset } = this;
    const { w, h } = asset;
    this.time = clamp(seconds, 0, this.duration);
    if (original) {
      ctx.drawImage(asset.frame, 0, 0);
      this.present();
      return;
    }
    const view = sampleTracks(this.timeline, this.time / this.duration);
    if (!this.strokes) {
      view.ink = 0;
      view.color = view.flat;
    }
    const z = this.settings.zoom ? view.zoom : 1;
    const x = ((1 - z) * w) / 2,
      y = ((1 - z) * h) / 2;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    if (view.ink > 0 && view.draw > 0) {
      if (!this.cached || view.draw < 1) {
        const mask = this.lineLayer;
        mask.fillStyle = '#000';
        mask.fillRect(0, 0, w, h);
        drawInk(mask, this.paths, view.draw, this.settings.thickness);
        this.cached = view.draw === 1;
      }
      ctx.globalAlpha = view.ink;
      ctx.drawImage(this.lineLayer.canvas, x, y, w * z, h * z);
    }
    if (view.color > 0) {
      ctx.globalAlpha = view.color;
      const source =
        this.video && this.video.readyState >= 2 && !this.video.seeking ? this.video : asset.frame;
      ctx.drawImage(source, x, y, w * z, h * z);
    }
    ctx.globalAlpha = 1;
    titleLayer(ctx, this.settings, view, w, h, this.layout);
    if (view.fade < 1) {
      ctx.fillStyle = 'rgba(0,0,0,' + (1 - view.fade) + ')';
      ctx.fillRect(0, 0, w, h);
    }
    this.present();
  }
  play(from = this.time) {
    this.pause();
    const t = from >= this.duration ? 0 : from;
    const origin = performance.now() - t * 1000;
    let videoStarted = false,
      last = 0;
    this.playing = true;
    if (this.video) this.video.currentTime = this.mediaTime(t);
    const tick = (now: number) => {
      if (!this.playing) return;
      const current = (now - origin) / 1000;
      if (!videoStarted && this.video && current >= this.colorAt) {
        videoStarted = true;
        void this.video.play().catch(() => {});
      }
      this.paint(current);
      if (current >= this.duration) {
        this.pause();
        this.onEnd();
      } else {
        if (now - last >= 120) {
          this.changed();
          last = now;
        }
        this.ticking = requestAnimationFrame(tick);
      }
    };
    tick(performance.now());
  }
  pause() {
    this.playing = false;
    cancelAnimationFrame(this.ticking);
    this.video?.pause();
    this.seeking?.abort();
  }
  destroy() {
    this.pause();
    this.asset.dispose();
    this.canvas.width = this.lineLayer.canvas.width = this.asset.frame.width = 1;
  }
}
