<script setup lang="ts">
defineProps<{ label: string; description?: string; icon?: string }>();

// Offline shapes only. Plugin-provided glyphs are always rendered as plain text.
const paths: Record<string, string> = {
  music:
    'M9 17V5l12-2v12M9 5v4l12-2M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0M21 15a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
  sliders:
    'M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  settings:
    'M10 2h4l.8 2.5 2 .9L19 4.3 21.7 8l-1.8 2v4l1.8 2-2.7 3.7-2.2-1.1-2 .9L14 22h-4l-.8-2.5-2-.9L5 19.7 2.3 16l1.8-2v-4L2.3 8 5 4.3l2.2 1.1 2-.9L10 2ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  play: 'M6 4v16l14-8z',
  pause: 'M8 4v16M16 4v16',
  power: 'M12 2v10M6 5a9 9 0 1 0 12 0',
  star: 'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
};
</script>

<template>
  <span v-if="icon" aria-hidden="true" class="tray-label__icon">
    <svg
      v-if="Object.hasOwn(paths, icon)"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path :d="paths[icon]" />
    </svg>
    <template v-else>{{ icon }}</template>
  </span>
  <span class="tray-label">
    <span>{{ label }}</span>
    <small v-if="description">{{ description }}</small>
  </span>
</template>

<style scoped>
.tray-label {
  min-width: 0;
  flex: 1;
  display: grid;
  gap: 2px;
  overflow-wrap: anywhere;
}
.tray-label small {
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-xs);
  font-weight: 400;
}
.tray-label__icon {
  color: var(--tray-accent, var(--ui-text-secondary));
  width: 18px;
  height: 18px;
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  font-size: 15px;
}
.tray-label__icon svg {
  width: 16px;
  height: 16px;
}
</style>
