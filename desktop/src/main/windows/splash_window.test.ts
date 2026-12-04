import { describe, expect, it } from 'vitest';
import { createSplashWindowBounds, MAIN_WINDOW_BOUNDS } from './window_dimensions';

describe('splash window bounds', () => {
  it('uses the same initial dimensions as the main window', () => {
    expect(createSplashWindowBounds()).toEqual(MAIN_WINDOW_BOUNDS);
  });
});
