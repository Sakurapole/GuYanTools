<script lang="ts" setup>
import { computed, nextTick, onDeactivated, ref, shallowRef, watch, type CSSProperties } from 'vue';
import { isAppMotionReduced } from '@/windows/app_motion';
import type { CategoryItem } from '../../types/grid';
import { useCategoryDrag } from './useCategoryDrag';
import HomeIcon from '../../widgets/home/HomeIcon.vue';
import AddIcon from '../../components/svgs/icons/AddIcon.vue';
import ChevronIcon from '../../components/svgs/icons/ChevronIcon.vue';

const props = defineProps<{
  categories: CategoryItem[];
  activeIndex: number;
  profileKey?: string;
  background: CSSProperties;
  video?: string;
  videoStyle: CSSProperties;
}>();
const open = defineModel<boolean>('open', { required: true });
const emit = defineEmits<{
  select: [index: number];
  add: [];
  settings: [event: MouseEvent];
}>();
const anchor = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const dragging = defineModel<boolean>('dragging', { default: false });
const drag = useCategoryDrag(anchor, () => props.profileKey ?? 'default', open, dragging);
const ring = ref<HTMLElement>();
const closing = shallowRef<Animation[]>();
const page = ref(0);
const diameter = ref(316);
const position = ref({ left: 0, top: 0, dx: 0, dy: 0 });
const capacity = computed(() => (diameter.value < 280 ? 5 : 7));
const pages = computed(() => Math.max(1, Math.ceil(props.categories.length / capacity.value)));
const first = computed(() => page.value * capacity.value);
const entries = computed(() => props.categories.slice(first.value, first.value + capacity.value));
const textStyle = computed(() =>
  Object.fromEntries(Object.entries(props.background).filter(([key]) => key.startsWith('--')))
);
const current = computed(() => props.categories[props.activeIndex]);
const triggerTitle = computed(() =>
  current.value ? '切换分类，当前为' + current.value.label : '首页分类'
);

function measure() {
  const rect = anchor.value?.getBoundingClientRect();
  if (!rect) return;
  const home = anchor.value?.closest('.home-container')?.getBoundingClientRect();
  const minX = Math.max(0, home?.left ?? 0);
  const minY = Math.max(0, home?.top ?? 0);
  const maxX = Math.min(window.innerWidth, home?.right ?? window.innerWidth);
  const maxY = Math.min(window.innerHeight, home?.bottom ?? window.innerHeight);
  const size = Math.max(48, Math.min(316, maxX - minX - 24, maxY - minY - 24));
  diameter.value = size;
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const left = Math.max(minX + 12, Math.min(maxX - size - 12, x - size / 2));
  const top = Math.max(minY + 12, Math.min(maxY - size - 12, y - size / 2));
  position.value = { left, top, dx: x - left - size / 2, dy: y - top - size / 2 };
}

function orbit(index: number) {
  const count = entries.value.length + 1;
  const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
  const radius = count === 1 ? 0.32 : 0.355;
  return {
    left: 50 + Math.cos(angle) * radius * 100 + '%',
    top: 50 + Math.sin(angle) * radius * 100 + '%',
  };
}

function focusEntry(index: number) {
  void nextTick(() => {
    const buttons = ring.value?.querySelectorAll<HTMLButtonElement>('.category-ring__entry');
    buttons?.[index]?.focus({ preventScroll: true });
  });
}

async function close() {
  if (!open.value || closing.value) return;

  // Reverse the existing keyframes in place, including a partially opened ring.
  // At time zero reverse() would restart from the fully expanded end.
  const animations = isAppMotionReduced()
    ? []
    : ring.value
        ?.getAnimations?.({ subtree: true })
        .filter(
          (animation) =>
            animation instanceof CSSAnimation &&
            animation.animationName.startsWith('ring-') &&
            Number(animation.currentTime) > 0
        );
  if (animations?.length) {
    closing.value = animations;
    for (const animation of animations) animation.reverse();
    await Promise.allSettled(animations.map((animation) => animation.finished));
    if (closing.value !== animations) return;
  }

  open.value = false;
  await nextTick();
  // Adding a category or opening its context menu may have moved focus already.
  if (document.activeElement === document.body) trigger.value?.focus({ preventScroll: true });
}

function toggle(event: MouseEvent) {
  if (open.value) close();
  else if (drag.shouldOpen(event)) open.value = true;
}

function turnPage(delta: number) {
  page.value = (page.value + delta + pages.value) % pages.value;
  focusEntry(0);
}

function onKey(event: KeyboardEvent) {
  if (!ring.value) return;
  if (!open.value) return;
  if (event.key === 'Escape') close();
  else if (event.key === 'PageDown') turnPage(1);
  else if (event.key === 'PageUp') turnPage(-1);
  else if (event.key === 'Home') focusEntry(0);
  else if (event.key === 'End') focusEntry(entries.value.length);
  else if (
    event.key === 'Tab' ||
    ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)
  ) {
    const nodes = Array.from(
      ring.value.querySelectorAll<HTMLButtonElement>(
        event.key === 'Tab' ? 'button' : '.category-ring__entry'
      )
    );
    const previous = event.shiftKey || event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    const index = nodes.indexOf(document.activeElement as HTMLButtonElement);
    nodes[(index + (previous ? -1 : 1) + nodes.length) % nodes.length]?.focus({
      preventScroll: true,
    });
  } else return;
  event.preventDefault();
  event.stopPropagation();
}

