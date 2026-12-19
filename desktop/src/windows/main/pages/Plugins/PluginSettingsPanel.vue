<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue';
import {
  isPluginSettingValue,
  type PluginSettingSchema,
  type PluginSettingScope,
} from '@guyantools/plugin-sdk';
import { useAppConfigStore } from '../../stores/app_config_store';
import { useHomeProfileStore } from '../../stores/home_profile_store';
import PluginStoragePanel from './PluginStoragePanel.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSelect, { type UiSelectOption } from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiTabs from '../../components/ui/UiTabs.vue';

const props = defineProps<{
  pluginId: string;
  schema?: Record<string, PluginSettingSchema>;
  standaloneWindow?: boolean;
  startupPage?: string;
  pageOpenModes?: Array<{ pageId: string; title: string; policy: 'main' | 'window' | 'both' }>;
}>();
const appConfig = useAppConfigStore();
const windowSettings = computed(() => appConfig.config.plugins.items[props.pluginId]);
const savingStartup = ref(false);
const startupError = ref('');
const savingOpenMode = ref('');
const openModeError = ref('');
const pageOpenModeOptions = computed(() =>
  (props.pageOpenModes ?? []).filter((item) => item.policy === 'both')
);
function pageOpenModeValue(pageId: string) {
  const modes = windowSettings.value?.pageOpenModes;
  const value =
    modes && typeof modes === 'object' && !Array.isArray(modes)
      ? (modes as Record<string, unknown>)[pageId]
      : undefined;
  return value === 'window' ? 'window' : 'main';
}
async function setPageOpenMode(pageId: string, value: string | number) {
  if (savingOpenMode.value) return;
  const mode = value === 'window' ? 'window' : 'main';
  savingOpenMode.value = pageId;
  openModeError.value = '';
  try {
    const current = windowSettings.value?.pageOpenModes;
    const pageOpenModes = {
      ...(current && typeof current === 'object' && !Array.isArray(current) ? current : {}),
      [pageId]: mode,
    };
    await appConfig.updateConfig({
      plugins: { items: { [props.pluginId]: { ...windowSettings.value, pageOpenModes } } },
    });
  } catch {
    openModeError.value = '页面打开方式保存失败，请重试。';
  } finally {
    savingOpenMode.value = '';
  }
}

// Only the host can write this preference. Plugin settings and backups cannot opt into auto-open.
async function setWindowStartup(openWindowOnStartup: boolean) {
  if ((!props.standaloneWindow && !props.startupPage) || savingStartup.value) return;
  savingStartup.value = true;
  startupError.value = '';
  try {
    await appConfig.updateConfig({
      plugins: {
        items: { [props.pluginId]: { ...windowSettings.value, openWindowOnStartup } },
      },
    });
  } catch {
    startupError.value = '启动设置保存失败，请重试。';
  } finally {
    savingStartup.value = false;
  }
}
const storagePanel = ref<InstanceType<typeof PluginStoragePanel>>();
function reloadManagedSettings() {
  drafts.value = {};
  message.value = '';
  if (fields.value.length) void refresh(false, true);
}
const profiles = useHomeProfileStore();
const fields = computed(() => Object.entries(props.schema ?? {}));
const kind = ref<PluginSettingScope['kind']>('global');
const scopes = [
  { key: 'global', label: '全局' },
  { key: 'workspace', label: '当前工作区' },
  { key: 'widget', label: '卡片实例' },
];
const hints = {
  global: '适用于所有工作区。重置后恢复插件默认值。',
  workspace: '仅应用于当前工作区。重置后沿用全局设置。',
  widget: '仅应用于所选卡片。重置后沿用当前工作区设置。',
};
const instances = ref<UiSelectOption[]>([]);
const instanceId = ref('');
const values = ref<Record<string, unknown>>({});
const drafts = ref<Record<string, unknown>>({});
const loading = ref(false);
const saving = ref('');
const error = ref('');
const message = ref('');
const active = ref(true);
let generation = 0;

