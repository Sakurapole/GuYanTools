<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { decodeUtf8Base64, encodeUtf8Base64, getFileExtension, isSupportedTextFileName } from '../format/text_file';

const text = ref('');
const fileName = ref('');
const mimeType = ref('text/plain');
const extension = computed(() => getFileExtension(fileName.value));
const version = ref(0);
const dirty = ref(false);
const loading = ref(true);
const error = ref('');
const status = ref('正在读取');

async function setDirty(value: boolean) {
  if (dirty.value === value) return;
  dirty.value = value;
  await window.pluginAPI.knowledgeEditor?.setDirty(value);
  status.value = value ? '有未保存更改' : '已保存 v' + version.value;
}

async function load() {
  const api = window.pluginAPI.knowledgeEditor;
  if (!api) throw new Error('KNOWLEDGE_EDITOR_API_UNAVAILABLE');
  const asset = await api.readWorkingAsset();
  if (!isSupportedTextFileName(asset.fileName)) throw new Error('TEXT_FILE_FORMAT_UNSUPPORTED');
  text.value = decodeUtf8Base64(asset.bytesBase64);
  fileName.value = asset.fileName;
  mimeType.value = asset.mimeType || 'text/plain';
  version.value = asset.version;
  await api.setReady({ canEdit: true, canSave: true });
  status.value = '已打开 v' + version.value;
}

async function save() {
  const api = window.pluginAPI.knowledgeEditor;
  if (!api || !dirty.value) return;
  error.value = '';
  try {
    const result = await api.saveWorkingAsset({
      bytesBase64: encodeUtf8Base64(text.value),
      expectedVersion: version.value,
      fileName: fileName.value,
      mimeType: mimeType.value,
    });
    version.value = result.version;
    await api.saveDerivedContent({
      contentText: text.value,
      contentMarkdown: '# ' + fileName.value + '\n\n```text\n' + text.value + '\n```',
    });
    await setDirty(false);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
}

async function exportFile() {
  const api = window.pluginAPI.knowledgeEditor;
  if (!api || !fileName.value) return;
  await api.exportFile({
    bytesBase64: encodeUtf8Base64(text.value),
    fileName: fileName.value,
    mimeType: mimeType.value,
  });
}

onMounted(async () => {
  try {
    await load();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
    status.value = '打开失败';
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <main class="text-editor">
    <header class="toolbar">
      <div class="file-meta">
        <strong :title="fileName">{{ fileName || '文本文件' }}</strong>
        <span>{{ extension || '无扩展名' }} · {{ status }}</span>
      </div>
      <div class="actions">
        <button type="button" title="保存" :disabled="!dirty || loading" @click="save">保存</button>
        <button type="button" title="导出原始文件" :disabled="loading || !fileName" @click="exportFile">导出</button>
      </div>
    </header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-if="loading" class="loading">{{ status }}</div>
    <textarea
      v-else-if="!error"
      v-model="text"
      class="source"
      :aria-label="fileName"
      :spellcheck="false"
      @input="void setDirty(true)"
      @keydown.ctrl.s.prevent="save"
      @keydown.meta.s.prevent="save"
    />
  </main>
</template>

<style scoped>
.text-editor{height:100%;min-height:0;display:flex;flex-direction:column;background:var(--gt-color-surface,#fff);color:var(--gt-color-text,#1f2937)}
.toolbar{display:flex;flex:0 0 48px;align-items:center;justify-content:space-between;gap:12px;padding:0 12px;border-bottom:1px solid var(--gt-color-border,#d1d5db)}
.file-meta{display:flex;min-width:0;flex-direction:column;gap:2px}.file-meta strong{overflow:hidden;font-size:13px;text-overflow:ellipsis;white-space:nowrap}.file-meta span{color:var(--gt-color-text-secondary,#64748b);font-size:11px}
.actions{display:flex;gap:6px}.actions button{min-height:30px;padding:0 10px;border:1px solid var(--gt-color-border,#d1d5db);border-radius:4px;background:var(--gt-color-surface,#fff);color:inherit;font:inherit;font-size:12px}.actions button:disabled{opacity:.45}
.source{flex:1 1 0;width:100%;min-height:0;resize:none;border:0;outline:none;padding:16px 18px;background:transparent;color:inherit;font-family:var(--gt-font-family-mono,Consolas,monospace);font-size:13px;line-height:1.65;tab-size:2}
.error{margin:0;padding:8px 12px;background:#fff1f0;color:#b42318;font-size:12px}.loading{flex:1;display:grid;place-items:center;color:var(--gt-color-text-secondary,#64748b)}
</style>
