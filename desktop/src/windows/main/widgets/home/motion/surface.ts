import type {
  MotionSettings,
  MotionSample,
  MotionStatus,
  MotionTimeline,
  RemoteNode,
  RemoteData,
} from '@guyantools/plugin-sdk';
import {
  SPLASH_PROJECT_MAX_BYTES,
  type MotionProjectRequest,
  type MotionProjectResult,
} from '../../../../../contracts/splash';
import { Compositor } from './compositor';
import { prepare, type Source, makeSurface } from './media';
import { decode, encode, model, validateSettings } from './project';
import css from './surface.css?raw';

const layout = `
<canvas aria-label="动画画布"></canvas>
<div class="hint" role="status" hidden></div>
<input class="upload" type="file" accept="image/*,video/*" hidden />
<video muted playsinline hidden></video>
<div class="tools" hidden>
  <input aria-label="视频起点" type="range" min="0" max="10" step="0.01" />
  <output></output><button class="auto">自动选帧</button><button class="primary">使用此帧</button>
  <button class="back">取消</button>
</div>
<button class="exit" hidden>退出全屏 Esc</button>
<div class="drop" hidden>松开以导入图片或视频</div>`;

type Request = (input: MotionProjectRequest) => Promise<MotionProjectResult>;
function mediaType(file: File): Source['type'] | undefined {
  if (file.type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv|ogv)$/i.test(file.name))
    return 'video';
  if (file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(file.name))
    return 'image';
}

export class MotionSurface {
  private readonly root: ShadowRoot;
  private readonly canvas: HTMLCanvasElement;
  private readonly clip: HTMLVideoElement;
  private readonly range: HTMLInputElement;
  private readonly observer: ResizeObserver;
  private readonly life = new AbortController();
  private operation?: AbortController;
  private player?: Compositor;
  private samples: MotionSample[];
  private timeline: MotionTimeline;
  private settings: MotionSettings;
  private playingPreview = false;
  private comparing = false;
  private resume = false;
  private visible = true;
  private interactive = false;
  private dirty = false;
  private message = '';
  private busy = '正在读取作品';
  private exporting = false;
  private notifySettings = false;
  private disposed = false;
  private downsample: CanvasRenderingContext2D[] = [];
  private readonly get = <T extends HTMLElement = HTMLElement>(selector: string) =>
    this.root.querySelector<T>(selector)!;

