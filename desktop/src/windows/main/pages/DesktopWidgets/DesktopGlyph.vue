<script lang="ts" setup>
// All common controls remain legible when the icon service is offline.
const paths = {
  desktop: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  folder: 'M3 18V6q0-2 2-2h4l3 3h7q2 0 2 2v1M3 19l2-8h17l-2 8H3z',
  check: 'M4 12l5 5L20 6',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h5',
  open: 'M14 4h6v6M20 4l-9 9M10 5H4v15h15v-6',
  monitor: 'M3 4h18v13H3zM12 17v3M7 21h10',
  extension:
    'M4 4h6a2.5 2.5 0 0 1 5 0h5v6a2.5 2.5 0 1 0 0 5v5h-5a2.5 2.5 0 1 0-5 0H4v-5a2.5 2.5 0 0 0 0-5z',
};
withDefaults(defineProps<{ name: keyof typeof paths; size?: number }>(), { size: 18 });
</script>
<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linejoin="round"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <path :d="paths[name]" />
  </svg>
</template>
