<script setup lang="ts">
import { ref, toRaw, watch } from 'vue';
import { ensureGuYanElements } from '../register';
import type { UiTreeDropPayload, UiTreeEventPayload, UiTreeNodeData } from './ui_tree';
ensureGuYanElements();
const props = withDefaults(
  defineProps<{
    nodes: UiTreeNodeData[];
    selectedId?: string;
    expandedIds?: string[];
    emptyText?: string;
    indentSize?: number;
  }>(),
  { selectedId: '', expandedIds: () => [], emptyText: '暂无内容', indentSize: 16 }
);
const emit = defineEmits<{
  'update:expandedIds': [ids: string[]];
  select: [node: UiTreeNodeData];
  activate: [node: UiTreeNodeData];
  contextmenu: [payload: UiTreeEventPayload];
  drop: [payload: UiTreeDropPayload];
}>();
function detail<T>(event: Event): T {
  return (event as CustomEvent<T>).detail;
}
function expandedChange(event: Event): void {
  emit('update:expandedIds', detail<{ value: string[] }>(event).value);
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
function drop(event: Event): void {
  emit('drop', detail<UiTreeDropPayload>(event));
}
const element = ref<(HTMLElement & { refresh?: () => Promise<void> }) | null>(null);
watch(
  () => props.nodes,
  () => {
    void element.value?.refresh?.();
  },
  { deep: true, flush: 'post' }
);
</script>
<template>
  <gt-tree
    ref="element"
    :nodes.prop="toRaw(nodes)"
    :selected-id="selectedId"
    :expandedIds.prop="expandedIds.slice()"
    :empty-text="emptyText"
    :indent-size="indentSize"
    v-bind="$attrs"
    @gt-expanded-change="expandedChange"
    @gt-select="select"
    @gt-activate="activate"
    @gt-contextmenu="contextmenu"
    @gt-drop="drop"
  />
</template>
