<script setup lang="ts">
import PluginActionIcon from './PluginActionIcon.vue';
import { computed, ref, watch } from 'vue';
import type { PluginPermission } from '@/contracts/plugin_host';
import UiButton from '../../components/ui/UiButton.vue';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import {
  getPermissionCopy,
  getPermissionTier,
  getDefaultApprovedSuggestions,
  getRemoteInstallPermissions,
} from './permission_copy_client';

export interface PermissionDialogPlugin {
  id?: string;
  name?: string;
  displayName?: string;
  permissions?: PluginPermission[];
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
    selected.value = new Set(
      props.remote || props.mode === 'install'
        ? getRemoteInstallPermissions(declaredPermissions.value)
        : getDefaultApprovedSuggestions(declaredPermissions.value)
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
  <UiDialog
    :model-value="visible && Boolean(plugin)"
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
    <div v-if="plugin" class="permission-dialog__body">
      <p v-if="declaredPermissions.includes('process.execute')" class="permission-dialog__danger">
        此插件包含第三方 EXE。勾选“运行插件包内
        EXE”后，程序将以当前用户身份运行，可能访问系统资源；不勾选则不会启动它。
      </p>
      <p class="permission-dialog__lead">
        以下权限会授予宿主原语；capability 只描述插件业务能力，不会自动扩大权限。确认前可取消勾选。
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
}

.permission-dialog__scroll {
  display: block;
  height: min(300px, 46vh);
  min-height: 0;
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
