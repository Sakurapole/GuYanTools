<script setup lang="ts">
import { computed } from 'vue';
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
const props = defineProps<{
  modelValue: string;
  options: Array<{ label: string; value: string }>;
}>();
// Snapshot reactive collections so in-place Vue edits reach Stencil reference watchers.
const optionsSnapshot = computed(() =>
  props.options.map((option) => ({ label: option.label, value: option.value }))
);
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
function change(event: Event): void {
  emit('update:modelValue', (event as CustomEvent<{ value: string }>).detail.value);
}
</script>
<template>
  <gt-font-picker
    :value="modelValue"
    :options.prop="optionsSnapshot"
    v-bind="$attrs"
    @gt-change="change"
  />
</template>
