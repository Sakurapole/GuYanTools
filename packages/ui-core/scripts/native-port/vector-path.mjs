import assert from 'node:assert/strict';

// These limits apply to one icon, including implicit commands and all contours.
const maxPoints = 512;
const tau = 2 * Math.PI;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];

// Scan in place: never skip unrecognised bytes, even between two valid numbers.
function scanner(d) {
  const number = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  const flag = /[01]/y;
  let i = 0,
    first = true;
  function space() {
    while (i < d.length && /[ \r\n\t]/.test(d[i])) i++;
  }
  function value(pattern = number) {
    space();
    if (!first && d[i] === ',') {
      i++;
      space();
    }
    first = false;
    pattern.lastIndex = i;
    const match = pattern.exec(d);
    assert.ok(match, `invalid SVG ${pattern === flag ? 'arc flag' : 'number'} at ${i}`);
    i = pattern.lastIndex;
    const n = Number(match[0]);
    assert.ok(
      Number.isFinite(n) && (n !== 0 || !/[1-9]/.test(match[0].split(/[eE]/)[0])),
      'non-finite or underflowed SVG number'
    );
    return n;
  }
  return {
    value,
    flag: () => value(flag),
    command(previous) {
      space();
      if (i === d.length) return null;
      if (/[MLHVQCAZ]/i.test(d[i])) {
        first = true;
        return d[i++];
      }
      assert.ok(previous && /[+.,\d-]/.test(d[i]), `unsupported SVG path at ${i}`);
      return previous;
    },
  };
}

// Bound chord error by max(|P"|) / (8 * steps^2). This works for inflections
// and collinear reversals too, without unbounded recursive subdivision.
function bezier(points, sample) {
  const degree = points.length - 1;
  let acceleration = 0;
  for (let i = 1; i < degree; i++) {
    const delta = (k) => points[i - 1][k] - 2 * points[i][k] + points[i + 1][k];
    acceleration = Math.max(acceleration, degree * (degree - 1) * Math.hypot(delta(0), delta(1)));
  }
  sample(acceleration, (t) => {
    let row = points;
    while (row.length > 1) {
      row = row
        .slice(1)
        .map(([x, y], i) => [(1 - t) * row[i][0] + t * x, (1 - t) * row[i][1] + t * y]);
    }
    return row[0];
  });
}

// SVG endpoint-to-center conversion, in the rotated unit ellipse frame.
function arc(from, to, rx, ry, degrees, large, sweep, view, check, sample) {
  assert.ok(
    rx >= 0 && ry >= 0 && rx <= view && ry <= view && Math.abs(degrees) <= 3600,
    'invalid SVG arc'
  );
  if (!rx || !ry) return; // SVG treats a zero radius as a straight line.
  const phi = ((degrees % 360) * Math.PI) / 180;
  const cos = Math.cos(phi),
    sin = Math.sin(phi);
  const dx = (from[0] - to[0]) / 2,
    dy = (from[1] - to[1]) / 2;
  let x = (cos * dx + sin * dy) / rx,
    y = (-sin * dx + cos * dy) / ry;
  let r = Math.hypot(x, y);
  assert.ok(Number.isFinite(r) && r > 0, 'invalid SVG arc endpoints');
  if (r > 1) {
    rx *= r;
    ry *= r;
    x /= r;
    y /= r;
    r = 1;
  }
  assert.ok(rx <= view && ry <= view, 'corrected SVG radii exceed viewBox');
  const k = ((large === sweep ? -1 : 1) * Math.sqrt(1 - r * r)) / r;
  const cx = k * y,
    cy = -k * x;
  const start = Math.atan2(y - cy, x - cx);
  const short = 2 * Math.asin(r);
  const angle = large ? tau - short : short;
  const sign = sweep ? 1 : -1;
  function at(a) {
    const u = rx * (cx + Math.cos(a)),
      v = ry * (cy + Math.sin(a));
    return [from[0] - dx + cos * u - sin * v, from[1] - dy + sin * u + cos * v];
  }
  // Check the actual extrema, not just the sampled vertices: a thin excursion
  // beyond the viewBox can lie entirely between two adjacent samples.
  for (const axis of [Math.atan2(-sin * ry, cos * rx), Math.atan2(cos * ry, sin * rx)]) {
    for (const a of [axis, axis + Math.PI]) {
      if ((((sign * (a - start)) % tau) + tau) % tau <= angle) check(at(a), true);
    }
  }
  sample(Math.max(rx, ry) * angle * angle, (t) => at(start + sign * angle * t));
}

