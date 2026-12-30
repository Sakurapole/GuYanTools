<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { WorkerRunChoice, WorkerRunPrompt } from '@/contracts/plugin_host';
import UiButton from './ui/UiButton.vue';
import UiDialog from './ui/UiDialog.vue';
import UiIconButton from './ui/UiIconButton.vue';
import PluginActionIcon from '../pages/Plugins/PluginActionIcon.vue';

const pending = ref<WorkerRunPrompt[]>([]);
const prompt = computed(() => pending.value[0]);
let unsubscribe: (() => void) | undefined;

function answer(choice: WorkerRunChoice) {
  const request = pending.value.shift();
  if (request) window.pluginHostApi.answerWorkerRunPrompt(request.requestId, choice);
}

onMounted(() => {
  unsubscribe = window.pluginHostApi?.onWorkerRunPrompt?.((request) => {
    pending.value.push(request);
  });
});

onBeforeUnmount(() => {
  unsubscribe?.();
  while (pending.value.length) answer('cancel');
});
</script>

<template>
  <UiDialog
    v-if="prompt"
    :key="prompt.requestId"
    :model-value="true"
    :width="552"
    :close-on-mask="false"
    aria-label="选择插件运行方式"
    z-index="var(--ui-z-critical, 10000)"
    @close="answer('cancel')"
  >
    <template #header>
      <div class="worker-run__header">
        <strong>选择插件运行方式</strong>
        <UiIconButton aria-label="关闭" size="sm" @click="answer('cancel')">
          <PluginActionIcon name="close" />
        </UiIconButton>
      </div>
    </template>
    <div class="worker-run">
      <strong>{{ prompt.displayName }} · {{ prompt.version }}</strong>
      <dl>
        <dt>来源</dt>
        <dd>{{ prompt.source }}</dd>
        <dt>插件 ID</dt>
        <dd>{{ prompt.pluginId }}</dd>
        <dt>Worker SHA-256</dt>
        <dd>
          <code>{{ prompt.sha256 }}</code>
        </dd>
      </dl>
      <p>受限运行允许已授权的界面、私有存储、设置和命令响应。单独授权后可读取整机 CPU 和内存使用率。联网和其他系统操作仍受限。</p>
      <div class="worker-run__risk">
        <strong>完整运行（高风险）</strong>
        <p>
          即使插件未经平台审核，也能在完整 Worker
          环境中使用你批准的全部权限，可能泄露数据或执行有害操作。请先确认你信任该来源。
        </p>
      </div>
    </div>
    <template #footer>
      <div class="worker-run__actions">
        <UiButton variant="ghost" size="sm" @click="answer('cancel')">取消</UiButton>
        <UiButton variant="primary" size="sm" @click="answer('restricted')">受限运行</UiButton>
        <UiButton variant="danger" size="sm" @click="answer('full')">接受风险并完整运行</UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.worker-run__header,
.worker-run__actions {
  display: flex;
  align-items: center;
  gap: var(--gt-space-sm);
}
.worker-run__header {
  justify-content: space-between;
  padding: 12px 16px 12px 20px;
}
.worker-run__actions {
  flex-wrap: wrap;
  justify-content: flex-end;
  padding: 12px 20px;
}
.worker-run {
  display: grid;
  gap: var(--gt-space-md);
  min-width: 0;
  padding: 16px 20px 20px;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-md);
  line-height: 1.6;
  overflow-wrap: anywhere;
  user-select: text;

  dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 6px var(--gt-space-md);
    font-size: var(--ui-font-size-sm);
  }
  dt,
  p {
    color: var(--ui-text-secondary);
  }
  dl,
  dd,
  p {
    margin: 0;
  }
  code {
    font-family: var(--app-code-font-family, monospace);
    font-size: 0.75rem;
    word-break: break-all;
  }
}
.worker-run__risk {
  padding: var(--gt-space-md);
  border-radius: var(--ui-radius-md);
  background: var(--ui-button-danger-bg);
  color: var(--ui-button-danger-text);
}
</style>
