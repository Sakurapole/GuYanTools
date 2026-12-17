import type { NativeScreenshotAnnotation } from '@/contracts/native_screenshot';

type PixelBuffer = Buffer;
type Point = NativeScreenshotAnnotation['points'][number];
type Rgba = readonly [red: number, green: number, blue: number, alpha: number];

const FONT_5X7: Record<string, readonly string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

export function renderAnnotationsOnBgra(
  source: PixelBuffer,
  width: number,
  height: number,
  annotations: readonly NativeScreenshotAnnotation[]
): PixelBuffer {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('SCREENSHOT_IMAGE_DIMENSIONS_INVALID');
  }
  if (source.length !== width * height * 4) throw new Error('SCREENSHOT_IMAGE_BUFFER_INVALID');
  const output = Buffer.from(source);
  for (const annotation of annotations) renderOne(output, width, height, annotation);
  return output;
}

function renderOne(buffer: PixelBuffer, width: number, height: number, item: NativeScreenshotAnnotation) {
  if (item.points.length === 0 || !Number.isFinite(item.strokeWidth) || item.strokeWidth <= 0) return;
  const points = item.points.map((point) => ({
    x: clamp(point.x, 0, width - 1),
    y: clamp(point.y, 0, height - 1),
  }));
  const color = parseColor(item.color, item.opacity ?? 1);
  const first = points[0];
  const last = points.at(-1) ?? first;
  const radius = Math.max(0, Math.floor(item.strokeWidth / 2));
  const bounds = boundsOf(points);

  switch (item.tool) {
    case 'rect':
      drawLine(buffer, width, height, { x: bounds.left, y: bounds.top }, { x: bounds.right, y: bounds.top }, color, radius);
      drawLine(buffer, width, height, { x: bounds.right, y: bounds.top }, { x: bounds.right, y: bounds.bottom }, color, radius);
      drawLine(buffer, width, height, { x: bounds.right, y: bounds.bottom }, { x: bounds.left, y: bounds.bottom }, color, radius);
      drawLine(buffer, width, height, { x: bounds.left, y: bounds.bottom }, { x: bounds.left, y: bounds.top }, color, radius);
      break;
    case 'ellipse':
      drawEllipse(buffer, width, height, bounds, color, radius);
      break;
    case 'arrow':
      drawLine(buffer, width, height, first, last, color, radius);
      drawArrowHead(buffer, width, height, first, last, color, radius);
      break;
    case 'line':
    case 'pen':
      drawPolyline(buffer, width, height, points, color, radius);
      break;
    case 'text':
      drawText(buffer, width, height, first, item.text ?? '', item.fontSize ?? 14, color);
      break;
    case 'number':
      drawText(buffer, width, height, first, item.text ?? '1', item.fontSize ?? 18, color);
      break;
    case 'mosaic':
      pixelate(buffer, width, height, bounds);
      break;
    case 'highlight':
      fillRect(buffer, width, height, bounds, [color[0], color[1], color[2], Math.min(color[3], 0.35)]);
      drawRectOutline(buffer, width, height, bounds, color, radius);
      break;
  }
}

function drawEllipse(buffer: PixelBuffer, width: number, height: number, bounds: Bounds, color: Rgba, radius: number) {
  const cx = (bounds.left + bounds.right) / 2;
  const cy = (bounds.top + bounds.bottom) / 2;
  const rx = Math.max(0.5, (bounds.right - bounds.left) / 2);
  const ry = Math.max(0.5, (bounds.bottom - bounds.top) / 2);
  const steps = Math.max(24, Math.ceil(Math.PI * (rx + ry)));
  let previous = { x: cx + rx, y: cy };
  for (let index = 1; index <= steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2;
    const next = { x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry };
    drawLine(buffer, width, height, previous, next, color, radius);
    previous = next;
  }
}

function drawRectOutline(buffer: PixelBuffer, width: number, height: number, b: Bounds, color: Rgba, radius: number) {
  drawLine(buffer, width, height, { x: b.left, y: b.top }, { x: b.right, y: b.top }, color, radius);
  drawLine(buffer, width, height, { x: b.right, y: b.top }, { x: b.right, y: b.bottom }, color, radius);
  drawLine(buffer, width, height, { x: b.right, y: b.bottom }, { x: b.left, y: b.bottom }, color, radius);
  drawLine(buffer, width, height, { x: b.left, y: b.bottom }, { x: b.left, y: b.top }, color, radius);
}

function drawPolyline(buffer: PixelBuffer, width: number, height: number, points: Point[], color: Rgba, radius: number) {
  if (points.length === 1) {
    paintBrush(buffer, width, height, Math.round(points[0].x), Math.round(points[0].y), color, radius);
    return;
  }
  for (let index = 1; index < points.length; index += 1) {
    drawLine(buffer, width, height, points[index - 1], points[index], color, radius);
  }
}

