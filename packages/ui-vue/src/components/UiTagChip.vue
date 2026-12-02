<script setup lang="ts">
import { defineCustomElements } from '@guyantools/ui-core';
if (typeof window !== 'undefined') defineCustomElements();
withDefaults(
  defineProps<{ label: string; color?: string; subtle?: boolean; removable?: boolean }>(),
  { color: 'var(--primary-color)', subtle: false, removable: false }
);
const emit = defineEmits<{ remove: [] }>();
</script>
<template>
  <gt-tag-chip
    :label="label"
    :color="color"
    :subtle="subtle"
    :removable="removable"
    v-bind="$attrs"
    @gt-remove="emit('remove')"
  />
</template>
