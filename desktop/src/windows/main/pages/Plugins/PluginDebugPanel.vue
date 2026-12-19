<script setup lang="ts">
import PluginAIToolsPanel from './PluginAIToolsPanel.vue';
import PluginRuntimeMetrics from './PluginRuntimeMetrics.vue';
import PluginActionIcon from './PluginActionIcon.vue';
import { computed, ref, watch } from 'vue';
import type {
  PluginAuditEvent,
  PluginContributionsSummary,
  PluginPermission,
  PluginSettingSchema,
  InstalledPluginRecord,
} from '@/contracts/plugin_host';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSelect, { type UiSelectOption } from '../../components/ui/UiSelect.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import { getPermissionCopy, getPermissionTier } from './permission_copy_client';

export interface PluginDebugInfo {
  record: InstalledPluginRecord;
  audit: PluginAuditEvent[];
  contributions: PluginContributionsSummary;
  capabilities: Array<{
    pluginId: string;
    id: string;
    qualifiedId: string;
    kind: string;
    operations: string[];
  }>;
  consecutiveStartFailures: number;
}

const props = defineProps<{
  pluginId: string;
  visible: boolean;
}>();
const emit = defineEmits<{ close: [] }>();

const info = ref<PluginDebugInfo | null>(null);
const settings = ref<Record<string, unknown>>({});
const errorMessage = ref('');
const showDeniedOnly = ref(false);

const settingsSchema = computed<Record<string, PluginSettingSchema>>(
  () => info.value?.record.manifest.settings ?? {}
);
const pendingPermissions = computed(() => {
  if (!info.value) return [] as PluginPermission[];
  const approved = new Set(info.value.record.approvedPermissions);
  return info.value.record.manifest.permissions.filter((permission) => !approved.has(permission));
});
const filteredAudit = computed(() => {
  if (!info.value) return [];
  return showDeniedOnly.value
    ? info.value.audit.filter((event) => event.result === 'denied')
    : info.value.audit;
});

function settingValue(key: string, schema: PluginSettingSchema): string {
  return String(settings.value[key] ?? schema.default ?? (schema.type === 'number' ? 0 : ''));
}

function settingOptions(schema: PluginSettingSchema): UiSelectOption[] {
  return (schema.options ?? []).map((option) => ({
    label: option.label,
    value: option.value,
  }));
}

async function load() {
  if (!window.pluginHostApi || !props.pluginId) return;
  errorMessage.value = '';
  try {
    info.value = await window.pluginHostApi.getPluginDebugInfo(props.pluginId);
    settings.value = await window.pluginHostApi.getPluginSettings(props.pluginId);
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '加载调试信息失败';
  }
}

async function saveSetting(key: string, value: unknown) {
  if (!window.pluginHostApi) return;
  try {
    await window.pluginHostApi.setPluginSetting(props.pluginId, key, value);
    settings.value = await window.pluginHostApi.getPluginSettings(props.pluginId);
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '保存设置失败';
  }
}

watch(
  () => [props.visible, props.pluginId],
  () => {
    if (props.visible) void load();
  },
  { immediate: true }
);
</script>

