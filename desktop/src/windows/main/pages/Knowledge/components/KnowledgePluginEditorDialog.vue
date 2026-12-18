<script setup lang="ts">
import { onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { PluginPageDescriptor } from '@/contracts/plugin_host';
import UiDialog from '@/windows/main/components/ui/UiDialog.vue';
import { notifyError } from '@/windows/main/composables/useInAppNotification';
import { resolvePluginPageIdentity } from '../../Plugins/plugin_runtime_identity';
import { listKnowledgeDraftPages } from '../knowledge_plugin_entry';

const emit = defineEmits<{ close: [] }>();
const router = useRouter();
const pages = ref<PluginPageDescriptor[]>([]);
const loading = ref(false);
const error = ref('');
let revision = 0;
let unsubscribe: (() => void) | undefined;

function close() {
  revision++;
  emit('close');
}

// Recheck the installed runtime on click, including after an upgrade or permission change.
async function refresh(openPluginId?: string) {
  const request = ++revision;
  loading.value = true;
  error.value = '';
  try {
    const available = await listKnowledgeDraftPages(window.pluginHostApi);
    if (request !== revision) return;
    pages.value = available;
    if (!openPluginId) return;
    const page = available.find((item) => item.pluginId === openPluginId);
    if (!page) {
      error.value = '所选编辑器已不可用，请检查插件状态。';
      return;
    }
    const target = resolvePluginPageIdentity(router.resolve(page.routePath));
    if (target.pluginId !== page.pluginId || target.pageId !== page.pageId) {
      error.value = '编辑器页面尚未就绪，请稍后重试。';
      return;
    }
    // Let the knowledge leave guard run without another modal, and afterEach sync the tab.
    close();
    void router.push(page.routePath).catch((cause) => notifyError(cause, '打开插件编辑器失败'));
  } catch {
    if (request !== revision) return;
    pages.value = [];
    error.value = '读取插件编辑器失败，请重试。';
  } finally {
    if (request === revision) loading.value = false;
  }
}

onMounted(() => {
  unsubscribe = window.pluginHostApi?.onContributionsChanged(() => void refresh());
  void refresh();
});
onDeactivated(close);
onBeforeUnmount(() => {
  revision++;
  unsubscribe?.();
});
</script>

<template>
  <UiDialog :model-value="true" max-width="460px" aria-label="新建或继续插件草稿" @close="close">
    <template #header>
      <strong class="draft-title">新建或继续插件草稿</strong>
    </template>
    <div class="draft-editors">
      <p>
        编辑器会在独立标签页中打开，有已保存的草稿时会继续编辑。草稿仅保存在插件内，不会创建知识库页面，也不会读取或覆盖当前文件。
      </p>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="loading" role="status">正在检查可用编辑器…</p>
      <p v-else-if="!pages.length" role="status">
        暂无可用编辑器，请在插件平台检查内置插件是否已启用或需要更新。
      </p>
      <!-- The dialog's focus trap enumerates light-DOM buttons, not Shadow DOM controls. -->
      <button
        v-for="page in pages"
        :key="page.pluginId"
        type="button"
        :disabled="loading"
        @click="refresh(page.pluginId)"
      >
        打开 {{ page.title }}
      </button>
      <button v-if="!loading && (error || !pages.length)" type="button" @click="refresh()">
        重试
      </button>
      <button type="button" @click="close">取消</button>
    </div>
  </UiDialog>
</template>

<style scoped lang="scss">
.draft-title {
  display: block;
  padding: 14px 16px;
}

.draft-editors {
  display: grid;
  gap: 8px;
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-sm);
  line-height: 1.6;

  p {
    margin: 0 0 4px;
  }

  button {
    padding: 8px 12px;
    border: 1px solid var(--ui-border-subtle);
    border-radius: var(--ui-radius-sm);
    background: var(--ui-surface-panel-muted);
    color: var(--ui-text-primary);
    font: inherit;
    cursor: pointer;

    &:hover:not(:disabled),
    &:focus-visible {
      border-color: var(--ui-primary-color);
    }

    &:disabled {
      opacity: 0.6;
      cursor: wait;
    }
  }
}
</style>
