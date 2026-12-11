export function getHomeGridGeometry(
  viewportWidth: number,
  unit: number,
  gap: number,
  padding: number,
  items: ReadonlyArray<{ col: number; colSpan: number }>,
  minimumColumns?: number
) {
  const cell = unit + gap;
  const firstCol = items.length ? Math.min(...items.map((item) => item.col)) : 1;
  const lastCol = items.length ? Math.max(...items.map((item) => item.col + item.colSpan - 1)) : 1;
  const occupiedWidth = (lastCol - firstCol + 1) * cell - gap;
  const gridWidth =
    minimumColumns === undefined
      ? occupiedWidth + 2 * padding
      : minimumColumns * cell - gap + 2 * padding;
  const width = Math.max(viewportWidth, gridWidth);
  return { width, offset: (width - occupiedWidth) / 2 - (firstCol - 1) * cell };
}
