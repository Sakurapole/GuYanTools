<script setup lang="ts">
import { ref, onBeforeUnmount, watch } from 'vue';
import type { PluginStateStats, PluginStateReset } from '@/contracts/plugin_state_management';
import UiButton from '../../components/ui/UiButton.vue';

const props = defineProps<{ pluginId: string; disabled: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const stats = ref<PluginStateStats>();
const pending = ref<PluginStateReset>();
const busy = ref(false);
const message = ref('');
const error = ref('');
const actions = {
  cache: { label: '清除缓存', detail: '仅删除此插件以 cache. 或 cache: 开头的数据。' },
  storage: { label: '清空私有数据', detail: '此插件的全部私有数据和缓存将被删除，设置会保留。' },
  settings: {
    label: '重置全部设置',
    detail: '全局、所有工作区和卡片实例的设置将恢复默认值，私有数据会保留。',
  },
};
let generation = 0;
function bytes(value: number) {
  if (value < 1024) return value + ' B';
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB';
  return (value / 1024 / 1024).toFixed(1) + ' MB';
}
async function perform(action: 'stats' | 'export' | 'import' | PluginStateReset) {
  if (busy.value || (props.disabled && action !== 'stats')) return;
  const ticket = ++generation;
  const id = props.pluginId;
  const api = window.pluginHostApi!;
  busy.value = true;
  pending.value = undefined;
  message.value = '';
  error.value = '';
  try {
    if (action === 'stats') {
      const result = await api.getPluginStateStats(id);
      if (ticket === generation) stats.value = result;
    } else if (action === 'import' || action === 'export') {
      const result =
        action === 'import' ? await api.importPluginState(id) : await api.exportPluginState(id);
      if (!result || ticket !== generation) return;
      message.value =
        (action === 'import' ? '已导入 ' : '已导出 ') +
        result.entries +
        ' 项，跳过 ' +
        result.excluded +
        ' 项。';
      if (action === 'import') {
        emit('changed');
        const next = await api.getPluginStateStats(id);
        if (ticket === generation) stats.value = next;
      }
    } else {
      const next = await api.resetPluginState(id, action);
      if (ticket !== generation) return;
      stats.value = next;
      message.value = actions[action].label + '已完成。';
      if (action === 'settings') emit('changed');
    }
  } catch {
    if (ticket === generation)
      error.value =
        action === 'import' && !message.value
          ? '导入失败。请检查备份大小、插件版本、工作区和卡片是否匹配。'
          : '操作失败，请刷新后重试。';
  } finally {
    if (ticket === generation) busy.value = false;
  }
}
watch(
  () => props.pluginId,
  () => {
    generation++;
    busy.value = false;
    stats.value = undefined;
    void perform('stats');
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  generation++;
});
defineExpose({ refresh: () => perform('stats') });
</script>
<template>
  <section class="plugin-storage" aria-label="存储与备份">
    <div class="plugin-storage__row">
      <strong>存储与备份</strong>
      <UiButton variant="ghost" size="sm" :disabled="busy" @click="perform('stats')"
        >刷新用量</UiButton
      >
    </div>
    <template v-if="stats">
      <div class="plugin-storage__row">
        <span>私有数据 · {{ stats.kvKeys }} 项</span><span>{{ bytes(stats.kvBytes) }}</span>
      </div>
      <div class="plugin-storage__row">
        <span>其中缓存 · {{ stats.cacheKeys }} 项</span><span>{{ bytes(stats.cacheBytes) }}</span>
      </div>
      <div class="plugin-storage__row">
        <span>设置覆盖 · {{ stats.settingOverrides }} 项</span
        ><span>{{ bytes(stats.settingsBytes) }}</span>
      </div>
      <p>所有工作区与卡片共用 {{ bytes(stats.quotaBytes) }} 额度。</p>
    </template>
    <div class="plugin-storage__actions">
      <UiButton
        variant="secondary"
        size="sm"
        :disabled="busy || disabled"
        @click="perform('export')"
        >导出备份</UiButton
      >
      <UiButton
        variant="secondary"
        size="sm"
        :disabled="busy || disabled"
        @click="perform('import')"
        >导入备份</UiButton
      >
    </div>
    <p>
      备份为明文
      JSON，排除缓存、密钥和临时授权。导入仅支持同一插件和版本，覆盖同名项，保留其他数据。
    </p>
    <div class="plugin-storage__actions">
      <UiButton
        v-for="(action, key) in actions"
        :key="key"
        size="sm"
        variant="ghost"
        :disabled="
          busy ||
          disabled ||
          !stats ||
          (key === 'cache'
            ? !stats.cacheKeys
            : key === 'storage'
              ? !stats.kvKeys
              : !stats.settingOverrides)
        "
        @click="pending = key"
        >{{ action.label }}</UiButton
      >
    </div>
    <div v-if="pending" class="plugin-storage__confirmation" role="alert">
      {{ actions[pending].detail }}此操作无法撤销。
      <div class="plugin-storage__actions">
        <UiButton size="sm" @click="pending = undefined">取消</UiButton>
        <UiButton size="sm" variant="danger" :disabled="busy || disabled" @click="perform(pending)"
          >确认{{ actions[pending].label }}</UiButton
        >
      </div>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="busy || message" role="status">{{ busy ? '正在处理…' : message }}</p>
  </section>
</template>
<style scoped lang="scss">
.plugin-storage {
  display: grid;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel-muted);
  font-size: var(--ui-font-size-sm);
}

.plugin-storage__row,
.plugin-storage__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.plugin-storage__row {
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}

.plugin-storage__row > span:first-child {
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-xs);
}

.plugin-storage__row > span:last-child {
  font-family: var(--ui-font-mono, Consolas, monospace);
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-primary);
}

.plugin-storage p {
  margin: 0;
  line-height: 1.55;
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
}

.plugin-storage [role='alert'] {
  color: var(--ui-state-error);
}

.plugin-storage__confirmation {
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--ui-state-error) 34%, var(--ui-border-subtle));
  border-radius: var(--ui-radius-sm);
  background: color-mix(in srgb, var(--ui-state-error) 10%, var(--ui-surface-panel));
  font-size: var(--ui-font-size-xs);
}
</style>
