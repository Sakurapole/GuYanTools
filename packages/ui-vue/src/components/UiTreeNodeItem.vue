<script setup lang="ts">
import { ref, toRaw, watch } from 'vue';
import { ensureGuYanElements } from '../register';
import type { UiTreeEventPayload, UiTreeNodeData, UiTreeDropPayload } from './ui_tree';
ensureGuYanElements();
const props = withDefaults(
  defineProps<{
    node: UiTreeNodeData;
    level?: number;
    indentSize?: number;
    expandedIds?: string[];
    selectedId?: string;
  }>(),
  { level: 0, indentSize: 16, expandedIds: () => [], selectedId: '' }
);
const emit = defineEmits<{
  toggle: [node: UiTreeNodeData];
  select: [node: UiTreeNodeData];
  activate: [node: UiTreeNodeData];
  contextmenu: [payload: UiTreeEventPayload];
  dragstart: [node: UiTreeNodeData];
  drop: [payload: Omit<UiTreeDropPayload, 'draggedNode'>];
}>();
function detail<T>(event: Event): T {
  return (event as CustomEvent<T>).detail;
}
function toggle(event: Event): void {
  emit('toggle', detail<{ node: UiTreeNodeData }>(event).node);
}
function select(event: Event): void {
  emit('select', detail<{ node: UiTreeNodeData }>(event).node);
}
function activate(event: Event): void {
  emit('activate', detail<{ node: UiTreeNodeData }>(event).node);
}
function contextmenu(event: Event): void {
  emit('contextmenu', detail<UiTreeEventPayload>(event));
}
function dragstart(event: Event): void {
  emit('dragstart', detail<{ node: UiTreeNodeData }>(event).node);
}
function drop(event: Event): void {
  emit('drop', detail<Omit<UiTreeDropPayload, 'draggedNode'>>(event));
}
const element = ref<(HTMLElement & { refresh?: () => Promise<void> }) | null>(null);
watch(
  () => props.node,
  () => {
    void element.value?.refresh?.();
  },
  { deep: true, flush: 'post' }
);
</script>
<template>
  <gt-tree-node-item
    ref="element"
    :node.prop="toRaw(node)"
    :level="level"
    :indent-size="indentSize"
    :expandedIds.prop="expandedIds.slice()"
    :selected-id="selectedId"
    v-bind="$attrs"
    @gt-toggle="toggle"
    @gt-select="select"
    @gt-activate="activate"
    @gt-contextmenu="contextmenu"
    @gt-dragstart="dragstart"
    @gt-node-drop="drop"
  />
</template>
