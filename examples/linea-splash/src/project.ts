import type { MediaOptions, Settings } from 'linea';
import type {} from '../../../desktop/src/contracts/splash';

export interface Composition {
  settings: Settings;
  start?: number;
  type: NonNullable<MediaOptions['type']>;
  sample?: 'rain' | 'espejo';
  name: string;
  media?: Blob;
}

export function initial(): Composition {
  return {
    type: 'video',
    sample: 'rain',
    name: '雨下夏',
    settings: { title: 'GuYanTools', subtitle: '', position: 'auto' },
  };
}

export function decodeProject(bytes: Uint8Array): Composition {
  const split = bytes.subarray(0, 16384).indexOf(10);
  if (split < 1) throw new Error('无法读取动画工程。');
  const { version, name, type, sample, settings, start, mime } = JSON.parse(
    new TextDecoder().decode(bytes.subarray(0, split))
  );
  if (
    version !== 1 ||
    typeof name !== 'string' ||
    !['image', 'video'].includes(type) ||
    !settings ||
    typeof settings !== 'object' ||
    (start !== undefined && (!Number.isFinite(start) || start < 0)) ||
    (sample !== undefined && sample !== 'rain' && sample !== 'espejo') ||
    (!sample && bytes.length <= split + 1)
  )
    throw new Error('动画工程格式无效。');
  const media = sample ? undefined : new Blob([bytes.slice(split + 1)], { type: mime || '' });
  return { name, settings, start, type, sample, media };
}

export async function readProject(): Promise<Composition> {
  if (!window.splashProjectApi && location.protocol === 'file:') {
    const offline = document.querySelector<HTMLTemplateElement>('#offline');
    const payload = offline?.content.textContent;
    if (payload) {
      const bytes = Uint8Array.from(atob(payload), (item) => item.charCodeAt(0));
      const type = offline.dataset.type === 'image' ? 'image' : 'video';
      offline.remove();
      return {
        ...initial(),
        type,
        media: new Blob([bytes], { type: type === 'image' ? 'image/webp' : 'video/mp4' }),
      };
    }
  }
  const data = await window.splashProjectApi?.read();
  return data ? decodeProject(data) : initial();
}

// GuYanTools reads package-local data through the read-only startup bridge.
export async function sampleMedia(id: 'rain' | 'espejo', type: Composition['type']) {
  const api = window.splashProjectApi;
  const video = type === 'video';
  if (!api) return '../dist/assets/' + id + (video ? '.mp4' : '.png');
  const bytes = await api.sample(id, type);
  return new Blob([bytes.slice()], { type: video ? 'video/mp4' : 'image/png' });
}
