import {
  inject,
  onActivated,
  onDeactivated,
  onUnmounted,
  provide,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
  type Ref,
} from 'vue';
import type { PluginWidgetViewInput, PluginViewportBounds } from '@/contracts/plugin_host';

interface WidgetGrid {
  active: () => boolean;
  viewport: () => HTMLElement | null;
  /** A floating Home control must stay above a native WebContentsView. */
  floatingControl?: () => HTMLElement | null;
}
const overlayKey: InjectionKey<Ref<boolean>> = Symbol('plugin-widget-overlay');
export function provideWidgetOverlay() {
  const overlay = ref(false);
  const unsubscribe = window.hostOverlayApi?.onState((state) => {
    overlay.value = !!state;
  });
  provide(overlayKey, overlay);
  onUnmounted(() => unsubscribe?.());
}
const gridKey: InjectionKey<WidgetGrid> = Symbol('plugin-widget-grid');
export function provideWidgetGrid(grid: WidgetGrid) {
  provide(gridKey, grid);
}

// DOM widgets share the input gate, never the native view occlusion measurements.
export function useWidgetInteraction() {
  const grid = inject(gridKey, undefined);
  const overlay = inject(overlayKey, ref(false));
  return () => !overlay.value && (grid?.active() ?? true);
}

type WidgetGeometry = Pick<PluginWidgetViewInput, 'bounds' | 'clipBounds'>;

export function clippedBounds(
  rect: DOMRectReadOnly,
  clips: DOMRectReadOnly[]
): PluginViewportBounds | undefined {
  const x = Math.ceil(Math.max(0, rect.left, ...clips.map((c) => c.left)));
  const y = Math.ceil(Math.max(0, rect.top, ...clips.map((c) => c.top)));
  const width =
    Math.floor(Math.min(window.innerWidth, rect.right, ...clips.map((c) => c.right))) - x;
  const height =
    Math.floor(Math.min(window.innerHeight, rect.bottom, ...clips.map((c) => c.bottom))) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

/** Native views are rectangular. Retain the largest visible strip around
 * the floating control regardless of which edge is closest. */
export function clipAroundControl(bounds: PluginViewportBounds, control: DOMRectReadOnly) {
  const { x, y, width, height } = bounds;
  const right = x + width;
  const bottom = y + height;
  if (control.left >= right || control.right <= x || control.top >= bottom || control.bottom <= y)
    return bounds;
  const cuts = [
    { x, y, width, height: Math.floor(control.top) - y },
    { x, y: Math.ceil(control.bottom), width, height: bottom - Math.ceil(control.bottom) },
    { x, y, width: Math.floor(control.left) - x, height },
    { x: Math.ceil(control.right), y, width: right - Math.ceil(control.right), height },
  ];
  return cuts
    .filter((cut) => cut.width > 0 && cut.height > 0)
    .sort((a, b) => b.width * b.height - a.width * a.height)[0];
}

// One set of document listeners for all visible grid instances. The last subscriber releases it.
const measurements = new Set<() => void>();
let release: (() => void) | undefined;
function observeLayout(measure: () => void) {
  measurements.add(measure);
  if (!release) {
    let frame = 0;
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          measurements.forEach((read) => read());
        });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open'],
    });
    const events = [
      'resize',
      'scroll',
      'transitionrun',
      'transitionend',
      'transitioncancel',
      'animationstart',
      'animationend',
      'animationcancel',
    ];
    for (const event of events) window.addEventListener(event, schedule, true);
    release = () => {
      observer.disconnect();
      for (const event of events) window.removeEventListener(event, schedule, true);
      cancelAnimationFrame(frame);
    };
  }
  return () => {
    measurements.delete(measure);
    if (!measurements.size) {
      release?.();
      release = undefined;
    }
  };
}

