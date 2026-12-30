import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCardPage } from './cardNavigation';

describe('home widget to page transitions', () => {
  let page: HTMLElement;
  let tile: HTMLElement;
  const skip = vi.fn();
  const transition = vi.fn((update: () => Promise<void>) => {
    const done = Promise.resolve().then(update);
    return {
      updateCallbackDone: done,
      ready: done,
      finished: done.then(() => {}),
      skipTransition: skip,
    };
  });
  beforeEach(() => {
    document.body.innerHTML =
      '<div class="page-container"><div class="home-shell"><div class="current-page"><div data-widget-id="widget"></div></div></div></div>';
    page = document.querySelector('.page-container')!;
    tile = document.querySelector('[data-widget-id]')!;
    vi.spyOn(tile, 'getBoundingClientRect').mockReturnValue(new DOMRect(31, 48, 120, 80));
    Object.defineProperty(document, 'startViewTransition', {
      value: transition,
      configurable: true,
    });
  });
  afterEach(() => {
    document.body.replaceChildren();
    document.documentElement.removeAttribute('data-app-motion');
    Reflect.deleteProperty(document, 'startViewTransition');
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });
  it('moves the transition name from the original tile to its route surface and releases both', async () => {
    let tileName = '';
    transition.mockImplementationOnce((update) => {
      tileName = tile.style.viewTransitionName;
      const done = Promise.resolve().then(update);
      return {
        updateCallbackDone: done,
        ready: done,
        finished: done.then(() => {
          expect(page.style.viewTransitionName).toBe('home-card-page');
        }),
        skipTransition: skip,
      };
    });
    const navigate = vi.fn(async () => {
      tile.remove();
    });
    await openCardPage('widget', navigate);
    await Promise.resolve();
    expect(navigate).toHaveBeenCalledOnce();
    expect(tileName).toBe('home-card-page');
    expect(tile.style.viewTransitionName).toBe('');
    expect(page.style.viewTransitionName).toBe('');
    expect(document.documentElement.hasAttribute('data-home-card-transition')).toBe(false);
    expect(skip).not.toHaveBeenCalled();
  });
  it('retains one temporary background frame until navigation completes', async () => {
    const stage = document.createElement('div');
    stage.className = 'comp-area-stage--wallpaper';
    const video = document.createElement('video');
    video.className = 'home-wallpaper-surface';
    Object.defineProperties(video, {
      videoWidth: { value: 1920 },
      videoHeight: { value: 1080 },
      readyState: { value: 4 },
    });
    stage.append(video);
    page.append(stage);
    const drawImage = vi.fn();
    const prototype: {
      getContext(type: '2d'): Pick<CanvasRenderingContext2D, 'drawImage'> | null;
    } = HTMLCanvasElement.prototype;
    vi.spyOn(prototype, 'getContext').mockReturnValue({ drawImage });
    await openCardPage('widget', async () => {
      expect(stage.querySelectorAll('canvas')).toHaveLength(1);
      expect(video.style.visibility).toBe('hidden');
      tile.remove();
    });
    await Promise.resolve();
    expect(stage.querySelector('canvas')).toBeNull();
    expect(video.style.visibility).toBe('');
    expect(drawImage).toHaveBeenCalledOnce();
  });

  it('does not leave a transition armed after a failed route or cancelled navigation', async () => {
    await openCardPage('widget', async () => true);
    expect(skip).toHaveBeenCalledOnce();
    const failed = vi.fn(async () => {
      throw new Error('route unavailable');
    });
    await expect(openCardPage('widget', failed)).rejects.toThrow('route unavailable');
    expect(failed).toHaveBeenCalledOnce();
    expect(document.documentElement.hasAttribute('data-home-card-transition')).toBe(false);
  });
  it('navigates directly for missing source cards, disabled motion or unavailable browser support', async () => {
    const go = vi.fn(async () => {});
    await openCardPage('missing', go);
    document.documentElement.setAttribute('data-app-motion', 'reduce');
    await openCardPage('widget', go);
    Reflect.deleteProperty(document, 'startViewTransition');
    await openCardPage('widget', go);
    expect(go).toHaveBeenCalledTimes(3);
    expect(transition).not.toHaveBeenCalled();
  });
});
