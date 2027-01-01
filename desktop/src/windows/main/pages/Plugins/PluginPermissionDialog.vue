<script setup lang="ts">
import PluginActionIcon from './PluginActionIcon.vue';
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import type { PluginPermission, PluginPermissionCopy } from '@/contracts/plugin_host';
import UiButton from '../../components/ui/UiButton.vue';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import {
  getPermissionCopy as fallbackCopy,
  getPermissionTier as fallbackTier,
  getDefaultApprovedSuggestions,
  getRemoteInstallPermissions,
} from './permission_copy_client';

export interface PermissionDialogPlugin {
  id?: string;
  name?: string;
  displayName?: string;
  permissions?: PluginPermission[];
  approvedPermissions?: PluginPermission[];
  manifest?: { id: string; displayName: string; permissions: PluginPermission[] };
}

const props = defineProps<{
  plugin: PermissionDialogPlugin | null;
  visible: boolean;
  mode?: 'install' | 'approve';
  remote?: boolean;
}>();
const emit = defineEmits<{ confirm: [permissions: PluginPermission[]]; cancel: [] }>();

const selected = ref<Set<PluginPermission>>(new Set());
const hostPermissions = shallowRef(new Map<PluginPermission, PluginPermissionCopy>());
onMounted(async () => {
  const copy = await window.pluginHostApi?.getPermissionCopy?.().catch((): undefined => undefined);
  if (copy) hostPermissions.value = new Map(copy.map((item) => [item.permission, item]));
});
function getPermissionCopy(permission: PluginPermission) {
  return hostPermissions.value.get(permission) ?? fallbackCopy(permission);
}
function getPermissionTier(permission: PluginPermission) {
  return hostPermissions.value.get(permission)?.tier ?? fallbackTier(permission);
}

const declaredPermissions = computed<PluginPermission[]>(() => {
  if (!props.plugin) return [];
  return props.plugin.manifest?.permissions ?? props.plugin.permissions ?? [];
});

const title = computed(() => {
  const name =
    props.plugin?.manifest?.displayName ??
    props.plugin?.displayName ??
    props.plugin?.name ??
    props.plugin?.id ??
    '插件';
  return props.mode === 'approve' ? `确认权限 ${name}` : `确认安装 ${name}`;
});

watch(
  () => [props.visible, props.plugin],
  () => {
    if (!props.visible) return;
    const previous = props.plugin?.approvedPermissions;
    const remote = props.remote || props.mode === 'install';
    const defaults = remote
      ? getRemoteInstallPermissions(declaredPermissions.value)
      : getDefaultApprovedSuggestions(declaredPermissions.value);
    selected.value = new Set(
      previous && (props.mode === 'install' || previous.length)
        ? declaredPermissions.value.filter((p) => previous.includes(p))
        : defaults
    );
  },
  { immediate: true }
);

function toggle(permission: PluginPermission, checked: boolean) {
  const next = new Set(selected.value);
  if (checked) next.add(permission);
  else next.delete(permission);
  selected.value = next;
}

function confirm() {
  emit('confirm', Array.from(selected.value));
}
</script>

