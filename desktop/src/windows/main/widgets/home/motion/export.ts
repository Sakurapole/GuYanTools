import type { Compositor } from './compositor';
import { makeSurface } from './media';
import { SPLASH_PROJECT_MAX_BYTES } from '../../../../../contracts/splash';

export async function renderFile(
  renderer: Compositor,
  format: string,
  signal: AbortSignal,
  progress: (value: number) => void
) {
  if (format === 'image') {
    const image = await new Promise<Blob>((resolve, reject) =>
      renderer.canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('无法生成图片。'))),
        'image/png'
      )
    );
    return { ext: 'png', blob: image };
  }
  const { BufferTarget, CanvasSource, Output, Mp4OutputFormat, WebMOutputFormat, canEncodeVideo } =
    await import('mediabunny');
  const { canvas } = renderer;
  const width = Math.max(2, canvas.width & ~1);
  const height = Math.max(2, canvas.height & ~1);
  const bitrate = Math.round(Math.max(1600000, width * height * 6.5));
  const frameRate = 30;
  const opts = { width, height, bitrate, frameRate };
  const codec = (await canEncodeVideo('avc', opts))
    ? 'avc'
    : (await canEncodeVideo('vp9', opts))
      ? 'vp9'
      : 'vp8';
  if (codec === 'vp8' && !(await canEncodeVideo('vp8', opts)))
    throw new Error('当前设备没有可用的视频编码器。');
  signal.throwIfAborted();
  const ext = codec === 'avc' ? 'mp4' : 'webm';
  const target = new BufferTarget();
  const output = new Output({
    format:
      ext === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
    target,
  });
  const pad =
    width !== canvas.width || height !== canvas.height
      ? makeSurface(width, height).getContext('2d')
      : null;
  const video = new CanvasSource(pad?.canvas ?? canvas, { codec, bitrate, keyFrameInterval: 1 });
  output.addVideoTrack(video, { frameRate });
  const count = Math.round(renderer.duration * frameRate);
  try {
    await output.start();
    for (let index = 0; index < count; index++) {
      signal.throwIfAborted();
      await renderer.seek(index / frameRate, signal, false);
      if (pad) pad.drawImage(canvas, 0, 0, width, height);
      await video.add(index / frameRate, 1 / frameRate);
      progress((index + 1) / count);
    }
    await output.finalize();
    signal.throwIfAborted();
    if (!target.buffer || target.buffer.byteLength > SPLASH_PROJECT_MAX_BYTES)
      throw new Error('视频文件过大。');
    const blob = new Blob([target.buffer], { type: 'video/' + ext });
    if (format !== 'html') return { ext, blob };
    // A self-contained, script-free player. Only the rendered silent interval leaves the studio.
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(blob);
    });
    const html =
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>启动动画</title><style>body{margin:0;background:#000}video{width:100%;height:100vh;display:block;object-fit:contain}</style><video autoplay playsinline muted controls src="' +
      data +
      '"></video></html>';
    return { ext: 'html', blob: new Blob([html], { type: 'text/html;charset=utf-8' }) };
  } catch (error) {
    if (output.state === 'started') await output.cancel();
    throw error;
  }
}
