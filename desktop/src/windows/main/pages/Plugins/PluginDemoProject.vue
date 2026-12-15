<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { InstalledPluginRecord, PluginPermission } from '@/contracts/plugin_host';
import UiButton from '../../components/ui/UiButton.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import PluginActionIcon from './PluginActionIcon.vue';
import PluginPermissionDialog from './PluginPermissionDialog.vue';

import manifestSource from '../../../../../../examples/hello-plugin/guyantools.plugin.json?raw';
import packageSource from '../../../../../../examples/hello-plugin/package.json?raw';
import readmeSource from '../../../../../../examples/hello-plugin/README.md?raw';
import indexSource from '../../../../../../examples/hello-plugin/index.html?raw';
import appSource from '../../../../../../examples/hello-plugin/src/ui/App.vue?raw';
import mainSource from '../../../../../../examples/hello-plugin/src/ui/main.ts?raw';
import workerSource from '../../../../../../examples/hello-plugin/src/worker.ts?raw';

const router = useRouter();

const files = [
  { path: 'guyantools.plugin.json', name: 'guyantools.plugin.json', group: '项目根目录', content: manifestSource },
  { path: 'package.json', name: 'package.json', group: '项目根目录', content: packageSource },
  { path: 'README.md', name: 'README.md', group: '项目根目录', content: readmeSource },
  { path: 'index.html', name: 'index.html', group: '项目根目录', content: indexSource },
  { path: 'src/ui/main.ts', name: 'main.ts', group: 'src/ui', content: mainSource },
  { path: 'src/ui/App.vue', name: 'App.vue', group: 'src/ui', content: appSource },
  { path: 'src/worker.ts', name: 'worker.ts', group: 'src', content: workerSource },
] as const;

const plugin = ref<InstalledPluginRecord | null>(null);
const selectedFile = ref<(typeof files)[number]>(files[0]);
const fileGroups = Array.from(new Set(files.map((file) => file.group)));
const previewHost = ref<HTMLElement | null>(null);
const busy = ref(false);
const errorMessage = ref('');
const copied = ref(false);
const permissionDialogVisible = ref(false);
let copiedTimer: number | undefined;
const pendingPermissions = computed(() =>
  (plugin.value?.manifest.permissions ?? []).filter(
    (permission) => !plugin.value?.approvedPermissions.includes(permission)
  )
);
let resizeObserver: ResizeObserver | null = null;
let boundsTimers: number[] = [];
let mounted = false;

function readBounds() {
  const rect = previewHost.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
}

async function mountPreview() {
  if (!plugin.value || !window.pluginHostApi) return;
  const bounds = readBounds();
  if (!bounds) return;
  await window.pluginHostApi.mountPage(plugin.value.manifest.id, 'main', bounds);
  mounted = true;
  errorMessage.value = '';
}

async function updateBounds() {
  if (!mounted || !window.pluginHostApi) return;
  const bounds = readBounds();
  if (bounds) await window.pluginHostApi.updateMountedPageBounds(bounds);
}

function scheduleBounds() {
  boundsTimers.forEach((timer) => window.clearTimeout(timer));
  boundsTimers = [0, 100, 300].map((delay) => window.setTimeout(() => void updateBounds(), delay));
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
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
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
    plugin.value = await window.pluginHostApi.approvePermissions(plugin.value.manifest.id, permissions);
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
    if (copiedTimer) window.clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => (copied.value = false), 1500);
  } catch {
    errorMessage.value = '复制失败，请检查剪贴板权限。';
  }
}

onMounted(() => {
  resizeObserver = new ResizeObserver(scheduleBounds);
  if (previewHost.value) resizeObserver.observe(previewHost.value);
  window.addEventListener('resize', scheduleBounds);
  window.addEventListener('scroll', scheduleBounds, true);
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  boundsTimers.forEach((timer) => window.clearTimeout(timer));
  boundsTimers = [];
  if (copiedTimer) window.clearTimeout(copiedTimer);
  copiedTimer = undefined;
  window.removeEventListener('resize', scheduleBounds);
  window.removeEventListener('scroll', scheduleBounds, true);
  if (mounted) void window.pluginHostApi?.unmountPage('guyantools.hello-plugin', 'main');
});
</script>

