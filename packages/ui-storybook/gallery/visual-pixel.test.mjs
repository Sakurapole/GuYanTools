import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';

const { DEFAULT_THRESHOLDS, compareRasterRegion, compareScene, renderOverlay } = createRequire(
  import.meta.url
)('./visual-pixel.cjs');

function raster(width, height, color = [16, 25, 35, 255]) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(color, i);
  return { width, height, data };
}

function rect(image, left, top, width, height, color) {
  for (let y = top; y < top + height; y++)
    for (let x = left; x < left + width; x++) image.data.set(color, (y * image.width + x) * 4);
}

test('visual thresholds accept bounded antialiasing noise without requiring full-image equality', () => {
  const web = raster(40, 24);
  const kit = raster(40, 24);
  rect(web, 10, 7, 20, 10, [102, 204, 255, 255]);
  rect(kit, 10, 7, 20, 10, [102, 204, 255, 255]);
  for (let i = 0; i < 12; i++) kit.data[(8 * kit.width + 12 + i) * 4] -= 8;
  const result = compareRasterRegion(
    web,
    kit,
    { left: 8, top: 5, width: 24, height: 14 },
    { left: 8, top: 5, width: 24, height: 14 },
    'surface'
  );
  assert.equal(result.pass, true);
  assert.ok(result.pixelDiffRatio < DEFAULT_THRESHOLDS.surface.maxPixelDiffRatio);
});

test('synthetic color anomaly is a blocking visual failure', () => {
  const web = raster(40, 24);
  const kit = raster(40, 24);
  rect(web, 10, 7, 20, 10, [102, 204, 255, 255]);
  rect(kit, 10, 7, 20, 10, [156, 64, 80, 255]);
  const result = compareRasterRegion(
    web,
    kit,
    { left: 8, top: 5, width: 24, height: 14 },
    { left: 8, top: 5, width: 24, height: 14 },
    'surface'
  );
  assert.equal(result.pass, false);
  assert.ok(result.failures.includes('color') || result.failures.includes('pixels'));
});

test('synthetic icon displacement is a blocking position or pixel failure', () => {
  const web = raster(40, 24, [247, 251, 255, 255]);
  const kit = raster(40, 24, [247, 251, 255, 255]);
  rect(web, 17, 9, 6, 6, [30, 70, 90, 255]);
  rect(kit, 25, 9, 6, 6, [30, 70, 90, 255]);
  const result = compareRasterRegion(
    web,
    kit,
    { left: 12, top: 5, width: 16, height: 14 },
    { left: 12, top: 5, width: 16, height: 14 },
    'icon'
  );
  assert.equal(result.pass, false);
  assert.ok(result.failures.includes('position') || result.failures.includes('pixels'));
});

test('diff overlay marks a failed region at its target coordinates', () => {
  const image = raster(32, 20, [16, 25, 35, 255]);
  const overlay = renderOverlay(image, {
    failures: [{ source: 'pixel' }],
    regions: [
      {
        pass: false,
        targetBox: { left: 8, top: 6, width: 10, height: 6 },
        diffPoints: [{ x: 3, y: 2 }],
      },
    ],
  });
  const point = (6 + 2) * overlay.width * 4 + (8 + 3) * 4;
  assert.deepEqual(Array.from(overlay.data.slice(point, point + 4)), [20, 30, 255, 255]);
  const border = 6 * overlay.width * 4 + 8 * 4;
  assert.deepEqual(Array.from(overlay.data.slice(border, border + 4)), [20, 30, 255, 255]);
});

test('same-screen report gates each native kit and keeps a locatable overlay', () => {
  const image = raster(100, 20, [16, 25, 35, 255]);
  const centers = [20, 45, 70, 95];
  centers.forEach((center, index) =>
    rect(image, center - 3, 7, 6, 6, index === 2 ? [210, 20, 30, 255] : [102, 204, 255, 255])
  );
  const nativeImage = {
    getSize: () => ({ width: image.width, height: image.height }),
    toBitmap: () => image.data,
  };
  const report = compareScene(nativeImage, {
    panes: centers.map((x, index) => ({
      name: ['Web Components', 'Slint', 'GPUI', 'wgpu'][index],
      x,
      y: 10,
    })),
    regions: [{ name: 'card', kind: 'surface', box: { x: -3, y: -3, w: 6, h: 6 } }],
    issues: [],
  });
  assert.equal(report.pass, false);
  assert.deepEqual(Object.keys(report.kits), ['Slint', 'GPUI', 'wgpu']);
  assert.equal(report.kits.Slint.pass, true);
  assert.equal(report.kits.GPUI.pass, false);
  assert.ok(report.kits.GPUI.failures.some((failure) => failure.name === 'card'));
  assert.deepEqual(
    Array.from(report.overlays.GPUI.data.slice((7 * 100 + 67) * 4, (7 * 100 + 67) * 4 + 4)),
    [20, 30, 255, 255]
  );
});
