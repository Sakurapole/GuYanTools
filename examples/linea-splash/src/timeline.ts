import type { MotionSettings, MotionSample, MotionTimeline } from '@guyantools/plugin-sdk';

export const defaults: MotionSettings = {
  duration: 6.5,
  detail: 50,
  thickness: 1,
  zoom: true,
  showTitle: true,
  title: 'GuYanTools',
  subtitle: '',
  position: 'auto',
};
export const samples: MotionSample[] = [
  { id: 'rain', type: 'video', name: '雨下 / 夏' },
  { id: 'espejo', type: 'image', name: '镜之海' },
];
export const stages = ['描线', '线稿', '原色', '淡出'];
export const points = [0.35, 1.44, 2.65, 6.26];
export const positions = [
  ['top-left', '左上'],
  ['top', '上方'],
  ['top-right', '右上'],
  ['left', '左侧'],
  ['center', '居中'],
  ['right', '右侧'],
  ['bottom-left', '左下'],
  ['bottom', '下方'],
  ['bottom-right', '右下'],
];
export function clamp(t: number) {
  return Math.max(0, Math.min(t, 1));
}
function smooth(a: number, b: number, t: number) {
  const p = clamp((t - a) / (b - a));
  return p * p * (3 - 2 * p);
}
// The original 6.5 s Linea curve, sampled once per plugin context. All other lengths
// use the same strip. The display clock and frame buffers stay in the host.
function makeTimeline(): MotionTimeline {
  const tracks: number[] = [];
  for (let i = 0; i <= 130; i++) {
    const t = i / 20;
    const u = clamp((t - 0.07) / 0.69);
    for (const value of [
      u - 0.91 * u * u * (1 - u),
      1 - smooth(1.81, 1.947, t),
      clamp((t - 1.9) / 0.17),
      smooth(0.69, 1.18, t),
      1 - smooth(6.1, 6.5, t),
      1 + 0.028 * smooth(2.04, 6.3, t),
      smooth(0.07, 0.6, t),
    ])
      tracks.push(Math.round(value * 100000) / 100000);
  }
  return { tracks, colorAt: 1.9 / 6.5, hold: points[1] / 6.5, inspect: points[2] / 6.5 };
}
export const timeline = makeTimeline();
