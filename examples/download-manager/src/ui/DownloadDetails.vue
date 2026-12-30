<script setup lang="ts">
import { computed } from 'vue';
import DownloadDialog from './DownloadDialog.vue';
import { bytes, eta, statusLabels, type Task } from './download';

const props = defineProps<{ task: Task }>();
const emit = defineEmits<{ close: [] }>();
const location = computed(() => {
  const { directory, name } = props.task;
  const separator = directory.includes('\\') ? '\\' : '/';
  return directory.replace(/[/\\]$/, '') + separator + name;
});
const remaining = computed(() => eta(props.task));
</script>

<template>
  <DownloadDialog title="下载详情" :error="task.error" @close="emit('close')">
    <gt-setting-row
      label="状态"
      :value="statusLabels[task.status]"
      :hint="task.resumable && task.status !== 'Done' ? '服务器支持续传' : ''"
    />
    <gt-setting-row
      label="已下载"
      :hint="remaining ? '剩余 ' + remaining : ''"
      :value="bytes(task.received) + (task.total === null ? '' : ' / ' + bytes(task.total))"
    />
    <div class="download-field">
      <strong>保存位置</strong>
      <gt-input :value="location" :readonly="true" aria-label="保存位置" />
    </div>
    <div class="download-field">
      <strong>来源链接</strong>
      <gt-textarea
        :value="task.url"
        :rows="2"
        :readonly="true"
        :spellcheck="false"
        resize="none"
        aria-label="来源链接"
      />
    </div>
    <div v-if="task.sha256" class="download-field">
      <strong>预期 SHA-256</strong>
      <gt-input :value="task.sha256" :readonly="true" aria-label="预期 SHA-256" />
    </div>
    <template #actions>
      <gt-button size="sm" @gt-click="emit('close')">关闭</gt-button>
    </template>
  </DownloadDialog>
</template>
