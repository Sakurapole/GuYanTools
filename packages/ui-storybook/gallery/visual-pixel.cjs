const DEFAULT_THRESHOLDS = Object.freeze({
  surface: Object.freeze({ maxChannelDelta: 32, maxPixelDiffRatio: 0.28, position: 12, size: 32 }),
  text: Object.freeze({
    maxChannelDelta: 56,
    maxPixelDiffRatio: 0.58,
    position: 6,
    size: 8,
    minInkRatio: 0.35,
    maxInkRatio: 2.8,
  }),
  icon: Object.freeze({
    maxChannelDelta: 56,
    maxPixelDiffRatio: 0.5,
    position: 3,
    size: 4,
    minInkRatio: 0.35,
    maxInkRatio: 2.8,
  }),
  rule: Object.freeze({ maxChannelDelta: 40, maxPixelDiffRatio: 0.42, position: 2, size: 2 }),
  empty: Object.freeze({ maxChannelDelta: 0, maxPixelDiffRatio: 0, position: 0, size: 0 }),
});

function rasterFromNativeImage(image) {
  const { width, height } = image.getSize();
  return { width, height, data: Buffer.from(image.toBitmap()) };
}

function clampBox(box, width, height) {
  const left = Math.max(0, Math.min(width, Math.round(box.left)));
  const top = Math.max(0, Math.min(height, Math.round(box.top)));
  const right = Math.max(left, Math.min(width, Math.round(box.left + box.width)));
  const bottom = Math.max(top, Math.min(height, Math.round(box.top + box.height)));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function mapBox(pane, box, width, height) {
  return clampBox(
    { left: pane.x + box.x, top: pane.y + box.y, width: box.w, height: box.h },
    width,
    height
  );
}

function rgbaAt(image, x, y) {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return [0, 0, 0, 0];
  const i = (y * image.width + x) * 4;
  return [image.data[i], image.data[i + 1], image.data[i + 2], image.data[i + 3]];
}

function colorDelta(a, b) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

function dominantColor(image, box) {
  const counts = new Map();
  const step = Math.max(1, Math.ceil(Math.sqrt((box.width * box.height) / 12000)));
  for (let y = box.top; y < box.bottom; y += step) {
    for (let x = box.left; x < box.right; x += step) {
      const c = rgbaAt(image, x, y);
      if (c[3] < 16) continue;
      const key = c.slice(0, 3).join(',');
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  let best = [0, 0, 0, 255];
  let score = -1;
  for (const [key, count] of counts) {
    if (count > score) {
      best = key.split(',').map(Number).concat(255);
      score = count;
    }
  }
  return best;
}

function averageColor(image, points) {
  if (!points.length) return [0, 0, 0, 0];
  const sums = [0, 0, 0, 0];
  for (const p of points) for (let i = 0; i < 4; i++) sums[i] += p[i];
  return sums.map((value) => Math.round(value / points.length));
}

function ringBox(box, pad = 3) {
  const left = box.left - pad;
  const top = box.top - pad;
  const right = box.right + pad;
  const bottom = box.bottom + pad;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function maskBounds(image, box, predicate) {
  let left = image.width;
  let right = -1;
  let top = image.height;
  let bottom = -1;
  let count = 0;
  for (let y = box.top; y < box.bottom; y++) {
    for (let x = box.left; x < box.right; x++) {
      if (!predicate(rgbaAt(image, x, y), x, y)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      count++;
    }
  }
  return right < left
    ? { left: box.left, top: box.top, right: box.left, bottom: box.top, width: 0, height: 0, count }
    : {
        left,
        top,
        right: right + 1,
        bottom: bottom + 1,
        width: right - left + 1,
        height: bottom - top + 1,
        count,
      };
}

function featureStats(image, box, kind, sample) {
  if (kind === 'empty') return { color: null, ink: null, bounds: null };
  if (sample) {
    const sampleBox = clampBox(sample, image.width, image.height);
    const points = [];
    for (let y = sampleBox.top; y < sampleBox.bottom; y++)
      for (let x = sampleBox.left; x < sampleBox.right; x++) points.push(rgbaAt(image, x, y));
    return { color: averageColor(image, points), ink: null, bounds: box };
  }
  const color = dominantColor(image, box);
  if (kind === 'surface') {
    const edgeColor = dominantColor(image, clampBox(ringBox(box, 3), image.width, image.height));
    const bounds = maskBounds(
      image,
      clampBox(ringBox(box, 5), image.width, image.height),
      (pixel) => colorDelta(pixel, edgeColor) > 18
    );
    return { color, ink: null, bounds: bounds.count >= 4 ? bounds : box };
  }
  if (kind === 'rule') {
    const points = [];
    for (let y = box.top; y < box.bottom; y++)
      for (let x = box.left; x < box.right; x++) points.push(rgbaAt(image, x, y));
    return { color: averageColor(image, points), ink: null, bounds: box };
  }
  const background = dominantColor(image, clampBox(ringBox(box, 3), image.width, image.height));
  const threshold = kind === 'icon' ? 24 : 20;
  const bounds = maskBounds(image, box, (pixel) => colorDelta(pixel, background) > threshold);
  const points = [];
  for (let y = box.top; y < box.bottom; y++) {
    for (let x = box.left; x < box.right; x++) {
      if (colorDelta(rgbaAt(image, x, y), background) > threshold) points.push(rgbaAt(image, x, y));
    }
  }
  return {
    color: averageColor(image, points),
    ink: bounds.count,
    bounds,
  };
}

function diffAt(web, kit, wx, wy, kx, ky, threshold) {
  return colorDelta(rgbaAt(web, wx, wy), rgbaAt(kit, kx, ky)) > threshold;
}

function pixelDiff(web, kit, webBox, kitBox, threshold, maxShift = 3) {
  let best = null;
  for (let dy = -maxShift; dy <= maxShift; dy++) {
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      const width = Math.min(webBox.width, kitBox.width);
      const height = Math.min(webBox.height, kitBox.height);
      let mismatches = 0;
      const points = [];
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const wx = webBox.left + x;
          const wy = webBox.top + y;
          const kx = kitBox.left + x + dx;
          const ky = kitBox.top + y + dy;
          if (diffAt(web, kit, wx, wy, kx, ky, threshold)) {
            mismatches++;
            if (points.length < 25000) points.push({ x: x + dx, y: y + dy });
          }
        }
      }
      const ratio = width * height ? mismatches / (width * height) : 1;
      if (!best || ratio < best.ratio) best = { ratio, dx, dy, points, width, height };
    }
  }
  return best || { ratio: 1, dx: 0, dy: 0, points: [], width: 0, height: 0 };
}

function mappedBounds(stats, pane) {
  if (!stats || !stats.bounds) return null;
  return {
    x: stats.bounds.left - pane.x,
    y: stats.bounds.top - pane.y,
    w: stats.bounds.width,
    h: stats.bounds.height,
  };
}

function compareRegion(web, kit, webPane, kitPane, region, thresholds = DEFAULT_THRESHOLDS) {
  const t = thresholds[region.kind] || thresholds.surface;
  if (region.kind === 'empty')
    return { name: region.name, kind: region.kind, pass: true, skipped: true };
  const webBox = mapBox(webPane, region.box, web.width, web.height);
  const kitBox = region.kitBox
    ? clampBox(region.kitBox, kit.width, kit.height)
    : mapBox(kitPane, region.box, kit.width, kit.height);
  const webSample = region.sample && mapBox(webPane, region.sample, web.width, web.height);
  const kitSample = region.sample && mapBox(kitPane, region.sample, kit.width, kit.height);
  const webStats = featureStats(web, webBox, region.kind, webSample);
  const kitStats = featureStats(kit, kitBox, region.kind, kitSample);
  const pixel = pixelDiff(
    web,
    kit,
    webBox,
    kitBox,
    t.maxChannelDelta,
    region.kind === 'text' ? 4 : 3
  );
  const failures = [];
  const webBounds = mappedBounds(webStats, webPane);
  const kitBounds = mappedBounds(kitStats, kitPane);
  if (webBounds && kitBounds && region.kind !== 'rule' && region.name !== 'card') {
    if (
      Math.abs(webBounds.x - kitBounds.x) > t.position ||
      Math.abs(webBounds.y - kitBounds.y) > t.position
    )
      failures.push('position');
    if (
      Math.abs(webBounds.w - kitBounds.w) > t.size ||
      Math.abs(webBounds.h - kitBounds.h) > t.size
    )
      failures.push('size');
  }
  if (
    webStats.color &&
    kitStats.color &&
    colorDelta(webStats.color, kitStats.color) > t.maxChannelDelta
  )
    failures.push('color');
  if (webStats.ink > 0 !== kitStats.ink > 0) failures.push('ink');
  else if (webStats.ink && kitStats.ink) {
    const ratio = kitStats.ink / webStats.ink;
    if (ratio < t.minInkRatio || ratio > t.maxInkRatio) failures.push('ink');
  }
  if (pixel.ratio > t.maxPixelDiffRatio) failures.push('pixels');
  return {
    name: region.name,
    kind: region.kind,
    pass: failures.length === 0,
    failures,
    pixelDiffRatio: Number(pixel.ratio.toFixed(4)),
    shift: { x: pixel.dx, y: pixel.dy },
    colorDelta:
      webStats.color && kitStats.color ? colorDelta(webStats.color, kitStats.color) : null,
    web: { bounds: webBounds, ink: webStats.ink, color: webStats.color },
    kit: { bounds: kitBounds, ink: kitStats.ink, color: kitStats.color },
    diffPoints: pixel.points,
    targetBox: kitBox,
  };
}

function setPixel(data, width, x, y, color) {
  if (x < 0 || y < 0) return;
  const i = (y * width + x) * 4;
  if (i < 0 || i + 3 >= data.length) return;
  data[i] = color[0];
  data[i + 1] = color[1];
  data[i + 2] = color[2];
  data[i + 3] = color[3];
}

function rectangle(data, width, height, box, color) {
  const left = Math.max(0, box.left);
  const right = Math.min(width - 1, box.left + box.width - 1);
  const top = Math.max(0, box.top);
  const bottom = Math.min(height - 1, box.top + box.height - 1);
  for (let x = left; x <= right; x++) {
    setPixel(data, width, x, top, color);
    setPixel(data, width, x, bottom, color);
  }
  for (let y = top; y <= bottom; y++) {
    setPixel(data, width, left, y, color);
    setPixel(data, width, right, y, color);
  }
}

function renderOverlay(image, kit) {
  const data = Buffer.from(image.data);
  for (const region of kit.regions) {
    if (region.skipped || !region.targetBox) continue;
    const color = region.pass ? [0, 210, 120, 255] : [20, 30, 255, 255];
    for (const point of region.diffPoints || [])
      setPixel(
        data,
        image.width,
        region.targetBox.left + point.x,
        region.targetBox.top + point.y,
        color
      );
    if (!region.pass)
      rectangle(data, image.width, image.height, region.targetBox, [20, 30, 255, 255]);
  }
  if (kit.failures.some((failure) => failure.source === 'dom')) {
    for (const region of kit.regions)
      if (region.targetBox)
        rectangle(data, image.width, image.height, region.targetBox, [20, 30, 255, 255]);
  }
  return { width: image.width, height: image.height, data };
}

function compareScene(image, scene, thresholds = DEFAULT_THRESHOLDS) {
  const whole = rasterFromNativeImage(image);
  const webPane = scene.panes[0];
  if (!webPane) throw Error('Visual scene is missing the Web Components pane');
  const kits = {};
  const overlays = {};
  for (const kitPane of scene.panes.slice(1)) {
    const kit = { name: kitPane.name, pass: scene.issues.length === 0, regions: [], failures: [] };
    if (scene.issues.length)
      kit.failures.push(...scene.issues.map((issue) => ({ ...issue, source: 'dom' })));
    for (const region of scene.regions) {
      const result = compareRegion(whole, whole, webPane, kitPane, region, thresholds);
      if (!result.pass) kit.failures.push(result);
      kit.regions.push(result);
    }
    kit.pass = kit.failures.length === 0;
    kits[kitPane.name] = kit;
    overlays[kitPane.name] = renderOverlay(whole, kit);
  }
  return {
    pass: scene.issues.length === 0 && Object.values(kits).every((kit) => kit.pass),
    thresholds,
    issues: scene.issues,
    kits,
    overlays,
  };
}

function compareRasterRegion(
  web,
  kit,
  webBox,
  kitBox,
  kind = 'surface',
  thresholds = DEFAULT_THRESHOLDS
) {
  const region = {
    name: 'synthetic',
    kind,
    box: { x: webBox.left, y: webBox.top, w: webBox.width, h: webBox.height },
    kitBox,
  };
  return compareRegion(web, kit, { x: 0, y: 0 }, { x: 0, y: 0 }, region, thresholds);
}

module.exports = {
  DEFAULT_THRESHOLDS,
  rasterFromNativeImage,
  clampBox,
  mapBox,
  colorDelta,
  dominantColor,
  featureStats,
  pixelDiff,
  compareRegion,
  compareScene,
  compareRasterRegion,
  renderOverlay,
};