<template>
  <UiDialog
    :model-value="visible && Boolean(info)"
    width="760px"
    max-width="94vw"
    aria-label="插件调试信息"
    z-index="calc(var(--ui-z-secure-modal) + 1)"
    @close="emit('close')"
  >
    <template v-if="info" #header>
      <div class="plugin-debug__header">
        <div class="plugin-debug__heading">
          <h2>调试 · {{ info.record.manifest.displayName }}</h2>
          <p class="plugin-debug__meta">
            <code>{{ info.record.manifest.id }}</code>
            <span>v{{ info.record.manifest.version }}</span>
            <span>{{ info.record.status }}</span>
            <span v-if="info.consecutiveStartFailures" class="plugin-debug__denied"
              >连续失败 {{ info.consecutiveStartFailures }}</span
            >
            <span
              :class="info.record.signatureVerified ? 'plugin-debug__ok' : 'plugin-debug__warn'"
            >
              {{
                info.record.signatureVerified
                  ? '签名已验证'
                  : info.record.signatureWarning ||
                    (info.record.packageSha256 ? '未签名' : '无签名信息')
              }}
            </span>
            <span v-if="info.record.packageSha256"
              >SHA-256 {{ info.record.packageSha256.slice(0, 12) }}…</span
            >
          </p>
        </div>
        <UiIconButton variant="ghost" size="sm" aria-label="关闭调试面板" @click="emit('close')">
          <PluginActionIcon name="close" />
        </UiIconButton>
      </div>
    </template>

    <UiScrollbar v-if="info" class="plugin-debug__scroll" :x="false" :y="true" :size="6">
      <div class="plugin-debug__panel">
        <p v-if="errorMessage" class="plugin-debug__error">{{ errorMessage }}</p>
        <p v-if="info.record.error" class="plugin-debug__error">
          最近错误：{{ info.record.error }}
        </p>

        <PluginRuntimeMetrics :plugin-id="pluginId" :visible="visible" />
        <PluginAIToolsPanel :plugin-id="pluginId" />

        <section class="plugin-debug__section">
          <h3>权限</h3>
          <ul class="plugin-debug__list">
            <li v-for="permission in info.record.manifest.permissions" :key="permission">
              <span class="plugin-debug__perm-title">{{
                getPermissionCopy(permission).title
              }}</span>
              <code>{{ permission }}</code>
              <em
                class="plugin-debug__badge"
                :class="{
                  'plugin-debug__badge--elevated': getPermissionTier(permission) === 'elevated',
                  'plugin-debug__badge--pending':
                    !info.record.approvedPermissions.includes(permission),
                }"
              >
                {{ getPermissionTier(permission) || 'default' }}
                {{ info.record.approvedPermissions.includes(permission) ? '· 已批准' : '· 未批准' }}
              </em>
            </li>
          </ul>
          <p v-if="pendingPermissions.length" class="plugin-debug__hint">
            {{ pendingPermissions.length }} 项权限尚未批准，对应 API 调用会被拒绝。
          </p>
        </section>

        <section class="plugin-debug__section">
          <h3>能力声明</h3>
          <div v-if="info.capabilities.length === 0" class="plugin-debug__empty">
            未注册业务能力
          </div>
          <ul v-else class="plugin-debug__list">
            <li v-for="capability in info.capabilities" :key="capability.qualifiedId">
              <strong>{{ capability.qualifiedId }}</strong>
              <span>{{ capability.kind }} · {{ capability.operations.join(', ') }}</span>
            </li>
          </ul>
        </section>

        <section class="plugin-debug__section">
          <h3>贡献点</h3>
          <div class="plugin-debug__grid">
            <span>页面 {{ info.contributions.pages.length }}</span>
            <span>命令 {{ info.contributions.commands.length }}</span>
            <span>组件 {{ info.contributions.widgets.length }}</span>
            <span>菜单 {{ info.contributions.menus.length }}</span>
            <span>快捷键 {{ info.contributions.shortcuts.length }}</span>
            <span>后台任务 {{ info.contributions.backgroundTasks.length }}</span>
          </div>
        </section>

        <section v-if="Object.keys(settingsSchema).length" class="plugin-debug__section">
          <h3>设置</h3>
          <div v-for="(schema, key) in settingsSchema" :key="key" class="plugin-debug__setting">
            <label>
              <span>{{ schema.title }}</span>
              <small v-if="schema.description">{{ schema.description }}</small>
            </label>
            <UiSelect
              v-if="schema.type === 'select'"
              :model-value="String(settings[key] ?? schema.default ?? '')"
              :options="settingOptions(schema)"
              size="sm"
              @update:model-value="saveSetting(key, $event)"
            />
            <UiCheckbox
              v-else-if="schema.type === 'boolean'"
              :model-value="Boolean(settings[key] ?? schema.default)"
              :aria-label="schema.title"
              @update:model-value="saveSetting(key, $event)"
            />
            <UiInput
              v-else
              :model-value="settingValue(key, schema)"
              :type="schema.type === 'number' ? 'number' : 'text'"
              size="sm"
              @update:model-value="
                saveSetting(key, schema.type === 'number' ? Number($event) : $event)
              "
            />
          </div>
        </section>

        <section class="plugin-debug__section">
          <div class="plugin-debug__section-head">
            <h3>最近审计</h3>
            <label class="plugin-debug__toggle">
              <UiCheckbox v-model="showDeniedOnly" aria-label="仅看拒绝" /> 仅看拒绝
            </label>
          </div>
          <div v-if="filteredAudit.length === 0" class="plugin-debug__empty">暂无审计事件</div>
          <ul v-else class="plugin-debug__list plugin-debug__list--audit">
            <li v-for="(event, index) in filteredAudit" :key="index">
              <span :class="{ 'plugin-debug__denied': event.result === 'denied' }">{{
                event.result
              }}</span>
              <code>{{ event.operation }}</code>
              <span>{{ event.runtime }}</span>
              <span>{{ event.at }}</span>
            </li>
          </ul>
        </section>
      </div>
    </UiScrollbar>
  </UiDialog>
