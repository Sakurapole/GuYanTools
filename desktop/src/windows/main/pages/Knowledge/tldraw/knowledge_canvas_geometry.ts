export interface CanvasBounds {
  id: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type CanvasAlignCommand = 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom';
export type CanvasDistributionAxis = 'horizontal' | 'vertical';
export interface CanvasGuide {
  axis: 'x' | 'y';
  position: number;
  from: number;
  to: number;
}

export function alignBounds(
  bounds: CanvasBounds[],
  command: CanvasAlignCommand
): Map<string, { dx: number; dy: number }> {
  const result = new Map<string, { dx: number; dy: number }>();
  if (bounds.length < 2) return result;

  const minX = Math.min(...bounds.map((item) => item.minX));
  const maxX = Math.max(...bounds.map((item) => item.maxX));
  const minY = Math.min(...bounds.map((item) => item.minY));
  const maxY = Math.max(...bounds.map((item) => item.maxY));
  const targetX = command === 'left' ? minX : command === 'right' ? maxX : (minX + maxX) / 2;
  const targetY = command === 'top' ? minY : command === 'bottom' ? maxY : (minY + maxY) / 2;

  for (const item of bounds) {
    const dx = command === 'left'
      ? targetX - item.minX
      : command === 'right'
        ? targetX - item.maxX
        : command === 'center-x'
          ? targetX - (item.minX + item.maxX) / 2
          : 0;
    const dy = command === 'top'
      ? targetY - item.minY
      : command === 'bottom'
        ? targetY - item.maxY
        : command === 'center-y'
          ? targetY - (item.minY + item.maxY) / 2
          : 0;
    result.set(item.id, { dx, dy });
  }
  return result;
}

export function distributeBounds(
  bounds: CanvasBounds[],
  axis: CanvasDistributionAxis
): Map<string, { dx: number; dy: number }> {
  const result = new Map(bounds.map((item) => [item.id, { dx: 0, dy: 0 }]));
  if (bounds.length < 3) return result;

  const horizontal = axis === 'horizontal';
  const ordered = [...bounds].sort((a, b) =>
    (horizontal ? a.minX - b.minX : a.minY - b.minY) || a.id.localeCompare(b.id)
  );
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const start = horizontal ? first.minX : first.minY;
  const end = horizontal ? last.maxX : last.maxY;
  const totalSize = ordered.reduce(
    (sum, item) => sum + (horizontal ? item.maxX - item.minX : item.maxY - item.minY),
    0
  );
  const gap = (end - start - totalSize) / (ordered.length - 1);
  let cursor = start;
  for (const item of ordered) {
    const itemStart = horizontal ? item.minX : item.minY;
    const delta = cursor - itemStart;
    result.set(item.id, horizontal ? { dx: delta, dy: 0 } : { dx: 0, dy: delta });
    cursor += (horizontal ? item.maxX - item.minX : item.maxY - item.minY) + gap;
  }
  return result;
}

export function findSnapGuides(
  active: CanvasBounds,
  others: CanvasBounds[],
  threshold: number
): { dx: number; dy: number; guides: CanvasGuide[] } {
  const xCandidates = [active.minX, (active.minX + active.maxX) / 2, active.maxX];
  const yCandidates = [active.minY, (active.minY + active.maxY) / 2, active.maxY];
  const xTargets = others.filter((item) => item.id !== active.id).flatMap((item) => [
    { position: item.minX, from: item.minY, to: item.maxY },
    { position: (item.minX + item.maxX) / 2, from: item.minY, to: item.maxY },
    { position: item.maxX, from: item.minY, to: item.maxY },
  ]);
  const yTargets = others.filter((item) => item.id !== active.id).flatMap((item) => [
    { position: item.minY, from: item.minX, to: item.maxX },
    { position: (item.minY + item.maxY) / 2, from: item.minX, to: item.maxX },
    { position: item.maxY, from: item.minX, to: item.maxX },
  ]);

  const bestX = nearestSnap(xCandidates, xTargets, threshold);
  const bestY = nearestSnap(yCandidates, yTargets, threshold);
  return {
    dx: bestX?.delta ?? 0,
    dy: bestY?.delta ?? 0,
    guides: [
      ...(bestX ? [{ axis: 'x' as const, position: bestX.position, from: bestX.from, to: bestX.to }] : []),
      ...(bestY ? [{ axis: 'y' as const, position: bestY.position, from: bestY.from, to: bestY.to }] : []),
    ],
  };
}

function nearestSnap(
  candidates: number[],
  targets: Array<{ position: number; from: number; to: number }>,
  threshold: number
) {
  let nearest: { delta: number; position: number; from: number; to: number } | null = null;
  for (const candidate of candidates) {
    for (const target of targets) {
      const delta = target.position - candidate;
      if (Math.abs(delta) > threshold || (nearest && Math.abs(delta) >= Math.abs(nearest.delta))) continue;
      nearest = { delta, position: target.position, from: target.from, to: target.to };
    }
  }
  return nearest;
}
