import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFrameLoop } from './frame_loop';

describe('createFrameLoop', () => {
  afterEach(() => vi.restoreAllMocks());

  it('cancels the scheduled frame after dispose', () => {
    let callback: FrameRequestCallback | undefined;
    const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((next) => {
      callback = next;
      return 7;
    });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const render = vi.fn();
    const dispose = createFrameLoop(render);
    expect(request).toHaveBeenCalledOnce();
    dispose();
    expect(cancel).toHaveBeenCalledWith(7);
    callback?.(16);
    expect(render).not.toHaveBeenCalled();
  });
});
