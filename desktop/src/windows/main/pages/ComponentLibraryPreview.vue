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
import type { ComponentVersion, DemoNode } from './component_library_catalog';
import { componentExportName } from './component_library_catalog';

const props = defineProps<{
  tag: string;
  version: ComponentVersion;
  demoProps: Record<string, unknown>;
  children?: DemoNode[];
  events: string[];
}>();
const emit = defineEmits<{
  componentEvent: [eventName: string, event: Event | CustomEvent<unknown>];
}>();

const host = ref<HTMLDivElement | null>(null);
let nativeElement: HTMLElement | null = null;
let reactRoot: Root | null = null;
const nativeBindings = VueBindings as unknown as Record<string, unknown>;
const reactBindings = ReactBindings as unknown as Record<string, unknown>;
const vueComponent = computed(() => nativeBindings[componentExportName(props.tag)]);
const normalizedChildren = computed(() => props.children ?? []);

function eventPropName(eventName: string): string {
  return `on${eventName
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')}`;
}

function appendNativeNode(node: DemoNode): HTMLElement {
  const element = document.createElement(node.tag);
  if (node.slot) element.setAttribute('slot', node.slot);
  if (node.props) Object.assign(element, node.props);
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
    return h(component as never, { ...(node.props ?? {}) }, slots);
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
  const nodeProps = { ...(node.props ?? {}), ...(node.slot ? { slot: node.slot } : {}) };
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
  <div v-if="version === 'vue'" class="component-library-preview__vue">
    <VueRootComponent />
  </div>
  <div v-else ref="host" class="component-library-preview__framework-host" />
</template>

<style scoped lang="scss">
.component-library-preview__framework-host,
.component-library-preview__vue {
  display: block;
  width: 100%;
  min-width: 0;
}
</style>