function scope(): PluginSettingScope {
  return kind.value === 'widget'
    ? { kind: 'widget', instanceId: instanceId.value }
    : { kind: kind.value };
}

async function loadInstances() {
  const layout = await window.homeLayoutApi!.getHomeLayout();
  return layout.categories.flatMap((category) =>
    category.widgets.flatMap((widget) => {
      const config = widget.widgetConfig;
      if (
        widget.sourceType !== 'plugin' ||
        widget.widgetType !== 'plugin' ||
        !widget.id ||
        !config ||
        typeof config !== 'object' ||
        !('pluginId' in config) ||
        config.pluginId !== props.pluginId ||
        !('widgetId' in config) ||
        typeof config.widgetId !== 'string' ||
        !config.widgetId.trim()
      )
        return [];
      return [
        {
          value: widget.id,
          label: [category.label, widget.label || config.widgetId, widget.id].join(' · '),
        },
      ];
    })
  );
}

async function refresh(reloadInstances = false, background = false) {
  const request = ++generation;
  error.value = '';
  if (!background) loading.value = true;
  try {
    if (reloadInstances && kind.value === 'widget') {
      const choices = await loadInstances();
      if (request !== generation) return;
      instances.value = choices;
      if (!choices.some((item) => item.value === instanceId.value))
        instanceId.value = choices[0]?.value ?? '';
    }
    if (kind.value === 'widget' && !instanceId.value) return;
    const result = await window.pluginHostApi!.getPluginSettings(props.pluginId, scope());
    if (request === generation) values.value = result;
  } catch {
    if (request === generation) error.value = '无法读取插件设置，请检查工作区和卡片是否可用。';
  } finally {
    if (request === generation) loading.value = false;
  }
}

function changeTarget(reloadInstances = true) {
  drafts.value = {};
  values.value = {};
  saving.value = '';
  message.value = '';
  if (reloadInstances) {
    instanceId.value = '';
    instances.value = [];
  }
  void refresh(reloadInstances);
}

watch(
  [() => props.pluginId, () => props.schema, kind, () => profiles.activeProfileKey, active],
  () => {
    generation++;
    if (active.value && fields.value.length) changeTarget();
  },
  { immediate: true }
);

watch(
  active,
  (enabled, _, onCleanup) => {
    if (!enabled) return;
    const unsubscribe = window.pluginHostApi?.onPluginSettingChanged((id) => {
      if (id !== props.pluginId || saving.value || !fields.value.length) return;
      // The first settings read follows layout discovery, so it already includes these changes.
      if (kind.value === 'widget' && !instanceId.value) return;
      void refresh(false, true);
    });
    if (unsubscribe) onCleanup(unsubscribe);
  },
  { immediate: true }
);
onActivated(() => {
  active.value = true;
});
onDeactivated(() => {
  active.value = false;
});
onBeforeUnmount(() => {
  generation++;
});

function selectInstance(value: string | number) {
  if (!instances.value.some((item) => item.value === value)) return;
  instanceId.value = String(value);
  changeTarget(false);
}

function format(field: PluginSettingSchema, value: unknown) {
  if (value === undefined) return '未设置';
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  if (field.type === 'select')
    return field.options?.find((option) => option.value === value)?.label;
  return value === '' ? '空文本' : String(value);
}

function constraints(field: PluginSettingSchema) {
  const text = field.type === 'string';
  const min = text ? field.minLength : field.minimum;
  const max = text ? field.maxLength : field.maximum;
  const unit = text ? ' 个字符' : '';
  if (min !== undefined && max !== undefined) return min + ' – ' + max + unit;
  if (min !== undefined) return '至少 ' + min + unit;
  if (max !== undefined) return '最多 ' + max + unit;
  return '';
}