  constructor(
    private el: HTMLElement,
    node: RemoteNode,
    private request: Request,
    private notify: (status: MotionStatus) => boolean,
    private setDirty: (dirty: boolean) => void
  ) {
    ({ samples: this.samples, timeline: this.timeline, settings: this.settings } = model(node));
    this.root = el.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = css;
    this.root.innerHTML = layout;
    this.root.prepend(style);
    this.canvas = this.get<HTMLCanvasElement>('canvas');
    this.clip = this.get<HTMLVideoElement>('video');
    this.range = this.get<HTMLInputElement>('.tools input');
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(el);
    const signal = this.life.signal;
    const upload = this.get<HTMLInputElement>('.upload');
    upload.onchange = () => {
      const file = upload.files?.[0];
      upload.value = '';
      if (file) this.import(file);
    };
    this.clip.onloadedmetadata = () => this.moveFrame();
    this.range.oninput = () => this.moveFrame();
    this.get('.primary').onclick = () => this.pickFrame(this.range.valueAsNumber);
    this.get('.auto').onclick = () => this.pickFrame(undefined);
    this.get('.back').onclick = () => this.closePicker();
    this.get('.exit').onclick = () => this.exitFull();
    this.canvas.onclick = () => {
      this.el.focus();
      void this.invoke('toggle');
    };
    this.el.addEventListener(
      'dragover',
      (event) => {
        if (!event.dataTransfer?.types.includes('Files') || !this.interactive) return;
        event.preventDefault();
        this.get('.drop').hidden = false;
      },
      { signal }
    );
    this.el.addEventListener(
      'dragleave',
      () => {
        this.get('.drop').hidden = true;
      },
      { signal }
    );
    this.el.addEventListener(
      'drop',
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.get('.drop').hidden = true;
        const file = event.dataTransfer?.files[0];
        if (file) this.import(file);
      },
      { signal }
    );
    document.addEventListener(
      'paste',
      (event) => {
        if (!this.pageActive(event)) return;
        const file = event.clipboardData?.files[0];
        if (file) {
          event.preventDefault();
          this.import(file);
        }
      },
      { signal }
    );
    document.addEventListener('keydown', (event) => this.shortcut(event), {
      capture: true,
      signal,
    });
    document.addEventListener(
      'keyup',
      (event) => {
        if (event.code === 'KeyO' && this.comparing) this.compare(false);
      },
      { capture: true, signal }
    );
    document.addEventListener(
      'fullscreenchange',
      () => {
        const full = document.fullscreenElement === this.el || this.el.matches(':fullscreen');
        this.get('.exit').hidden = !full;
        if (!full && this.playingPreview) this.finish();
      },
      { signal }
    );
  }

  private pageActive(e: Event) {
    if (!this.visible || !this.interactive || this.disposed) return false;
    const root = this.el.getRootNode();
    return e.composedPath().includes(root) || document.activeElement === document.body;
  }
  private shortcut(e: KeyboardEvent) {
    if (!this.pageActive(e) || e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return;
    const field = e.composedPath()[0];
    if (e.code === 'Escape') {
      if (!this.clip.hidden) this.closePicker();
      else if (this.playingPreview) this.finish();
      else if (this.busy) this.cancel();
      return;
    }
    if (
      field instanceof HTMLElement &&
      (field.matches('input,textarea,select,[contenteditable]') ||
        (field.matches('button') && e.code === 'Space'))
    )
      return;
    if (e.repeat || this.busy || !this.player) return;
    const op: Record<string, string> = {
      Space: 'toggle',
      KeyF: 'fullscreen',
      KeyR: 'replay',
      KeyO: 'compare',
      ArrowLeft: 'seek',
      ArrowRight: 'seek',
    };
    const name = op[e.code];
    if (!name) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === 'KeyO') this.compare(true);
    else void this.invoke(name, this.player.time + (e.code === 'ArrowRight' ? 1 : -1) / 30);
  }

  private status() {
    if (this.disposed) return;
    const p = this.player;
    const hint = this.get('.hint');
    hint.textContent = this.busy || (!p ? this.message : '');
    hint.hidden = !hint.textContent;
    if (!this.interactive || !this.visible) return;
    const delivered = this.notify({
      time: p?.time ?? 0,
      start: p?.asset.offset ?? 0,
      sourceDuration: p?.asset.duration ?? 0,
      width: p?.asset.width ?? 0,
      height: p?.asset.height ?? 0,
      strokes: p?.strokes ?? 0,
      sample: p?.asset.source.sample ?? '',
      name: p?.asset.source.name ?? '',
      type: p?.asset.source.type ?? '',
      anchor: p?.anchor ?? '',
      playing: !!p?.playing,
      dirty: this.dirty,
      busy: this.busy,
      message: this.message,
      ...(this.notifySettings && !this.busy ? { settings: this.settings } : {}),
    });
    if (delivered && !this.busy) this.notifySettings = false;
  }
  private mark(value: boolean) {
    if (this.dirty !== value) {
      this.dirty = value;
      this.setDirty(value);
    }
  }
  private start(label: string) {
    this.operation?.abort();
    const operation = (this.operation = new AbortController());
    this.busy = label;
    this.message = '';
    this.status();
    return operation.signal;
  }
  private end(signal: AbortSignal, error?: unknown) {
    if (this.disposed || this.operation?.signal !== signal) return;
    this.busy = '';
    this.message = signal.aborted
      ? '已取消'
      : error instanceof Error
        ? error.message
        : this.message;
    this.operation = undefined;
    this.status();
  }
  private async sample(item: MotionSample): Promise<Source> {
    const data = await this.request({ action: 'sample', id: item.id, type: item.type });
    if (!(data instanceof Uint8Array)) throw new Error('素材读取失败。');
    return {
      sample: item.id,
      name: item.name,
      type: item.type,
      file: new Blob([data.slice()], { type: item.type === 'video' ? 'video/mp4' : 'image/png' }),
    };
  }
  async init() {
    const signal = this.start('正在读取作品');
    let fallback = false;
    try {
      let source: Source | undefined, start: number | undefined;
      try {
        const bytes = await this.request({ action: 'read' });
        signal.throwIfAborted();
        if (bytes instanceof Uint8Array) {
          const saved = decode(bytes, this.samples);
          this.settings = saved.settings;
          start = saved.start;
          source = saved.source ?? (await this.sample(saved.sample!));
        }
      } catch {
        fallback = true;
      }
      signal.throwIfAborted();
      await this.load(source ?? (await this.sample(this.samples[0])), start, signal, false);
      this.notifySettings = true;
      if (fallback) this.message = '上次的作品无法读取，已载入示例。';
      this.end(signal);
    } catch (error) {
      this.end(signal, error);
    }
  }
  private async load(
    source: Source,
    start: number | undefined,
    signal: AbortSignal,
    edited = true
  ) {
    signal.throwIfAborted();
    this.busy = '正在提取轮廓';
    this.status();
    const asset = await prepare(source, start, signal);
    if (signal.aborted) {
      asset.dispose();
      signal.throwIfAborted();
    }
    this.player?.destroy();
    this.comparing = false;
    const player = (this.player = new Compositor(
      asset,
      this.settings,
      this.timeline,
      () => this.present(),
      () => this.status(),
      () => this.finish()
    ));
    this.resize();
    this.mark(edited);
    this.inspect();
    if (!player.strokes) this.message = '画面没有明显轮廓，将直接淡入原画。';
  }
  private inspect() {
    const p = this.player;
    if (p) p.paint(p.duration * (p.strokes ? this.timeline.hold : this.timeline.inspect));
    this.status();
  }
  private finish() {
    const p = this.player;
    if (!p) return;
    p.pause();
    if (this.playingPreview) {
      this.playingPreview = false;
      this.exitFull();
    }
    this.inspect();
  }
  private async changeSource(next: Source | MotionSample, start?: number) {
    if (this.disposed || !this.visible) return;
    this.player?.pause();
    const signal = this.start('正在载入素材');
    try {
      const source = 'file' in next ? next : await this.sample(next);
      await this.load(source, start, signal);
      this.end(signal);
    } catch (error) {
      this.end(signal, error);
    }
  }
  private import(file: File) {
    if (!this.interactive || this.busy || !this.clip.hidden) return;
    const type = mediaType(file);
    if (!type || file.size > SPLASH_PROJECT_MAX_BYTES - 16384) {
      this.message = !type
        ? '请选择图片或视频。壁纸场景需要先转换为视频。'
        : '文件超过 128 MiB，请先裁短视频。';
      this.status();
      return;
    }
    void this.changeSource({ sample: '', name: file.name.slice(0, 200), file, type });
  }
  private resize() {
    const player = this.player;
    if (!player || this.disposed) return;
    const { w, h } = player.asset;
    const scale = Math.min(
      1,
      (this.el.clientWidth * devicePixelRatio) / w,
      (this.el.clientHeight * devicePixelRatio) / h
    );
    if (!scale) return;
    const width = Math.max(1, Math.round(w * scale)),
      height = Math.max(1, Math.round(h * scale));
    this.downsample = [];
    let sw = w,
      sh = h;
    while (sw > 2 * width && sh > 2 * height) {
      sw = Math.round(sw / 2);
      sh = Math.round(sh / 2);
      this.downsample.push(makeSurface(sw, sh).getContext('2d', { alpha: false })!);
    }
    this.canvas.width = width;
    this.canvas.height = height;
    this.downsample.push(this.canvas.getContext('2d', { alpha: false })!);
    this.present();
  }
  private present() {
    if (!this.player || this.disposed) return;
    let image = this.player.canvas;
    for (const ctx of this.downsample) {
      ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
      image = ctx.canvas;
    }
  }
  private compare(on: boolean) {
    const p = this.player;
    if (!p || this.comparing === on) return;
    this.comparing = on;
    if (on) {
      this.resume = p.playing;
      p.pause();
      p.paint(p.time, true);
    } else if (this.resume) p.play();
    else p.paint(p.time);
    this.status();
  }
  private moveFrame() {
    this.get('output').textContent = this.range.valueAsNumber.toFixed(2) + ' s';
    if (this.clip.readyState > 0) this.clip.currentTime = this.range.valueAsNumber;
  }
  private openPicker() {
    const p = this.player;
    if (!p?.video) return;
    p.pause();
    this.range.max = String(Math.max(0, p.asset.duration - 0.04));
    this.range.value = String(p.asset.offset);
    this.clip.src = p.video.src;
    this.clip.hidden = this.get('.tools').hidden = false;
    this.moveFrame();
    this.busy = '选择视频的起始画面';
    this.status();
  }
  private closePicker() {
    this.clip.hidden = this.get('.tools').hidden = true;
    this.clip.pause();
    this.clip.removeAttribute('src');
    this.clip.load();
    this.busy = '';
    this.status();
  }
  private pickFrame(start?: number) {
    this.closePicker();
    if (this.player) void this.changeSource(this.player.asset.source, start);
  }
  private exitFull() {
    if (this.el.matches(':fullscreen')) void document.exitFullscreen().catch(() => {});
  }

  configure(node: RemoteNode) {
    if (this.disposed || this.busy) return;
    const settings = validateSettings(node.props!.settings as unknown as MotionSettings);
    if (JSON.stringify(settings) === JSON.stringify(this.settings)) return;
    if (this.comparing) this.compare(false);
    const p = this.player;
    const stroke =
      settings.detail !== this.settings.detail || settings.thickness !== this.settings.thickness;
    this.settings = settings;
    if (!p) return;
    this.mark(true);
    this.message = '';
    p.configure(settings);
    if (stroke || p.time === p.duration) this.inspect();
    else if (p.video && p.time >= p.colorAt) void p.seek(p.time).catch(() => {});
    this.status();
  }
  private async save() {
    const p = this.player;
    if (!p) return;
    const signal = this.start('正在保存作品');
    try {
      const bytes = await encode(p.asset.source, p.asset.offset, this.settings);
      signal.throwIfAborted();
      if ((await this.request({ action: 'save', bytes })) !== true)
        throw new Error('作品保存失败。');
      if (!signal.aborted) {
        this.mark(false);
        this.message = '已保存，下次播放此动画时生效。';
      }
      this.end(signal);
    } catch (e) {
      this.end(signal, e);
    }
  }
  private async export(format: string) {
    const p = this.player;
    if (!p) return;
    const previous = p.time;
    this.exporting = true;
    const signal = this.start('正在准备导出');
    let failure: unknown;
    try {
      const { renderFile } = await import('./export');
      signal.throwIfAborted();
      let mark = 0;
      const file = await renderFile(p, format, signal, (progress) => {
        if (performance.now() - mark > 180) {
          this.busy = '正在生成视频 · ' + Math.round(100 * progress) + '%';
          mark = performance.now();
          this.status();
        }
      });
      signal.throwIfAborted();
      if (file.blob.size > SPLASH_PROJECT_MAX_BYTES) throw new Error('导出文件超过 128 MiB。');
      const bytes = new Uint8Array(await file.blob.arrayBuffer());
      signal.throwIfAborted();
      const name =
        '动画-' +
        p.asset.source.name.replace(/\.[^.]*$/, '').replace(/[<>:"/\\|?*]/g, '_') +
        '.' +
        file.ext;
      this.busy = '选择保存位置';
      this.status();
      const ok = await this.request({ action: 'export', name, bytes });
      this.message = ok ? '已导出 ' + name : '已取消导出';
    } catch (e) {
      failure = e;
    } finally {
      this.exporting = false;
      if (!this.disposed && this.player === p) await p.seek(previous).catch(() => {});
      this.end(signal, failure);
    }
  }
  private cancel() {
    if (!this.clip.hidden) this.closePicker();
    else if (this.busy !== '正在保存作品' && this.busy !== '选择保存位置') this.operation?.abort();
  }
  async invoke(name: string, args?: RemoteData) {
    if (this.disposed || !this.visible || !this.interactive) return;
    if (name === 'cancel') {
      this.cancel();
      return;
    }
    if (this.busy) return;
    this.message = '';
    const p = this.player;
    if (name === 'select') {
      const sample = this.samples.find((x) => x.id === args);
      if (sample) await this.changeSource(sample);
      return;
    }
    if (name === 'importFile') {
      if (navigator.userActivation.isActive) this.get<HTMLInputElement>('.upload').click();
      return;
    }
    if (!p) return;
    try {
      if (name === 'compare') {
        this.compare(!this.comparing);
        return;
      }
      if (this.comparing) this.compare(false);
      if (name === 'toggle') {
        if (p.playing) p.pause();
        else p.play(Math.abs(p.time - this.timeline.hold * p.duration) < 0.001 ? 0 : p.time);
      } else if (name === 'replay') p.play(0);
      else if (name === 'seek' && typeof args === 'number') await p.seek(args);
      else if (name === 'selectFrame') this.openPicker();
      else if (name === 'fullscreen' || name === 'preview') {
        if (navigator.userActivation.isActive && !this.el.matches(':fullscreen'))
          await this.el.requestFullscreen().catch(() => {});
        if (name === 'preview') {
          this.playingPreview = true;
          p.play(0);
        }
      } else if (name === 'save') {
        p.pause();
        await this.save();
      } else if (name === 'exportFile' && ['image', 'video', 'html'].includes(String(args))) {
        p.pause();
        await this.export(String(args));
      }
      this.status();
    } catch (error) {
      this.message = error instanceof Error ? error.message : '操作失败';
      this.status();
    }
  }
  state(visible: boolean, interactive: boolean) {
    const resumed = !this.interactive && interactive;
    this.visible = visible;
    this.interactive = interactive;
    if (!visible) {
      this.player?.pause();
      if (this.exporting) this.operation?.abort();
      this.exitFull();
      if (this.playingPreview) this.finish();
    }
    if (resumed) this.status();
  }
  destroy() {
    this.disposed = true;
    this.life.abort();
    this.operation?.abort();
    this.observer.disconnect();
    this.closePicker();
    this.exitFull();
    this.player?.destroy();
    this.player = undefined;
    this.downsample = [];
    this.root.replaceChildren();
  }
}
