interface Point {
  x: number;
  y: number;
}
interface Size {
  width: number;
  height: number;
}
type Box = Point & Size;
interface Range {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function contains(range: Range, point: Point) {
  return (
    range.left <= point.x &&
    point.x <= range.right &&
    range.top <= point.y &&
    point.y <= range.bottom
  );
}

function squaredDistance(a: Point, b: Point) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

// A card is fully on screen for a rectangular range of canvas translations.
// At each x boundary, sweep the y intervals in start-before-end order so cards
// that exactly fit edge-to-edge count together. Include the current x and y
// to find the closest solution in a tie. O(n²) time, O(n) space, independent
// of the distance between clusters.
function mostOverlaps(ranges: Range[], current: Point) {
  const xs = new Set([current.x]);
  const events: { y: number; delta: number; range?: Range }[] = [{ y: current.y, delta: 0 }];
  for (const range of ranges) {
    xs.add(range.left);
    xs.add(range.right);
    events.push({ y: range.top, delta: 1, range }, { y: range.bottom, delta: -1, range });
  }
  events.sort((a, b) => a.y - b.y || b.delta - a.delta);
  let best = current;
  let maximum = 0;
  let distance = Infinity;
  for (const x of xs) {
    let count = 0;
    for (const { y, delta, range } of events) {
      if (range && (x < range.left || x > range.right)) continue;
      count += delta;
      if (delta < 0 || count < maximum) continue;
      const next = squaredDistance({ x, y }, current);
      if (count > maximum || next < distance) {
        maximum = count;
        best = { x, y };
        distance = next;
      }
    }
  }
  return best;
}

// Slide the framed group just enough to clear the movable category button.
// Keep every card in the winning group on screen, even if there is no perfect gap.
export function clearFloatingControl(
  offset: Point,
  boxes: readonly Box[],
  viewport: Size,
  control?: Box
): Point {
  if (!control) return offset;
  const covered = (box: Box, point: Point) =>
    box.x + point.x < control.x + control.width &&
    box.x + box.width + point.x > control.x &&
    box.y + point.y < control.y + control.height &&
    box.y + box.height + point.y > control.y;

  const overlap = boxes.filter((box) => covered(box, offset));
  if (!overlap.length) return offset;
  let best = offset;
  let collisions = overlap.length;
  let distance = Infinity;
  for (const box of overlap) {
    for (const candidate of [
      { x: control.x - box.x - box.width, y: offset.y },
      { x: control.x + control.width - box.x, y: offset.y },
      { x: offset.x, y: control.y - box.y - box.height },
      { x: offset.x, y: control.y + control.height - box.y },
    ]) {
      let blocked = 0;
      for (const tile of boxes) {
        const x = tile.x + candidate.x;
        const y = tile.y + candidate.y;
        if (
          x < 0 ||
          y < 0 ||
          x + tile.width > viewport.width ||
          y + tile.height > viewport.height
        ) {
          blocked = Infinity;
          break;
        }
        if (covered(tile, candidate)) blocked++;
      }
      const d = squaredDistance(offset, candidate);
      if (
        blocked < collisions ||
        (blocked === collisions && blocked < overlap.length && d < distance)
      ) {
        best = candidate;
        distance = d;
        collisions = blocked;
      }
    }
  }
  return best;
}

export function locateWallCards(
  boxes: readonly Box[],
  viewport: Size,
  current: Point,
  control?: Box
): Point | undefined {
  if (!boxes.length || viewport.width <= 0 || viewport.height <= 0) return;
  const fitting = boxes.filter((b) => b.width <= viewport.width && b.height <= viewport.height);
  // When every widget is larger than the window, maximize the number of
  // visible centers, so even an oversized lone widget can always be found.
  const candidates = fitting.length
    ? fitting
    : boxes.map((b) => ({
        x: b.x + b.width / 2,
        y: b.y + b.height / 2,
        width: 0,
        height: 0,
      }));
  const ranges = candidates.map((b) => ({
    left: -b.x,
    right: viewport.width - b.width - b.x,
    top: -b.y,
    bottom: viewport.height - b.height - b.y,
  }));
  const nearest = mostOverlaps(ranges, current);
  const group = candidates.filter((_, i) => contains(ranges[i], nearest));
  const extent = group.reduce(
    (bounds, b) => ({
      left: Math.min(bounds.left, b.x),
      top: Math.min(bounds.top, b.y),
      right: Math.max(bounds.right, b.x + b.width),
      bottom: Math.max(bounds.bottom, b.y + b.height),
    }),
    { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  );
  const center = {
    x: Math.round((viewport.width - extent.left - extent.right) / 2),
    y: Math.round((viewport.height - extent.top - extent.bottom) / 2),
  };
  return clearFloatingControl(center, group, viewport, control);
}
