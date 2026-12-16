<script setup lang="ts">
import { createElement as createReactElement, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { defineCustomElements } from '@guyantools/ui-core/loader';
import * as ReactBindings from '@guyantools/plugin-ui/react';
import * as VueBindings from '@guyantools/plugin-ui/vue';
import {
  computed,
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type VNode,
} from 'vue';
import UiButton from '@/windows/main/components/ui/UiButton.vue';
import type {
  ComponentVersion,
  DemoNode,
  OverlayStateProp,
  PreviewLayout,
} from './component_library_catalog';
import { componentExportName } from './component_library_catalog';

const props = withDefaults(
  defineProps<{
    tag: string;
    version: ComponentVersion;
    demoProps: Record<string, unknown>;
    children?: DemoNode[];
    events: string[];
    layout?: PreviewLayout;
    stateToggle?: OverlayStateProp;
    stateLabel?: { open: string; close: string };
  }>(),
  {
    children: () => [],
    layout: 'compact',
    stateToggle: undefined,
    stateLabel: undefined,
  }
);

const emit = defineEmits<{
  componentEvent: [eventName: string, event: Event | CustomEvent<unknown>];
  toggleState: [];
  requestClose: [];
}>();

const frame = ref<HTMLDivElement | null>(null);
const host = ref<HTMLDivElement | null>(null);
// Direct interaction covers the other demos. These need a change from the caller.
const replayable = new Set([
  'gt-animated-number',
  'gt-animated-timeline',
  'gt-progress-ring',
  'gt-liquid-progress',
  'gt-activity-wave',
  'gt-completion-burst',
  'gt-shared-layout',
  'gt-stream-text',
]);
async function replayMotion() {
  const el = frame.value?.querySelector<HTMLElement>(props.tag);
  if (!el) return;
  switch (el.localName) {
    case 'gt-completion-burst':
      await (el as HTMLGtCompletionBurstElement).celebrate();
      break;
    case 'gt-shared-layout': {
      const layout = el as HTMLGtSharedLayoutElement;
      Array.from(layout.children).forEach((child, i) => child.setAttribute('data-key', String(i)));
      await layout.capture();
      layout.classList.toggle('reverse');
      await layout.play();
      break;
    }
    case 'gt-activity-wave': {
      const wave = el as HTMLGtActivityWaveElement;
      wave.samples = [...wave.samples.slice(3), ...wave.samples.slice(0, 3)];
      break;
    }
    case 'gt-stream-text': {
      const log = el as HTMLGtStreamTextElement;
      log.text = log.text.includes('\n') ? String(props.demoProps.text) : `${log.text}\n已完成索引`;
      log.streaming = !log.text.includes('\n');
      break;
    }
    case 'gt-animated-timeline': {
      const timeline = el as HTMLGtAnimatedTimelineElement;
      timeline.current = (timeline.current + 1) % (timeline.steps.length + 1);
      break;
    }
    default: {
      const meter = el as
        HTMLGtAnimatedNumberElement | HTMLGtProgressRingElement | HTMLGtLiquidProgressElement;
      meter.value = meter.value === 100 ? Number(props.demoProps.value) : 100;
    }
  }
}
let nativeElement: HTMLElement | null = null;
let reactRoot: Root | null = null;
const nativeBindings = VueBindings as unknown as Record<string, unknown>;
const reactBindings = ReactBindings as unknown as Record<string, unknown>;
const vueComponent = computed(() => nativeBindings[componentExportName(props.tag)]);
const normalizedChildren = computed(() => props.children ?? []);
const isOverlayActive = computed(() =>
  props.stateToggle ? Boolean(props.demoProps[props.stateToggle]) : false
);
const overlayActionLabel = computed(() => {
  if (!props.stateToggle) return '';
  if (props.stateLabel) {
    return isOverlayActive.value ? props.stateLabel.close : props.stateLabel.open;
  }
  return isOverlayActive.value ? '关闭示例浮层' : '打开示例浮层';
});

function eventPropName(eventName: string): string {
  return `on${eventName
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')}`;
}

function shouldCloseOnFooterButtonClick(node: DemoNode): boolean {
  return (
    (props.tag === 'gt-dialog' || props.tag === 'gt-drawer') &&
    node.tag === 'gt-button' &&
    node.slot === 'footer'
  );
}

function appendNativeNode(node: DemoNode): HTMLElement {
  const element = document.createElement(node.tag);
  if (node.slot) element.setAttribute('slot', node.slot);
  if (node.props) Object.assign(element, node.props);
  if (shouldCloseOnFooterButtonClick(node)) {
    element.addEventListener('gt-click', () => emit('requestClose'));
  }
  if (node.text) element.append(document.createTextNode(node.text));
  for (const child of node.children ?? []) element.append(appendNativeNode(child));
  return element;
}

function renderNative(): void {
  const container = host.value;
  if (!container) return;
  defineCustomElements();
  reactRoot?.unmount();
  reactRoot = null;
  nativeElement?.remove();
  nativeElement = document.createElement(props.tag);
  Object.assign(nativeElement, props.demoProps);
  for (const eventName of props.events) {
    nativeElement.addEventListener(eventName, (event) => emit('componentEvent', eventName, event));
  }
  for (const child of normalizedChildren.value) nativeElement.append(appendNativeNode(child));
  container.replaceChildren(nativeElement);
}

function applyNativeProps(): void {
  if (nativeElement) Object.assign(nativeElement, props.demoProps);
}

function renderVueNode(node: DemoNode): unknown {
  const children = (node.children ?? []).map(renderVueNode);
  if (node.tag.startsWith('gt-')) {
    const component = nativeBindings[componentExportName(node.tag)];
    const slotNodes: Record<string, unknown[]> = {};
    for (const child of node.children ?? []) {
      const slot = child.slot ?? 'default';
      (slotNodes[slot] ??= []).push(renderVueNode(child));
    }
    if (node.text) (slotNodes.default ??= []).push(h('span', node.text));
    const slots = Object.fromEntries(
      Object.entries(slotNodes).map(([name, nodes]) => [name, () => nodes])
    );
    const nodeProps: Record<string, unknown> = { ...(node.props ?? {}) };
    if (shouldCloseOnFooterButtonClick(node)) {
      nodeProps.onGtClick = () => emit('requestClose');
    }
    return h(component as never, nodeProps, slots);
  }
  return h(node.tag, node.slot ? { slot: node.slot } : undefined, [
    ...(node.text ? [node.text] : []),
    ...children,
  ]);
}

function renderReactNode(node: DemoNode): ReactNode {
  const children = [
    ...(node.text ? [node.text] : []),
    ...(node.children ?? []).map(renderReactNode),
  ];
  const nodeProps: Record<string, unknown> = {
    ...(node.props ?? {}),
    ...(node.slot ? { slot: node.slot } : {}),
  };
  if (shouldCloseOnFooterButtonClick(node)) {
    nodeProps.onGtClick = () => emit('requestClose');
  }
  const component = node.tag.startsWith('gt-')
    ? reactBindings[componentExportName(node.tag)]
    : node.tag;
  return createReactElement(
    component as string | ComponentType<Record<string, unknown>>,
    nodeProps,
    ...children
  );
}

function renderVueRoot(): unknown {
  const component = vueComponent.value;
  const componentProps: Record<string, unknown> = { ...props.demoProps };
  for (const eventName of props.events) {
    componentProps[eventPropName(eventName)] = (event: Event | CustomEvent<unknown>) =>
      emit('componentEvent', eventName, event);
  }
  const slotNodes: Record<string, unknown[]> = {};
  for (const child of normalizedChildren.value) {
    const slot = child.slot ?? 'default';
    (slotNodes[slot] ??= []).push(renderVueNode(child));
  }
  const slots = Object.fromEntries(
    Object.entries(slotNodes).map(([name, nodes]) => [name, () => nodes])
  );
  return h(component as never, componentProps, slots);
}

const VueRootComponent = defineComponent({
  name: 'ComponentLibraryVueRoot',
  setup: () => () => renderVueRoot() as VNode,
});

function renderReact(): void {
  const container = host.value;
  if (!container) return;
  defineCustomElements();
  nativeElement?.remove();
  nativeElement = null;
  reactRoot ??= createRoot(container);
  const component = reactBindings[componentExportName(props.tag)] as
    ComponentType<Record<string, unknown>> | undefined;
  if (!component) {
    reactRoot.render(createReactElement('div', { role: 'status' }, 'React 包未导出此组件。'));
    return;
  }
  const componentProps: Record<string, unknown> = { ...props.demoProps };
  for (const eventName of props.events) {
    componentProps[eventPropName(eventName)] = (event: Event | CustomEvent<unknown>) =>
      emit('componentEvent', eventName, event);
  }
  const children = normalizedChildren.value.map(renderReactNode);
  reactRoot.render(createReactElement(component, componentProps, ...children));
}

onMounted(() => {
  if (props.version === 'web-component') renderNative();
  else if (props.version === 'react') renderReact();
});

watch(
  () => props.demoProps,
  () => {
    if (props.version === 'web-component') applyNativeProps();
    else if (props.version === 'react') renderReact();
  },
  { deep: true, flush: 'post' }
);

onBeforeUnmount(() => {
  reactRoot?.unmount();
  reactRoot = null;
  nativeElement?.remove();
  nativeElement = null;
});
</script>

<template>
  <div class="component-library-preview" :class="`component-library-preview--${layout}`">
    <div v-if="layout === 'overlay'" class="component-library-preview__overlay-launcher">
      <div class="component-library-preview__overlay-copy">
        <span
          class="component-library-preview__overlay-status"
          :class="{ 'is-active': isOverlayActive }"
        >
          {{ isOverlayActive ? '浮层已打开' : '浮层待触发' }}
        </span>
        <p>该组件通过 body 级浮层挂载呈现，点击下方按钮即可交互体验，按 Esc 或点击遮罩关闭。</p>
      </div>
      <UiButton
        class="component-library-preview__overlay-trigger"
        size="sm"
        :variant="isOverlayActive ? 'secondary' : 'primary'"
        @click="emit('toggleState')"
      >
        {{ overlayActionLabel }}
      </UiButton>
    </div>

    <div
      ref="frame"
      class="component-library-preview__frame"
      :class="{
        'component-library-preview__frame--menu': layout === 'menu',
        'component-library-preview__frame--scroll': layout === 'scroll',
        'component-library-preview__frame--overlay-host': layout === 'overlay',
      }"
    >
      <span v-if="tag === 'gt-menu-divider'" class="component-library-preview__menu-ghost">
        新建文件
      </span>
      <div v-if="version === 'vue'" class="component-library-preview__vue">
        <VueRootComponent />
      </div>
      <div v-else ref="host" class="component-library-preview__framework-host" />
      <span v-if="tag === 'gt-menu-divider'" class="component-library-preview__menu-ghost">
        导出配置
      </span>
    </div>
    <UiButton
      v-if="replayable.has(tag)"
      class="component-library-preview__replay"
      size="sm"
      @click="replayMotion"
    >
      切换状态
    </UiButton>
  </div>
