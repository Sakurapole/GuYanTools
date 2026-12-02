<script setup lang="ts">
import { computed, reactive, ref, toRaw, watch } from 'vue';
import UiButton from '@/windows/main/components/ui/UiButton.vue';
import UiCheckbox from '@/windows/main/components/ui/UiCheckbox.vue';
import UiFontPicker from '@/windows/main/components/ui/UiFontPicker.vue';
import UiIconButton from '@/windows/main/components/ui/UiIconButton.vue';
import UiInput from '@/windows/main/components/ui/UiInput.vue';
import UiPopupSurface from '@/windows/main/components/ui/UiPopupSurface.vue';
import UiScrollbar from '@/windows/main/components/ui/UiScrollbar.vue';
import UiTextarea from '@/windows/main/components/ui/UiTextarea.vue';
import UiPersonalizationConfig from '@/windows/main/components/ui/UiPersonalizationConfig.vue';
import type { BackgroundConfirmPayload } from '@/contracts/background';
import { useAppConfigStore } from '@/windows/main/stores/app_config_store';
import type {
  LocalTerminalProfileConfig,
  TerminalBackgroundConfig,
  TerminalProfile,
} from '@/contracts/terminal';
import type { SshProfile } from '@/contracts/ssh';
import SshProfileDialog from './SshProfileDialog.vue';

type ProfileKind = 'local' | 'ssh';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    kind: ProfileKind;
    localProfile?: TerminalProfile | null;
    sshProfile?: SshProfile | null;
    initialGroupId?: string;
  }>(),
  {
    localProfile: null,
    sshProfile: null,
    initialGroupId: '',
  }
);

const emit = defineEmits<{
  close: [];
  saved: [profileId: string];
  deleted: [];
}>();

const appConfigStore = useAppConfigStore();
const isWindowsRuntime = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

function defaultBackground(): TerminalBackgroundConfig {
  return {
    type: appConfigStore.config.features.terminal.viewportBgType ?? 'color',
    color: appConfigStore.config.features.terminal.viewportBgColor ?? '',
    image: appConfigStore.config.features.terminal.viewportBgImage ?? '',
    video: appConfigStore.config.features.terminal.viewportBgVideo ?? '',
    style: appConfigStore.config.features.terminal.viewportBgStyle ?? {},
  };
}

function blankForm() {
  return {
    label: '',
    command: isWindowsRuntime ? 'powershell.exe' : 'bash',
    argsText: '',
    cwd: '',
    envText: '{}',
    configFilePath: '',
    icon: '',
    admin: false,
    fontFamily: '',
    fontSize: 14,
    fontWeight: 400,
    backgroundMode: 'global' as 'global' | 'profile',
    background: defaultBackground(),
  };
}

const form = reactive(blankForm());
const saving = ref(false);
const deleting = ref(false);
const error = ref('');
const confirmDelete = ref(false);
const backgroundEditorVisible = ref(false);

const isLocal = computed(() => props.kind === 'local');
const isEdit = computed(() => Boolean(props.localProfile));
const dialogTitle = computed(() => {
  if (!isLocal.value) return '编辑 SSH 配置';
  return isEdit.value ? '编辑本地终端配置' : '新建本地终端配置';
});

