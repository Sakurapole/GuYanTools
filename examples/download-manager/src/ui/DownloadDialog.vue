<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string;
    width?: number;
    busy?: boolean;
    error?: string;
  }>(),
  { width: 560, busy: false }
);
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <gt-dialog
    :open="true"
    :close-on-esc="!busy"
    :close-on-mask="false"
    :style="{ '--gt-dialog-width': width + 'px' }"
    :aria-label="title"
    @gt-open-change="!busy && emit('close')"
  >
    <div slot="header" class="download-dialog-heading">
      <h2 class="download-dialog-title">{{ title }}</h2>
    </div>
    <div class="download-dialog-body">
      <slot />
      <p v-if="error" class="download-dialog-error" role="alert">{{ error }}</p>
    </div>
    <div slot="footer" class="download-dialog-actions">
      <slot name="actions" />
    </div>
  </gt-dialog>
</template>
