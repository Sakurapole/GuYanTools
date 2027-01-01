<script lang="ts" setup>
import type { PluginPageOpenMode } from '@/contracts/plugin_host';

defineProps<{ mode: PluginPageOpenMode }>();
const labels = { main: '主应用页面', window: '独立窗口', both: '选择打开方式' };
</script>

<template>
  <svg
    width="17"
    height="17"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.35"
    stroke-linecap="round"
    stroke-linejoin="round"
    role="img"
    :aria-label="labels[mode]"
  >
    <g v-if="mode === 'both'">
      <rect x="5.5" y="1.5" width="9" height="9" rx="1.5" />
      <path d="M3 5.5A1.5 1.5 0 0 0 1.5 7v6A1.5 1.5 0 0 0 3 14.5h6a1.5 1.5 0 0 0 1.5-1.5" />
    </g>
    <path
      v-else-if="mode === 'window'"
      d="M6 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V10M9 2.5h4.5V7M8 8l5.5-5.5"
    />
    <g v-else>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
      <path d="M1.5 5.5h13M5.5 5.5v8" />
    </g>
  </svg>
</template>