</template>

<style scoped lang="scss">
.component-library-preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
}

.component-library-preview__frame {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.component-library-preview--compact .component-library-preview__frame {
  width: auto;
  max-width: 100%;
  align-items: center;
}

.component-library-preview--compact .component-library-preview__framework-host,
.component-library-preview--compact .component-library-preview__vue {
  width: auto;
}

.component-library-preview--form .component-library-preview__frame {
  width: min(460px, 100%);
}

.component-library-preview--panel .component-library-preview__frame {
  width: min(640px, 100%);
}

.component-library-preview--wide .component-library-preview__frame {
  width: 100%;
}

.component-library-preview__frame--menu {
  width: 248px;
  padding: 6px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel);
  box-shadow: var(--ui-shadow-md);
}

.component-library-preview__menu-ghost {
  display: block;
  padding: 7px 12px;
  color: var(--ui-text-tertiary);
  font-size: var(--ui-font-size-sm);
  user-select: none;
}

.component-library-preview__frame--scroll {
  width: min(520px, 100%);
  height: 184px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel);
  overflow: hidden;
}

.component-library-preview__frame--scroll .component-library-preview__framework-host,
.component-library-preview__frame--scroll .component-library-preview__vue {
  height: 100%;
}

.component-library-preview__frame--scroll :deep(gt-scrollbar) {
  height: 100%;
}

