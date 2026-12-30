<script setup lang="ts">
import { ref } from 'vue';
import type { PluginStateRetention } from '@/contracts/plugin_state_management';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import UiButton from '../../components/ui/UiButton.vue';
defineProps<{ name: string }>();
const emit = defineEmits<{ cancel: []; confirm: [retention: PluginStateRetention] }>();
const keep = ref(true);
</script>
<template>
  <UiDialog
    :model-value="true"
    width="420px"
    max-width="94vw"
    aria-label="卸载插件"
    z-index="var(--ui-z-secure-modal)"
    @close="emit('cancel')"
  >
    <template #header><div class="plugin-uninstall__header">卸载插件</div></template>
    <div class="plugin-uninstall">
      <strong>确定卸载 {{ name }} 吗？</strong>
      <UiCheckbox v-model="keep">保留设置和私有数据，供重装后使用</UiCheckbox>
      <span v-if="!keep" role="alert"
        >将删除此插件在所有工作区与卡片中的设置、私有数据和缓存，无法撤销。</span
      >
    </div>
    <template #footer>
      <div class="plugin-uninstall__actions">
        <UiButton @click="emit('cancel')">取消</UiButton>
        <UiButton variant="danger" @click="emit('confirm', keep ? 'keep' : 'remove')">{{
          keep ? '卸载插件' : '卸载并删除数据'
        }}</UiButton>
      </div>
    </template>
  </UiDialog>
</template>
<style scoped>
.plugin-uninstall {
  display: grid;
  gap: 14px;
  padding: 18px 20px 20px;
  overflow-wrap: anywhere;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
}
.plugin-uninstall__header {
  padding: 14px 20px;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-lg);
  font-weight: 700;
}
.plugin-uninstall [role='alert'] {
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--ui-state-error) 36%, transparent);
  border-radius: var(--ui-radius-sm);
  background: color-mix(in srgb, var(--ui-state-error) 12%, var(--ui-surface-panel));
  color: var(--ui-state-error);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}
.plugin-uninstall__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px 14px;
}
</style>
