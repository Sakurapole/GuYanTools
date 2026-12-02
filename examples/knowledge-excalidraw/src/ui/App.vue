<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { UiButton } from '@guyantools/ui-vue';
import { derive, parse, renderSvg, serialize, type Document as DrawingDocument, type Element } from '../format/excalidraw';

const drawing = ref<DrawingDocument | null>(null);
const selectedId = ref('');
const error = ref('');
const status = ref('正在读取');
const version = ref(0);
const dirty = ref(false);
const selected = computed(() => drawing.value?.elements.find((item) => item.id === selectedId.value));
const renderedSvg = computed(() => drawing.value ? renderSvg(drawing.value) : '');

function toBase64(bytes: Uint8Array) { return btoa(String.fromCharCode(...bytes)); }
function fromBase64(value: string) { return new TextDecoder().decode(Uint8Array.from(atob(value), (char) => char.charCodeAt(0))); }

onMounted(async () => {
  try {
    const api = window.pluginAPI.knowledgeEditor;
    if (!api) throw new Error('KNOWLEDGE_EDITOR_API_UNAVAILABLE');
    const asset = await api.readWorkingAsset();
    version.value = asset.version;
    drawing.value = parse(fromBase64(asset.bytesBase64));
    status.value = '已打开';
    await api.setReady({ canEdit: true, canSave: true });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
    status.value = '打开失败';
  }
});

function changed() {
  dirty.value = true;
  status.value = '有未保存更改';
  void window.pluginAPI.knowledgeEditor?.setDirty(true);
}

function add(type: 'rectangle' | 'text') {
  if (!drawing.value) return;
  const id = 'element-' + Date.now();
  const item: Element = type === 'text'
    ? { id, type, x: 120, y: 120, width: 220, height: 40, text: '新的文本', fontSize: 24, strokeColor: '#111827' }
    : { id, type, x: 120, y: 120, width: 220, height: 120, backgroundColor: '#dbeafe', strokeColor: '#2563eb', strokeWidth: 2 };
  drawing.value.elements.push(item);
  selectedId.value = id;
  changed();
}

function remove() {
  if (!drawing.value || !selectedId.value) return;
  drawing.value.elements = drawing.value.elements.filter((item) => item.id !== selectedId.value);
  selectedId.value = '';
  changed();
}

function updateText(event: Event) {
  if (!selected.value) return;
  selected.value.text = (event.target as HTMLInputElement).value;
  changed();
}

async function save() {
  if (!drawing.value) return;
  try {
    const api = window.pluginAPI.knowledgeEditor;
    if (!api) throw new Error('KNOWLEDGE_EDITOR_API_UNAVAILABLE');
    const bytes = new TextEncoder().encode(serialize(drawing.value));
    const result = await api.saveWorkingAsset({ bytesBase64: toBase64(bytes), expectedVersion: version.value, fileName: 'drawing.excalidraw', mimeType: 'application/vnd.excalidraw+json' });
    version.value = result.version;
    await api.saveDerivedContent(derive(drawing.value));
    dirty.value = false;
    status.value = '已保存 v' + result.version;
    await api.setDirty(false);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
}

async function exportFormat(kind: 'json' | 'svg' | 'png') {
  if (!drawing.value) return;
  const api = window.pluginAPI.knowledgeEditor;
  if (!api) return;
  if (kind === 'json') {
    const bytes = new TextEncoder().encode(serialize(drawing.value));
    await api.exportFile({ bytesBase64: toBase64(bytes), fileName: 'drawing.excalidraw', mimeType: 'application/json' });
    return;
  }
  const svgBlob = new Blob([renderedSvg.value], { type: 'image/svg+xml' });
  if (kind === 'svg') {
    await api.exportFile({ bytesBase64: toBase64(new Uint8Array(await svgBlob.arrayBuffer())), fileName: 'drawing.svg', mimeType: 'image/svg+xml' });
    return;
  }
  const image = new Image();
  image.src = URL.createObjectURL(svgBlob);
  await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('PNG_EXPORT_FAILED')); });
  const canvas = window.document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  canvas.getContext('2d')?.drawImage(image, 0, 0);
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error('PNG_EXPORT_FAILED')), 'image/png'));
  await api.exportFile({ bytesBase64: toBase64(new Uint8Array(await png.arrayBuffer())), fileName: 'drawing.png', mimeType: 'image/png' });
  URL.revokeObjectURL(image.src);
}
</script>

<template>
  <main class="editor">
    <header><div><strong>Excalidraw</strong><span>{{ status }} · v{{ version }}</span></div><div class="toolbar"><UiButton size="sm" @click="add('text')">文本</UiButton><UiButton size="sm" @click="add('rectangle')">矩形</UiButton><UiButton size="sm" :disabled="!selected" @click="remove">删除</UiButton><UiButton size="sm" variant="primary" :disabled="!dirty" @click="save">保存</UiButton><UiButton size="sm" @click="exportFormat('svg')">SVG</UiButton><UiButton size="sm" @click="exportFormat('png')">PNG</UiButton><UiButton size="sm" @click="exportFormat('json')">JSON</UiButton></div></header>
    <p v-if="error" class="error">{{ error }}</p>
    <section class="workspace"><div v-if="drawing" class="canvas" v-html="renderedSvg"></div><aside v-if="selected" class="inspector"><label>文本<input :value="selected.text || ''" @input="updateText" /></label><p>{{ selected.type }} · {{ selected.x }}, {{ selected.y }}</p></aside><nav v-if="drawing" class="element-list"><button v-for="item in drawing.elements" :key="item.id" :class="{ active: item.id === selectedId }" @click="selectedId = item.id">{{ item.text || item.type }}</button></nav></section>
  </main>
</template>

<style scoped>
.editor{height:100vh;display:flex;flex-direction:column;background:#f3f4f6;color:#111827}.editor header{display:flex;justify-content:space-between;gap:16px;align-items:center;padding:12px 16px;background:#fff;border-bottom:1px solid #d1d5db}.editor header span{display:block;color:#6b7280;font-size:12px;margin-top:3px}.toolbar{display:flex;gap:8px;flex-wrap:wrap}.workspace{position:relative;flex:1;min-height:0;overflow:auto;padding:24px}.canvas{display:block;width:max-content;min-width:800px;min-height:600px;background:#fff;box-shadow:0 4px 18px #0001}.canvas :deep(svg){display:block}.inspector{position:absolute;top:24px;right:24px;width:220px;padding:14px;background:#fff;border:1px solid #d1d5db;box-shadow:0 8px 24px #0002}.inspector label{display:flex;flex-direction:column;gap:6px;font-size:12px}.inspector input{padding:7px;border:1px solid #d1d5db}.element-list{position:absolute;left:24px;bottom:24px;display:flex;gap:6px;max-width:60%;flex-wrap:wrap}.element-list button{border:1px solid #cbd5e1;background:#fff;padding:5px 8px}.element-list button.active{border-color:#2563eb;background:#dbeafe}.error{margin:12px 16px;color:#b91c1c}
</style>
