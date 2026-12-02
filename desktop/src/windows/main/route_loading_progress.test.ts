import { describe, expect, it } from 'vitest';
import { getRouteLoadingProgress } from './route_loading_progress';

describe('route loading progress', () => {
  it('starts at zero and advances smoothly without reaching completion before navigation', () => {
    expect(getRouteLoadingProgress(0)).toBe(0);
    expect(getRouteLoadingProgress(250)).toBeGreaterThan(0);
    expect(getRouteLoadingProgress(900)).toBeGreaterThan(getRouteLoadingProgress(250));
    expect(getRouteLoadingProgress(900)).toBeLessThan(100);
  });

  it('caps the simulated progress below completion for slow routes', () => {
    expect(getRouteLoadingProgress(60_000)).toBe(90);
  });
});
