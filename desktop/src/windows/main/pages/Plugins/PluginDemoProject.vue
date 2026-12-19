<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import type { RemoteHostApi } from '@guyantools/plugin-sdk';
import { useRouter } from 'vue-router';
import type { InstalledPluginRecord, PluginPermission } from '@/contracts/plugin_host';
import UiButton from '@/windows/main/components/ui/UiButton.vue';
import UiScrollbar from '@/windows/main/components/ui/UiScrollbar.vue';
import PluginActionIcon from './PluginActionIcon.vue';
import PluginPermissionDialog from './PluginPermissionDialog.vue';
import { remoteWidgetSession } from '../../widgets/home/remote_widget_session';
import { detectFileLanguage, highlightPluginCodeLines } from './plugin_docs_content';

import manifestSource from '../../../../../../examples/hello-plugin/guyantools.plugin.json?raw';
import packageSource from '../../../../../../examples/hello-plugin/package.json?raw';
import configSource from '../../../../../../examples/hello-plugin/tsconfig.json?raw';
// eslint-disable-next-line import/default
import envSource from '../../../../../../examples/hello-plugin/src/env.d.ts?raw';
import readmeSource from '../../../../../../examples/hello-plugin/README.md?raw';
import indexSource from '../../../../../../examples/hello-plugin/index.html?raw';
import appSource from '../../../../../../examples/hello-plugin/src/ui/App.vue?raw';
// eslint-disable-next-line import/default
import mainSource from '../../../../../../examples/hello-plugin/src/ui/main.ts?raw';
// eslint-disable-next-line import/default
import workerSource from '../../../../../../examples/hello-plugin/src/worker.ts?raw';

interface DemoSourceFile {
  path: string;
  name: string;
  group: string;
  summary: string;
  content: string;
}

const router = useRouter();

const files: readonly DemoSourceFile[] = [
  {
    path: 'guyantools.plugin.json',
    name: 'guyantools.plugin.json',
    group: '项目根目录',
    summary: '插件清单：声明身份、入口、权限列表与贡献点',
    content: manifestSource,
  },
  {
    path: 'package.json',
    name: 'package.json',
    group: '项目根目录',
    summary: '项目依赖与 build / validate / pack 脚本配置',
    content: packageSource,
  },
  {
    path: 'tsconfig.json',
    name: 'tsconfig.json',
    group: '项目根目录',
    summary: 'Vue 页面和沙箱 Worker 的 TypeScript 检查配置',
    content: configSource,
  },
  {
    path: 'README.md',
    name: 'README.md',
    group: '项目根目录',
    summary: '示例工程说明与运行验证步骤',
    content: readmeSource,
  },
  {
    path: 'index.html',
    name: 'index.html',
    group: '项目根目录',
    summary: '沙箱 UI 页面 HTML 宿主入口',
    content: indexSource,
  },
  {
    path: 'src/ui/main.ts',
    name: 'main.ts',
    group: 'src/ui',
    summary: '注册官方 UI 组件并挂载 Vue 3 页面实例',
    content: mainSource,
  },
  {
    path: 'src/ui/App.vue',
    name: 'App.vue',
    group: 'src/ui',
    summary: '插件主界面：调用命令、存储、工作区与网络 API',
    content: appSource,
  },
  {
    path: 'src/env.d.ts',
    name: 'env.d.ts',
    group: 'src',
    summary: '用 SDK 的 PluginRuntimeApi 声明 window.pluginAPI',
    content: envSource,
  },
  {
    path: 'src/worker.ts',
    name: 'worker.ts',
    group: 'src',
    summary: '沙箱后台 Worker：注册问候命令处理器',
    content: workerSource,
  },
];

const demoCapabilities = ['commands.execute', 'storage.self', 'workspace.read', 'network.fetch'] as const;

const plugin = ref<InstalledPluginRecord | null>(null);
const selectedFile = ref<DemoSourceFile>(files[0]);
const fileGroups = Array.from(new Set(files.map((file) => file.group)));
const previewHost = ref<HTMLElement | null>(null);
const previewSurface = ref<HTMLElement | null>(null);
const sourceScrollbar = ref<InstanceType<typeof UiScrollbar> | null>(null);
const busy = ref(false);
const errorMessage = ref('');
const copied = ref(false);
const permissionDialogVisible = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;

