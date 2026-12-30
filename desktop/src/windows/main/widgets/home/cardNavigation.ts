import { nextTick } from 'vue';
import type { Router } from 'vue-router';
import { isAppMotionReduced } from '@/windows/app_motion';
import { resolveRouteViewKey } from '../../route_view_key';

const transitionName = 'home-card-page';

// Chromium can drop the playing video layer while the old route is being
// deactivated. Hold one local frame until the view transition is finished.
function holdWallpaperFrame(page: HTMLElement) {
  const video = page.querySelector<HTMLVideoElement>(
    '.comp-area-stage--wallpaper .home-wallpaper-surface'
  );
  if (!video?.videoWidth || !video.videoHeight || video.readyState < 2) return;
  const frame = document.createElement('canvas');
  frame.width = video.videoWidth;
  frame.height = video.videoHeight;
  const context = frame.getContext('2d');
  if (!context) return;
  try {
    context.drawImage(video, 0, 0);
  } catch {
    return;
  }
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    objectFit: 'cover',
    opacity: video.style.opacity,
  });
  video.after(frame);
  const previous = video.style.visibility;
  video.style.visibility = 'hidden';
  return () => {
    frame.remove();
    video.style.visibility = previous;
  };
}

let opening: { id: string } | undefined;

/** Only associate the tile with the navigation started by this action. */
export async function openCardPage(widgetId: string | undefined, navigate: () => Promise<unknown>) {
  const origin = widgetId ? { id: widgetId } : undefined;
  opening = origin;
  try {
    await navigate();
  } finally {
    if (opening === origin) opening = undefined;
  }
}

function visibleTile(page: HTMLElement, id: string | undefined, route: string) {
  const tiles = Array.from(
    page.querySelectorAll<HTMLElement>('.home-shell .current-page [data-widget-id]')
  );
  function visible(tile: HTMLElement) {
    const rect = tile.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.right > 0 &&
      rect.bottom > 0 &&
      rect.left < window.innerWidth &&
      rect.top < window.innerHeight
    );
  }
  return (
    tiles.find((tile) => tile.dataset.widgetId === id && visible(tile)) ??
    tiles.find((tile) => tile.dataset.widgetRoute === route && visible(tile))
  );
}

/** Wait for lazy routes and leave guards before taking the old picture.
 * Commit exactly one live page inside Chromium's snapshot callback. */
export function installCardNavigation(router: Router, getPage: () => HTMLElement | null) {
  const origins = new Map<string, string>();
  let cancel: (() => void) | undefined;
  const remove = router.beforeResolve((to, from) => {
    const fromKey = resolveRouteViewKey(from);
    const toKey = resolveRouteViewKey(to);
    if (fromKey === toKey) return;
    cancel?.();
    const page = getPage();
    if (
      !page ||
      document.hidden ||
      isAppMotionReduced() ||
      typeof document.startViewTransition !== 'function'
    )
      return;

    const tile = from.path === '/home' ? visibleTile(page, opening?.id, to.path) : undefined;
    const root = document.documentElement;
    const releaseFrame = from.path === '/home' ? holdWallpaperFrame(page) : undefined;
    const old = tile ?? page;
    const oldName = old.style.viewTransitionName || '';
    old.style.viewTransitionName = transitionName;
    root.dataset.homeCardTransition = tile ? 'open' : 'switch';

    return new Promise<void>((commit) => {
      const { promise: navigated, resolve: finish } = Promise.withResolvers<boolean>();
      const after = router.afterEach((target, _, failure) => {
        if (target === to) finish(!failure);
      });
      const onError = router.onError((_, target) => {
        if (target === to) finish(false);
      });
      let target: HTMLElement | undefined;
      let targetName = '';
      let transition: ViewTransition;
      const clean = () => {
        if (cancel !== interrupt) return;
        cancel = undefined;
        after();
        onError();
        releaseFrame?.();
        old.style.viewTransitionName = oldName;
        if (target) target.style.viewTransitionName = targetName;
        delete root.dataset.homeCardTransition;
      };
      const interrupt = () => {
        transition?.skipTransition();
        finish(false);
        commit();
        clean();
      };
      cancel = interrupt;
      try {
        transition = document.startViewTransition(async () => {
          if (cancel !== interrupt) return;
          old.style.viewTransitionName = oldName;
          commit();
          const success = await navigated;
          await nextTick();
          if (cancel !== interrupt) return;
          if (!success || !page.isConnected) {
            transition.skipTransition();
            return;
          }
          if (tile?.dataset.widgetId) origins.set(toKey, tile.dataset.widgetId);
          const destination =
            to.path === '/home' ? visibleTile(page, origins.get(fromKey), from.path) : undefined;
          if (destination) root.dataset.homeCardTransition = 'return';
          target = destination ?? page;
          targetName = target.style.viewTransitionName || '';
          target.style.viewTransitionName = transitionName;
        });
        void transition.ready.catch(() => {});
        void transition.finished.then(clean, clean);
      } catch {
        interrupt();
      }
    });
  });
  return () => {
    remove();
    cancel?.();
  };
}
