export type SplashAnimationPhase = 'scatter' | 'forming' | 'ready';

export const SPLASH_SCATTER_END_MS = 520;
export const SPLASH_VERSION_FADE_IN_MS = 360;
export const SPLASH_FORMATION_READY_MS = 2550;
export const SPLASH_EXIT_FADE_DELAY_MS = 260;
export const SPLASH_EXIT_DURATION_MS = 910;

export function getSplashAnimationPhase(elapsedMs: number): SplashAnimationPhase {
  if (elapsedMs < SPLASH_SCATTER_END_MS) return 'scatter';
  if (elapsedMs < SPLASH_FORMATION_READY_MS) return 'forming';
  return 'ready';
}

export function getSplashLoadingProgress(elapsedMs: number): number {
  const raw = Math.max(0, Math.min(elapsedMs / SPLASH_FORMATION_READY_MS, 1));
  const eased = 1 - (1 - raw) ** 2.3;
  return Math.round(eased * 100);
}

export function getSplashLoadingStatus(
  percent: number,
  options?: { isEntering?: boolean; isExiting?: boolean }
): string {
  if (options?.isExiting || options?.isEntering) {
    return 'Launching GY Tools...';
  }
  if (percent < 34) {
    return 'Initializing kernel...';
  }
  if (percent < 72) {
    return 'Building 3D shaders...';
  }
  if (percent < 100) {
    return 'Starting GY Tools...';
  }
  return 'Ready';
}

export function shouldRevealSplashVersion(elapsedMs: number): boolean {
  return elapsedMs >= SPLASH_VERSION_FADE_IN_MS;
}

export function formatSplashVersionTag(rawVersion?: string | null): string {
  const trimmed = rawVersion?.trim() ?? '';
  if (!trimmed) return 'v0.1.0';
  return trimmed.startsWith('v') || trimmed.startsWith('V')
    ? `v${trimmed.slice(1)}`
    : `v${trimmed}`;
}

export function getSplashExitProgress(elapsedMs: number): number {
  return Math.max(0, Math.min(elapsedMs / SPLASH_EXIT_DURATION_MS, 1));
}

export function getSplashWindowExitOpacity(elapsedMs: number): number {
  if (elapsedMs <= SPLASH_EXIT_FADE_DELAY_MS) return 1;
  if (elapsedMs >= SPLASH_EXIT_DURATION_MS) return 0;
  const fadeSpan = Math.max(1, SPLASH_EXIT_DURATION_MS - SPLASH_EXIT_FADE_DELAY_MS);
  const t = Math.max(0, Math.min((elapsedMs - SPLASH_EXIT_FADE_DELAY_MS) / fadeSpan, 1));
  const eased = t * t * (3 - 2 * t);
  return Math.max(0, Math.min(1, 1 - eased));
}