function drawArrowHead(buffer: PixelBuffer, width: number, height: number, from: Point, to: Point, color: Rgba, radius: number) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const length = Math.max(8, radius * 5 + 4);
  for (const delta of [-Math.PI / 6, Math.PI / 6]) {
    const point = {
      x: to.x - Math.cos(angle + delta) * length,
      y: to.y - Math.sin(angle + delta) * length,
    };
    drawLine(buffer, width, height, to, point, color, radius);
  }
}

function drawLine(buffer: PixelBuffer, width: number, height: number, from: Point, to: Point, color: Rgba, radius: number) {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y))));
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    paintBrush(
      buffer,
      width,
      height,
      Math.round(from.x + (to.x - from.x) * t),
      Math.round(from.y + (to.y - from.y) * t),
      color,
      radius
    );
  }
}

function paintBrush(buffer: PixelBuffer, width: number, height: number, x: number, y: number, color: Rgba, radius: number) {
  for (let py = y - radius; py <= y + radius; py += 1) {
    for (let px = x - radius; px <= x + radius; px += 1) setPixel(buffer, width, height, px, py, color);
  }
}

function fillRect(buffer: PixelBuffer, width: number, height: number, b: Bounds, color: Rgba) {
  for (let y = Math.floor(b.top); y <= Math.ceil(b.bottom); y += 1) {
    for (let x = Math.floor(b.left); x <= Math.ceil(b.right); x += 1) setPixel(buffer, width, height, x, y, color);
  }
}

function pixelate(buffer: PixelBuffer, width: number, height: number, b: Bounds) {
  const block = 8;
  for (let top = Math.floor(b.top); top <= b.bottom; top += block) {
    for (let left = Math.floor(b.left); left <= b.right; left += block) {
      let blue = 0; let green = 0; let red = 0; let count = 0;
      const right = Math.min(width, left + block);
      const bottom = Math.min(height, top + block);
      for (let y = Math.max(0, top); y < bottom; y += 1) {
        for (let x = Math.max(0, left); x < right; x += 1) {
          const offset = (y * width + x) * 4;
          blue += buffer[offset]; green += buffer[offset + 1]; red += buffer[offset + 2]; count += 1;
        }
      }
      if (count === 0) continue;
      const pixel: Rgba = [Math.round(red / count), Math.round(green / count), Math.round(blue / count), 1];
      fillRect(buffer, width, height, { left, top, right: right - 1, bottom: bottom - 1 }, pixel);
    }
  }
}

function drawText(buffer: PixelBuffer, width: number, height: number, origin: Point, text: string, fontSize: number, color: Rgba) {
  const scale = Math.max(1, Math.round(fontSize / 8));
  let xOffset = Math.round(origin.x);
  const yOffset = Math.round(origin.y);
  for (const char of text.toUpperCase()) {
    const glyph = FONT_5X7[char] ?? FONT_5X7['?'];
    glyph.forEach((row, rowIndex) => {
      for (let column = 0; column < row.length; column += 1) {
        if (row[column] !== '1') continue;
        fillRect(buffer, width, height, {
          left: xOffset + column * scale,
          top: yOffset + rowIndex * scale,
          right: xOffset + (column + 1) * scale - 1,
          bottom: yOffset + (rowIndex + 1) * scale - 1,
        }, color);
      }
    });
    xOffset += 6 * scale;
  }
}

interface Bounds { left: number; top: number; right: number; bottom: number }

function boundsOf(points: Point[]): Bounds {
  return {
    left: Math.min(...points.map((point) => point.x)),
    top: Math.min(...points.map((point) => point.y)),
    right: Math.max(...points.map((point) => point.x)),
    bottom: Math.max(...points.map((point) => point.y)),
  };
}

function setPixel(buffer: PixelBuffer, width: number, height: number, x: number, y: number, color: Rgba) {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const index = (Math.floor(y) * width + Math.floor(x)) * 4;
  const alpha = color[3];
  const inverse = 1 - alpha;
  buffer[index] = Math.round(color[2] * alpha + buffer[index] * inverse);
  buffer[index + 1] = Math.round(color[1] * alpha + buffer[index + 1] * inverse);
  buffer[index + 2] = Math.round(color[0] * alpha + buffer[index + 2] * inverse);
  buffer[index + 3] = 255;
}

function parseColor(value: string, opacity: number): Rgba {
  const hex = value.replace(/^#/, '');
  const normalized = hex.length === 3 ? [...hex].map((part) => part + part).join('') : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return [255, 0, 0, clamp(opacity, 0, 1)];
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
    clamp(opacity, 0, 1),
  ];
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
