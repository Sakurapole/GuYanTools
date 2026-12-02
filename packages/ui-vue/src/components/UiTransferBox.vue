<script setup lang="ts">
import { computed } from 'vue';
import type { Components } from '@guyantools/ui-core';
import { ensureGuYanElements } from '../register';
ensureGuYanElements();
type UiTransferBoxItem = Components.GtTransferBox['items'][number];
const props = withDefaults(
  defineProps<{
    items: UiTransferBoxItem[];
    modelValue: string[];
    sourceTitle?: string;
    targetTitle?: string;
    sourceEmptyText?: string;
    targetEmptyText?: string;
  }>(),
  {
    sourceTitle: '可选项',
    targetTitle: '已选择',
    sourceEmptyText: '暂无可选项',
    targetEmptyText: '暂无选择项',
  }
);
const emit = defineEmits<{ 'update:modelValue': [value: string[]]; change: [value: string[]] }>();
const itemsSnapshot = computed(() => props.items.map((item) => ({ ...item })));
function change(event: Event): void {
  const { value } = (event as CustomEvent<{ value: string[] }>).detail;
  emit('update:modelValue', value);
  emit('change', value);
}
</script>
<template>
  <gt-transfer-box
    :items.prop="itemsSnapshot"
    :modelValue.prop="modelValue.slice()"
    :source-title="sourceTitle"
    :target-title="targetTitle"
    :source-empty-text="sourceEmptyText"
    :target-empty-text="targetEmptyText"
    v-bind="$attrs"
    @gt-change="change"
  />
</template>
