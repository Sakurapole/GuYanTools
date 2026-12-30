import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  ref,
  shallowRef,
  watch,
  type Ref,
} from 'vue';
import { useEventListener } from '@vueuse/core';
import type { TerminalViewMode } from '@/contracts/terminal';
import { isAppMotionReduced } from '@/windows/app_motion';
import { useCanvasPhysics } from '../../composables/useCanvasPhysics';
import { notifyError } from '../../composables/useInAppNotification';
import { useAppConfigStore } from '../../stores/app_config_store';
import {
  CARD_INSET,
  adjustTerminalCard,
  commitTerminalCardEdit,
  layoutTerminalCards,
  terminalCardSlots,
  type CardEdge,
  type CardEdit,
  type CardPlacements,
} from './terminal-card-layout';

interface CardGesture extends CardEdit {
  pointerId: number;
  target: HTMLElement;
  startX: number;
  startY: number;
  edge?: CardEdge;
}

export function useTerminalCards(
  sessionKeys: Ref<string[]>,
  profileKeys: Ref<string[]>,
  getSessionViewport: (key: string) => { focus(): void } | undefined
) {
  const config = useAppConfigStore();
  const pendingMode = shallowRef<{ viewMode: TerminalViewMode }>();
  const mode = computed(
    () => pendingMode.value?.viewMode ?? config.config.features.terminal.viewMode
  );
  const cards = computed(() => mode.value === 'cards');
  const expandedKey = ref('');
  const overview = computed(() => cards.value && !expandedKey.value);
  const viewport = ref<HTMLElement>();
  const world = ref<HTMLElement>();
  const physics = useCanvasPhysics({
    viewport,
    infinite: () => true,
    acceptWheel: (event) => !event.ctrlKey,
    onFrame(x, y) {
      if (!cards.value || !world.value || !viewport.value) return;
      world.value.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      viewport.value.style.backgroundPosition = `${x}px ${y}px`;
    },
  });
  const { viewportWidth, viewportHeight, getOffset, centerTo } = physics;

  const pendingProfiles = shallowRef<CardPlacements>();
  const sessions = shallowRef<CardPlacements>({});
  const profiles = computed(
    () => pendingProfiles.value ?? config.config.features.terminal.profileCardPlacements
  );
  const placements = computed(() => ({ ...profiles.value, ...sessions.value }));
  const custom = computed(() => Object.keys(placements.value).length > 0);
  const gesture = shallowRef<CardGesture>();
  const edit = shallowRef<CardEdit>();
  const slots = computed(() =>
    terminalCardSlots(
      viewportWidth.value,
      sessionKeys.value,
      profileKeys.value,
      config.config.appearance.baseFontSize
    )
  );
  const rects = computed(() =>
    layoutTerminalCards(slots.value, placements.value, edit.value, viewportWidth.value)
  );

  function styleFor(key: string) {
    const rect = rects.value.get(key);
    if (!rect) return {};
    const offset = getOffset();
    const { x, y, width, height } =
      expandedKey.value === key
        ? { x: -offset.x, y: -offset.y, width: viewportWidth.value, height: viewportHeight.value }
        : rect;
    return {
      transform: `translate3d(${x}px, ${y}px, 0)`,
      width: `${width}px`,
      height: `${height}px`,
    };
  }

  async function changeMode(value: string) {
    if ((value !== 'cards' && value !== 'classic') || value === mode.value) return;
    const next = { viewMode: value } as const;
    pendingMode.value = next;
    try {
      await config.updateConfig({ features: { terminal: next } });
    } catch (error) {
      notifyError(error, '终端视图保存失败');
    } finally {
      if (pendingMode.value === next) pendingMode.value = undefined;
    }
  }

  async function save(next: CardPlacements) {
    const profileCardPlacements: CardPlacements = {};
    const live: CardPlacements = {};
    for (const [key, placement] of Object.entries(next)) {
      if (key.startsWith('profile:')) profileCardPlacements[key] = placement;
      else live[key] = placement;
    }
    const previousSessions = sessions.value;
    sessions.value = live;
    if (JSON.stringify(profileCardPlacements) === JSON.stringify(profiles.value)) return;
    pendingProfiles.value = profileCardPlacements;
    try {
      await config.updateConfig({ features: { terminal: { profileCardPlacements } } });
    } catch (error) {
      if (sessions.value === live) sessions.value = previousSessions;
      notifyError(error, '终端卡片布局保存失败');
    } finally {
      if (pendingProfiles.value === profileCardPlacements) pendingProfiles.value = undefined;
    }
  }

  function reconcile(keys: string[], replacements: Record<string, string>) {
    if (expandedKey.value) {
      const key = replacements[expandedKey.value] ?? expandedKey.value;
      expandedKey.value = keys.includes(key) ? key : '';
    }
    if (!Object.keys(sessions.value).length) return;
    const next: CardPlacements = {};
    for (const [oldKey, placement] of Object.entries(sessions.value)) {
      const key = replacements[oldKey] ?? oldKey;
      if (keys.includes(key)) next[key] = placement;
    }
    sessions.value = next;
  }

  function release() {
    const current = gesture.value;
    gesture.value = undefined;
    edit.value = undefined;
    if (current?.target.hasPointerCapture?.(current.pointerId)) {
      current.target.releasePointerCapture(current.pointerId);
    }
  }

  function cancel() {
    release();
    physics.cancelGesture();
  }

  function recenter() {
    cancel();
    centerTo(0, 0, isAppMotionReduced());
  }

  function reset() {
    void save({});
    recenter();
  }

  function reveal(key: string, center = false) {
    const rect = rects.value.get(key);
    if (!overview.value || !rect) return;
    const { x, y } = getOffset();
    function offset(current: number, start: number, size: number, available: number) {
      if (center) return Math.max(CARD_INSET, (available - size) / 2) - start;
      const min = CARD_INSET - start;
      if (size > available - 2 * CARD_INSET) return min;
      return Math.max(min, Math.min(current, available - CARD_INSET - size - start));
    }
    const nextX = offset(x, rect.x, rect.width, viewportWidth.value);
    const nextY = offset(y, rect.y, rect.height, viewportHeight.value);
    if (x !== nextX || y !== nextY) centerTo(nextX, nextY, isAppMotionReduced());
  }

  function focusCard(key: string, center = false) {
    void nextTick(() => {
      if (!overview.value) return;
      const session = getSessionViewport(key);
      if (session) {
        session.focus();
      } else {
        const buttons = world.value?.querySelectorAll<HTMLElement>('[data-card-open]');
        const button = Array.from(buttons ?? []).find((el) => el.dataset.cardOpen === key);
        button?.focus({ preventScroll: true });
      }
      reveal(key, center);
    });
  }

  function collapse() {
    const key = expandedKey.value;
    expandedKey.value = '';
    focusCard(key);
  }

  let suppressClick = false;
  function press(key: string, event: PointerEvent, edge?: CardEdge) {
    if (event.button !== 0 || !overview.value || gesture.value || physics.isDragging.value) return;
    const rect = rects.value.get(key);
    if (!rect) return;
    physics.cancelGesture();
    suppressClick = false;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture?.(event.pointerId);
    gesture.value = {
      key,
      rect,
      edge,
      target,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  }

  function move(event: PointerEvent) {
    const current = gesture.value;
    if (!current) return physics.onPointerMove(event);
    if (event.pointerId !== current.pointerId) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (!edit.value && Math.hypot(dx, dy) < (current.edge ? 1 : 5)) return;
    suppressClick = true;
    const { key, rect, edge } = current;
    edit.value = { key, rect: adjustTerminalCard(rect, edge, dx, dy, !key.startsWith('profile:')) };
  }

  function commit() {
    if (edit.value && slots.value.has(edit.value.key)) {
      void save(commitTerminalCardEdit(rects.value, placements.value, edit.value.key));
    }
    release();
  }

  function finish(event: PointerEvent) {
    if (gesture.value) {
      if (event.pointerId !== gesture.value.pointerId) return;
      move(event);
      commit();
    } else {
      physics.onPointerUp(event);
      if (isAppMotionReduced()) physics.cancelGesture();
    }
  }

  function keydown(key: string, event: KeyboardEvent) {
    if (!event.altKey || !event.key.startsWith('Arrow') || gesture.value) return;
    const rect = rects.value.get(key);
    if (!rect) return;
    event.preventDefault();
    event.stopPropagation();
    physics.cancelGesture();
    const dx = event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0;
    const dy = event.key === 'ArrowUp' ? -16 : event.key === 'ArrowDown' ? 16 : 0;
    edit.value = {
      key,
      rect: adjustTerminalCard(
        rect,
        event.shiftKey ? 'se' : undefined,
        dx,
        dy,
        !key.startsWith('profile:')
      ),
    };
    commit();
    reveal(key);
  }

  const events = computed(() =>
    overview.value
      ? {
          pointerdown: (event: PointerEvent) => {
            if (!gesture.value) physics.onPointerDown(event);
          },
          pointermove: move,
          pointerup: finish,
          pointerleave: (event: PointerEvent) => {
            if (!gesture.value && !physics.isDragging.value) physics.onPointerUp(event);
          },
          pointercancel: cancel,
          lostpointercapture: (event: PointerEvent) => {
            if (gesture.value?.pointerId === event.pointerId) cancel();
          },
          wheel: (event: WheelEvent) => {
            if (gesture.value) return;
            physics.onWheel(event);
            if (isAppMotionReduced()) physics.cancelGesture();
          },
          clickCapture: (event: MouseEvent) => {
            if (
              event.detail &&
              suppressClick &&
              event.target instanceof Element &&
              event.target.closest('[data-card-open]')
            ) {
              event.preventDefault();
              event.stopPropagation();
            }
            suppressClick = false;
          },
        }
      : {}
  );

  useEventListener(window, 'blur', cancel);
  useEventListener(window, 'keydown', (event) => {
    if (event.key === 'Escape' && gesture.value) {
      event.preventDefault();
      cancel();
    }
  });
  watch(overview, cancel);
  watch(cards, (enabled) => {
    expandedKey.value = '';
    cancel();
    suppressClick = false;
    if (world.value) world.value.style.transform = '';
    if (enabled) centerTo(0, 0, true);
  });
  watch(
    () => gesture.value && !slots.value.has(gesture.value.key),
    (removed) => {
      if (removed) cancel();
    }
  );
  onActivated(physics.computeBounds);
  onDeactivated(cancel);
  onBeforeUnmount(cancel);

  return {
    mode,
    cards,
    overview,
    expandedKey,
    viewport,
    world,
    events,
    custom,
    editing: computed(() => edit.value?.key),
    panning: physics.isDragging,
    stopPanning: physics.cancelGesture,
    changeMode,
    reconcile,
    collapse,
    focusCard,
    reveal,
    reset,
    recenter,
    styleFor,
    press,
    keydown,
  };
}
