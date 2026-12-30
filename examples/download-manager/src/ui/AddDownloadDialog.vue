<script setup lang="ts">
import { computed, ref } from 'vue';
import type { FileGrant, PluginRuntimeApi } from '@guyantools/plugin-sdk';
import DownloadDialog from './DownloadDialog.vue';
import { errorText, type CheckedEvent, type ValueEvent } from './download';

const props = defineProps<{
  api: PluginRuntimeApi;
  directory: string;
  startOnAdd: boolean;
  busy: boolean;
  error?: string;
}>();
const emit = defineEmits<{
  close: [];
  add: [
    input: {
      url: string;
      directoryGrantId?: string;
      custom_name?: string;
      sha256?: string;
      paused: boolean;
    },
  ];
}>();

const url = ref('');
const name = ref('');
const hash = ref('');
const start = ref(props.startOnAdd);
const grant = ref<FileGrant>();
const picking = ref(false);
const formError = ref('');
const count = computed(() => url.value.split(/\r?\n/).filter((line) => line.trim()).length);
const selectedDirectory = computed(() => grant.value?.rootPath || props.directory);

async function pick() {
  picking.value = true;
  formError.value = '';
  try {
    const next = await props.api.files.pickDirectoryGrant('write');
    if (next) grant.value = next;
  } catch (reason) {
    formError.value = errorText(reason);
  } finally {
    picking.value = false;
  }
}

function add() {
  const checksum = hash.value.trim();
  formError.value = '';
  if (count.value === 1 && checksum && !/^[0-9a-f]{64}$/i.test(checksum)) {
    formError.value = 'SHA-256 应为 64 位十六进制字符。';
    return;
  }
  emit('add', {
    url: url.value.trim(),
    ...(grant.value && { directoryGrantId: grant.value.id }),
    ...(count.value === 1 && { custom_name: name.value.trim(), sha256: checksum }),
    paused: !start.value,
  });
}
</script>

<template>
  <DownloadDialog
    title="新建下载"
    :busy="busy || picking"
    :error="formError || props.error"
    @close="emit('close')"
  >
    <div class="download-field">
      <div class="download-field-heading">
        <strong>下载链接</strong>
        <small v-if="count">{{ count }} / 100 条</small>
      </div>
      <gt-textarea
        :value="url"
        :rows="4"
        :maxlength="8192"
        :spellcheck="false"
        :disabled="busy"
        resize="none"
        aria-label="下载链接"
        placeholder="粘贴 HTTP(S) 下载链接，每行一个"
        @gt-input="(event: ValueEvent) => (url = event.detail.value)"
      />
    </div>
    <div class="download-field">
      <strong>保存目录</strong>
      <div class="download-directory">
        <span :title="selectedDirectory">{{ selectedDirectory || '请选择保存目录' }}</span>
        <gt-button size="sm" :disabled="busy || picking" @gt-click="pick">选择目录</gt-button>
        <gt-button
          v-if="grant && directory"
          variant="ghost"
          size="sm"
          :disabled="busy || picking"
          @gt-click="grant = undefined"
          >用默认目录</gt-button
        >
      </div>
    </div>
    <gt-disclosure v-if="count <= 1" title="文件名与校验">
      <div class="download-field download-advanced">
        <gt-input
          :value="name"
          :disabled="busy"
          aria-label="文件名"
          placeholder="文件名（留空自动识别）"
          @gt-input="(event: ValueEvent) => (name = event.detail.value)"
        />
        <gt-input
          :value="hash"
          :disabled="busy"
          :spellcheck="false"
          aria-label="SHA-256 校验值"
          placeholder="SHA-256 校验值（可选）"
          @gt-input="(event: ValueEvent) => (hash = event.detail.value)"
        />
      </div>
    </gt-disclosure>
    <gt-checkbox
      :checked="start"
      :disabled="busy"
      label="添加后进入下载队列"
      @gt-change="(event: CheckedEvent) => (start = event.detail.checked)"
    />
    <template #actions>
      <gt-button size="sm" :disabled="busy || picking" @gt-click="emit('close')">取消</gt-button>
      <gt-button
        size="sm"
        variant="primary"
        :disabled="busy || picking || !selectedDirectory || count === 0 || count > 100"
        @gt-click="add"
        >{{ busy ? '正在添加…' : '添加任务' }}</gt-button
      >
    </template>
  </DownloadDialog>
</template>
