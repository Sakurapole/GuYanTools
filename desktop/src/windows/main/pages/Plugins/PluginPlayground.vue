<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  createPluginMock,
  PLUGIN_EVENT_PERMISSIONS,
  type PluginEventName,
  type PluginMockCall,
} from '@guyantools/plugin-sdk';
import UiButton from '../../components/ui/UiButton.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import { demoCard, readCard } from './PluginPlayground';

const props = withDefaults(defineProps<{ visible?: boolean }>(), { visible: true });
const source = ref(demoCard);
const card = computed(() => readCard(source.value));
const dark = ref(false);
const columns = ref(4),
  rows = ref(2);
const spans = Array.from({ length: 12 }, (_, i) => ({ label: String(i + 1), value: i + 1 }));
const width = computed(() => columns.value * 80 - 8);
const height = computed(() => rows.value * 80 - 8);
const options = Object.keys(PLUGIN_EVENT_PERMISSIONS).map((value) => ({ label: value, value }));
const selected = ref<PluginEventName>('widget.resized');
const grant = computed(() => PLUGIN_EVENT_PERMISSIONS[selected.value]);
const approved = ref(true);
const calls = ref<PluginMockCall[]>([]);
const status = ref('');
const delivered = ref(0);
const labels = { ok: '成功', denied: '权限拒绝', unsupported: '未模拟', failed: '失败' };
const average = computed(() =>
  calls.value.length
    ? calls.value.reduce((sum, call) => sum + call.durationMs, 0) / calls.value.length
    : 0
);
const mock = createPluginMock({
  widget: { widgetId: 'sample', instanceId: 'preview', colSpan: 4, rowSpan: 2 },
  permissions: ['ui.contribute'],
  onCall: (call) => {
    calls.value = [call, ...calls.value.slice(0, 49)];
  },
});
function clear() {
  mock.clearCalls();
  calls.value = [];
  status.value = '';
  delivered.value = 0;
}
watch(
  [selected, approved],
  () => {
    if (grant.value) mock.setPermission(grant.value, approved.value);
    status.value = '';
  },
  { immediate: true }
);
watch(dark, (value) => mock.setTheme(value ? 'dark' : 'light'));
watch([columns, rows], () => mock.resize(columns.value, rows.value));
watch(
  [selected, () => props.visible],
  ([name, visible], _, cleanup) => {
    if (!visible) return;
    cleanup(
      mock.api.events.on(name, () => {
        delivered.value++;
        status.value = '已投递 · ' + name;
      })
    );
  },
  { immediate: true }
);
function simulate() {
  const name = selected.value;
  if (name === 'theme.changed') {
    dark.value = !dark.value;
    return;
  }
  const ok =
    name === 'widget.resized' ? mock.resize(columns.value, rows.value) : mock.emit(name, {});
  if (!ok) status.value = '权限拒绝 · ' + grant.value;
}
async function exercise() {
  mock.setPermission('storage.self', approved.value);
  try {
    await mock.api.storage.set('draft', source.value);
    status.value = '已写入模拟存储';
  } catch {
    status.value = '权限拒绝 · storage.self';
  }
}
onBeforeUnmount(() => mock.dispose());
</script>

<template>
  <UiScrollbar v-if="visible" class="playground">
    <div class="lab">
      <header>
        <h2>卡片试验场</h2>
        <span>本地模拟 · 不影响已安装插件</span>
      </header>
      <div class="workspace">
        <section>
          <div class="bar">
            <h3>预览</h3>
            <span>{{ width }} × {{ height }} px</span
            ><label>深色 <UiSwitch v-model="dark" aria-label="深色预览" /></label>
          </div>
          <div class="stage" :class="{ dark }">
            <article
              v-if="card"
              :style="{ width: width + 'px', height: height + 'px' }"
              aria-label="卡片预览"
            >
              <span v-if="card.message">{{ card.message }}</span>
              <strong v-if="card.value !== undefined">{{ card.value }}</strong>
              <progress
                v-if="card.progress !== undefined"
                :value="card.progress"
                max="100"
                aria-label="进度"
              />
              <div v-for="(item, i) in card.rows" :key="i" class="row">
                <span>{{ item.label }}</span><b>{{ item.value }}</b>
              </div>
            </article>
            <p v-else role="alert">请检查卡片 JSON、字段类型和 0–100 的进度值</p>
          </div>
          <div class="bar dimensions">
            <label
              >列 <UiSelect v-model="columns" aria-label="列数" :options="spans" size="sm"
            /></label>
            <label
              >行 <UiSelect v-model="rows" aria-label="行数" :options="spans" size="sm"
            /></label>
            <UiButton
              v-for="[w, h] in [
                [2, 2],
                [4, 2],
                [6, 4],
              ]"
              :key="w"
              size="sm"
              :active="columns === w && rows === h"
              @click="
                columns = w;
                rows = h;
              "
              >{{ w }} × {{ h }}</UiButton
            >
          </div>
        </section>
        <section>
          <div class="bar">
            <h3>卡片数据</h3>
            <UiButton size="sm" variant="ghost" @click="source = demoCard">恢复示例</UiButton>
          </div>
          <UiTextarea
            v-model="source"
            aria-label="卡片 JSON"
            :rows="9"
            :spellcheck="false"
            resize="vertical"
          />
        </section>
      </div>
      <section>
        <div class="bar">
          <h3>事件与权限</h3>
          <span>已投递 {{ delivered }} 次</span>
        </div>
        <div class="bar simulation">
          <UiSelect v-model="selected" aria-label="模拟事件" :options="options" />
          <label
            ><UiSwitch v-model="approved" aria-label="模拟授权" />{{ approved ? '允许' : '拒绝' }}
            {{ grant || 'storage.self' }}</label
          >
          <UiButton variant="primary" @click="simulate">发送事件</UiButton>
          <UiButton v-if="grant === 'storage.self' || !grant" @click="exercise">测试存储</UiButton>
        </div>
        <p v-if="!grant">此事件无需授权，开关仅控制模拟存储。</p>
        <p v-if="status" role="status">{{ status }}</p>
      </section>
      <section>
        <div class="bar">
          <h3>调用记录</h3>
          <span>{{ calls.length }} 次 · 平均 {{ average.toFixed(2) }} ms</span
          ><UiButton variant="ghost" size="sm" @click="clear">清空</UiButton>
        </div>
        <p v-if="!calls.length">切换主题、尺寸或发送事件后查看耗时。</p>
        <ol>
          <li v-for="(call, index) in calls" :key="index">
            <code>{{ call.operation }}</code><span :class="{ warning: call.outcome !== 'ok' }">{{
              labels[call.outcome]
            }}</span
            ><span>{{ call.durationMs.toFixed(2) }} ms</span>
          </li>
        </ol>
      </section>
    </div>
  </UiScrollbar>