export function useWidgetViewport(element: Ref<HTMLElement | null>, enabled: () => boolean) {
  const grid = inject(gridKey, undefined);
  const active = ref(true);
  const overlay = inject(overlayKey, ref(false));
  const bounds = shallowRef<WidgetGeometry>();
  onActivated(() => {
    active.value = true;
  });
  onDeactivated(() => {
    active.value = false;
  });
  watch(
    [element, () => active.value && !overlay.value && enabled() && (grid?.active() ?? true)],
    ([node, visible], _, cleanup) => {
      if (!visible || !node) return;
      let live = true;
      let intersecting = false;
      const viewport = grid?.viewport();
      const measure = () => {
        if (!live) return;
        const rect = node.getBoundingClientRect();
        const clips = viewport ? [viewport.getBoundingClientRect()] : [];
        const area = node.closest('.comp-area-viewport');
        if (area) clips.push(area.getBoundingClientRect());
        let next = clippedBounds(rect, clips);
        const control = grid?.floatingControl?.()?.getBoundingClientRect();
        if (next && control) next = clipAroundControl(next, control);
        if (
          !intersecting ||
          !node.isConnected ||
          document.hidden ||
          overlay.value ||
          document.querySelector('[data-gt-overlay] [data-overlay-mask]') ||
          getComputedStyle(node).visibility !== 'visible' ||
          node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false
        )
          next = undefined;
        if (next) {
          const { x, y, width, height } = next;
          for (const panel of document.querySelectorAll<HTMLElement>(
            '[data-gt-overlay] [part=panel], [role=dialog], [role=menu]'
          )) {
            const box = panel.getBoundingClientRect();
            if (
              box.right > x &&
              box.bottom > y &&
              box.left < x + width &&
              box.top < y + height &&
              !node.contains(panel)
            ) {
              next = undefined;
              break;
            }
          }
          for (let parent: HTMLElement | null = node; parent; parent = parent.parentElement) {
            // The card-layer fade neither moves nor hides widgets. Preserve their
            // interaction state during the first click when returning to Home.
            const wall = parent.classList.contains('comp-area');
            if (
              parent
                .getAnimations?.()
                .some(
                  (a) =>
                    a.playState === 'running' &&
                    (a.effect as KeyframeEffect)
                      ?.getKeyframes?.()
                      .some(
                        (k) => 'transform' in k || 'translate' in k || (!wall && 'opacity' in k)
                      )
                )
            ) {
              next = undefined;
              break;
            }
          }
        }
        if (!next) {
          bounds.value = undefined;
          return;
        }
        // The host offsets a full-size web contents view inside a clipped parent.
        const full = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
        const clipBounds =
          next.x > Math.ceil(rect.left) ||
          next.y > Math.ceil(rect.top) ||
          next.x + next.width < Math.floor(rect.right) ||
          next.y + next.height < Math.floor(rect.bottom)
            ? next
            : undefined;
        const changed = (a?: PluginViewportBounds, b?: PluginViewportBounds) =>
          a?.x !== b?.x || a?.y !== b?.y || a?.width !== b?.width || a?.height !== b?.height;
        if (changed(bounds.value?.bounds, full) || changed(bounds.value?.clipBounds, clipBounds))
          bounds.value = clipBounds ? { bounds: full, clipBounds } : { bounds: full };
      };
      const unlisten = observeLayout(measure);
      const intersection = new IntersectionObserver((entries) => {
        const entry = entries.at(-1);
        intersecting =
          !!entry?.isIntersecting &&
          entry.intersectionRect.width > 0 &&
          entry.intersectionRect.height > 0;
        measure();
      });
      intersection.observe(node);
      const resize = new ResizeObserver(measure);
      resize.observe(node);
      if (viewport) resize.observe(viewport);
      viewport?.addEventListener('scroll', measure);
      document.addEventListener('visibilitychange', measure);
      cleanup(() => {
        live = false;
        bounds.value = undefined;
        intersection.disconnect();
        resize.disconnect();
        unlisten();
        viewport?.removeEventListener('scroll', measure);
        document.removeEventListener('visibilitychange', measure);
      });
    },
    { flush: 'post', immediate: true }
  );
  return bounds;
}

// Keep teardown ordered across replacement Vue components with the same instance ID.
const pending = new Map<string, Promise<void>>();
export function queueWidgetOperation(id: string, operation: () => Promise<void>) {
  const task = (pending.get(id) ?? Promise.resolve()).then(operation, operation);
  pending.set(id, task);
  const done = () => {
    if (pending.get(id) === task) pending.delete(id);
  };
  void task.then(done, done);
  return task;
}