<template>
  <!-- The dialog moves its slots into a portal. Dispose the complete slot tree between approvals. -->
  <UiDialog
    v-if="visible && plugin"
    :model-value="true"
    width="560px"
    max-width="94vw"
    :aria-label="title"
    z-index="calc(var(--ui-z-secure-modal) + 1)"
    @close="emit('cancel')"
  >
    <template #header>
      <div class="permission-dialog__header">
        <h2>{{ title }}</h2>
        <UiIconButton variant="ghost" size="sm" aria-label="关闭" @click="emit('cancel')">
          <PluginActionIcon name="close" />
        </UiIconButton>
      </div>
    </template>
    <div class="permission-dialog__body">
      <p v-if="declaredPermissions.includes('ui.native-window')" class="permission-dialog__danger">
        此插件包含原生程序，会在沙箱外以当前用户身份运行。请核实来源后再勾选“运行原生窗口”。
      </p>
      <p
        v-if="
          declaredPermissions.includes('native.execute') ||
          declaredPermissions.includes('process.execute')
        "
        class="permission-dialog__danger"
      >
        此插件包含原生核心、可执行程序或本机服务。授权运行后，程序可使用当前用户的系统权限。
      </p>
      <p v-if="declaredPermissions.includes('autohotkey.execute')" class="permission-dialog__danger">
        AutoHotkey 脚本在插件沙箱外运行，可控制键鼠、读取文件和启动程序。请仅授权可信来源。
      </p>
      <p class="permission-dialog__lead">
        只授权你需要的功能。未勾选的权限不会授予插件，之后可在插件详情中调整。
      </p>
      <UiScrollbar class="permission-dialog__scroll" :x="false" :y="true" :size="6">
        <ul class="permission-dialog__list">
          <li
            v-for="permission in declaredPermissions"
            :key="permission"
            class="permission-dialog__item"
          >
            <label class="permission-dialog__label">
              <UiCheckbox
                :model-value="selected.has(permission)"
                :disabled="getPermissionTier(permission) === 'builtin'"
                :aria-label="`授权 ${permission}`"
                @update:model-value="toggle(permission, $event)"
              />
              <span class="permission-dialog__text">
                <span class="permission-dialog__title">
                  {{ getPermissionCopy(permission).title }}
                  <em
                    v-if="getPermissionTier(permission) === 'elevated'"
                    class="permission-dialog__badge"
                    >需批准</em
                  >
                  <em
                    v-else-if="getPermissionTier(permission) === 'builtin'"
                    class="permission-dialog__badge permission-dialog__badge--builtin"
                    >仅内置</em
                  >
                </span>
                <code>{{ permission }}</code>
                <span class="permission-dialog__desc">{{
                  getPermissionCopy(permission).description
                }}</span>
              </span>
            </label>
          </li>
        </ul>
      </UiScrollbar>
    </div>
    <template #footer>
      <div class="permission-dialog__actions">
        <UiButton variant="ghost" size="sm" @click="emit('cancel')"
          ><template #prefix><PluginActionIcon name="close" /></template>取消</UiButton
        >
        <UiButton variant="primary" size="sm" @click="confirm"
          ><template #prefix><PluginActionIcon name="check" /></template>确认</UiButton
        >
      </div>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.permission-dialog__header,
.permission-dialog__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
}

.permission-dialog__header h2 {
  margin: 0;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-lg);
  font-weight: 700;
}

.permission-dialog__body {
  display: grid;
  gap: 12px;
  padding: 16px 18px 18px;
  color: var(--ui-text-primary);
}

.permission-dialog__lead {
  margin: 0;
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-xs);
  line-height: 1.55;
}

.permission-dialog__actions {
  justify-content: flex-end;
  padding-top: 12px;
  padding-bottom: 14px;
}

.permission-dialog__scroll {
  display: block;
  height: min(300px, 46vh);
  min-height: 0;
  padding-right: 2px;
}

.permission-dialog__list {
  display: grid;
  gap: 8px;
  padding: 2px 4px 2px 0;
  margin: 0;
  list-style: none;
}

.permission-dialog__item {
  padding: 10px 12px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel-muted);
}

.permission-dialog__label {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  cursor: pointer;
}

.permission-dialog__text {
  display: grid;
  gap: 3px;
  min-width: 0;
}

.permission-dialog__text code {
  color: var(--ui-text-muted);
  font-family: var(--ui-font-mono, Consolas, monospace);
  font-size: 0.74rem;
}

.permission-dialog__title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
  font-weight: 600;
}

.permission-dialog__danger {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--ui-state-error) 36%, transparent);
  border-radius: var(--ui-radius-sm);
  background: color-mix(in srgb, var(--ui-state-error) 12%, var(--ui-surface-panel));
  color: var(--ui-state-error);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.permission-dialog__desc {
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
}

.permission-dialog__badge {
  font-style: normal;
  font-size: 0.7rem;
  font-weight: 650;
  padding: 1px 7px;
  border: 1px solid color-mix(in srgb, var(--ui-state-warning) 36%, transparent);
  border-radius: var(--ui-radius-full);
  background: color-mix(in srgb, var(--ui-state-warning) 14%, transparent);
  color: var(--ui-state-warning);
}

.permission-dialog__badge--builtin {
  border-color: color-mix(in srgb, var(--ui-state-error) 36%, transparent);
  background: color-mix(in srgb, var(--ui-state-error) 14%, transparent);
  color: var(--ui-state-error);
}
</style>
