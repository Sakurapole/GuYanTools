<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { extractDrawioText } from '../format/drawio';
import { decodeDataUri, decodeUtf8Base64, DRAWIO_EMBED_ORIGIN, encodeUtf8Base64, isEditorMessage, parseEditorMessage } from '../format/embed_protocol';

const editor = ref<HTMLIFrameElement | null>(null);
const xml = ref('');
const fileName = ref('diagram.drawio');
const mimeType = ref('application/vnd.jgraph.mxfile');
const version = ref(0);
const dirty = ref(false);
const loading = ref(true);
const loadFailed = ref(false);
const status = ref('正在读取');
const error = ref('');
const pendingSave = ref(false);
const pendingExport = ref<'xml' | 'svg' | 'png' | null>(null);
let saveChain = Promise.resolve();
const canUseEditor = computed(() => Boolean(xml.value) && !loading.value);
const editorUrl = DRAWIO_EMBED_ORIGIN + '/?embed=1&proto=json&spin=1&libs=general&saveAndExit=0&noSaveBtn=0&noExitBtn=1&suppressNewWindows=1';

function send(message: Record<string, unknown>) {
  editor.value?.contentWindow?.postMessage(JSON.stringify(message), DRAWIO_EMBED_ORIGIN);
}

function setDirty(value: boolean) {
  if (dirty.value === value) return;
  dirty.value = value;
  void window.pluginAPI.knowledgeEditor?.setDirty(value);
  status.value = value ? '有未保存更改' : '已保存 v' + version.value;
}

async function saveXml(source: string) {
  const api = window.pluginAPI.knowledgeEditor;
  if (!api) throw new Error('KNOWLEDGE_EDITOR_API_UNAVAILABLE');
  error.value = '';
  const result = await api.saveWorkingAsset({
    bytesBase64: encodeUtf8Base64(source),
    expectedVersion: version.value,
    fileName: fileName.value,
    mimeType: mimeType.value,
  });
  version.value = result.version;
  xml.value = source;
  const texts = extractDrawioText(source);
  await api.saveDerivedContent({
    contentText: texts.join('\n') || 'Draw.io diagram',
    contentMarkdown: texts.length ? '# Draw.io\n\n' + texts.map((text) => '- ' + text).join('\n') : '# Draw.io',
  });
  pendingSave.value = false;
  setDirty(false);
  status.value = '已保存 v' + version.value;
}

function queueSave(source: string) {
  const operation = saveChain.then(() => saveXml(source));
  saveChain = operation.catch(() => undefined);
  return operation;
}

async function exportData(data: string, format: 'xml' | 'svg' | 'png') {
  const api = window.pluginAPI.knowledgeEditor;
  if (!api) return;
  const decoded = data.startsWith('data:') ? decodeDataUri(data) : data;
  if (format === 'xml') {
    if (pendingSave.value) await queueSave(decoded);
    else xml.value = decoded;
  } else {
    const mimeType = format === 'svg' ? 'image/svg+xml' : 'image/png';
    const bytes = format === 'png' && data.startsWith('data:')
      ? data.slice(data.indexOf(',') + 1)
      : encodeUtf8Base64(decoded);
    await api.exportFile({ bytesBase64: bytes, fileName: 'diagram.' + format, mimeType });
  }
  pendingExport.value = null;
}

