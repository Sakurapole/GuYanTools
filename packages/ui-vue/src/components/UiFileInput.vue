<script setup lang="ts">
import { ref } from 'vue';
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
withDefaults(defineProps<{ accept?: string; multiple?: boolean; disabled?: boolean }>(), {
  accept: '',
  multiple: false,
  disabled: false,
});
const emit = defineEmits<{ change: [event: Event] }>();
const element = ref<(HTMLElement & { componentOnReady?: () => Promise<HTMLElement> }) | null>(null);
function nativeInput(): HTMLInputElement | null {
  return element.value?.shadowRoot?.querySelector('input') ?? null;
}
function click(): void {
  const input = nativeInput();
  if (input) input.click();
  else void element.value?.componentOnReady?.().then(() => nativeInput()?.click());
}
function clear(): void {
  const input = nativeInput();
  if (input) input.value = '';
}
function files(): FileList | null {
  return nativeInput()?.files ?? null;
}
function change(event: Event): void {
  emit('change', (event as CustomEvent<{ event: Event }>).detail.event);
}
defineExpose({
  click,
  clear,
  files,
  get inputRef() {
    return nativeInput();
  },
});
</script>
<template>
  <gt-file-input
    ref="element"
    :accept="accept"
    :multiple="multiple"
    :disabled="disabled"
    v-bind="$attrs"
    @gt-change="change"
  />
</template>
