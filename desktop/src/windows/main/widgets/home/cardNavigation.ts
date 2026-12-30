import { nextTick } from 'vue';
import { isAppMotionReduced } from '@/windows/app_motion';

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

/** The same transition name links the clicked tile's old pixels to the new page.
 * Only an actual in-window navigation opts in. Menus, toggles and launches outside
 * this router never arm a subsequent unrelated navigation. */
export async function openCardPage(widgetId: string | undefined, navigate: () => Promise<unknown>) {
  if (
    !widgetId ||
    typeof document.startViewTransition !== 'function' ||
    isAppMotionReduced() ||
    document.hidden ||
    document.documentElement.hasAttribute('data-home-card-transition')
  ) {
    await navigate();
    return;
  }
  const tile = Array.from(
    document.querySelectorAll<HTMLElement>('.home-shell .current-page [data-widget-id]')
  ).find((node) => node.dataset.widgetId === widgetId);
  const page = tile?.closest<HTMLElement>('.page-container');
  if (!tile || !page || !tile.getBoundingClientRect().width) {
    await navigate();
    return;
  }

  const releaseFrame = holdWallpaperFrame(page);
  const root = document.documentElement;
  const oldTileName = tile.style.viewTransitionName || '';
  const oldPageName = page.style.viewTransitionName || '';
  root.setAttribute('data-home-card-transition', '');
  tile.style.viewTransitionName = transitionName;
  const clean = () => {
    releaseFrame?.();
    tile.style.viewTransitionName = oldTileName;
    page.style.viewTransitionName = oldPageName;
    root.removeAttribute('data-home-card-transition');
  };
  let transition: ViewTransition;
  try {
    transition = document.startViewTransition(async () => {
      tile.style.viewTransitionName = oldTileName;
      const failure = await navigate();
      await nextTick();
      if (
        failure ||
        !page.isConnected ||
        (tile.isConnected && !tile.closest('.ui-page-transition-leave-active'))
      ) {
        transition.skipTransition();
        return;
      }
      page.style.viewTransitionName = transitionName;
    });
  } catch {
    clean();
    await navigate();
    return;
  }
  // Skip/interrupt is a normal browser outcome. Navigation errors are propagated
  // through updateCallbackDone and retain the caller's existing error handling.
  void transition.ready.catch(() => {});
  void transition.finished.then(clean, clean);
  await transition.updateCallbackDone;
}