function handleMessage(event: MessageEvent) {
  if (!isEditorMessage(event, editor.value?.contentWindow ?? null)) return;
  const message = parseEditorMessage(event.data);
  if (!message) return;
  if (message.event === 'init') {
    send({ action: 'load', xml: xml.value, autosave: 1, exportProtocol: true, title: fileName.value });
    loading.value = false;
    status.value = '已打开 v' + version.value;
  } else if (message.event === 'load') {
    loading.value = false;
  } else if (message.event === 'modified') {
    setDirty(true);
  } else if ((message.event === 'autosave' || message.event === 'save') && typeof message.xml === 'string') {
    xml.value = message.xml;
    if (pendingSave.value || dirty.value || message.event === 'autosave') {
      void queueSave(message.xml).catch((cause: unknown) => {
        error.value = cause instanceof Error ? cause.message : String(cause);
      });
    }
  } else if (message.event === 'export' && pendingExport.value === 'xml' && typeof message.xml === 'string') {
    void exportData(message.xml, 'xml').catch((cause: unknown) => {
      error.value = cause instanceof Error ? cause.message : String(cause);
      pendingExport.value = null;
      pendingSave.value = false;
    });
  } else if (message.event === 'export' && typeof message.data === 'string') {
    const format = pendingExport.value;
    if (format) void exportData(message.data, format).catch((cause: unknown) => {
      error.value = cause instanceof Error ? cause.message : String(cause);
      pendingExport.value = null;
    });
  } else if (message.event === 'exit') {
    status.value = '编辑器已关闭';
  } else if (message.event === 'error') {
    error.value = message.message || 'DRAWIO_EDITOR_ERROR';
  }
}

function requestSave() {
  if (!dirty.value) return;
  pendingSave.value = true;
  pendingExport.value = 'xml';
  send({ action: 'export', format: 'xml' });
}

function requestExport(format: 'xml' | 'svg' | 'png') {
  pendingExport.value = format;
  send({ action: 'export', format });
}

onMounted(async () => {
  window.addEventListener('message', handleMessage);
  try {
    const api = window.pluginAPI.knowledgeEditor;
    if (!api) throw new Error('KNOWLEDGE_EDITOR_API_UNAVAILABLE');
    const asset = await api.readWorkingAsset();
    xml.value = decodeUtf8Base64(asset.bytesBase64);
    fileName.value = asset.fileName || fileName.value;
    mimeType.value = asset.mimeType || mimeType.value;
    version.value = asset.version;
    status.value = '正在加载 v' + version.value;
    await api.setReady({ canEdit: true, canSave: true });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
    loading.value = false;
    loadFailed.value = true;
    status.value = '打开失败';
  }
});

onBeforeUnmount(() => window.removeEventListener('message', handleMessage));
</script>

<template>
  <main class="drawio-editor">
    <header class="toolbar">
      <div class="document-status"><strong>Draw.io</strong><span>{{ status }}</span></div>
      <div class="actions">
        <button type="button" :disabled="!dirty" @click="requestSave">保存</button>
        <button type="button" :disabled="!canUseEditor" @click="requestExport('xml')">导出 XML</button>
        <button type="button" :disabled="!canUseEditor" @click="requestExport('svg')">导出 SVG</button>
        <button type="button" :disabled="!canUseEditor" @click="requestExport('png')">导出 PNG</button>
      </div>
    </header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-if="loading" class="loading">{{ status }}</div>
    <iframe v-if="xml && !loadFailed" ref="editor" class="editor-frame" :src="editorUrl" title="Draw.io 图表编辑器" allow="clipboard-read; clipboard-write" />
  </main>
</template>

<style scoped>
.drawio-editor{height:100%;min-height:0;display:flex;flex-direction:column;background:var(--gt-color-surface,#fff);color:var(--gt-color-text,#1f2937)}
.toolbar{display:flex;flex:0 0 48px;align-items:center;justify-content:space-between;gap:12px;padding:0 12px;border-bottom:1px solid var(--gt-color-border,#d1d5db)}
.document-status{display:flex;align-items:center;gap:12px;min-width:0}.document-status span{overflow:hidden;color:var(--gt-color-text-secondary,#64748b);font-size:12px;text-overflow:ellipsis;white-space:nowrap}
.actions{display:flex;align-items:center;gap:6px}.actions button{min-height:30px;padding:0 9px;border:1px solid var(--gt-color-border,#d1d5db);border-radius:4px;background:var(--gt-color-surface,#fff);color:inherit;font:inherit;font-size:12px}.actions button:disabled{opacity:.45}.editor-frame{flex:1 1 0;width:100%;min-height:0;border:0}.editor-frame--hidden{visibility:hidden}.loading{position:absolute;inset:48px 0 0;display:grid;place-items:center;color:var(--gt-color-text-secondary,#64748b);pointer-events:none}.error{margin:0;padding:8px 12px;background:#fff1f0;color:#b42318;font-size:12px}
</style>
