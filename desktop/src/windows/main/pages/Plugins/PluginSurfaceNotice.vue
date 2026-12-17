<script setup lang="ts">
import UiButton from '../../components/ui/UiButton.vue';
import type { SurfaceIssue } from './plugin_surface';

defineProps<{ issue: SurfaceIssue; pluginId: string }>();
const guidance = {
  upgrade: [
    '需升级插件',
    '当前版本不支持共享页面。请在插件平台检查更新，或向作者获取支持 Remote UI 的版本。无需卸载插件。',
  ],
  editor: ['编辑器暂不支持共享运行时', '请在知识库查看文档，或升级到支持宿主文档会话的编辑器。'],
  unavailable: ['插件页面不可用', '请检查插件是否已启用、页面是否可用，以及宿主是否处于安全模式。'],
  failed: ['页面加载失败', '请检查插件状态后重试。重试不会重新执行之前的操作。'],
  changed: ['插件已更改', '请关闭此页面，再从插件平台或知识库重新打开。'],
};
</script>

<template>
  <section class="plugin-surface-notice" role="alert">
    <strong>{{ guidance[issue][0] }}</strong>
    <span>{{ pluginId }}</span>
    <p>{{ guidance[issue][1] }}</p>
    <slot />
    <div class="plugin-surface-notice__actions">
      <slot name="actions" />
      <UiButton size="sm" variant="secondary" @click="$router.push('/plugins')"
        >打开插件平台</UiButton
      >
    </div>
  </section>
</template>

<style scoped lang="scss">
.plugin-surface-notice {
  box-sizing: border-box;
  height: 100%;
  overflow: auto;
  padding: 24px;
  background: var(--ui-surface-panel);
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-sm);
  overflow-wrap: anywhere;
  strong {
    display: block;
    margin-bottom: 6px;
    color: var(--ui-text-primary);
  }
  &__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 16px;
  }
}
</style>
