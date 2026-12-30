import { clamp, type Contours } from './ink';

export function makeSurface(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function waitFor(el: HTMLVideoElement | HTMLImageElement, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => fail(new Error('读取超时，请检查文件或视频编码。')), 15000);
    function cleanup() {
      clearTimeout(timeout);
      el.removeEventListener(event, pass);
      el.removeEventListener('error', error);
      signal?.removeEventListener('abort', abort);
    }
    function pass() {
      cleanup();
      resolve();
    }
    function fail(e: unknown) {
      cleanup();
      reject(e);
    }
    function abort() {
      fail(signal.reason);
    }
    function error() {
      fail(
        new Error(
          el instanceof HTMLVideoElement
            ? '视频无法解码，请尝试 H.264 MP4 或 WebM。'
            : '图片无法读取，请尝试 PNG、JPEG 或 WebP。'
        )
      );
    }
    el.addEventListener(event, pass);
    el.addEventListener('error', error);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}

export function seekFrame(video: HTMLVideoElement, t: number, signal: AbortSignal) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - t) < 0.0001)
    return Promise.resolve();
  const task = waitFor(video, 'seeked', signal);
  video.currentTime = t;
  return task;
}

function sample(media: HTMLVideoElement | HTMLImageElement) {
  const ctx = makeSurface(96, 54).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(media, 0, 0, 96, 54);
  let data;
  try {
    data = ctx.getImageData(0, 0, 96, 54).data;
  } catch {
    throw new Error('无法读取素材像素，请选择本地文件或允许跨域读取的资源。');
  }
  let sum = 0,
    count = 0,
    sumSq = 0,
    transparent = 0;
  for (let k = 0; k < data.length; k += 4) {
    if (data[k + 3] < 30) {
      transparent++;
      continue;
    }
    const value = data[k] * 0.3 + data[k + 1] * 0.59 + data[k + 2] * 0.11;
    sum += value;
    sumSq += value * value;
    count++;
  }
  const mean = sum / Math.max(1, count);
  return {
    // Black transparent logos need a light matte in order to be visible.
    matte: transparent > 8 && mean < 102 ? '#fff' : '#000',
    variance: sumSq / Math.max(1, count) - mean * mean,
  };
}

async function pickStart(video: HTMLVideoElement, time: number | undefined, signal: AbortSignal) {
  const duration = video.duration;
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('请输入有固定时长的视频文件。');
  if (Number.isFinite(time)) {
    await seekFrame(video, clamp(time!, 0, Math.max(0, duration - 0.04)), signal);
    return video.currentTime;
  }
  // A video can begin with black frames. Look a little further before
  // concluding that the input has no meaningful contours.
  let best = 0,
    bestVariance = sample(video).variance;
  if (bestVariance >= 55) return 0;
  for (const t of [0.15, 0.4, 0.85, 1.5, 2.5, duration * 0.25, duration * 0.5]) {
    if (t >= duration - 0.04) continue;
    await seekFrame(video, t, signal);
    const v = sample(video).variance;
    if (v > bestVariance) {
      bestVariance = v;
      best = t;
    }
    if (v >= 90) break;
  }
  await seekFrame(video, best, signal);
  return best;
}

// One platform analysis task at a time per main renderer. Terminate on cancellation/idle.
let tail: Promise<void> = Promise.resolve();
function analyze(data: ImageData, signal: AbortSignal) {
  const task = tail.then(
    () =>
      new Promise<Contours>((resolve, reject) => {
        signal.throwIfAborted();
        const worker = new Worker(new URL('./contours.worker.ts', import.meta.url), {
          type: 'module',
        });
        const done = () => {
          signal.removeEventListener('abort', abort);
          worker.terminate();
        };
        function abort() {
          done();
          reject(signal.reason);
        }
        worker.onmessage = (event: MessageEvent<Contours>) => {
          done();
          resolve(event.data);
        };
        worker.onmessageerror = worker.onerror = () => {
          done();
          reject(new Error('无法分析画面轮廓。'));
        };
        signal.addEventListener('abort', abort, { once: true });
        try {
          worker.postMessage({ rgba: data.data, width: data.width, height: data.height }, [
            data.data.buffer,
          ]);
        } catch (error) {
          done();
          reject(error);
        }
      })
  );
  tail = task.then(
    () => {},
    () => {}
  );
  return task;
}

export type MediaKind = 'image' | 'video';
export interface Source {
  type: MediaKind;
  sample: string;
  name: string;
  file: Blob;
}

export type Prepared = Awaited<ReturnType<typeof prepare>>;
export async function prepare(source: Source, start: number | undefined, signal: AbortSignal) {
  signal.throwIfAborted();
  const video = source.type === 'video';
  const media = video ? document.createElement('video') : document.createElement('img');
  const url = URL.createObjectURL(source.file);
  if (media instanceof HTMLVideoElement) {
    media.defaultMuted = true;
    media.muted = true;
    media.loop = true;
    media.preload = 'auto';
    media.playsInline = true;
    media.disablePictureInPicture = true;
  }
  const dispose = () => {
    if (media instanceof HTMLVideoElement) media.pause();
    media.removeAttribute('src');
    if (media instanceof HTMLVideoElement) media.load();
    URL.revokeObjectURL(url);
  };
  try {
    const ready = waitFor(media, video ? 'loadeddata' : 'load', signal);
    media.src = url;
    await ready;
    const width = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth;
    const height = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight;
    if (!width || !height || width * height > 67108864) throw new Error('请使用较小且有效的画面。');
    const offset = media instanceof HTMLVideoElement ? await pickStart(media, start, signal) : 0;
    const factor = Math.min(
      1920 / Math.max(width, height),
      Math.sqrt(2100000 / (width * height)),
      Math.max(1, 1000 / Math.max(width, height))
    );
    const w = Math.max(1, Math.round(width * factor)),
      h = Math.max(1, Math.round(height * factor));
    const frame = makeSurface(w, h);
    const ctx = frame.getContext('2d', { alpha: false, willReadFrequently: true })!;
    ctx.fillStyle = video ? '#000' : sample(media).matte;
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(media, 0, 0, w, h);
    const contours =
      Math.min(w, h) < 7
        ? { w, h, packed: new Float32Array() }
        : await analyze(ctx.getImageData(0, 0, w, h), signal);
    signal.throwIfAborted();
    return {
      source,
      media,
      offset,
      w,
      h,
      width,
      height,
      frame,
      contours,
      duration: media instanceof HTMLVideoElement ? media.duration : 0,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
