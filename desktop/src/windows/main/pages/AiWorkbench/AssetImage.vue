<script lang="ts" setup>
import { ref, watch } from 'vue';
import { ImageOff } from '@lucide/vue';
import { useWorkbench } from './workbench';
const props = defineProps<{ id: string; thumbnail?: boolean; label?: string }>();
const w = useWorkbench();
const src = ref(''),
  error = ref(false);
watch(
  () => [props.id, props.thumbnail, w.active] as const,
  async ([id, thumbnail, active], _old, onCleanup) => {
    let current = true;
    onCleanup(() => (current = false));
    src.value = '';
    error.value = false;
    if (!id || !active) return;
    try {
      const url = await w.api.readImage(id, !!thumbnail);
      if (current) src.value = url;
    } catch {
      if (current) error.value = true;
    }
  },
  { immediate: true }
);
</script>
<template>
  <img
    v-if="src && !error"
    :src="src"
    :alt="label || w.assets.get(id)?.name || '图片'"
    draggable="false"
    @error="error = true"
  />
  <span
    v-else-if="error"
    class="asset-error"
    role="img"
    aria-label="图片文件不可用"
    title="图片文件不可用"
    ><ImageOff class="ico"
  /></span>
  <span v-else class="asset-loading" aria-label="读取图片" />
</template>