const rows = computed(() =>
  fields.value.map(([key, field]) => {
    const current = values.value[key] ?? field.default;
    const editing = key in drafts.value;
    const value = editing ? drafts.value[key] : current;
    const parsed =
      field.type === 'number' && typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : value;
    const invalid = editing && !isPluginSettingValue(field, parsed);
    // gt-select compares string representations. Indices keep 1 and "1" distinct.
    const options = (field.options ?? []).map((option, index) => ({
      label: option.label,
      value: index,
    }));
    const selected = field.options?.findIndex((option) => option.value === value) ?? -1;
    return {
      key,
      field,
      value,
      parsed,
      invalid,
      options,
      selected,
      dirty: editing && parsed !== current,
    };
  })
);

function edit(key: string, value: unknown) {
  message.value = '';
  drafts.value[key] = value;
}

async function commit(key: string, reset = false) {
  const row = rows.value.find((item) => item.key === key);
  if (!row || saving.value || loading.value || (!reset && (!row.dirty || row.invalid))) return;
  const request = ++generation;
  saving.value = key;
  message.value = '';
  try {
    const api = window.pluginHostApi!;
    if (reset) await api.resetPluginSetting(props.pluginId, key, scope());
    else await api.setPluginSetting(props.pluginId, key, row.parsed, scope());
    if (request !== generation) return;
    delete drafts.value[key];
    void storagePanel.value?.refresh();
    message.value = row.field.title + (reset ? '已重置' : '已保存');
    saving.value = '';
    await refresh(false, true);
  } catch {
    if (request !== generation) return;
    saving.value = '';
    error.value = '设置未能保存，请刷新后重试。';
  }
}
</script>

