<script lang="ts" setup>
withDefaults(defineProps<{ width?: number; height?: number }>(), { width: 16, height: 16 });
</script>

<template>
  <svg
    :width="width"
    :height="height"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="1.8"
    aria-hidden="true"
  >
    <rect x="2" y="4" width="20" height="15" rx="2" />
    <circle cx="7.5" cy="9" r="1.5" fill="currentColor" stroke="none" />
    <path d="m3 17 5-5 3 3 5-6 6 7" />
  </svg>
</template>