function splitArgs(value: string) {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | '' = '';
  let escaping = false;
  for (const char of value) {
    if (escaping) {
      current += char;
      escaping = false;
    } else if (quote && char === '\\') {
      escaping = true;
    } else if ((char === '"' || char === "'") && (!quote || quote === char)) {
      quote = quote ? '' : char;
    } else if (!quote && /\s/.test(char)) {
      if (current) args.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (escaping) current += '\\';
  if (current) args.push(current);
  return args;
}

function parseEnv(value: string) {
  const parsed = JSON.parse(value.trim() || '{}') as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('环境变量必须是 JSON 对象');
  }
  return Object.fromEntries(
    Object.entries(parsed).filter(
      (entry): entry is [string, string] =>
        entry[0].trim().length > 0 && typeof entry[1] === 'string'
    )
  );
}

function populateLocalForm(profile: TerminalProfile | null) {
  Object.assign(form, blankForm());
  if (!profile) {
    form.label = '本地终端';
    return;
  }
  const appearance = profile.appearance;
  const background = appearance?.background ?? profile.background ?? defaultBackground();
  form.label = profile.label;
  form.command = profile.command;
  form.argsText = profile.args.join(' ');
  form.cwd = profile.cwd ?? '';
  form.envText = JSON.stringify(profile.env ?? {}, null, 2);
  form.configFilePath = profile.configFilePath ?? '';
  form.icon = profile.icon ?? '';
  form.admin = profile.admin === true;
  form.fontFamily = appearance?.fontFamily ?? '';
  form.fontSize = appearance?.fontSize ?? 14;
  form.fontWeight = appearance?.fontWeight ?? 400;
  form.background = cloneTerminalBackground(background);
  form.backgroundMode =
    appearance?.backgroundMode ??
    (background.color || background.image || background.video ? 'profile' : 'global');
}

function cloneTerminalBackground(background: TerminalBackgroundConfig): TerminalBackgroundConfig {
  const rawBackground = toRaw(background);
  return {
    type: rawBackground.type,
    color: rawBackground.color ?? '',
    image: rawBackground.image ?? '',
    video: rawBackground.video ?? '',
    style: structuredClone(toRaw(rawBackground.style ?? {})),
  };
}

watch(
  () => [props.visible, props.kind, props.localProfile?.id] as const,
  ([visible]) => {
    if (!visible || !isLocal.value) return;
    error.value = '';
    confirmDelete.value = false;
    populateLocalForm(props.localProfile);
  },
  { immediate: true }
);

function buildLocalProfile(): LocalTerminalProfileConfig {
  const background: TerminalBackgroundConfig = {
    ...form.background,
    color: form.background.color.trim(),
    image: form.background.image.trim(),
    video: form.background.video.trim(),
    style: structuredClone(toRaw(form.background.style)),
  };
  const id = props.localProfile?.id ?? `local:${Date.now().toString(36)}`;
  return {
    id,
    label: form.label.trim(),
    command: form.command.trim(),
    args: splitArgs(form.argsText),
    cwd: form.cwd.trim(),
    env: parseEnv(form.envText),
    configFilePath: form.configFilePath.trim(),
    icon: form.icon.trim(),
    admin: isWindowsRuntime && form.admin,
    background,
    appearance: {
      fontFamily: form.fontFamily.trim(),
      fontSize: Math.max(8, Math.min(48, Number(form.fontSize) || 14)),
      fontWeight: Math.max(100, Math.min(900, Math.round((Number(form.fontWeight) || 400) / 100) * 100)),
      backgroundMode: form.backgroundMode,
      background,
    },
  };
}

async function saveLocal() {
  if (!form.label.trim() || !form.command.trim()) {
    error.value = '名称和命令不能为空。';
    return;
  }
  saving.value = true;
  error.value = '';
  try {
    const nextProfile = buildLocalProfile();
    const terminal = appConfigStore.config.features.terminal;
    const isSystemProfile = props.localProfile?.source === 'system';
    await appConfigStore.updateConfig({
      features: {
        terminal: isSystemProfile
          ? {
              systemProfileOverrides: [
                ...terminal.systemProfileOverrides.filter((item) => item.id !== nextProfile.id),
                nextProfile,
              ],
            }
          : {
              localProfiles: [
                ...terminal.localProfiles.filter((item) => item.id !== nextProfile.id),
                nextProfile,
              ],
            },
      },
    });
    emit('saved', nextProfile.id);
    emit('close');
  } catch (saveError) {
    error.value = saveError instanceof Error ? saveError.message : '保存失败，请重试';
  } finally {
    saving.value = false;
  }
}

async function deleteLocal() {
  if (!props.localProfile) return;
  if (!confirmDelete.value) {
    confirmDelete.value = true;
    return;
  }
  deleting.value = true;
  try {
    const terminal = appConfigStore.config.features.terminal;
    const isSystemProfile = props.localProfile.source === 'system';
    await appConfigStore.updateConfig({
      features: {
        terminal: isSystemProfile
          ? {
              systemProfileOverrides: terminal.systemProfileOverrides.filter(
                (item) => item.id !== props.localProfile?.id
              ),
            }
          : {
              localProfiles: terminal.localProfiles.filter((item) => item.id !== props.localProfile?.id),
              defaultProfileId:
                terminal.defaultProfileId === props.localProfile.id
                  ? ''
                  : terminal.defaultProfileId,
            },
      },
    });
    emit('deleted');
    emit('close');
  } catch (deleteError) {
    error.value = deleteError instanceof Error ? deleteError.message : '删除失败，请重试';
  } finally {
    deleting.value = false;
    confirmDelete.value = false;
  }
}

function handleBackgroundConfirm(payload: BackgroundConfirmPayload) {
  form.background = {
    ...form.background,
    type: payload.type,
    color: payload.color ?? '',
    image: payload.image ?? '',
    video: payload.video ?? '',
    style: payload.backgroundStyle ?? {},
  };
  form.backgroundMode = 'profile';
}
</script>

<template>
  <SshProfileDialog
    v-if="!isLocal"
    :visible="visible"
    :profile="sshProfile ?? null"
    :initial-group-id="initialGroupId"
    @close="emit('close')"
    @saved="emit('saved', $event)"
    @deleted="emit('deleted')"
  />

  <UiPopupSurface
    v-else
    :model-value="visible"
    variant="dialog"
    overlay-class="tpd-overlay"
    panel-class="tpd-dialog"
    :aria-label="dialogTitle"
    z-index="var(--ui-z-popover)"
    @close="emit('close')"
  >
    <div slot="header" class="tpd-dialog__header">
      <h3>{{ dialogTitle }}</h3>
      <UiIconButton size="sm" variant="ghost" title="关闭" @click="emit('close')">
        <span aria-hidden="true">×</span>
      </UiIconButton>
    </div>
    <div class="tpd-dialog__body">
      <UiScrollbar class="tpd-dialog__scroll" :x="false" :size="6">
        <div class="tpd-dialog__content">
          <div class="tpd-section">
            <div class="tpd-section__title">基本信息</div>
            <div class="tpd-grid">
              <UiInput v-model="form.label" size="sm" placeholder="配置名称" />
              <UiInput v-model="form.command" size="sm" placeholder="命令，例如：pwsh.exe" />
              <UiInput v-model="form.argsText" size="sm" placeholder="启动参数" />
              <UiInput v-model="form.cwd" size="sm" placeholder="启动目录，可留空" />
              <UiInput v-model="form.configFilePath" size="sm" placeholder="启动配置文件路径，可留空" />
              <UiInput v-model="form.icon" size="sm" placeholder="图标标识，可留空" />
            </div>
          </div>

          <div class="tpd-section">
            <div class="tpd-section__title">终端外观</div>
            <div class="tpd-grid">
              <UiFontPicker v-model="form.fontFamily" :options="appConfigStore.fontOptions" />
              <UiInput :model-value="String(form.fontSize)" size="sm" type="number" :min="8" :max="48" placeholder="字号" @update:modelValue="form.fontSize = Number($event)" />
              <UiInput :model-value="String(form.fontWeight)" size="sm" type="number" :min="100" :max="900" :step="100" placeholder="字重" @update:modelValue="form.fontWeight = Number($event)" />
              <div class="tpd-background-field">
                <UiButton size="sm" variant="secondary" @click="backgroundEditorVisible = true">
                  编辑背景
                </UiButton>
                <div
                  v-if="form.background.type === 'image' && form.background.image"
                  class="tpd-background-preview"
                  :title="form.background.image"
                >
                  <img :src="form.background.image" alt="终端背景预览" decoding="async" draggable="false" />
                </div>
                <div
                  v-else-if="form.background.type === 'video' && form.background.video"
                  class="tpd-background-preview"
                  :title="form.background.video"
                >
                  <video :src="form.background.video" muted playsinline preload="metadata" />
                </div>
                <span v-else class="tpd-background-summary">
                  {{ form.background.color || '跟随全局背景' }}
                </span>
              </div>
            </div>
            <UiCheckbox v-if="isWindowsRuntime" v-model="form.admin" size="sm">以管理员模式启动</UiCheckbox>
          </div>

          <div class="tpd-section">
            <div class="tpd-section__title">环境变量</div>
            <UiTextarea v-model="form.envText" :rows="5" placeholder='JSON 对象，例如：{"NODE_ENV":"development"}' />
          </div>
          <p v-if="error" class="tpd-error">{{ error }}</p>
        </div>
      </UiScrollbar>
    </div>
    <div slot="footer" class="tpd-dialog__footer">
      <UiButton v-if="isEdit" variant="danger" size="sm" :disabled="deleting" @click="deleteLocal">
        {{ confirmDelete ? '确认删除' : (localProfile?.source === 'system' ? '恢复默认' : '删除配置') }}
      </UiButton>
      <div class="tpd-dialog__actions">
        <UiButton variant="ghost" size="sm" @click="emit('close')">取消</UiButton>
        <UiButton variant="primary" size="sm" :disabled="saving" @click="saveLocal">{{ saving ? '保存中...' : '保存' }}</UiButton>
      </div>
    </div>
  </UiPopupSurface>
  <UiPersonalizationConfig
    :visible="backgroundEditorVisible"
    title="终端配置背景"
    :current-background="form.background.color"
    :current-background-image="form.background.image"
    :current-background-video="form.background.video"
    :current-background-style="form.background.style"
    :enabled-features="['color', 'image', 'video', 'opacity', 'blur', 'textColor']"
    :preview-width="720"
    :preview-height="440"
    @close="backgroundEditorVisible = false"
    @confirm="handleBackgroundConfirm"
  />
</template>

<style lang="scss">
.tpd-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(4px);
}

