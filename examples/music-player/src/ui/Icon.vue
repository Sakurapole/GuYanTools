<script setup lang="ts">
const paths = {
  play: 'M6 4Q6 2 8 3L21 11Q22.7 12 21 13L8 21Q6 22 6 20Z',
  pause: 'M5 4H10V20H5ZM14 4H19V20H14Z',
  next: 'M4 5Q4 3 6 4L17 11Q18.5 12 17 13L6 20Q4 21 4 19ZM18 4H21V20H18Z',
  previous: 'M20 5Q20 3 18 4L7 11Q5.5 12 7 13L18 20Q20 21 20 19ZM3 4H6V20H3Z',
  shuffle: 'M3 6H5C11 6 13 18 18 18H21M18 15L21 18L18 21M3 18H5Q7 18 9 15M14.7 9Q16.5 6 18 6H21M18 3L21 6L18 9',
  repeat: 'M3 11V9Q3 6 6 6H20L17 3M20 6L17 9M21 13V15Q21 18 18 18H4L7 15M4 18L7 21',
  volume: 'M3 9H7L12 5V19L7 15H3ZM16 9Q19 12 16 15M19 6Q25 12 19 18',
  mute: 'M3 9H7L12 5V19L7 15H3ZM16 10L21 15M21 10L16 15',
  heart: 'M20.5 5.7C18.4 3.5 14.7 3.5 12 6.2C9.3 3.5 5.6 3.5 3.5 5.7C-.6 10.1 3.2 15.4 12 21C20.8 15.4 24.6 10.1 20.5 5.7Z',
  wave: 'M2 11V13M6 7V17M10 3V21M14 8V16M18 5V19M22 10V14',
};
defineProps<{ name: keyof typeof paths; filled?: boolean }>();
</script>

<template>
  <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true">
    <path v-if="['play', 'pause', 'previous', 'next'].includes(name)" :d="paths[name]" fill="currentColor" />
    <path v-else :d="paths[name]" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"
      stroke-linejoin="round" :fill="filled ? 'currentColor' : 'none'" />
  </svg>
</template>
