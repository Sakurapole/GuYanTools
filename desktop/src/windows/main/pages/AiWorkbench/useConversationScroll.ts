import { nextTick, onBeforeUnmount, onMounted, computed, shallowRef, watch } from 'vue';
import { useChatScrollController } from './scroll/useChatScrollController';
import { useWorkbench } from './workbench';
import { useMessageWindow } from './scroll/messageWindow';

/** Preserve the reading position as streamed text and late images resize the rows. */
export function useConversationScroll() {
  const w = useWorkbench();
  const log = shallowRef<HTMLElement | null>(null);
  const content = shallowRef<HTMLElement | null>(null);
  let epoch = 0,
    release: number | undefined;
  const controller = useChatScrollController({
    viewport: log,
    canAutoFollow: () => w.active && w.view === 'chat',
    resolveMessageTop: (id) =>
      log.value?.querySelector<HTMLElement>('[data-message="' + CSS.escape(id) + '"]')?.offsetTop ??
      null,
  });
  const windowed = useMessageWindow(
    computed(() => w.conversation),
    () => !controller.state.value.userOwned,
    (delta) => {
      const top = (log.value?.scrollTop ?? 0) + delta;
      const savedEpoch = epoch;
      void nextTick(() =>
        controller.request({
          sessionEpoch: savedEpoch,
          reason: 'measurement-anchor',
          target: { kind: 'absolute', top },
        })
      );
    }
  );
  function bottom() {
    controller.request({
      sessionEpoch: epoch,
      reason: 'user-return-to-bottom',
      target: { kind: 'bottom' },
    });
  }
  function gesture() {
    controller.notifyUserGestureStart('wheel');
    clearTimeout(release);
    release = window.setTimeout(() => {
      controller.notifyViewportScroll();
      controller.notifyUserGestureEnd();
    }, 170);
  }
  function onScroll() {
    const el = log.value;
    if (!el || !w.active || w.view !== 'chat') return;
    windowed.sync(el);
    const source = controller.notifyViewportScroll();
    if (source === 'native' && el.scrollHeight - el.scrollTop - el.clientHeight > 80) gesture();
    if (controller.state.value.userOwned && el.scrollHeight - el.scrollTop - el.clientHeight <= 2)
      bottom();
  }
  watch(
    () => w.current.id,
    (id) => {
      windowed.reset();
      clearTimeout(release);
      epoch = controller.beginSession(id);
      void nextTick(() =>
        controller.request({
          sessionEpoch: epoch,
          reason: 'session-restore',
          target: { kind: 'bottom' },
        })
      );
    },
    { immediate: true }
  );
  watch(
    () => w.conversation.at(-1)?.id,
    (_id, before) => {
      if (!before || w.conversation.at(-1)?.status === 'running') bottom();
    },
    { flush: 'post' }
  );
  watch(
    () => [w.active, w.view],
    () => {
      if (w.active && w.view === 'chat') controller.notifyViewportResize();
    },
    { flush: 'post' }
  );
  let observer: ResizeObserver | undefined;
  onMounted(() => {
    observer = new ResizeObserver(() => {
      if (log.value) windowed.sync(log.value);
      controller.notifyViewportResize();
    });
    if (log.value) observer.observe(log.value);
    if (content.value) observer.observe(content.value);
  });
  onBeforeUnmount(() => {
    observer?.disconnect();
    windowed.dispose();
    clearTimeout(release);
    controller.dispose();
  });
  return {
    log,
    content,
    visibleMessages: windowed.visible,
    range: windowed.range,
    vMeasure: windowed.measure,
    gesture,
    onScroll,
    bottom,
    position: controller.state,
  };
}