<template>
  <section class="plugin-settings" aria-label="插件设置">
    <div v-if="standaloneWindow || startupPage" class="plugin-settings__field">
      <div class="plugin-settings__heading">
        <strong>随应用启动打开窗口</strong>
        <UiSwitch
          aria-label="随应用启动打开窗口"
          :model-value="windowSettings?.openWindowOnStartup === true"
          :disabled="savingStartup"
          @update:model-value="setWindowStartup"
        />
      </div>
      <p v-if="startupPage">插件已启用时，应用启动后会在主窗口打开「{{ startupPage }}」标签页。</p>
      <p v-else>仅在插件已启用时生效。关闭后仍可在「详情说明」中手动打开窗口。</p>
      <p v-if="startupError" class="plugin-settings__error" role="alert">{{ startupError }}</p>
    </div>
    <div v-if="pageOpenModeOptions.length" class="plugin-settings__field">
      <div class="plugin-settings__heading">
        <strong>页面打开方式</strong>
      </div>
      <p>仅对声明为“主窗口和独立窗口”的插件页面生效；首页卡片可以单独覆盖此设置。</p>
      <div v-for="page in pageOpenModeOptions" :key="page.pageId" class="plugin-settings__field">
        <div class="plugin-settings__heading">
          <strong>{{ page.title }}</strong>
        </div>
        <UiSelect
          :model-value="pageOpenModeValue(page.pageId)"
          :options="[
            { label: '主窗口', value: 'main' },
            { label: '独立窗口', value: 'window' },
          ]"
          :disabled="Boolean(savingOpenMode)"
          @update:model-value="setPageOpenMode(page.pageId, $event)"
        />
      </div>
      <p v-if="openModeError" class="plugin-settings__error" role="alert">{{ openModeError }}</p>
    </div>
    <p v-if="!fields.length && !standaloneWindow && !startupPage">当前插件没有可配置的设置。</p>
    <template v-if="fields.length">
      <UiTabs
        :model-value="kind"
        :items="scopes"
        variant="segmented"
        size="sm"
        stretch
        aria-label="设置范围"
        @update:model-value="kind = $event as PluginSettingScope['kind']"
      />
      <p>{{ hints[kind] }}</p>
      <UiSelect
        v-if="kind === 'widget' && instances.length"
        :model-value="instanceId"
        :options="instances"
        aria-label="选择卡片实例"
        @update:model-value="selectInstance"
      />
      <div v-if="error" role="alert" class="plugin-settings__feedback">
        <span class="plugin-settings__error">{{ error }}</span>
        <UiButton size="sm" variant="secondary" @click="changeTarget()">重新加载</UiButton>
      </div>
      <p v-else-if="loading" role="status">正在读取设置…</p>
      <p v-else-if="kind === 'widget' && !instances.length">
        当前工作区尚未添加此插件的卡片。请先在首页添加卡片。
      </p>
      <template v-else>
        <p v-if="message" role="status" class="plugin-settings__success">{{ message }}</p>
        <div
          v-for="row in rows"
          :key="row.key"
          class="plugin-settings__field"
          :data-setting="row.key"
        >
          <div class="plugin-settings__heading">
            <strong>{{ row.field.title }}</strong>
            <UiButton
              size="sm"
              variant="ghost"
              :disabled="!!saving"
              :aria-label="'重置' + row.field.title"
              @click="commit(row.key, true)"
              >重置</UiButton
            >
          </div>
          <p v-if="row.field.description">{{ row.field.description }}</p>
          <div class="plugin-settings__controls">
            <UiSwitch
              v-if="row.field.type === 'boolean'"
              :model-value="row.value === true"
              :aria-label="row.field.title"
              :disabled="!!saving"
              @update:model-value="edit(row.key, $event)"
            />
            <UiSelect
              v-else-if="row.field.type === 'select'"
              :model-value="row.selected"
              :options="row.options"
              :aria-label="row.field.title"
              :disabled="!!saving"
              @update:model-value="edit(row.key, row.field.options?.[Number($event)]?.value)"
            />
            <UiInput
              v-else
              :model-value="String(row.value ?? '')"
              :type="row.field.type === 'number' ? 'number' : 'text'"
              :min="row.field.minimum"
              :max="row.field.maximum"
              :aria-label="row.field.title"
              :aria-invalid="row.invalid"
              :disabled="!!saving"
              @update:model-value="edit(row.key, $event)"
              @keydown.enter="!$event.isComposing && commit(row.key)"
            />
            <UiButton
              size="sm"
              variant="secondary"
              :aria-label="'保存' + row.field.title"
              :disabled="!!saving || !row.dirty || row.invalid"
              @click="commit(row.key)"
              >{{ saving === row.key ? '提交中…' : '保存' }}</UiButton
            >
          </div>
          <p>
            默认值：{{ format(row.field, row.field.default)
            }}<span v-if="constraints(row.field)"> · {{ constraints(row.field) }}</span>
          </p>
          <p v-if="row.invalid" class="plugin-settings__error" role="alert">
            {{ row.field.type === 'string' ? '请检查文本长度' : '请输入有效数值'
            }}<span v-if="constraints(row.field)">（{{ constraints(row.field) }}）</span>。
          </p>
        </div>
      </template>
    </template>
    <PluginStoragePanel
      ref="storagePanel"
      :plugin-id="pluginId"
      :disabled="!!saving"
      @changed="reloadManagedSettings"
    />
  </section>
</template>

<style scoped lang="scss">
.plugin-settings,
.plugin-settings__field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  min-width: 0;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
  overflow-wrap: anywhere;
}

.plugin-settings p {
  margin: 0;
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.55;
}

.plugin-settings__field {
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel-muted);
}

.plugin-settings__field .plugin-settings__field {
  padding: 10px 12px;
  background: var(--ui-surface-panel);
}

.plugin-settings__heading,
.plugin-settings__feedback {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
}

.plugin-settings__controls {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}

.plugin-settings :is(gt-input, gt-select) {
  min-width: 0;
  width: 100%;
}

.plugin-settings .plugin-settings__error {
  color: var(--ui-state-error);
}

.plugin-settings .plugin-settings__success {
  padding: 7px 10px;
  border: 1px solid color-mix(in srgb, var(--ui-state-success) 32%, transparent);
  border-radius: var(--ui-radius-xs);
  background: color-mix(in srgb, var(--ui-state-success) 10%, transparent);
  color: var(--ui-state-success);
}
</style>
