import type {
  MotionSettings,
  MotionSample,
  MotionTimeline,
  RemoteNode,
} from '@guyantools/plugin-sdk';
import { SPLASH_PROJECT_MAX_BYTES } from '../../../../../contracts/splash';
import type { Source } from './media';
import { clamp } from './ink';

export function validateSettings(data: MotionSettings): MotionSettings {
  return {
    duration: clamp(Number(data.duration) || 6.5, 2, 12),
    detail: clamp(Number.isFinite(data.detail) ? data.detail : 50, 0, 100),
    thickness: clamp(Number(data.thickness) || 1, 0.3, 2.5),
    zoom: data.zoom !== false,
    showTitle: data.showTitle !== false,
    title: String(data.title ?? '').slice(0, 28),
    subtitle: String(data.subtitle ?? '').slice(0, 60),
    position: /^(?:auto|center|left|right|(?:top|bottom)(?:-(?:left|right))?)$/.test(data.position)
      ? data.position
      : 'auto',
  };
}

export function model(node: RemoteNode) {
  const { samples, settings, timeline } = node.props as unknown as {
    samples: MotionSample[];
    settings: MotionSettings;
    timeline: MotionTimeline;
  };
  // The SDK checks all ranges and sample ids on snapshots and every patch.
  return { samples, settings: validateSettings(settings), timeline };
}

// Version 1 media projects keep settings in one bounded UTF-8 line followed by the
// optional original bytes. The same file remains readable by the early-start player.
export function decode(bytes: Uint8Array, samples: MotionSample[]) {
  const split = bytes.subarray(0, 16384).indexOf(10);
  if (split < 1) throw new Error('作品头部无效。');
  const h = JSON.parse(new TextDecoder().decode(bytes.subarray(0, split)));
  if (
    h?.version !== 1 ||
    !h.settings ||
    typeof h.settings !== 'object' ||
    Array.isArray(h.settings) ||
    typeof h.name !== 'string' ||
    !['image', 'video'].includes(h.type) ||
    (h.start !== undefined && (!Number.isFinite(h.start) || h.start < 0))
  )
    throw new Error('作品格式不受支持。');
  const sample = samples.find((s) => s.id === h.sample && s.type === h.type);
  if ((h.sample && !sample) || (!sample && bytes.length <= split + 1))
    throw new Error('作品缺少素材。');
  const file = sample
    ? undefined
    : new Blob([bytes.slice(split + 1)], { type: typeof h.mime === 'string' ? h.mime : '' });
  return {
    start: h.start as number | undefined,
    settings: validateSettings(h.settings),
    sample,
    source: file
      ? ({ name: h.name.slice(0, 200), sample: '', type: h.type, file } as Source)
      : undefined,
  };
}

export async function encode(source: Source, start: number, settings: MotionSettings) {
  const header = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      settings,
      start,
      name: source.name,
      type: source.type,
      ...(source.sample ? { sample: source.sample } : { mime: source.file.type }),
    }) + '\n'
  );
  const media = source.sample ? undefined : source.file;
  const size = header.length + (media?.size ?? 0);
  if (size > SPLASH_PROJECT_MAX_BYTES) throw new Error('作品超过 128 MiB，请缩短原视频。');
  const bytes = new Uint8Array(size);
  bytes.set(header);
  if (media) bytes.set(new Uint8Array(await media.arrayBuffer()), header.length);
  return bytes;
}