.tpd-dialog {
  display: flex;
  flex-direction: column;
  width: 560px;
  height: min(660px, calc(100vh - 64px));
  max-width: calc(100vw - 32px);
  overflow: hidden;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-xs, 6px);
  background: var(--ui-surface-dialog, var(--ui-surface-panel));
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.4);

  > [part='header'], > [part='footer'] { flex: 0 0 auto; }
  > [part='body'] { display: flex; min-height: 0; overflow: hidden; }
  &__header, &__footer { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; }
  &__header { border-bottom: 1px solid var(--ui-border-subtle); }
  &__header h3 { margin: 0; color: var(--ui-text-primary); font-size: var(--ui-font-size-md); }
  &__body { display: flex; flex: 1; min-height: 0; overflow: hidden; padding: 14px 18px; }
  &__scroll { flex: 1 1 0; min-height: 0; }
  &__content { display: flex; flex-direction: column; gap: 16px; padding: 2px; }
  &__footer { gap: 12px; border-top: 1px solid var(--ui-border-subtle); }
  &__actions { display: flex; gap: 8px; margin-left: auto; }
}

.tpd-section { display: flex; flex-direction: column; gap: 10px; }
.tpd-section__title { color: var(--ui-text-primary); font-size: var(--ui-font-size-sm); font-weight: 700; }
.tpd-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.tpd-grid > :last-child { grid-column: 1 / -1; }
.tpd-image-field { display: flex; min-width: 0; gap: 6px; grid-column: 1 / -1; }
.tpd-image-field gt-input { flex: 1; min-width: 0; }
.tpd-background-field { display: flex; align-items: center; gap: 8px; min-width: 0; grid-column: 1 / -1; }
.tpd-background-preview { width: 96px; height: 48px; flex: 0 0 96px; overflow: hidden; border: 1px solid var(--ui-border-subtle); border-radius: var(--ui-radius-xs, 6px); background: var(--ui-surface-overlay); }
.tpd-background-preview img, .tpd-background-preview video { display: block; width: 100%; height: 100%; object-fit: cover; }
.tpd-background-summary { min-width: 0; overflow: hidden; color: var(--ui-text-muted); text-overflow: ellipsis; white-space: nowrap; }
.tpd-error { margin: 0; color: var(--ui-state-error, #ef4444); font-size: var(--ui-font-size-xs); }

@media (max-width: 640px) {
  .tpd-grid { grid-template-columns: 1fr; }
  .tpd-grid > :last-child, .tpd-image-field { grid-column: auto; }
}
</style>