.component-library-preview__frame--scroll :deep(p) {
  margin: 0;
  padding: 10px 16px;
  border-bottom: 1px solid var(--ui-border-subtle);
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-sm);
  line-height: 1.5;
}

.component-library-preview__frame--scroll :deep(p:last-child) {
  border-bottom: 0;
}

.component-library-preview__overlay-launcher {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  max-width: 440px;
  padding: 20px 24px;
  border: 1px dashed color-mix(in srgb, var(--primary-color) 36%, var(--ui-border-subtle));
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel);
  text-align: center;
}

.component-library-preview__overlay-copy {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.component-library-preview__overlay-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-full);
  color: var(--ui-text-secondary);
  background: var(--ui-surface-panel-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.component-library-preview__overlay-status.is-active {
  border-color: color-mix(in srgb, var(--primary-color) 48%, var(--ui-border-subtle));
  color: var(--ui-text-primary);
  background: color-mix(in srgb, var(--primary-color) 16%, var(--ui-surface-panel));
}

.component-library-preview__overlay-copy p {
  margin: 0;
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-sm);
  line-height: 1.55;
}

.component-library-preview__frame--overlay-host {
  width: 0;
  height: 0;
  overflow: visible;
}

.component-library-preview__framework-host,
.component-library-preview__vue {
  display: block;
  width: 100%;
  min-width: 0;
}

.component-library-preview__replay {
  margin-top: var(--gt-space-lg);
}
.component-library-preview__frame :deep(gt-shared-layout) {
  display: flex;
  gap: var(--gt-space-lg);
  &.reverse {
    flex-direction: row-reverse;
  }
  span {
    padding: var(--gt-space-sm);
    background: var(--gt-color-surface-muted);
  }
}
</style>
