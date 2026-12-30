<script setup lang="ts">
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import '@/windows/main/assets/foundation.scss';
import '@/windows/main/assets/theme.scss';
import '@/windows/main/assets/patterns.scss';
import '@/windows/main/assets/motion.scss';
import '@/windows/main/assets/tooltip.scss';
import '@/windows/main/assets/app.scss';

const route = useRoute();
const title = computed(() => String(route.meta.title || '插件窗口') + ' - GuYanTools');
watch(
  title,
  (value) => {
    document.title = value;
  },
  { immediate: true }
);
</script>

<template>
  <main class="plugin-window-shell">
    <router-view />
  </main>
</template>

<style scoped lang="scss">
.plugin-window-shell {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background: var(--ui-acrylic-canvas, var(--background-color));
  color: var(--ui-text-primary);
}
</style>
