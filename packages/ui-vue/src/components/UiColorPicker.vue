<script setup lang="ts">
import { computed } from 'vue';
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
const props = withDefaults(
  defineProps<{
    modelValue: string;
    swatches?: string[];
    label?: string;
    ariaLabel?: string;
    placeholder?: string;
    allowTransparent?: boolean;
    allowEmpty?: boolean;
    showInput?: boolean;
    size?: 'sm' | 'md';
  }>(),
  {
    swatches: () => [],
    label: '',
    ariaLabel: '',
    placeholder: '#ffffff',
    allowTransparent: false,
    allowEmpty: false,
    showInput: true,
    size: 'sm',
  }
);
// Snapshot reactive collections so in-place Vue edits reach Stencil reference watchers.
const swatchesSnapshot = computed(() => props.swatches.slice());
const emit = defineEmits<{ 'update:modelValue': [value: string]; change: [value: string] }>();
function change(event: Event) {
  const value = (event as CustomEvent<{ value: string }>).detail.value;
  emit('update:modelValue', value);
  emit('change', value);
}
</script>
<template>
  <gt-color-picker
    :value="modelValue"
    :swatches.prop="swatchesSnapshot"
    :label="label"
    :aria-label="ariaLabel"
    :placeholder="placeholder"
    :allow-transparent="allowTransparent"
    :allow-empty="allowEmpty"
    :show-input="showInput"
    :size="size"
    v-bind="$attrs"
    @gt-change="change"
  />
</template>
