<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { WorkflowDefinition, WorkflowRun } from '@/contracts/plugin_workflow';
import {
  graph,
  startId,
  endId,
  snap,
  wire,
  cardWidth,
  cardHeight,
  type Point,
} from './PluginWorkflowGraph';
import UiButton from '../../components/ui/UiButton.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
const props = defineProps<{
  definition: WorkflowDefinition;
  selected: string;
  run?: WorkflowRun;
  disabled: boolean;
}>();
const emit = defineEmits<{
  select: [id: string];
  move: [id: string, position: Point];
  link: [from: string, to: string];
  remove: [id: string];
  arrange: [];
}>();
const zoom = ref(1);
const source = ref('');
const scroll = ref<InstanceType<typeof UiScrollbar>>();
const model = computed(() => graph(props.definition, props.run));
const dragging = ref<{
  id: string;
  pointer: number;
  origin: Point;
  mouse: Point;
  position: Point;
}>();
const data = computed(() => {
  const { positions, links, cards } = model.value;
  const at = (id: string) =>
    dragging.value?.id === id ? dragging.value.position : positions.get(id)!;
  const nodes = cards.map((c) => ({ ...c, ...at(c.id) }));
  return {
    nodes,
    paths: links
      .filter((l) => positions.has(l.from) && positions.has(l.to))
      .map((l) => ({ ...l, d: wire(at(l.from), at(l.to)) })),
    width: Math.max(480, ...nodes.map((n) => n.x + cardWidth + 64)),
    height: Math.max(230, ...nodes.map((n) => n.y + cardHeight + 64)),
  };
});
const glyphs = {
  trigger: 'M13 2 4 14h7l-1 8 10-12h-8z',
  action: 'M8 5 19 12 8 19Z',
  condition: 'M12 2 22 12 12 22 2 12Z M12 9v3m0 3v.1',
  variable: 'M9 4H7v6l-3 2 3 2v6h2m6-16h2v6l3 2-3 2v6h-2',
  output: 'M5 5v14h14M10 14l9-9m-7 0h7v7',
};
const movable = (id: string) => id !== startId && id !== endId;
async function fit() {
  const viewport = scroll.value?.viewportRef;
  if (!viewport) return;
  zoom.value = Math.min(
    1,
    Math.max(
      0.2,
      Math.floor(
        100 *
          Math.min(
            viewport.clientWidth / data.value.width,
            (viewport.clientHeight - 40) / data.value.height
          )
      ) / 100
    )
  );
  await nextTick();
  void scroll.value?.scrollTo({ left: 0, top: 0 });
}
function pick(id: string) {
  if (source.value && movable(id) && !props.disabled) {
    emit('link', source.value, id);
    source.value = '';
    return;
  }
  emit('select', id);
}
function down(event: PointerEvent, id: string) {
  if (props.disabled || source.value || !movable(id) || event.button !== 0) return;
  const origin = model.value.positions.get(id)!;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  dragging.value = {
    id,
    pointer: event.pointerId,
    origin,
    mouse: { x: event.clientX, y: event.clientY },
    position: origin,
  };
}
function move(event: PointerEvent) {
  const drag = dragging.value;
  if (!drag || drag.pointer !== event.pointerId) return;
  drag.position = snap({
    x: drag.origin.x + (event.clientX - drag.mouse.x) / zoom.value,
    y: drag.origin.y + (event.clientY - drag.mouse.y) / zoom.value,
  });
}
function finish() {
  const drag = dragging.value;
  dragging.value = undefined;
  if (drag && (drag.position.x !== drag.origin.x || drag.position.y !== drag.origin.y))
    emit('move', drag.id, drag.position);
}
function key(event: KeyboardEvent, id: string) {
  if (!movable(id) || props.disabled) return;
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    emit('remove', id);
    return;
  }
  const steps: Record<string, number[]> = {
    ArrowDown: [0, 1],
    ArrowUp: [0, -1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };
  const delta = steps[event.key];
  if (!delta) return;
  event.preventDefault();
  const { x, y } = model.value.positions.get(id)!;
  const step = event.shiftKey ? 32 : 8;
  emit('move', id, snap({ x: x + step * delta[0], y: y + step * delta[1] }));
}
watch(
  () => props.definition.id,
  () => {
    source.value = '';
    dragging.value = undefined;
    zoom.value = 1;
  }
);
watch(
  () => props.selected,
  async (id) => {
    await nextTick();
    const viewport = scroll.value?.viewportRef;
    const p = model.value.positions.get(id);
    if (viewport && p)
      void scroll.value?.scrollTo({
        left: Math.max(0, (p.x + cardWidth / 2) * zoom.value - viewport.clientWidth / 2),
        top: Math.max(0, (p.y + cardHeight / 2) * zoom.value - viewport.clientHeight / 2),
      });
  }
);
</script>
<template>
  <div
    class="canvas"
    @keydown.esc="
      source = '';
      dragging = undefined;
    "
  >
    <UiScrollbar ref="scroll" class="canvas__scroll" :x="true" :y="true" aria-label="工作流画布">
      <div
        class="canvas__space"
        :style="{ width: data.width * zoom + 'px', height: data.height * zoom + 'px' }"
      >
        <div
          class="canvas__stage"
          :style="{
            width: data.width + 'px',
            height: data.height + 'px',
            transform: 'scale(' + zoom + ')',
          }"
        >
          <svg :width="data.width" :height="data.height" class="canvas__lines" aria-hidden="true">
            <defs>
              <marker
                id="flow-tip"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M0 0 10 5 0 10Z" fill="var(--ui-text-secondary)" stroke="none" />
              </marker>
            </defs>
            <path
              marker-end="url(#flow-tip)"
              v-for="edge in data.paths"
              :key="edge.from + ':' + edge.to"
              :d="edge.d"
              :class="{ active: edge.from === selected || edge.to === selected }"
            />
          </svg>
          <div
            v-for="card in data.nodes"
            :key="card.id"
            class="step"
            :data-kind="card.icon"
            :data-id="card.id"
            :class="{ chosen: selected === card.id, connecting: source === card.id }"
            :style="{
              left: card.x + 'px',
              top: card.y + 'px',
              width: cardWidth + 'px',
              height: cardHeight + 'px',
            }"
          >
            <button
              class="step__body"
              type="button"
              :aria-pressed="selected === card.id"
              :aria-label="card.category + ' · ' + card.title"
              @pointerdown="down($event, card.id)"
              @pointermove="move"
              @pointerup="finish"
              @pointercancel="dragging = undefined"
              @keydown="key($event, card.id)"
              @click="pick(card.id)"
            >
              <span
                ><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="glyphs[card.icon]" /></svg
                >{{ card.category }}<b v-if="card.status">{{ card.status }}</b></span
              >
              <strong :title="card.title">{{ card.title }}</strong><small>{{ card.detail }}</small>
            </button>
            <button
              v-if="movable(card.id)"
              type="button"
              :disabled="disabled"
              class="step__port"
              :title="source === card.id ? '取消连接' : '从此节点连线'"
              :aria-label="'从此节点连线 · ' + card.title"
              @click="source = source === card.id ? '' : card.id"
            >
              +
            </button>
          </div>
        </div>
      </div>
    </UiScrollbar>
    <div class="canvas__tools">
      <UiButton
        size="sm"
        variant="ghost"
        :disabled="zoom <= 0.5"
        aria-label="缩小"
        @click="zoom -= 0.125"
        >−</UiButton
      >
      <button class="canvas__scale" type="button" title="重置缩放" @click="zoom = 1">
        {{ Math.round(zoom * 100) }}%
      </button>
      <UiButton
        size="sm"
        variant="ghost"
        :disabled="zoom >= 1.5"
        aria-label="放大"
        @click="zoom += 0.125"
        >+</UiButton
      >
      <UiButton size="sm" variant="ghost" @click="fit">适应</UiButton>
      <UiButton size="sm" variant="ghost" :disabled="disabled" @click="emit('arrange')"
        >自动排列</UiButton
      >
    </div>
    <span class="canvas__hint" aria-live="polite">{{
      source
        ? '选择下游节点 · Esc 取消'
        : !definition.nodes.length
          ? '从上方添加第一个节点'
          : '拖动或用方向键移动 · + 连线'
    }}</span>
  </div>
