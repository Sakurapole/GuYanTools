export type SplashAnimationPhase = 'scatter' | 'forming' | 'ready';

export const SPLASH_FORMATION_READY_MS = 3400;
export const SPLASH_EXIT_DURATION_MS = 1450;

export function getSplashAnimationPhase(elapsedMs: number): SplashAnimationPhase {
  if (elapsedMs < 650) return 'scatter';
  if (elapsedMs < SPLASH_FORMATION_READY_MS) return 'forming';
  return 'ready';
}

export function getSplashExitProgress(elapsedMs: number): number {
  return Math.max(0, Math.min(elapsedMs / SPLASH_EXIT_DURATION_MS, 1));
}
