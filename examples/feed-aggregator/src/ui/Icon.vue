<script setup lang="ts">
import { computed } from 'vue';

export type IconName =
  | 'home'
  | 'rss'
  | 'globe'
  | 'braces'
  | 'settings'
  | 'refresh'
  | 'search'
  | 'star'
  | 'external'
  | 'check'
  | 'plus'
  | 'edit'
  | 'trash'
  | 'bolt'
  | 'arrow-left'
  | 'chevron-left'
  | 'chevron-right'
  | 'inbox';

const props = defineProps<{ name: IconName; filled?: boolean }>();

// 每个图标合并为单一 path，避免多个 v-if 产生大量 Remote UI 注释占位节点
const PATHS: Record<IconName, string> = {
  home: 'M3 10.5L12 3l9 7.5M5 9.5V20h14V9.5M9.5 20v-6h5v6',
  rss: 'M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16M5.5 17a1.5 1.5 0 1 0 0.01 0',
  globe:
    'M12 3a9 9 0 1 0 0.01 0M3 12h18M12 3a13.5 13.5 0 0 1 3.5 9A13.5 13.5 0 0 1 12 21a13.5 13.5 0 0 1-3.5-9A13.5 13.5 0 0 1 12 3z',
  braces:
    'M8 4H6a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h2M16 4h2a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-2',
  settings:
    'M12 9a3 3 0 1 0 0.01 0M12 2v2.5M12 19.5V22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2 12h2.5M19.5 12H22M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77',
  refresh: 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6',
  search: 'M11 4a7 7 0 1 0 0.01 0M20 20l-3.8-3.8',
  star: 'M12 2.8l2.9 5.9 6.5 0.9-4.7 4.6 1.1 6.4-5.8-3-5.8 3 1.1-6.4-4.7-4.6 6.5-0.9z',
  external: 'M14 4h6v6M10 14L20 4M19 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6',
  check: 'M4 12.5L9.5 18L20 6',
  plus: 'M12 5v14M5 12h14',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14',
  bolt: 'M13 2L4 14h7.5L10.5 22L20 10h-7.5z',
  'arrow-left': 'M19 12H5M11 6l-6 6 6 6',
  'chevron-left': 'M15 5l-7 7 7 7',
  'chevron-right': 'M9 5l7 7-7 7',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.4 5h13.2L22 12v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7z',
};

const d = computed(() => PATHS[props.name]);
const fillMode = computed(() => (props.name === 'star' && props.filled ? 'currentColor' : 'none'));
</script>

<template>
  <svg
    class="fa-icon"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="d" :fill="fillMode" />
  </svg>
</template>
