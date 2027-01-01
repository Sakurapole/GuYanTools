import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue';

export interface CanvasBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface CanvasPhysicsOptions {
  viewport: Ref<HTMLElement | undefined>;
  field?: Ref<HTMLElement | undefined>;
  infinite?: Ref<boolean> | (() => boolean);
  /** Keep an active virtual item reachable even beyond the measured field. */
  includeOffset?: () => { x: number; y: number } | undefined;
  bucketSize?: number | (() => number);
  allowSecondaryPan?: boolean;
  acceptWheel?: (event: WheelEvent) => boolean;
  initialX?: number;
  initialY?: number;
  onChange?: (x: number, y: number) => void;
  onFrame?: (x: number, y: number) => void;
}

const DRAG_THRESHOLD_PX = 6;
const FRICTION = 0.92;
const EDGE_SPRING = 0.16;
const RECENTER_SPRING = 0.16;
const OVERSCROLL_RESISTANCE = 0.34;
const STOP_EPSILON = 0.14;
const RECENTER_SNAP_DISTANCE = 1600;

/**
 * Provides 2D free-drag, dual-axis wheel scrolling, momentum inertia, optional
 * infinite panning, elastic edge bounce-back for finite mode, and click-vs-drag
 * disambiguation with decoupled rAF transforms and bucketed virtualization coords.
 */