</template>

<style scoped lang="scss">
.plugin-debug__scroll {
  display: block;
  width: 100%;
  height: min(68vh, 660px);
  min-height: 0;
}

.plugin-debug__panel {
  display: grid;
  gap: 14px;
  width: 100%;
  padding-right: 6px;
  box-sizing: border-box;
  color: var(--ui-text-primary);
}

.plugin-debug__header {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: flex-start;
}

.plugin-debug__heading {
  min-width: 0;
}

.plugin-debug__header h2 {
  margin: 0;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-lg);
  font-weight: 700;
}

.plugin-debug__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin: 6px 0 0;
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
}

.plugin-debug__meta code {
  padding: 1px 6px;
  border-radius: var(--ui-radius-xs);
  background: var(--ui-surface-panel-muted);
  color: var(--ui-text-secondary);
  font-family: var(--ui-font-mono, Consolas, monospace);
}

.plugin-debug__error {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--ui-state-error) 36%, transparent);
  border-radius: var(--ui-radius-sm);
  background: color-mix(in srgb, var(--ui-state-error) 12%, var(--ui-surface-panel));
  color: var(--ui-state-error);
  font-size: var(--ui-font-size-xs);
}

.plugin-debug__ok {
  color: var(--ui-state-success);
  font-weight: 600;
}

.plugin-debug__warn {
  color: var(--ui-state-warning);
  font-weight: 600;
}

.plugin-debug__section {
  display: grid;
  gap: 10px;
  padding: 13px 14px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel-muted);
}

.plugin-debug__section h3 {
  margin: 0;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
  font-weight: 700;
}

.plugin-debug__section-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.plugin-debug__toggle {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
}

.plugin-debug__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 7px;
}

.plugin-debug__list li {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-muted);
}

.plugin-debug__list code {
  padding: 1px 6px;
  border-radius: var(--ui-radius-xs);
  background: var(--ui-surface-panel);
  color: var(--ui-text-secondary);
  font-family: var(--ui-font-mono, Consolas, monospace);
  font-size: 0.72rem;
}

.plugin-debug__perm-title {
  color: var(--ui-text-primary);
  font-weight: 600;
}

.plugin-debug__badge {
  font-style: normal;
  font-size: 0.7rem;
  padding: 1px 7px;
  border-radius: var(--ui-radius-full);
  background: var(--ui-surface-panel);
  border: 1px solid var(--ui-border-subtle);
  color: var(--ui-text-secondary);
}

.plugin-debug__badge--elevated {
  border-color: color-mix(in srgb, var(--ui-state-warning) 36%, transparent);
  background: color-mix(in srgb, var(--ui-state-warning) 12%, transparent);
  color: var(--ui-state-warning);
}

.plugin-debug__badge--pending {
  border-color: color-mix(in srgb, var(--ui-state-error) 36%, transparent);
  background: color-mix(in srgb, var(--ui-state-error) 12%, transparent);
  color: var(--ui-state-error);
}

.plugin-debug__denied {
  color: var(--ui-state-error);
  font-weight: 600;
}

.plugin-debug__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
}

.plugin-debug__grid span {
  padding: 7px 10px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-xs);
  background: var(--ui-surface-panel);
}

.plugin-debug__setting {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 190px;
  gap: 10px;
  align-items: center;
  font-size: var(--ui-font-size-xs);
}

.plugin-debug__setting label > span {
  color: var(--ui-text-primary);
  font-weight: 600;
}

.plugin-debug__setting small {
  display: block;
  margin-top: 2px;
  color: var(--ui-text-muted);
}

.plugin-debug__empty {
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
}

.plugin-debug__hint {
  margin: 0;
  color: var(--ui-state-warning);
  font-size: var(--ui-font-size-xs);
}

.plugin-debug__list--audit {
  gap: 6px;
}

@media (max-width: 600px) {
  .plugin-debug__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .plugin-debug__setting {
    grid-template-columns: 1fr;
  }
}
</style>