</template>

<style lang="scss" scoped>
.playground {
  display: block;
  flex: 1;
  width: 100%;
  min-height: 0;
  min-width: 0;
  background: var(--background-color);
}

.lab {
  width: 100%;
  max-width: 1440px;
  margin-inline: auto;
  box-sizing: border-box;
  padding: 18px clamp(16px, 2.2vw, 28px) 28px;
  display: grid;
  gap: 16px;
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}

header,
.bar,
label,
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

header {
  justify-content: space-between;
  padding-bottom: 4px;
}

header span,
.bar > span,
p {
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
}

h2,
h3,
p,
ol {
  margin: 0;
}

h2 {
  font-size: var(--ui-font-size-lg);
  font-weight: 700;
}

h3 {
  font-size: var(--ui-font-size-sm);
  font-weight: 700;
  margin-right: auto;
}

.bar {
  min-height: 32px;
  margin-bottom: 10px;
}

.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(280px, 1fr);
  gap: 16px;
}

section {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel);
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
}

:global(html.dark) .lab section {
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.22);
}

.stage {
  display: grid;
  grid-template-columns: max-content;
  justify-content: safe center;
  overflow: auto;
  min-height: 244px;
  max-height: 420px;
  padding: 18px;
  box-sizing: border-box;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background-color: #f4f7fa;
  background-image: radial-gradient(rgba(30, 70, 90, 0.16) 1px, transparent 1px);
  background-size: 16px 16px;
  color: #1e465a;
}

article {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  margin: auto;
  justify-content: safe center;
  padding: 14px 16px;
  gap: 8px;
  border: 1px solid rgba(30, 70, 90, 0.12);
  border-radius: var(--ui-radius-md);
  background: #ffffff;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.08);
  overflow: auto;
  overflow-wrap: anywhere;
}

article > * {
  flex-shrink: 0;
}

strong {
  font-size: 24px;
  line-height: 1.2;
}

progress {
  width: 100%;
  height: 8px;
  accent-color: #3f9dc8;
}

.row {
  justify-content: space-between;
}

.dark {
  background-color: #0f1922;
  background-image: radial-gradient(rgba(190, 226, 250, 0.15) 1px, transparent 1px);
  color: #d9edf7;

  article {
    background: #172632;
    border-color: rgba(217, 237, 247, 0.14);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.34);
  }

  progress {
    accent-color: #66ccff;
  }
}

.dimensions {
  margin: 12px 0 0;

  :deep(gt-select) {
    width: 72px;
  }
}

.simulation :deep(gt-select) {
  flex: 1 1 235px;
  min-width: 0;
  width: auto;
  max-width: 420px;
}

ol {
  padding: 0;
  list-style: none;
}

li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 84px;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-top: 1px solid var(--ui-border-subtle);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;

  span:last-child {
    text-align: right;
    color: var(--ui-text-muted);
  }

  code {
    font-family: var(--ui-font-mono, Consolas, monospace);
    overflow-wrap: anywhere;
  }
}

li:first-child {
  border-top: 0;
}

p {
  margin-top: 6px;
}

[role='status'] {
  color: var(--ui-state-success);
}

.warning,
[role='alert'] {
  color: var(--ui-state-error);
}

@media (max-width: 900px) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