function choose(index: number) {
  const next = first.value + index;
  close();
  emit('select', next);
}

function settings(event: MouseEvent) {
  close();
  emit('settings', event);
}

watch(open, (visible, _, cleanup) => {
  if (!visible) return;
  measure();
  page.value = Math.floor(props.activeIndex / capacity.value);
  focusEntry(props.activeIndex - first.value);
  const observer = new ResizeObserver(measure);
  if (anchor.value?.parentElement) observer.observe(anchor.value.parentElement);
  window.addEventListener('resize', measure);
  window.addEventListener('scroll', measure, true);
  cleanup(() => {
    closing.value = undefined;
    observer.disconnect();
    window.removeEventListener('resize', measure);
    window.removeEventListener('scroll', measure, true);
  });
});
watch(pages, (count) => {
  page.value = Math.min(page.value, count - 1);
});
onDeactivated(() => {
  open.value = false;
});
</script>

<template>
  <div
    ref="anchor"
    class="category-anchor"
    :class="{ 'is-dragging': dragging }"
    :style="drag.style.value"
  >
    <Teleport to="body" :disabled="!open">
      <div
        :class="{ 'category-ring-mask': open }"
        @pointerdown.self.prevent="close"
        @contextmenu.self.prevent="close"
        @keydown="onKey"
      >
        <div
          ref="ring"
          :class="{ 'category-ring': open }"
          :inert="closing ? true : undefined"
          :role="open ? 'dialog' : undefined"
          :aria-modal="open ? true : undefined"
          :aria-label="open ? '首页分类' : undefined"
          :style="
            open
              ? {
                  left: position.left + 'px',
                  top: position.top + 'px',
                  width: diameter + 'px',
                  height: diameter + 'px',
                  '--ring-dx': position.dx + 'px',
                  '--ring-dy': position.dy + 'px',
                  '--ring-scale': 48 / diameter,
                  ...textStyle,
                }
              : textStyle
          "
          @contextmenu.prevent.stop="settings"
        >
          <div v-if="open" class="category-ring__orbit">
            <span class="category-ring__art" :style="background">
              <video
                v-if="video"
                :src="video"
                :style="videoStyle"
                autoplay
                loop
                muted
                playsinline
              />
            </span>
            <button
              v-for="(category, index) in entries"
              :key="category.id"
              class="category-ring__entry"
              type="button"
              :style="orbit(index)"
              :title="category.label"
              :aria-label="category.label"
              :aria-current="first + index === activeIndex ? 'page' : undefined"
              @click="choose(index)"
            >
              <span class="category-ring__content"
                ><HomeIcon :icon="category.icon" :label="category.label" :size="22" />
                <span>{{ category.label }}</span></span
              >
            </button>
            <button
              class="category-ring__entry category-ring__add"
              type="button"
              :style="orbit(entries.length)"
              aria-label="添加类别"
              @click="
                close();
                emit('add');
              "
            >
              <span class="category-ring__content"
                ><AddIcon :width="20" :height="20" /> <span>添加类别</span></span
              >
            </button>
          </div>
          <button
            ref="trigger"
            class="category-trigger"
            :class="{ 'category-ring__close': open }"
            type="button"
            aria-haspopup="dialog"
            :aria-label="open ? '收起分类' : triggerTitle"
            :title="open ? '收起分类' : triggerTitle"
            :aria-expanded="open"
            :aria-description="open ? undefined : '拖动可调整位置'"
            @pointerdown="drag.begin"
            @click="toggle"
          >
            <span v-if="!open" class="category-ring__art" :style="background">
              <video
                v-if="video"
                :src="video"
                :style="videoStyle"
                autoplay
                loop
                muted
                playsinline
              />
            </span>
            <svg
              v-if="!open"
              viewBox="0 0 24 24"
              width="24"
              height="24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M3 3h7.5v7.5H3zm0 10.5h7.5V21H3zm10.5 0H21V21h-7.5z" />
              <circle cx="17.25" cy="6.75" r="4" />
            </svg>
            <svg
              v-else
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path d="M5 5l14 14M19 5 5 19" />
            </svg>
          </button>
          <div v-if="open" class="category-ring__center">
            <span class="category-ring__current">{{ current?.label || '首页分类' }}</span>
            <div v-if="pages > 1" class="category-ring__pages">
              <button type="button" aria-label="上一页分类" @click="turnPage(-1)">
                <ChevronIcon direction="up" :width="16" :height="16" />
              </button>
              <span aria-live="polite">{{ page + 1 }} / {{ pages }}</span>
              <button type="button" aria-label="下一页分类" @click="turnPage(1)">
                <ChevronIcon :width="16" :height="16" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style lang="scss" scoped>
