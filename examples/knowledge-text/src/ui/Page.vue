<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { isSupportedTextFileName, getFileExtension } from '../format/text_file';
import type { Editor } from './page';
import { useWidget } from '@guyantools/plugin-sdk/vue';

const {store} = defineProps<{store: Editor}>();
const widget = useWidget();
const ready = ref(true);
const saved = store.saved;
const fileName = ref(saved.value?.data.fileName ?? 'knowledge.md');
const content = ref(saved.value?.data.content ?? '');
const wrap = ref(saved.value?.settings.wrap !== false);
const problem = computed(() => isSupportedTextFileName(fileName.value) ? '' : '请使用文本或代码扩展名，例如 .txt、.md、.json');
const dirty = computed(() => fileName.value !== saved.value?.data.fileName || content.value !== saved.value?.data.content || wrap.value !== saved.value?.settings.wrap);
const snapshot = () => ({ data: {fileName: fileName.value, content: content.value}, settings: {wrap: wrap.value} });
const error = ref('');
const saving = store.saving;
async function save() {
  if (saving.value || problem.value) return;
  error.value = '';
  try { await store.save(snapshot()); }
  catch { error.value = '保存失败，请检查私有存储权限后重试'; }
}
onMounted(async()=>{
  await store.bindKnowledgeEditor(widget.knowledgeEditor);
  const next=saved.value;
  if(next){
    fileName.value=next.data.fileName;
    content.value=next.data.content;
    wrap.value=next.settings.wrap;
  }
  ready.value=true;
});
watch(ready, (value) => {
  if (value) void store.setDirty(dirty.value);
});
watch(dirty, (value) => {
  if (ready.value) void store.setDirty(value);
});
</script>
<template>
<main>
<header><div><h1>文本草稿编辑器</h1><p role="status">{{ saving ? '保存中…' : dirty ? '有未保存更改' : '已保存' }}</p></div>
<button type="button" class="primary" data-action-key="save" :disabled="saving || !!problem || !dirty" @click="save">保存到私有存储</button></header>
<p v-if="problem || error" role="alert">{{ problem || error }}</p>
<label>文件名<input type="text" data-action-key="filename" maxlength="160" :value="fileName" @input="fileName = ($event.target as HTMLInputElement).value" /></label>
<div class="tools">
<button type="button" data-action-key="wrap" :aria-pressed="wrap" @click="wrap = !wrap">{{wrap ? '关闭自动换行' : '开启自动换行'}}</button>
<small>{{ getFileExtension(fileName) }} · {{ content.length }} / 8192 字符 · {{ content.split('\n').length }} 行</small>
</div>
<textarea aria-label="文本草稿" data-action-key="content" placeholder="在这里输入内容…" maxlength="8192" :value="content" :style="{whiteSpace: wrap ? 'pre-wrap' : 'pre'}" @input="content = ($event.target as HTMLTextAreaElement).value"></textarea>
</main>
</template>