</template>
<style scoped lang="scss">
.canvas {
  position: relative;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background:
    radial-gradient(circle, var(--ui-border-color, var(--ui-border-subtle)) 1px, transparent 1.25px)
      0 0 / 16px 16px,
    var(--ui-surface-bg-muted);
}
.canvas__scroll {
  width: 100%;
  height: 100%;
  display: block;
}
.canvas__space {
  position: relative;
  overflow: hidden;
  min-width: 100%;
  min-height: 100%;
}
.canvas__stage {
  position: absolute;
  transform-origin: top left;
}
.canvas__lines {
  position: absolute;
  inset: 0;
  pointer-events: none;
  fill: none;
  stroke: var(--ui-text-muted);
  stroke-width: 1.6;
  opacity: 0.72;
}
.canvas__lines .active {
  stroke: var(--ui-primary-color);
  stroke-width: 2.4;
}
.step {
  position: absolute;
  --ink: var(--ui-primary-color);
}
.step[data-kind='trigger'] {
  --ink: var(--ui-success-color);
}
.step[data-kind='condition'] {
  --ink: var(--ui-state-warning, #be8023);
}
.step[data-kind='output'] {
  --ink: var(--ui-text-secondary);
}
.step__body {
  background: var(--ui-surface-bg);
  border: 1px solid var(--ui-border-subtle);
  display: grid;
  gap: 4px;
  border-radius: var(--ui-radius-sm);
  padding: 10px 14px;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  text-align: left;
  box-shadow: 0 2px 6px #1231;
  cursor: grab;
  color: inherit;
  font: inherit;
  touch-action: none;
  user-select: none;
}
.step__body span {
  display: flex;
  gap: 6px;
  align-items: center;
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
}
.step__body b {
  margin-left: auto;
}
.step__body svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.step__body strong,
.step__body small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.step__body strong {
  font-size: 14px;
}
.step__body small {
  color: var(--ui-text-muted);
  font-size: 11px;
}
.chosen .step__body,
.step__body:hover,
.step__body:focus-visible {
  border-color: var(--ink);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ink) 17%, transparent);
}
.step__port {
  position: absolute;
  right: -11px;
  top: calc(50% - 11px);
  height: 22px;
  width: 22px;
  display: grid;
  place-items: center;
  padding: 0;
  border-radius: 50%;
  color: var(--ink);
  background: var(--ui-surface-bg);
  border: 1px solid var(--ink);
  cursor: pointer;
}
.connecting .step__port,
.step__port:hover {
  color: white;
  background: var(--ink);
}
.canvas__tools {
  display: flex;
  align-items: center;
  gap: 2px;
  position: absolute;
  bottom: 12px;
  left: 12px;
  background: var(--ui-surface-bg);
  padding: 3px;
  border-radius: var(--ui-radius-sm);
  border: 1px solid var(--ui-border-subtle);
}
.canvas__scale {
  font-size: 12px;
  width: 46px;
  background: none;
  border: 0;
  color: inherit;
  cursor: pointer;
}
.step__body {
  grid-template-columns: minmax(0, 1fr);
}
.canvas__hint {
  position: absolute;
  bottom: 57px;
  left: 14px;
  font-size: 12px;
  color: var(--ui-text-muted);
  pointer-events: none;
}
</style>