.category-anchor {
  position: absolute;
  z-index: 4;
  left: 16px;
  bottom: 16px;
  width: 48px;
  height: 48px;
}

.category-anchor .category-trigger {
  touch-action: none;
  user-select: none;
  -webkit-app-region: no-drag;
}
.category-anchor.is-dragging .category-trigger {
  cursor: grabbing;
  box-shadow: var(--ui-shadow-lg);
}

.category-trigger,
.category-ring button {
  appearance: none;
  border: none;
  padding: 0;
  display: grid;
  place-items: center;
  border-radius: 50%;
  cursor: pointer;
  font: inherit;
  color: inherit;
  background: transparent;
  transition:
    background var(--gt-motion-fast),
    color var(--gt-motion-fast);
  &:focus-visible {
    outline: 2px solid var(--ui-border-accent);
    outline-offset: 2px;
  }
}
.category-trigger,
.category-ring .category-trigger {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 48px;
  height: 48px;
  isolation: isolate;
  overflow: hidden;
  background: var(--ui-button-primary-bg);
  color: var(--ui-button-primary-text);
  box-shadow: var(--ui-shadow-md);
  &:hover {
    background: var(--ui-button-primary-hover-bg);
  }
}
.category-ring-mask {
  position: fixed;
  inset: 0;
  z-index: var(--ui-z-popover);
  -webkit-app-region: no-drag;
}
.category-ring {
  --unfold: 420ms cubic-bezier(0.2, 0.8, 0.18, 1);
  position: fixed;
  container-type: inline-size;
  isolation: isolate;
  color: var(--ui-text-primary);
  animation: ring-position var(--unfold) both;
}
.category-ring__orbit {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  overflow: hidden;
  isolation: isolate;
  background: color-mix(in srgb, var(--ui-surface-panel) 88%, var(--ui-menu-bg));
  backdrop-filter: var(--ui-acrylic-filter);
  box-shadow:
    var(--ui-shadow-lg),
    inset 0 0 0 1px var(--ui-border-subtle);
  transform-origin: center;
  animation: ring-unfold var(--unfold) both;

  &::before {
    content: '';
    position: absolute;
    inset: 14.5%;
    border: 1px solid var(--ui-border-subtle);
    border-radius: 50%;
    pointer-events: none;
  }
}
.category-ring .category-ring__entry {
  position: absolute;
  width: 21cqw;
  height: 21cqw;
  transform: translate(-50%, -50%);
  grid-template-columns: minmax(0, 1fr);
  background: var(--ui-surface-panel);
  box-shadow: inset 0 0 0 1px var(--ui-border-subtle);
  font-size: clamp(10px, 3.7cqw, 12px);
  font-weight: 550;
  &:hover {
    background: var(--ui-surface-panel-muted);
  }
  &[aria-current='page'] {
    background: var(--ui-button-primary-bg);
    color: var(--ui-button-primary-text);
    box-shadow: var(--ui-shadow-sm);
  }
  &.category-ring__add {
    border: 1px dashed var(--ui-border-accent);
  }
}
.category-ring__content {
  max-width: 88%;
  display: grid;
  justify-items: center;
  gap: 4px;
  grid-template-columns: minmax(0, 1fr);
  animation: ring-label var(--unfold) both;
  > span:last-child {
    max-width: 100%;
    text-overflow: ellipsis;
    overflow: hidden;
    white-space: nowrap;
  }
}
.category-ring__art {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: -1;
  video {
    width: 100%;
    height: 100%;
  }
}
.category-ring__center {
  position: absolute;
  inset: 31%;
  pointer-events: none;
  display: grid;
  justify-items: center;
  animation: ring-center var(--unfold) both;
  font-size: 12px;
  font-weight: 600;
}
.category-ring__current {
  max-width: 88%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  align-self: start;
  padding-top: 1cqw;
}
.category-ring__pages {
  position: absolute;
  bottom: 1cqw;
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  button {
    width: 24px;
    height: 24px;
    transform: rotate(-90deg);
  }
  button:hover {
    background: var(--ui-button-ghost-hover-bg);
  }
}
@keyframes ring-position {
  from {
    transform: translate(var(--ring-dx), var(--ring-dy));
  }
  to {
    transform: translate(0, 0);
  }
}
@keyframes ring-unfold {
  from {
    transform: rotate(-135deg) scale(var(--ring-scale));
  }
  to {
    transform: rotate(0) scale(1);
  }
}
@keyframes ring-label {
  from {
    transform: rotate(135deg);
    opacity: 0;
  }
  to {
    transform: rotate(0);
    opacity: 1;
  }
}
@keyframes ring-center {
  from {
    opacity: 0;
    transform: scale(0.5);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
@container style(--gt-motion-preference: reduce) {
  .category-ring,
  .category-ring__orbit,
  .category-ring__center,
  .category-ring__content {
    animation: none;
  }
}
</style>
