// Subpixel edge extraction for host-owned media surfaces. No plugin code runs here.
// Output is a packed list of subpixel polylines. No media-specific coordinates.
export function traceContours(rgba: Uint8ClampedArray, w: number, h: number) {
  const n = w * h;
  const strength = new Float32Array(n);
  const nx = new Float32Array(n);
  const ny = new Float32Array(n);
  const tmp = new Float32Array(n);
  const low = new Float32Array(n);
  const hist = new Uint32Array(256);

  // Separable low pass followed by a central difference. Keep the gradient
  // of the strongest channel so that equal-luminance color boundaries survive.
  for (let c = 0; c < 3; c++) {
    for (let i = 2; i < n - 2; i++) {
      const k = 4 * i + c;
      tmp[i] = (rgba[k - 8] + rgba[k + 8] + 4 * (rgba[k - 4] + rgba[k + 4]) + 6 * rgba[k]) / 16;
    }
    for (let i = w * 2; i < n - w * 2; i++) {
      low[i] = (tmp[i - 2 * w] + tmp[i + 2 * w] + 4 * (tmp[i - w] + tmp[i + w]) + 6 * tmp[i]) / 16;
    }
    for (let i = w * 3; i < n - w * 3; i++) {
      const x = low[i + 1] - low[i - 1];
      const y = low[i + w] - low[i - w];
      const s = x * x + y * y;
      if (s > strength[i]) {
        strength[i] = s;
        nx[i] = x;
        ny[i] = y;
      }
    }
  }
  for (let y = 3; y < h - 3; y++) {
    const end = (y + 1) * w;
    strength.fill(0, y * w, y * w + 3);
    strength.fill(0, end - 3, end);
  }
  let live = 0;
  for (let i = 0; i < n; i++) {
    const m = Math.sqrt(strength[i]);
    strength[i] = m;
    if (m > 0.9) {
      nx[i] /= m;
      ny[i] /= m;
      hist[Math.min(255, m | 0)]++;
      live++;
    }
  }
  let top = 255;
  for (let count = 0; top > 1; top--) {
    count += hist[top];
    if (count >= Math.min(n * 0.023, live * 0.12)) break;
  }
  // Keep weak connecting pixels. Reject them later if they form short chains.
  const cutoff = Math.max(1.05, Math.min(7, top * 0.075));
  const candidates = new Uint8Array(n);
  const bins: number[][] = Array.from({ length: 256 }, (): number[] => []);
  const px = tmp,
    py = low;
  for (let y = 3; y < h - 3; y++) {
    for (let x = 3, i = y * w + x; x < w - 3; x++, i++) {
      const g = strength[i];
      if (g < cutoff) continue;
      const ax = Math.abs(nx[i]),
        ay = Math.abs(ny[i]);
      const sx = nx[i] > 0 ? 1 : -1,
        sy = ny[i] > 0 ? w : -w;
      const a = ax > ay ? sx : sy,
        b = ax > ay ? sy : sx;
      const r = ax > ay ? ay / ax : ax / ay;
      const left = strength[i - a] * (1 - r) + strength[i - a - b] * r;
      const right = strength[i + a] * (1 - r) + strength[i + a + b] * r;
      if (g < left || g <= right) continue;
      // Fit a parabola through the ridge. The resulting fractional pixel
      // locations turn diagonal stair steps into a smooth thin pen stroke.
      const d = (0.5 * (right - left)) / (2 * g - left - right) / Math.max(ax, ay);
      px[i] = x + 0.5 + nx[i] * d;
      py[i] = y + 0.5 + ny[i] * d;
      candidates[i] = 1;
      bins[Math.min(255, g | 0)].push(i);
    }
  }
  const neighbors: number[] = [];
  for (let r = 1; r <= 2; r++) {
    for (let y = -r; y <= r; y++) {
      for (let x = -r; x <= r; x++) {
        if (Math.max(Math.abs(x), Math.abs(y)) === r) neighbors.push(y * w + x);
      }
    }
  }

  // Trace both tangents from each strong seed. Permit a one-pixel gap only
  // when the two sides have compatible tangent directions.
  function extend(i: number, sign: number, chain: number[]) {
    let ux = -ny[i] * sign,
      uy = nx[i] * sign;
    while (chain.length < candidates.length) {
      let best = -1,
        score = -0.65,
        dx = 0,
        dy = 0;
      for (let k = 0; k < neighbors.length; k++) {
        if (k === 8 && best >= 0) break;
        const j = i + neighbors[k];
        if (!candidates[j]) continue;
        const x = px[j] - px[i],
          y = py[j] - py[i];
        const dist = Math.sqrt(x * x + y * y);
        if (dist < 0.24 || dist > 2.72) continue;
        const forward = (x * ux + y * uy) / dist;
        const align = Math.abs(nx[i] * nx[j] + ny[i] * ny[j]);
        const next = Math.abs(x * ny[j] - y * nx[j]) / dist;
        if (forward < 0.36 || align < 0.43 || next < 0.35) continue;
        if (k >= 8 && (align < 0.82 || forward < 0.83 || next < 0.79)) continue;
        const s = forward * 1.35 + align + next - dist * 0.42 + Math.min(0.25, strength[j] * 0.003);
        if (s > score) {
          best = j;
          score = s;
          dx = x / dist;
          dy = y / dist;
        }
      }
      if (best < 0) break;
      i = best;
      chain.push(i);
      candidates[i] = 0;
      const dir = -ny[i] * dx + nx[i] * dy >= 0 ? 1 : -1;
      ux = 0.3 * dx - 0.7 * ny[i] * dir;
      uy = 0.3 * dy + 0.7 * nx[i] * dir;
    }
  }

  const chains = [];
  const scale = Math.max(0.45, Math.max(w, h) / 1600);
  const reference = Math.min(42, Math.max(3, top * 0.65));
  for (let b = 255; b >= 1; b--) {
    for (const seed of bins[b]) {
      if (!candidates[seed]) continue;
      candidates[seed] = 0;
      const ids: number[] = [];
      extend(seed, 1, ids);
      ids.reverse();
      ids.push(seed);
      extend(seed, -1, ids);
      const count = ids.length;
      if (count < 3) continue;
      let len = 0,
        sum = 0,
        smooth = 0;
      for (let j = 0; j < count; j++) {
        const i = ids[j],
          p = ids[j - 1];
        sum += strength[i];
        if (!j) continue;
        const dx = px[i] - px[p],
          dy = py[i] - py[p];
        len += Math.sqrt(dx * dx + dy * dy);
        smooth += Math.abs(nx[i] * nx[p] + ny[i] * ny[p]);
      }
      const L = len / scale;
      const contrast = ((0.79 * sum) / count + 0.21 * strength[seed]) / reference;
      const importance =
        Math.log(1.25 + L * 0.115) *
        Math.pow(contrast, 0.86) *
        Math.max(0.56, (smooth / (count - 1) - 0.58) * 2.5);
      if (L < 2.8 || importance < 0.13) continue;
      // A light 5-tap filter along the contour removes the last pixel jitter.
      const pts = [];
      let arc = 0,
        lx = 0,
        ly = 0;
      for (let j = 0; j < count; j++) {
        const a = ids[Math.max(0, j - 2)],
          b = ids[Math.max(0, j - 1)],
          c = ids[j];
        const d = ids[Math.min(count - 1, j + 1)],
          e = ids[Math.min(count - 1, j + 2)];
        const end = j === 0 || j === count - 1;
        const x = end ? px[c] : (px[a] + 4 * px[b] + 6 * px[c] + 4 * px[d] + px[e]) / 16;
        const y = end ? py[c] : (py[a] + 4 * py[b] + 6 * py[c] + 4 * py[d] + py[e]) / 16;
        const dl = Math.sqrt((x - lx) ** 2 + (y - ly) ** 2);
        if (!end && dl < 1.45 * scale) continue;
        if (j) arc += dl;
        pts.push(
          x,
          y,
          arc,
          (strength[a] + 2 * strength[b] + 2 * strength[c] + 2 * strength[d] + strength[e]) /
            (8 * reference)
        );
        lx = x;
        ly = y;
      }
      chains.push({ pts, importance, contrast, arc });
    }
  }
  chains.sort((a, b) => b.importance - a.importance);
  const total = chains.reduce((sum, line) => sum + line.pts.length + 4, 0);
  const packed = new Float32Array(total);
  let p = 0;
  for (const line of chains) {
    packed[p++] = line.pts.length;
    packed[p++] = line.importance;
    packed[p++] = line.contrast;
    packed[p++] = line.arc;
    packed.set(line.pts, p);
    p += line.pts.length;
  }
  return { w, h, packed };
}