const selectedFileLang = computed(() => detectFileLanguage(selectedFile.value.path));
const highlightedSourceLines = computed(() =>
  highlightPluginCodeLines(selectedFile.value.content, selectedFileLang.value.lang)
);
const pendingPermissions = computed(() =>
  (plugin.value?.manifest.permissions ?? []).filter(
    (permission) => !plugin.value?.approvedPermissions.includes(permission)
  )
);
let resizeObserver: ResizeObserver | null = null;
let boundsTimers: ReturnType<typeof setTimeout>[] = [];
let remoteSession: ReturnType<typeof remoteWidgetSession> | undefined;
const isMounted = ref(false);

function selectFile(file: DemoSourceFile): void {
  selectedFile.value = file;
  void nextTick(async () => {
    await sourceScrollbar.value?.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    await sourceScrollbar.value?.refresh();
  });
}

function readPreviewSize() {
  const rect = previewHost.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  return {
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    colSpan: 12,
    rowSpan: 12,
  };
}

function remotePageTransport(): RemoteHostApi {
  const api = window.pluginHostApi;
  return {
    mountRemoteWidget: ({ pluginId, widgetId, width, height }) =>
      api.mountRemotePage({ pluginId, pageId: widgetId, width, height }),
    sendRemoteWidget: api.sendRemoteWidget,
    readRemoteWidgetAsset: api.readRemoteWidgetAsset,
    onRemoteWidgetFrame: api.onRemoteWidgetFrame,
  };
}

async function mountPreview() {
  if (!plugin.value || !window.pluginHostApi || !previewSurface.value) return;
  const size = readPreviewSize();
  if (!size) return;

  remoteSession?.dispose();
  const root =
    previewSurface.value.shadowRoot ?? previewSurface.value.attachShadow({ mode: 'open' });
  const session = remoteWidgetSession(root, remotePageTransport(), (state, reason) => {
    if (state === 'ready') {
      errorMessage.value = '';
      return;
    }
    isMounted.value = false;
    errorMessage.value =
      reason === 'upgrade'
        ? '当前插件使用旧版运行时，请升级到共享运行时版本。'
        : reason === 'unavailable'
          ? '当前插件尚未获准在共享运行时执行。'
          : '插件共享页面加载失败，请重试。';
  });
  remoteSession = session;
  isMounted.value = true;
  await session.mount({
    ...size,
    pluginId: plugin.value.manifest.id,
    widgetId: 'main',
    instanceId: 'plugin-docs-demo',
  });
}

function updatePreviewSize() {
  const size = readPreviewSize();
  if (size) remoteSession?.resize(size);
}

function scheduleBounds() {
  boundsTimers.forEach((timer) => clearTimeout(timer));
  boundsTimers = [0, 100, 300].map((delay) => setTimeout(updatePreviewSize, delay));
}

async function preparePreview() {
  if (!window.pluginHostApi) {
    errorMessage.value = '插件宿主 API 不可用。请从桌面应用的插件平台打开此页面。';
    return;
  }
  busy.value = true;
  errorMessage.value = '';
  try {
    plugin.value = await window.pluginHostApi.prepareDevelopmentDemo();
    if (pendingPermissions.value.length > 0) {
      permissionDialogVisible.value = true;
      return;
    }
    await enableAndMount();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  } finally {
    busy.value = false;
  }
}

async function enableAndMount() {
  if (!plugin.value || !window.pluginHostApi) return;
  busy.value = true;
  errorMessage.value = '';
  try {
    const current = plugin.value;
    plugin.value = current.enabled
      ? current
      : await window.pluginHostApi.enablePlugin(current.manifest.id);
    await nextTick();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
    await mountPreview();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  } finally {
    busy.value = false;
  }
}

async function confirmPermissions(permissions: PluginPermission[]) {
  if (!plugin.value || !window.pluginHostApi) return;
  permissionDialogVisible.value = false;
  busy.value = true;
  try {
    plugin.value = await window.pluginHostApi.approvePermissions(
      plugin.value.manifest.id,
      permissions
    );
    await enableAndMount();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error);
  } finally {
    busy.value = false;
  }
}