<template>
  <div class="plugin-demo">
    <header class="plugin-demo__header">
      <div>
        <button class="plugin-demo__back" type="button" @click="router.push('/plugins/docs')">← 返回开发文档</button>
        <p class="plugin-demo__eyebrow">插件开发 · 完整项目示例</p>
        <h1>Hello Plugin</h1>
        <p>浏览同一份项目源码，并在 GuYanTools 沙箱中运行真实插件。</p>
      </div>
      <div class="plugin-demo__actions">
        <span v-if="plugin?.enabled && mounted" class="plugin-demo__running"><i />沙箱运行中</span>
        <UiButton variant="primary" size="sm" :disabled="busy || (plugin?.enabled === true && mounted)" @click="preparePreview">
          {{ busy ? '准备中…' : mounted ? '预览已运行' : '运行真实插件' }}
        </UiButton>
      </div>
    </header>

    <p v-if="errorMessage" class="plugin-demo__error" role="alert">{{ errorMessage }}</p>

    <main class="plugin-demo__columns">
      <section class="plugin-demo__panel plugin-demo__files">
        <div class="plugin-demo__panel-heading"><span>项目文件</span><small>7 个文件</small></div>
        <UiScrollbar class="plugin-demo__file-scroll" :x="false" :y="true">
          <div v-for="group in fileGroups" :key="group" class="plugin-demo__file-group">
            <p>{{ group }}</p>
            <button
              v-for="file in files.filter(item => item.group === group)"
              :key="file.path"
              type="button"
              class="plugin-demo__file"
              :class="{ 'is-active': selectedFile.path === file.path }"
              @click="selectedFile = file"
            >
              <PluginActionIcon name="page" />
              <span>{{ file.name }}</span>
            </button>
          </div>
        </UiScrollbar>
        <p class="plugin-demo__panel-foot">只读源码 · {{ files.length }} files</p>
      </section>

      <section class="plugin-demo__panel plugin-demo__source">
        <div class="plugin-demo__panel-heading">
          <span>{{ selectedFile.path }}</span>
          <UiButton variant="ghost" size="sm" @click="copySource">
            <template #prefix><PluginActionIcon :name="copied ? 'check' : 'copy'" /></template>
            {{ copied ? '已复制' : '复制' }}
          </UiButton>
        </div>
        <UiScrollbar class="plugin-demo__source-scroll" :x="true" :y="true">
          <pre><code>{{ selectedFile.content }}</code></pre>
        </UiScrollbar>
        <p class="plugin-demo__panel-foot">{{ selectedFile.content.split('\n').length }} 行 · 只读</p>
      </section>

      <section class="plugin-demo__panel plugin-demo__preview">
        <div class="plugin-demo__panel-heading"><span>插件运行预览</span><span class="plugin-demo__sandbox-label">PluginHost Sandbox</span></div>
        <div ref="previewHost" class="plugin-demo__preview-host">
          <div v-if="!mounted" class="plugin-demo__placeholder">
            <strong>{{ busy ? '正在准备插件运行时…' : '运行完整插件项目' }}</strong>
            <span>首次运行会注册本地 sandboxed 插件，并在挂载前请求权限确认。</span>
          </div>
        </div>
        <p class="plugin-demo__panel-foot">示例会调用命令、插件存储、工作区和受控公网请求 API。</p>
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

