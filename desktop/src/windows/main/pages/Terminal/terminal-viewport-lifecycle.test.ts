import { describe, expect, it } from 'vitest';
import { restoreTerminalViewport } from './terminal-viewport-lifecycle';

describe('restoreTerminalViewport', () => {
  it('does not fit or resize a hidden zero-sized viewport', () => {
    const calls: string[] = [];
    const restored = restoreTerminalViewport(
      { width: 0, height: 0 },
      () => calls.push('fit'),
      () => calls.push('bottom'),
      () => calls.push('resize')
    );

    expect(restored).toBe(false);
    expect(calls).toEqual([]);
  });

  it('fits, returns the terminal to the live bottom, then resizes the session', () => {
    const calls: string[] = [];
    const restored = restoreTerminalViewport(
      { width: 800, height: 500 },
      () => calls.push('fit'),
      () => calls.push('bottom'),
      () => calls.push('resize')
    );

    expect(restored).toBe(true);
    expect(calls).toEqual(['fit', 'bottom', 'resize']);
  });
});
