import type { MotionSettings } from '@guyantools/plugin-sdk';
export type Contours = ReturnType<typeof import('./contours').traceContours>;
export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
export function smooth(a: number, b: number, t: number) {
  const p = clamp((t - a) / (b - a));
  return p * p * (3 - 2 * p);
}

// Seeded by curve geometry so that a replay/seek always has identical starts.
function randomAt(index: number) {
  let seed = index | 0;
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
}

export function arrange({ w, h, packed: data }: Contours, detail: number) {
  const unit = Math.max(0.45, Math.max(w, h) / 1600);
  const d = clamp(detail / 100);
  const minScore = 5.4 * Math.pow(0.023, d);
  const budget = (w * h * (0.018 + d * 0.08)) / unit;
  let length = 0;
  const paths = [];
  for (let k = 0; k < data.length; k += data[k] + 4) {
    const importance = data[k + 1],
      contrast = data[k + 2],
      arc = data[k + 3];
    if (length > budget || (importance < minScore && length > Math.min(w, h) * 2)) break;
    const pts = data.subarray(k + 4, k + 4 + data[k]);
    const random = randomAt(Math.imul((pts[0] * 37 + pts[1] * 967 + arc * 337) | 0, 0x9e3779b9));
    const weight = clamp(
      0.42 + 0.33 * Math.sqrt(contrast) + Math.min(0.28, arc / (unit * 450)),
      0.42,
      1.25
    );
    const opacity = clamp(
      0.12 + weight * 0.63 + (random() - 0.5) * 0.12 + Math.min(0.18, importance * 0.055)
    );
    const width = unit * (1.52 + random() * 0.26);
    const count = Math.max(1, Math.round(arc / ((72 + random() * 90) * unit)));
    const parts = [];
    for (let i = 0; i < count; i++) {
      const start = (i * arc) / count,
        end = ((i + 1) * arc) / count;
      const span = 0.24 + random() * 0.3 + Math.min(0.22, (end - start) / unit / 570);
      const delay = (0.02 + random() * 0.96) * (1 - span);
      const origin = start + (end - start) * (0.06 + random() * 0.88);
      parts.push({ start, end, span, delay, origin });
    }
    // Store the center and a variable-width half-normal so tips taper off
    // naturally while high-contrast ridges keep a stronger weight.
    const points = new Float32Array((pts.length / 4) * 5);
    const last = pts.length - 4;
    const closed = Math.hypot(pts[0] - pts[last], pts[1] - pts[last + 1]) < 2.6 * unit;
    for (let j = 0, i = 0; j < pts.length; j += 4, i += 5) {
      const a = Math.max(0, j - 4),
        b = Math.min(last, j + 4);
      const dx = pts[b] - pts[a],
        dy = pts[b + 1] - pts[a + 1];
      const dist = Math.max(0.001, Math.sqrt(dx * dx + dy * dy));
      const tip = Math.min(pts[j + 2], arc - pts[j + 2]);
      const taper = closed ? 1 : 0.21 + 0.79 * smooth(-1, Math.min(arc * 0.35, 13 * unit), tip);
      const local = 0.36 + 0.7 * clamp(Math.sqrt(pts[j + 3]) * 0.78, 0.05, 1.23);
      const r = (width * 0.5 * taper * local) / dist;
      points[i] = pts[j];
      points[i + 1] = pts[j + 1];
      points[i + 2] = pts[j + 2];
      points[i + 3] = -dy * r;
      points[i + 4] = dx * r;
    }
    paths.push({ pts: points, arc, opacity, parts });
    length += arc;
  }
  return paths;
}

function locate(pts: Float32Array, s: number) {
  let a = 0,
    b = pts.length / 5 - 1;
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (pts[5 * m + 2] > s) b = m;
    else a = m;
  }
  return a * 5;
}

function portion(
  ctx: CanvasRenderingContext2D,
  pts: Float32Array,
  start: number,
  end: number,
  size: number
) {
  const j = locate(pts, start),
    k = locate(pts, end);
  const a = (start - pts[j + 2]) / Math.max(0.001, pts[j + 7] - pts[j + 2]);
  const b = (end - pts[k + 2]) / Math.max(0.001, pts[k + 7] - pts[k + 2]);
  const x = pts[j] + a * (pts[j + 5] - pts[j]),
    y = pts[j + 1] + a * (pts[j + 6] - pts[j + 1]);
  const x2 = pts[k] + b * (pts[k + 5] - pts[k]),
    y2 = pts[k + 1] + b * (pts[k + 6] - pts[k + 1]);
  const dx = (pts[j + 3] + a * (pts[j + 8] - pts[j + 3])) * size,
    dy = (pts[j + 4] + a * (pts[j + 9] - pts[j + 4])) * size;
  const dx2 = (pts[k + 3] + b * (pts[k + 8] - pts[k + 3])) * size,
    dy2 = (pts[k + 4] + b * (pts[k + 9] - pts[k + 4])) * size;
  ctx.moveTo(x + dx, y + dy);
  for (let i = j + 5; i <= k; i += 5)
    ctx.lineTo(pts[i] + pts[i + 3] * size, pts[i + 1] + pts[i + 4] * size);
  ctx.lineTo(x2 + dx2, y2 + dy2);
  ctx.lineTo(x2 - dx2, y2 - dy2);
  for (let i = k; i > j; i -= 5)
    ctx.lineTo(pts[i] - pts[i + 3] * size, pts[i + 1] - pts[i + 4] * size);
  ctx.lineTo(x - dx, y - dy);
  ctx.closePath();
}