// One monochrome SVG path. Coordinates and the stroke width stay in viewBox
// units. Open contours close implicitly only for fill, never for stroke.
export function lowerPath({ d, view, stroke = 0, fill = false }) {
  assert.ok(typeof d === 'string' && d.length > 0 && d.length <= 4096, 'invalid SVG path length');
  assert.ok(Number.isFinite(view) && view >= 1 && view <= 4096, 'invalid SVG viewBox');
  assert.ok(
    typeof fill === 'boolean' &&
      Number.isFinite(stroke) &&
      stroke <= view &&
      ((stroke === 0 && fill) || stroke >= view / 100000),
    'invalid SVG fill or stroke'
  );
  const input = scanner(d);
  const paths = [];
  let cursor = [0, 0],
    path,
    start,
    repeat,
    commands = 0,
    count = 0;
  function check(point, computed = false) {
    const margin = stroke / 2 - (computed ? view * 1e-12 : 0);
    assert.ok(
      point.every((n) => Number.isFinite(n) && n >= margin && n <= view - margin),
      'SVG point outside viewBox'
    );
    return point;
  }
  function push(point) {
    assert.ok(++count <= maxPoints, 'SVG point limit exceeded');
    const rounded = check(
      point.map((n) => Number(n.toFixed(5))),
      true
    );
    if (!path.points.length || !same(path.points.at(-1), rounded)) path.points.push(rounded);
  }
  function begin(point) {
    assert.ok(paths.length < 16, 'SVG subpath limit exceeded');
    start = point;
    path = { points: [], closed: false };
    paths.push(path);
    push(point);
  }
  function sample(acceleration, at) {
    const steps = Math.max(2, Math.ceil(Math.sqrt(acceleration / (8 * (view / 512)))));
    assert.ok(Number.isFinite(steps) && count + steps <= maxPoints, 'SVG point limit exceeded');
    for (let i = 1; i < steps; i++) push(check(at(i / steps), true));
  }
  for (;;) {
    const cmd = input.command(repeat);
    if (!cmd) break;
    assert.ok(++commands <= 128, 'SVG command limit exceeded');
    const op = cmd.toUpperCase();
    const relative = cmd !== op;
    assert.ok(paths.length || op === 'M', 'SVG path must start with moveto');
    repeat = cmd;
    const coord = (k) => input.value() + (relative ? cursor[k] : 0);
    const pair = () => check([coord(0), coord(1)]);
    if (op === 'M') {
      cursor = pair();
      begin(cursor);
      repeat = relative ? 'l' : 'L';
      continue;
    }
    if (op === 'Z') {
      assert.ok(!path.closed && path.points.length > 1, 'invalid SVG closepath');
      path.closed = true;
      cursor = start;
      repeat = null;
      continue;
    }
    if (path.closed) begin(cursor);
    let end;
    if (op === 'C' || op === 'Q') {
      const controls = op === 'C' ? [pair(), pair()] : [pair()];
      end = pair();
      bezier([cursor, ...controls, end], sample);
    } else {
      if (op === 'A') {
        const rx = input.value(),
          ry = input.value(),
          degrees = input.value();
        const large = input.flag(),
          sweep = input.flag();
        end = pair();
        arc(cursor, end, rx, ry, degrees, large, sweep, view, check, sample);
      } else if (op === 'H') end = check([coord(0), cursor[1]]);
      else if (op === 'V') end = check([cursor[0], coord(1)]);
      else end = pair();
      assert.ok(!same(cursor, end), 'zero-length SVG segment');
    }
    push(end);
    cursor = end;
  }
  assert.ok(paths.length && paths.every((p) => p.points.length >= 2), 'empty SVG subpath');
  if (!stroke) {
    const hasArea = ({ points: [[x, y], [u, v], ...rest] }) =>
      rest.some(([a, b]) => (u - x) * (b - y) !== (v - y) * (a - x));
    assert.ok(paths.some(hasArea), 'SVG fill needs a non-collinear contour');
  }
  return { view, stroke, fill, paths };
}
