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
                <span>{{ item.label }}</span
                ><b>{{ item.value }}</b>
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
            <code>{{ call.operation }}</code
            ><span :class="{ warning: call.outcome !== 'ok' }">{{ labels[call.outcome] }}</span
            ><span>{{ call.durationMs.toFixed(2) }} ms</span>
          </li>
        </ol>
      </section>
    </div>
  </UiScrollbar>
</template>

<style lang="scss" scoped>
.playground {
  flex: 1;
  min-height: 0;
  min-width: 0;
}
.lab {
  box-sizing: border-box;
  padding: 18px;
  display: grid;
  gap: 20px;
  color: var(--ui-text-primary);
  font-size: 13px;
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
header span,
.bar > span,
p {
  color: var(--ui-text-muted);
}
h2,
h3,
p,
ol {
  margin: 0;
}
h2 {
  font-size: 18px;
}
h3 {
  font-size: 14px;
  margin-right: auto;
}
.bar {
  min-height: 34px;
  margin-bottom: 10px;
}
.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(240px, 1fr);
  gap: 18px;
}
section {
  min-width: 0;
}
.stage {
  display: grid;
  grid-template-columns: max-content;
  justify-content: safe center;
  overflow: auto;
  min-height: 232px;
  max-height: 420px;
  padding: 16px;
  box-sizing: border-box;
  border-radius: 12px;
  background-color: #eef3f2;
  background-image: radial-gradient(#c3d3d1 1px, transparent 1px);
  background-size: 16px 16px;
  color: #173933;
}
article {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  margin: auto;
  justify-content: center;
  padding: 14px;
  gap: 7px;
  border-radius: 14px;
  background: white;
  box-shadow: 0 3px 10px #142d3212;
  overflow: auto;
  overflow-wrap: anywhere;
}
article > * {
  flex-shrink: 0;
}
strong {
  font-size: 24px;
}
progress {
  width: 100%;
  height: 8px;
  accent-color: #16826b;
}
.row {
  justify-content: space-between;
}
article {
  justify-content: safe center;
}
.dark {
  background-color: #132524;
  background-image: radial-gradient(#33514e 1px, transparent 1px);
  color: #e7f7f4;
  article {
    background: #203c3a;
  }
}
.dimensions {
  margin: 10px 0 0;
  :deep(gt-select) {
    width: 70px;
  }
}
.simulation :deep(gt-select) {
  flex: 1 1 235px;
  min-width: 0;
  width: auto;
  max-width: 420px;
}
li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 84px;
  gap: 10px;
  padding: 8px 0;
  border-top: 1px solid var(--ui-border-color, #8883);
  font-variant-numeric: tabular-nums;
  span:last-child {
    text-align: right;
  }
  code {
    overflow-wrap: anywhere;
  }
}
ol {
  padding: 0;
}
p {
  margin-top: 6px;
}
.warning,
[role='alert'] {
  color: var(--ui-state-danger, #c55050);
}
@media (max-width: 900px) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