// Reveal by arclength, both ways from several anchors on a long curve.
// Cache the fully drawn scene for the hold and transition.
export function drawInk(
  ctx: CanvasRenderingContext2D,
  paths: ReturnType<typeof arrange>,
  fraction: number,
  thickness: number
) {
  ctx.save();
  ctx.fillStyle = '#fff';
  for (const { pts, arc, opacity, parts } of paths) {
    ctx.globalAlpha = opacity;
    ctx.beginPath();
    if (fraction === 1) {
      portion(ctx, pts, 0, arc, thickness);
      ctx.fill();
      continue;
    }
    let visible = false;
    for (const part of parts) {
      const { start, end, span, delay, origin } = part;
      if (fraction <= delay) continue;
      const p = clamp((fraction - delay) / span);
      const r = p * (1.65 - 0.65 * p);
      const a = origin - (origin - start) * r,
        b = origin + (end - origin) * r;
      if (b - a < 0.12) continue;
      portion(ctx, pts, a, b, thickness * (1 + 0.32 * (1 - p)));
      visible = true;
    }
    if (visible) ctx.fill();
  }
  ctx.restore();
}
const family = '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const anchors = [
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right',
];

// Compare the ink that would fall under the lettering at nine anchor points.
// Keep the reference's left alignment in a close tie. Raw curves make the
// choice stable while the user adjusts the visible stroke density.
export function titleLayout(
  ctx: CanvasRenderingContext2D,
  opt: MotionSettings,
  { w, h, contours }: { w: number; h: number; contours: Contours }
) {
  const size = Math.min(w * 0.064, h * 0.12) * (w < h ? 1.55 : 1);
  const maxWidth = w * (w < h ? 0.8 : 0.48);
  ctx.save();
  ctx.font = '700 ' + size + 'px ' + family;
  const titleWidth = ctx.measureText(opt.title).width;
  ctx.font = '400 ' + size * 0.25 + 'px ' + family;
  const subWidth = ctx.measureText(opt.subtitle).width;
  ctx.restore();
  const width = Math.min(maxWidth, Math.max(titleWidth, subWidth, size));
  const xs = [w * 0.06, (w - width) / 2, w * 0.94 - width];
  const ys = [Math.max(h * 0.22, size * 1.12), h * 0.56, h * 0.84];
  const biases =
    w < h
      ? [0.014, 0.025, 0.018, 0.012, 0.032, 0.017, 0, 0.012, 0.01]
      : [0.012, 0.024, 0.018, 0, 0.045, 0.008, 0.012, 0.026, 0.018];
  const boxes = anchors.map((anchor, i) => {
    const x = xs[i % 3],
      y = ys[Math.floor(i / 3)];
    return { x, y, size, maxWidth, width, anchor, weight: 0 };
  });
  const selected = anchors.indexOf(opt.position);
  if (selected !== -1) return boxes[selected];
  if (!opt.showTitle || !opt.title) return boxes[3];
  const pts = contours.packed;
  const pad = 0.38 * size;
  for (let k = 0; k < pts.length && pts[k + 1] > 0.5; k += pts[k] + 4) {
    const scale = Math.min(1, pts[k + 1] / 1.5);
    for (let j = k + 8; j < k + 4 + pts[k]; j += 4) {
      const x = pts[j],
        y = pts[j + 1],
        length = pts[j + 2] - pts[j - 2];
      for (const pos of boxes) {
        if (
          x > pos.x - pad &&
          x < pos.x + width + pad &&
          y > pos.y - size - pad &&
          y < pos.y + size * 0.64 + pad
        ) {
          pos.weight += length * scale;
        }
      }
    }
  }
  const scale = Math.max(w, h) / 1600 / ((width + 2 * pad) * (1.64 * size + 2 * pad));
  const scores = boxes.map((box, i) => biases[i] + box.weight * scale);
  return boxes[scores.indexOf(Math.min(...scores))];
}

export function titleLayer(
  ctx: CanvasRenderingContext2D,
  opt: MotionSettings,
  state: { title: number; color: number },
  w: number,
  h: number,
  layout: ReturnType<typeof titleLayout>
) {
  if (!opt.showTitle || !opt.title || !state.title) return;
  const { x, size, maxWidth, width } = layout;
  const y = layout.y + (1 - state.title) * size * 0.16;
  ctx.save();
  ctx.globalAlpha = state.title;
  const center = x + width * 0.47;
  const shade = ctx.createRadialGradient(center, y, 0, center, y, Math.max(4.8 * size, width));
  shade.addColorStop(0, 'rgba(0,0,0,' + (0.84 - 0.29 * state.color) + ')');
  shade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  ctx.font = '700 ' + size + 'px ' + family;
  const renderedWidth = Math.min(maxWidth, ctx.measureText(opt.title).width);
  const gradient = ctx.createLinearGradient(x, y - size, x + renderedWidth, y);
  gradient.addColorStop(0, '#fff');
  gradient.addColorStop(0.48, '#d8f4ff');
  gradient.addColorStop(1, '#d9c8ee');
  ctx.fillStyle = gradient;
  ctx.shadowColor = 'rgba(0,0,20,.38)';
  ctx.shadowBlur = size * 0.14;
  ctx.shadowOffsetY = size * 0.025;
  ctx.fillText(opt.title, x, y, maxWidth);
  if (opt.subtitle) {
    ctx.globalAlpha = state.title * state.title;
    const rule = ctx.createLinearGradient(x, y, x + renderedWidth, y);
    rule.addColorStop(0, 'rgba(255,255,255,.58)');
    rule.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rule;
    ctx.fillRect(x + size * 0.04, y + size * 0.155, renderedWidth, Math.max(1, size * 0.014));
    ctx.font = '400 ' + size * 0.25 + 'px ' + family;
    ctx.fillStyle = '#f0f3f6';
    ctx.fillText(opt.subtitle, x + size * 0.04, y + size * 0.59, maxWidth);
  }
  ctx.restore();
}
