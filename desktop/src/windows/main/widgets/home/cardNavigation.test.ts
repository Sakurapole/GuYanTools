import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { installCardNavigation, openCardPage } from './cardNavigation';

describe('page card transitions', () => {
  let page: HTMLElement;
  let tile: HTMLElement;
  let router: Router;
  let dispose: () => void;
  const skip = vi.fn();
  const frames: string[] = [];
  function record() {
    const name = tile.style.viewTransitionName || page.style.viewTransitionName;
    expect(name).toBe('home-card-page');
    frames.push(
      document.documentElement.dataset.homeCardTransition +
        (tile.style.viewTransitionName ? ':tile' : ':page')
    );
  }
  const transition = vi.fn((update: () => Promise<void>) => {
    record();
    const done = Promise.resolve().then(update);
    return {
      updateCallbackDone: done,
      ready: done,
      finished: done.then(() => {
        if (!skip.mock.calls.length) record();
      }),
      skipTransition: skip,
    };
  });
  beforeEach(async () => {
    frames.length = 0;
    document.body.innerHTML =
      '<div class="page-container"><div class="home-shell"><div class="current-page"><div data-widget-id="widget"></div></div></div></div>';
    page = document.querySelector('.page-container')!;
    tile = document.querySelector('[data-widget-id]')!;
    vi.spyOn(tile, 'getBoundingClientRect').mockReturnValue(new DOMRect(31, 48, 120, 80));
    Object.defineProperty(document, 'startViewTransition', {
      value: transition,
      configurable: true,
    });
    router = createRouter({
      history: createMemoryHistory(),
      routes: ['/home', '/music', '/settings'].map((path) => ({ path, component: {} })),
    });
    await router.push('/home');
    const home = page.firstElementChild!;
    router.afterEach((to, _, failure) => {
      if (!failure)
        page.replaceChildren(to.path === '/home' ? home : document.createElement('main'));
    });
    dispose = installCardNavigation(router, () => page);
  });
  afterEach(() => {
    dispose();
    document.body.replaceChildren();
    document.documentElement.removeAttribute('data-app-motion');
    Reflect.deleteProperty(document, 'startViewTransition');
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  async function settled() {
    await Promise.all(transition.mock.results.map(({ value }) => value?.finished));
    expect(tile.style.viewTransitionName || '').toBe('');
    expect(page.style.viewTransitionName || '').toBe('');
    expect(document.documentElement.hasAttribute('data-home-card-transition')).toBe(false);
  }

  it('expands the clicked tile and returns to that tile, including after in-page navigation', async () => {
    await openCardPage('widget', () => router.push('/music?player=fullscreen'));
    await settled();
    await router.replace('/music');
    await router.push('/home');
    await settled();
    expect(frames).toEqual(['open:tile', 'open:page', 'switch:page', 'return:tile']);
    expect(skip).not.toHaveBeenCalled();
  });

  it('uses the visible route tile from a tab and switches full cards between other pages', async () => {
    tile.dataset.widgetRoute = '/music';
    await router.push('/music');
    await settled();
    await router.push('/settings');
    await settled();
    await router.push('/home');
    await settled();
    expect(frames).toEqual([
      'open:tile',
      'open:page',
      'switch:page',
      'switch:page',
      'switch:page',
      'switch:page',
    ]);
  });

  it('falls back to page cards if the original tile went offscreen', async () => {
    await openCardPage('widget', () => router.push('/music'));
    await settled();
    vi.mocked(tile.getBoundingClientRect).mockReturnValue(new DOMRect(-310, 48, 120, 80));
    await router.push('/home');
    await settled();
    expect(frames.slice(-2)).toEqual(['switch:page', 'switch:page']);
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
    router.beforeResolve(() => {
      expect(stage.querySelectorAll('canvas')).toHaveLength(1);
      expect(video.style.visibility).toBe('hidden');
    });
    await openCardPage('widget', () => router.push('/music'));
    await settled();
    expect(stage.querySelector('canvas')).toBeNull();
    expect(video.style.visibility).toBe('');
    expect(drawImage).toHaveBeenCalledOnce();
  });

  it('does not leave a transition armed after a failed guard or cancelled navigation', async () => {
    const unblock = router.beforeResolve(() => false);
    await openCardPage('widget', () => router.push('/music'));
    await settled();
    expect(skip).toHaveBeenCalledOnce();
    unblock();
    router.onError(() => {});
    router.beforeResolve(() => {
      throw new Error('route unavailable');
    });
    await expect(openCardPage('widget', () => router.push('/music'))).rejects.toThrow(
      'route unavailable'
    );
    await settled();
    expect(skip).toHaveBeenCalledTimes(2);
  });

  it('navigates directly with reduced motion or no browser support', async () => {
    document.documentElement.setAttribute('data-app-motion', 'reduce');
    await openCardPage('widget', () => router.push('/music'));
    document.documentElement.removeAttribute('data-app-motion');
    Reflect.deleteProperty(document, 'startViewTransition');
    await router.push('/home');
    expect(router.currentRoute.value.path).toBe('/home');
    expect(transition).not.toHaveBeenCalled();
  });
});