export function useCanvasPhysics(options: CanvasPhysicsOptions) {
  let currentX = options.initialX ?? 0;
  let currentY = options.initialY ?? 0;

  function getBucketStep() {
    if (options.bucketSize === undefined) return 1;
    const raw =
      typeof options.bucketSize === 'function' ? options.bucketSize() : options.bucketSize;
    return raw > 0 ? raw : 1;
  }

  function quantize(value: number) {
    const step = getBucketStep();
    return Math.round(value / step) * step;
  }

  const offsetX = ref(currentX);
  const offsetY = ref(currentY);
  // Delay invoking bucketSize until mount so caller closures may reference computed refs derived from viewport size.
  const bucketX = ref(currentX);
  const bucketY = ref(currentY);
  const viewportWidth = ref(1280);
  const viewportHeight = ref(720);
  const isDragging = ref(false);
  const isSettling = ref(false);

  let bounds: CanvasBounds = { minX: -520, maxX: 520, minY: -260, maxY: 260 };
  let velocityX = 0;
  let velocityY = 0;
  let rafId = 0;
  let dragRafId = 0;
  let pendingDragDx = 0;
  let pendingDragDy = 0;
  let resizeObserver: ResizeObserver | undefined;

  let trackingPointer = false;
  let activePointerId = -1;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let hasExceededThreshold = false;
  let suppressClickUntil = 0;

  let springTargetX: number | null = null;
  let springTargetY: number | null = null;

  function isInfinite() {
    if (options.infinite === undefined) return true;
    return typeof options.infinite === 'function' ? options.infinite() : options.infinite.value;
  }

  function clamp(value: number, min: number, max: number) {
    return Math.max(min, Math.min(max, value));
  }

  function emitFrame() {
    options.onFrame?.(currentX, currentY);
  }

  function syncBucketAndNotify(forceNotify = false) {
    const nextBx = quantize(currentX);
    const nextBy = quantize(currentY);
    const bucketChanged = nextBx !== bucketX.value || nextBy !== bucketY.value;
    if (bucketChanged) {
      bucketX.value = nextBx;
      bucketY.value = nextBy;
    }
    if (bucketChanged || forceNotify) {
      offsetX.value = currentX;
      offsetY.value = currentY;
      options.onChange?.(currentX, currentY);
    }
  }

  function computeBounds() {
    const vp = options.viewport.value;
    if (!vp) return;
    const vpW = vp.clientWidth || window.innerWidth;
    const vpH = vp.clientHeight || window.innerHeight;
    viewportWidth.value = vpW;
    viewportHeight.value = vpH;

    const fld = options.field?.value;
    const fieldW = fld ? fld.scrollWidth : vpW * 1.6;
    const fieldH = fld ? fld.scrollHeight : vpH * 1.4;
    const halfOverflowX = Math.max(360, (fieldW - vpW) / 2 + 160);
    const halfOverflowY = Math.max(200, (fieldH - vpH) / 2 + 120);

    const target = options.includeOffset?.();
    bounds = {
      minX: Math.min(-halfOverflowX, target?.x ?? 0),
      maxX: Math.max(halfOverflowX, target?.x ?? 0),
      minY: Math.min(-halfOverflowY, target?.y ?? 0),
      maxY: Math.max(halfOverflowY, target?.y ?? 0),
    };
  }

  function stopMotion() {
    if (rafId) cancelAnimationFrame(rafId);
    if (dragRafId) cancelAnimationFrame(dragRafId);
    rafId = 0;
    dragRafId = 0;
    pendingDragDx = 0;
    pendingDragDy = 0;
    isSettling.value = false;
    springTargetX = null;
    springTargetY = null;
    syncBucketAndNotify(true);
  }

  function applyDelta(dx: number, dy: number) {
    if (isInfinite()) {
      currentX += dx;
      currentY += dy;
      return;
    }

    const overX = (currentX < bounds.minX && dx < 0) || (currentX > bounds.maxX && dx > 0);
    const overY = (currentY < bounds.minY && dy < 0) || (currentY > bounds.maxY && dy > 0);

    const dampedDx = overX ? dx * OVERSCROLL_RESISTANCE : dx;
    const dampedDy = overY ? dy * OVERSCROLL_RESISTANCE : dy;

    const hardPadX = 220;
    const hardPadY = 180;
    currentX = clamp(currentX + dampedDx, bounds.minX - hardPadX, bounds.maxX + hardPadX);
    currentY = clamp(currentY + dampedDy, bounds.minY - hardPadY, bounds.maxY + hardPadY);
  }

  function flushDrag() {
    dragRafId = 0;
    if (pendingDragDx === 0 && pendingDragDy === 0) return;
    const dx = pendingDragDx;
    const dy = pendingDragDy;
    pendingDragDx = 0;
    pendingDragDy = 0;
    applyDelta(dx, dy);
    emitFrame();
    syncBucketAndNotify(false);
  }

  function startSettle() {
    if (rafId) cancelAnimationFrame(rafId);
    isSettling.value = true;

    const tick = () => {
      if (springTargetX !== null && springTargetY !== null) {
        const dx = springTargetX - currentX;
        const dy = springTargetY - currentY;
        currentX += dx * RECENTER_SPRING;
        currentY += dy * RECENTER_SPRING;
        emitFrame();
        if (Math.abs(dx) < 0.45 && Math.abs(dy) < 0.45) {
          currentX = springTargetX;
          currentY = springTargetY;
          emitFrame();
          stopMotion();
          return;
        }
        syncBucketAndNotify(false);
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (isInfinite()) {
        currentX += velocityX;
        currentY += velocityY;
        velocityX *= FRICTION;
        velocityY *= FRICTION;
        emitFrame();
        if (Math.abs(velocityX) < STOP_EPSILON && Math.abs(velocityY) < STOP_EPSILON) {
          velocityX = 0;
          velocityY = 0;
          stopMotion();
          return;
        }
        syncBucketAndNotify(false);
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (currentX < bounds.minX || currentX > bounds.maxX) {
        const edge = currentX < bounds.minX ? bounds.minX : bounds.maxX;
        currentX += (edge - currentX) * EDGE_SPRING;
        velocityX *= 0.56;
      } else {
        currentX += velocityX;
        velocityX *= FRICTION;
      }

      if (currentY < bounds.minY || currentY > bounds.maxY) {
        const edge = currentY < bounds.minY ? bounds.minY : bounds.maxY;
        currentY += (edge - currentY) * EDGE_SPRING;
        velocityY *= 0.56;
      } else {
        currentY += velocityY;
        velocityY *= FRICTION;
      }

      emitFrame();

      const withinX = currentX >= bounds.minX - 0.5 && currentX <= bounds.maxX + 0.5;
      const withinY = currentY >= bounds.minY - 0.5 && currentY <= bounds.maxY + 0.5;
      if (
        withinX &&
        withinY &&
        Math.abs(velocityX) < STOP_EPSILON &&
        Math.abs(velocityY) < STOP_EPSILON
      ) {
        currentX = clamp(currentX, bounds.minX, bounds.maxX);
        currentY = clamp(currentY, bounds.minY, bounds.maxY);
        velocityX = 0;
        velocityY = 0;
        emitFrame();
        stopMotion();
        return;
      }

      syncBucketAndNotify(false);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  }

  const INTERACTIVE_SELECTOR =
    '[data-no-drag],gt-scrollbar,input,textarea,select,button,a,gt-button,gt-icon-button,gt-input,gt-range,gt-select';

  function isInteractiveEvent(event: Event) {
    if (typeof event.composedPath === 'function') {
      for (const node of event.composedPath()) {
        if (node instanceof Element && node.matches(INTERACTIVE_SELECTOR)) return true;
      }
    }
    const target = event.target;
    if (target instanceof Element) {
      return Boolean(target.closest(INTERACTIVE_SELECTOR));
    }
    if (target instanceof Node && target.parentElement) {
      return Boolean(target.parentElement.closest(INTERACTIVE_SELECTOR));
    }
    return false;
  }

  function onPointerDown(event: PointerEvent) {
    if (trackingPointer || isInteractiveEvent(event)) return;
    if (event.button !== 0 && !(options.allowSecondaryPan && event.button === 2)) return;
    if (!isInfinite()) computeBounds();
    stopMotion();
    trackingPointer = true;
    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    lastX = event.clientX;
    lastY = event.clientY;
    velocityX = 0;
    velocityY = 0;
    hasExceededThreshold = false;
  }

  function onPointerMove(event: PointerEvent) {
    if (!trackingPointer || event.pointerId !== activePointerId) return;
    const totalDx = event.clientX - startX;
    const totalDy = event.clientY - startY;

    if (!hasExceededThreshold) {
      if (Math.hypot(totalDx, totalDy) < DRAG_THRESHOLD_PX) return;
      hasExceededThreshold = true;
      isDragging.value = true;
      try {
        options.viewport.value?.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or detached pointers may not support capture.
      }
      lastX = event.clientX;
      lastY = event.clientY;
      return;
    }

    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    velocityX = velocityX * 0.4 + dx * 0.6;
    velocityY = velocityY * 0.4 + dy * 0.6;
    pendingDragDx += dx;
    pendingDragDy += dy;
    if (!dragRafId) dragRafId = requestAnimationFrame(flushDrag);
  }

  function onPointerUp(event?: PointerEvent) {
    if (!trackingPointer || (event && event.pointerId !== activePointerId)) return;
    trackingPointer = false;
    const dragged = hasExceededThreshold;
    hasExceededThreshold = false;
    isDragging.value = false;

    if (dragRafId) {
      cancelAnimationFrame(dragRafId);
      flushDrag();
    }

    if (event && options.viewport.value?.hasPointerCapture?.(event.pointerId)) {
      options.viewport.value.releasePointerCapture(event.pointerId);
    }

    if (dragged) {
      suppressClickUntil = performance.now() + 140;
      startSettle();
    }
  }

  function cancelGesture() {
    if (trackingPointer && options.viewport.value?.hasPointerCapture?.(activePointerId)) {
      options.viewport.value.releasePointerCapture(activePointerId);
    }
    trackingPointer = false;
    hasExceededThreshold = false;
    isDragging.value = false;
    velocityX = velocityY = 0;
    stopMotion();
  }

  function onWheel(event: WheelEvent) {
    if (options.acceptWheel ? !options.acceptWheel(event) : isInteractiveEvent(event)) return;
    event.preventDefault();
    if (!isInfinite()) computeBounds();
    springTargetX = null;
    springTargetY = null;

    const unit = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? 240 : 1;
    let dx = event.deltaX * unit;
    let dy = event.deltaY * unit;
    if (event.shiftKey && Math.abs(dx) < 0.5) {
      dx = dy;
      dy = 0;
    }

    applyDelta(-dx, -dy);
    emitFrame();
    syncBucketAndNotify(false);
    velocityX = clamp(-dx * 0.16, -40, 40);
    velocityY = clamp(-dy * 0.16, -40, 40);
    startSettle();
  }

  function shouldIgnoreClick() {
    return performance.now() < suppressClickUntil;
  }

  function centerTo(targetX = 0, targetY = 0, immediate = false) {
    if (!isInfinite()) computeBounds();
    const clampedX = isInfinite() ? targetX : clamp(targetX, bounds.minX, bounds.maxX);
    const clampedY = isInfinite() ? targetY : clamp(targetY, bounds.minY, bounds.maxY);
    velocityX = 0;
    velocityY = 0;
    if (immediate) {
      currentX = clampedX;
      currentY = clampedY;
      emitFrame();
      stopMotion();
      return;
    }
    const dist = Math.hypot(currentX - clampedX, currentY - clampedY);
    if (dist > RECENTER_SNAP_DISTANCE) {
      const ratio = 1200 / dist;
      currentX = clampedX + (currentX - clampedX) * ratio;
      currentY = clampedY + (currentY - clampedY) * ratio;
      emitFrame();
    }
    springTargetX = clampedX;
    springTargetY = clampedY;
    startSettle();
  }

  function getOffset() {
    return { x: currentX, y: currentY };
  }

  onMounted(() => {
    computeBounds();
    syncBucketAndNotify(false);
    emitFrame();
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(computeBounds);
      if (options.viewport.value) resizeObserver.observe(options.viewport.value);
      if (options.field?.value) resizeObserver.observe(options.field.value);
    }
  });

  onBeforeUnmount(() => {
    if (rafId) cancelAnimationFrame(rafId);
    if (dragRafId) cancelAnimationFrame(dragRafId);
    rafId = 0;
    dragRafId = 0;
    resizeObserver?.disconnect();
  });

  return {
    offsetX,
    offsetY,
    bucketX,
    bucketY,
    viewportWidth,
    viewportHeight,
    isDragging,
    isSettling,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onWheel,
    cancelGesture,
    shouldIgnoreClick,
    centerTo,
    computeBounds,
    getOffset,
  };
}
