const ROUTE_PROGRESS_CAP = 90;
const ROUTE_PROGRESS_TIME_CONSTANT_MS = 900;

export function getRouteLoadingProgress(elapsedMs: number): number {
  if (elapsedMs <= 0) return 0;

  const progress =
    ROUTE_PROGRESS_CAP * (1 - Math.exp(-elapsedMs / ROUTE_PROGRESS_TIME_CONSTANT_MS));
  return Math.min(ROUTE_PROGRESS_CAP, Math.round(progress));
}
