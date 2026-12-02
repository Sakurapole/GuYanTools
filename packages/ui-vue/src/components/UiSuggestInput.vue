<script setup lang="ts">
import { computed } from 'vue';
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
const props = withDefaults(
  defineProps<{
    modelValue: string;
    suggestions: string[];
    placeholder?: string;
    disabled?: boolean;
    size?: 'sm' | 'md' | 'lg';
    spellcheck?: boolean | 'true' | 'false';
    autocorrect?: string;
    autocapitalize?: string;
  }>(),
  { placeholder: '', disabled: false, size: 'md' }
);
// Snapshot reactive collections so in-place Vue edits reach Stencil reference watchers.
const suggestionsSnapshot = computed(() => props.suggestions.slice());
const emit = defineEmits<{
  'update:modelValue': [value: string];
  change: [value: string];
  enter: [value: string];
  select: [value: string];
  focus: [];
  blur: [];
}>();
function valueFrom(event: Event): string {
  return (event as CustomEvent<{ value: string }>).detail.value;
}
function input(event: Event): void {
  const value = valueFrom(event);
  emit('update:modelValue', value);
  emit('change', value);
}
</script>
<template>
  <gt-suggest-input
    :value="modelValue"
    :suggestions.prop="suggestionsSnapshot"
    :placeholder="placeholder"
    :disabled="disabled"
    :size="size"
    :spellCheck.prop="spellcheck"
    :autoCorrect.prop="autocorrect"
    :autocapitalize="autocapitalize"
    v-bind="$attrs"
    @gt-input="input"
    @gt-select="emit('select', valueFrom($event))"
    @gt-enter="emit('enter', valueFrom($event))"
    @gt-focus="emit('focus')"
    @gt-blur="emit('blur')"
  />
</template>
