<script setup lang="ts">
import UiButton from '../../components/ui/UiButton.vue';
import { SURFACE_GUIDANCE, type SurfaceIssue } from './plugin_surface';

defineProps<{ issue: SurfaceIssue; pluginId: string }>();
</script>

<template>
  <section class="plugin-surface-notice" role="alert">
    <strong>{{ SURFACE_GUIDANCE[issue][0] }}</strong>
    <span>{{ pluginId }}</span>
    <p>{{ SURFACE_GUIDANCE[issue][1] }}</p>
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