function cancelPermissions() {
  permissionDialogVisible.value = false;
  errorMessage.value = '你取消了权限确认。预览未启用；可点击“运行真实插件”重新开始。';
}

async function copySource() {
  try {
    await navigator.clipboard.writeText(selectedFile.value.content);
    copied.value = true;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copied.value = false;
    }, 1500);
  } catch {
    errorMessage.value = '复制失败，请检查剪贴板权限。';
  }
}

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(scheduleBounds);
    if (previewHost.value) resizeObserver.observe(previewHost.value);
  }
  window.addEventListener('resize', scheduleBounds);
  window.addEventListener('scroll', scheduleBounds, true);
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  boundsTimers.forEach((timer) => clearTimeout(timer));
  boundsTimers = [];
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = undefined;
  window.removeEventListener('resize', scheduleBounds);
  window.removeEventListener('scroll', scheduleBounds, true);
  remoteSession?.dispose();
  remoteSession = undefined;
});
</script>

<template>
  <div class="plugin-demo">
    <header class="plugin-demo__header">
      <div class="plugin-demo__brand">
        <span class="plugin-demo__brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <path
              d="M7 5.5v13l11-6.5-11-6.5Z"
              stroke="currentColor"
              stroke-width="2"
              stroke-linejoin="round"
            />
          </svg>
        </span>
        <div class="plugin-demo__brand-copy">
          <div class="plugin-demo__brand-title-row">
            <h1>Hello Plugin</h1>
            <span class="plugin-demo__meta-pill plugin-demo__meta-pill--accent">hybrid</span>
            <span class="plugin-demo__meta-pill">sandboxed</span>
          </div>
          <p>GuYanTools · 完整插件示例源码与 PluginHost 沙箱预览</p>
        </div>
      </div>

      <div class="plugin-demo__actions">
        <span
          class="plugin-demo__status-pill"
          :class="{ 'is-running': plugin?.enabled && isMounted }"
        >
          <span class="plugin-demo__status-dot" aria-hidden="true" />
          {{ plugin?.enabled && isMounted ? '沙箱运行中' : '等待启动' }}
        </span>
        <UiButton
          class="plugin-demo__run-btn"
          variant="primary"
          size="sm"
          :disabled="busy || (plugin?.enabled === true && isMounted)"
          @click="preparePreview"
        >
          <template #prefix>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M7 5.5v13l11-6.5-11-6.5Z"
                stroke="currentColor"
                stroke-width="2"
                stroke-linejoin="round"
              />
            </svg>
          </template>
          {{ busy ? '准备中…' : isMounted ? '预览已运行' : '运行真实插件' }}
        </UiButton>
        <UiButton
          class="plugin-demo__header-btn"
          variant="ghost"
          size="sm"
          @click="router.push('/plugins/docs')"
        >
          <template #prefix>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="m15 18-6-6 6-6"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </template>
          返回开发文档
        </UiButton>
      </div>
    </header>

    <div v-if="errorMessage" class="plugin-demo__error" role="alert">
      <svg
        class="plugin-demo__error-icon"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.9" />
        <path d="M12 8v5M12 16.2h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      </svg>
      <span>{{ errorMessage }}</span>
    </div>

    <main class="plugin-demo__columns">
      <section class="plugin-demo__panel plugin-demo__files" aria-label="示例项目文件列表">
        <div class="plugin-demo__panel-heading">
          <span class="plugin-demo__panel-title">项目源码</span>
          <span class="plugin-demo__panel-count">{{ files.length }} 个文件</span>
        </div>
        <UiScrollbar
          class="plugin-demo__file-scroll"
          :x="false"
          :y="true"
          :show-on-hover="true"
          :size="6"
        >
          <div class="plugin-demo__file-tree">
            <div v-for="group in fileGroups" :key="group" class="plugin-demo__file-group">
              <p class="plugin-demo__file-group-label">{{ group }}</p>
              <UiButton
                v-for="file in files.filter((item) => item.group === group)"
                :key="file.path"
                variant="ghost"
                size="sm"
                class="plugin-demo__file-btn"
                :class="{ 'is-active': selectedFile.path === file.path }"
                @click="selectFile(file)"
              >
                <div class="plugin-demo__file-row">
                  <span
                    class="plugin-demo__file-ext"
                    :class="`plugin-demo__file-ext--${detectFileLanguage(file.path).lang}`"
                  >
                    {{ detectFileLanguage(file.path).shortTag }}
                  </span>
                  <span class="plugin-demo__file-name">{{ file.name }}</span>
                  <span
                    v-if="selectedFile.path === file.path"
                    class="plugin-demo__file-dot"
                    aria-hidden="true"
                  />
                </div>
              </UiButton>
            </div>
          </div>
        </UiScrollbar>
        <p class="plugin-demo__panel-foot">
          <span>只读源码</span>
          <code>examples/hello-plugin</code>
        </p>
      </section>

      <section class="plugin-demo__panel plugin-demo__source" aria-label="源码检视器">
        <div class="plugin-demo__panel-heading">
          <div class="plugin-demo__source-meta">
            <span class="plugin-demo__source-lang">{{ selectedFileLang.label }}</span>
            <span class="plugin-demo__source-path">{{ selectedFile.path }}</span>
          </div>
          <UiButton class="plugin-demo__copy-btn" variant="ghost" size="sm" @click="copySource">
            <template #prefix><PluginActionIcon :name="copied ? 'check' : 'copy'" /></template>
            {{ copied ? '已复制' : '复制' }}
          </UiButton>
        </div>
        <UiScrollbar
          ref="sourceScrollbar"
          class="plugin-demo__source-scroll"
          :x="true"
          :y="true"
          :show-on-hover="true"
          :size="6"
        >
          <div
            class="plugin-demo__code-body"
            role="region"
            :aria-label="`${selectedFile.path} 源码`"
          >
            <div
              v-for="(lineHtml, index) in highlightedSourceLines"
              :key="index"
              class="plugin-demo__code-line"
            >
              <span class="plugin-demo__code-ln" aria-hidden="true">{{ index + 1 }}</span>
              <span class="plugin-demo__code-text" v-html="lineHtml" />
            </div>
          </div>
        </UiScrollbar>
        <p class="plugin-demo__panel-foot">
          <span>{{ selectedFile.summary }}</span>
          <span class="plugin-demo__line-count">{{ highlightedSourceLines.length }} 行</span>
        </p>
      </section>

      <section class="plugin-demo__panel plugin-demo__preview" aria-label="插件沙箱运行预览">
        <div class="plugin-demo__panel-heading">
          <span class="plugin-demo__panel-title">插件运行预览</span>
          <span class="plugin-demo__sandbox-label">PluginHost Sandbox</span>
        </div>
        <div ref="previewHost" class="plugin-demo__preview-host">
          <div ref="previewSurface" class="plugin-demo__preview-surface" />
          <div v-if="!isMounted" class="plugin-demo__placeholder">
            <div class="plugin-demo__launch-card">
              <span class="plugin-demo__launch-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M7 5.5v13l11-6.5-11-6.5Z"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              <strong>{{ busy ? '正在准备插件运行时…' : '运行完整插件项目' }}</strong>
              <p>
                首次启动会注册本地 sandboxed 插件，并在挂载页面前弹窗请求逐项确认最小必要权限。
              </p>
              <div class="plugin-demo__capability-pills">
                <span v-for="capability in demoCapabilities" :key="capability">
                  {{ capability }}
                </span>
              </div>
              <UiButton
                class="plugin-demo__launch-btn"
                variant="primary"
                size="sm"
                :disabled="busy"
                @click="preparePreview"
              >
                {{ busy ? '正在初始化沙箱…' : '立即启动沙箱预览' }}
              </UiButton>
            </div>
          </div>
        </div>
        <p class="plugin-demo__panel-foot">
          <span>共享 Remote UI 运行，可在插件平台管理停用或卸载</span>
        </p>
      </section>
    </main>

    <PluginPermissionDialog
      :plugin="plugin"
      :visible="permissionDialogVisible"
      mode="install"
      @cancel="cancelPermissions"
      @confirm="confirmPermissions"
    />
  </div>
</template>

<style scoped lang="scss" src="./plugin_demo_project.scss"></style>
