<script lang="ts" setup>
import type { AppSettingsTabId } from '@/contracts/app_config';

type Name =
  AppSettingsTabId | 'recenter' | 'reset' | 'expand' | 'back' | 'chevron' | 'locate' | 'size';
defineProps<{ name: Name }>();

const paths: Record<Name, string> = {
  general: 'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h6m4 0h8M7 4v4h4V4zM13 10v4h4v-4zM9 16v4h4v-4z',
  'file-transfer': 'M3 17V6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v1M6 13h14l-3-3m1 8H4l3 3',
  'web-security':
    'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c-5 4-5 14 0 18 5-4 5-14 0-18Z',
  plugins: 'M4 13V6h6a3 3 0 1 1 5 0h5v5a3 3 0 1 0 0 5v5h-6a3 3 0 1 0-5 0H4v-4a3 3 0 1 0 0-4Z',
  terminal:
    'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 4 3 3-3 3m6 0h4',
  'multi-device-clipboard':
    'M14 5h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h3m0-2h6v4H9zM8 12h8m-8 4h5',
  'sync-center': 'M4 10a8 8 0 0 1 14-4l2 3m0-5v5h-5M20 14a8 8 0 0 1-14 4l-2-3m0 5v-5h5',
  knowledge: 'M12 6c-3-2-6-2-10-2v15c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2Zm0 0v15',
  'quick-launch': 'M14 2 4 14h7l-1 8 10-12h-7Z',
  shortcuts:
    'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M6 12h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M8 15h8',
  recenter: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM12 2v5m0 10v5M2 12h5m10 0h5',
  reset: 'M4 4v6h6M4 10a8 8 0 1 1 1.2 7',
  expand: 'M5 19 18 6M8 6h10v10',
  back: 'M20 12H4m7-7-7 7 7 7',
  chevron: 'm6 9 6 6 6-6',
  locate: 'M3 4h11v4H3zM3 12h5M3 17h4M19 15a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm-1 3 4 4',
  size: 'M4 10V4h6m4 0h6v6m0 4v6h-6M10 20H4v-6M4 4l5 5m6 6 5 5',
};
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path :d="paths[name]" />
  </svg>
</template>