<style scoped lang="scss">
.plugin-demo { display:flex; flex-direction:column; min-height:0; height:100%; overflow:auto; padding:24px; gap:16px; color:var(--ui-text-primary); background:var(--ui-surface-page); }
.plugin-demo__header { display:flex; align-items:flex-end; justify-content:space-between; gap:20px; flex:0 0 auto; }
.plugin-demo__header h1 { margin:4px 0; font-size:26px; letter-spacing:-.03em; }
.plugin-demo__header p { margin:5px 0 0; color:var(--ui-text-secondary); font-size:13px; }
.plugin-demo__back { padding:0; border:0; background:none; color:var(--gt-color-primary); cursor:pointer; font:inherit; font-size:12px; }
.plugin-demo__eyebrow { color:var(--ui-text-tertiary)!important; font-size:10px!important; letter-spacing:.12em; text-transform:uppercase; }
.plugin-demo__actions { display:flex; align-items:center; gap:14px; }
.plugin-demo__running { display:flex; align-items:center; gap:7px; color:var(--ui-text-secondary); font-size:11px; }
.plugin-demo__running i { width:7px; height:7px; border-radius:50%; background:#31a46b; box-shadow:0 0 0 3px rgb(49 164 107 / 14%); }
.plugin-demo__error { flex:0 0 auto; padding:10px 12px; margin:0; border:1px solid color-mix(in srgb,var(--gt-color-danger) 28%,transparent); border-radius:9px; color:var(--gt-color-danger); font-size:12px; overflow-wrap:anywhere; }
.plugin-demo__columns { display:grid; grid-template-columns:minmax(185px, .72fr) minmax(300px, 1.45fr) minmax(350px, 1.6fr); gap:12px; flex:1 1 0; min-height:0; }
.plugin-demo__panel { display:flex; flex-direction:column; min-width:0; min-height:0; overflow:hidden; border:1px solid var(--ui-border-subtle); border-radius:12px; background:var(--ui-surface-panel); }
.plugin-demo__panel-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; flex:0 0 42px; padding:0 12px; border-bottom:1px solid var(--ui-border-subtle); font-size:11px; font-weight:700; }
.plugin-demo__panel-heading small,.plugin-demo__panel-foot { color:var(--ui-text-tertiary); font-size:10px; font-weight:400; }
.plugin-demo__file-scroll,.plugin-demo__source-scroll { display:block; flex:1 1 0; min-height:0; }
.plugin-demo__file-group { padding:12px 8px 4px; }
.plugin-demo__file-group p { padding:0 7px; margin:0 0 5px; color:var(--ui-text-tertiary); font-size:10px; text-transform:uppercase; }
.plugin-demo__file { display:flex; align-items:center; gap:8px; width:100%; padding:8px; border:0; border-radius:7px; color:var(--ui-text-secondary); background:transparent; text-align:left; cursor:pointer; font:inherit; font-size:11px; }
.plugin-demo__file:hover,.plugin-demo__file.is-active { color:var(--gt-color-primary); background:color-mix(in srgb,var(--gt-color-primary) 9%,transparent); }
.plugin-demo__panel-foot { flex:0 0 auto; padding:9px 12px; margin:0; border-top:1px solid var(--ui-border-subtle); }
.plugin-demo__source-scroll pre { min-width:max-content; padding:14px; margin:0; color:var(--ui-text-primary); font:11px/1.65 var(--app-code-font-family,Consolas,monospace); tab-size:2; white-space:pre; }
.plugin-demo__sandbox-label { color:var(--ui-text-tertiary); font-size:9px; font-weight:500; }
.plugin-demo__preview-host { position:relative; flex:1 1 0; min-height:260px; overflow:hidden; background:var(--ui-surface-page); }
.plugin-demo__placeholder { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:9px; padding:24px; text-align:center; }
.plugin-demo__placeholder strong { font-size:13px; }
.plugin-demo__placeholder span { max-width:290px; color:var(--ui-text-secondary); font-size:11px; line-height:1.6; }
@media(max-width:1050px){.plugin-demo__columns{grid-template-columns:minmax(160px,.7fr) minmax(260px,1.3fr);grid-template-rows:minmax(250px,1fr) minmax(340px,1.2fr)}.plugin-demo__preview{grid-column:1/-1}}
@media(max-width:680px){.plugin-demo{padding:14px}.plugin-demo__header{align-items:flex-start;flex-direction:column}.plugin-demo__columns{display:flex;flex-direction:column}.plugin-demo__files{flex:0 0 150px}.plugin-demo__source{flex:1 1 360px}.plugin-demo__preview{flex:1 1 430px}.plugin-demo__preview-host{min-height:320px}}
</style>
