<template>
  <!-- <div ref="small-sidebar-btn-ref" class="small-sidebar-btn" :style="style" @click="sidebarClick">
    <svg class="navigation-icon" xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="-2 -2 28 28">
      <path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
        d="m3 11l19-9l-9 19l-2-8z" />
    </svg>
  </div> -->

  <div class="sidebar-container" :class="{ visible: sidebarVisible }">
    <div class="sidebar-expand"></div>
  </div>
</template>

<script lang="ts" setup>
import { bottombarHeight, sidebarBtnSize, topbarHeight } from '@/windows/main/constants/layout';
import { useBarStore } from '@/windows/main/stores/bar_store';
import { useDraggable, useElementSize } from '@vueuse/core';
import { onMounted, onUnmounted, toRefs, useTemplateRef } from 'vue';
import { useTheme } from '../../composables/theme';
import { shouldCloseSidebarOnDocumentMouseDown } from './sidebar_document_interaction';

const props = withDefaults(
  defineProps<{
    boundsTop?: number;
    boundsLeft?: number;
    parentWidth?: number;
    parentHeight?: number;
  }>(),
  {}
);
const { parentHeight } = toRefs(props);

const { sidebarVisible } = toRefs(useBarStore());
const { setSidebarVisible } = useBarStore();
const smallSidebarBtn = useTemplateRef<HTMLDivElement>('small-sidebar-btn-ref');
const { height: elHeight } = useElementSize(smallSidebarBtn);

const { y } = useDraggable(smallSidebarBtn, {
  initialValue: { x: 0, y: parentHeight.value / 2 },
  preventDefault: true,
  axis: 'y',
  onMove: (position) => {
    // 计算 y 的最大可移动值
    const maxY = parentHeight.value - elHeight.value;

    // 限制 y 的范围
    position.y = Math.max(0, Math.min(position.y - 30, maxY));
  },
});

useTheme();

function handleDocumentMouseDown(event: MouseEvent) {
  const container = document.querySelector('.sidebar-container');
  const switchSidebarBtn = document.querySelector('.switch-sidebar-btn');
  if (shouldCloseSidebarOnDocumentMouseDown(event.target as Node | null, container, switchSidebarBtn)) {
    setSidebarVisible(false);
  }
}

onMounted(() => {
  y.value = window.innerHeight - bottombarHeight - topbarHeight - sidebarBtnSize;
  document.addEventListener('mousedown', handleDocumentMouseDown);
});

onUnmounted(() => {
  document.removeEventListener('mousedown', handleDocumentMouseDown);
});
</script>

<style lang="scss">
@use './sidebar.scss';
</style>
