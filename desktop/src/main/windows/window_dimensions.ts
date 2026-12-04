export const MAIN_WINDOW_BOUNDS = {
  width: 1366,
  height: 768,
} as const;

export function createSplashWindowBounds() {
  return { ...MAIN_WINDOW_BOUNDS };
}
