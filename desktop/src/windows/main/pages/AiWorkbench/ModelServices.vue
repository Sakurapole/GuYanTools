<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import {
  ArrowLeft,
  Aperture,
  HardDrive,
  Image as Picture,
  Images,
  Eye,
  EyeOff,
  Layers,
  Link2,
  LockKeyhole,
  MessageSquare,
  PanelLeft,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  ScanLine,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from '@lucide/vue';
import {
  AI_PROTOCOLS,
  type AiCapability,
  type AiModel,
  type AiProtocol,
  type AiProvider,
  type AiProviderEdit,
} from '@/contracts/ai_workbench';
import { permits } from '@/shared/ai-workbench/models';
import { useWorkbench, copyValue, friendly } from './workbench';
import licenses from './THIRD_PARTY.md?raw';

type Editable = AiProvider & { key?: string | null };
const w = useWorkbench();
const edits = ref<Editable[]>(copyValue(w.providers));
const selectedId = ref(edits.value[0]?.id ?? '');
const current = computed(() => edits.value.find((p) => p.id === selectedId.value));
const filter = ref(''),
  modelQuery = ref(''),
  error = ref(''),
  status = ref(''),
  show = ref(false),
  busy = ref(false);
const popup = ref<'add' | 'model' | 'licenses' | ''>('');
const serviceName = ref(''),
  address = ref(''),
  protocol = ref<AiProtocol>('images');
const modelName = ref(''),
  modelId = ref(''),
  modelPurpose = ref<'chat' | 'image'>('chat'),
  multimodal = ref(false);
const originalId = ref('');
const protocols = Object.entries(AI_PROTOCOLS).map(([value, label]) => ({ value, label }));
const capabilityLabels: Record<AiCapability, string> = {
  chat: '对话',
  vision: '读图',
  image: '生图',
  edit: '参考图',
};
const capabilityIcon = { chat: MessageSquare, vision: ScanLine, image: Picture, edit: Images };
const names = { add: '新增服务', model: '模型设置', licenses: '开源组件声明' };
const available = computed(() =>
  edits.value.filter((p) => p.name.toLowerCase().includes(filter.value.trim().toLowerCase()))
);
const rows = computed(
  () =>
    current.value?.models.filter((m) =>
      (m.name + ' ' + m.id).toLowerCase().includes(modelQuery.value.trim().toLowerCase())
    ) ?? []
);
const saved = computed(() => w.providers.find((p) => p.id === current.value?.id));
const mismatch = computed(
  () =>
    saved.value &&
    (current.value?.baseUrl.trim().replace(/\/+$/, '') !== saved.value.baseUrl ||
      current.value?.protocol !== saved.value.protocol)
);
const hasKey = computed(
  () =>
    !!current.value &&
    (!!current.value.key ||
      (current.value.key === undefined && current.value.credential !== 'none' && !mismatch.value))
);
const dirty = computed(() => JSON.stringify(edits.value) !== JSON.stringify(w.providers));
const purposes = computed(() =>
  [
    { value: 'chat' as const, label: '对话' },
    { value: 'image' as const, label: '生图' },
  ].filter((v) => current.value && permits(current.value.protocol, v.value))
);
const duplicate = computed(() =>
  current.value?.models.some((v) => v.id === modelId.value.trim() && v.id !== originalId.value)
);
const validModel = computed(
  () =>
    !!modelId.value.trim() &&
    /^[a-zA-Z0-9][\w./:@+-]{0,199}$/.test(modelId.value.trim()) &&
    !modelId.value.includes('..') &&
    !duplicate.value
);
function glyph(p: Editable) {
  return p.id === 'google' ? Sparkles : p.id === 'openai' ? Aperture : SlidersHorizontal;
}
function select(id: string) {
  selectedId.value = id;
  show.value = false;
  error.value = '';
  status.value = '';
  modelQuery.value = '';
  w.drawer = false;
}
function openAdd() {
  serviceName.value = '';
  address.value = '';
  protocol.value = 'images';
  popup.value = 'add';
}
function add() {
  const id = crypto.randomUUID();
  edits.value.push({
    id,
    name: serviceName.value.trim(),
    protocol: protocol.value,
    baseUrl: address.value.trim(),
    credential: 'none',
    enabled: true,
    models: [],
  });
  select(id);
  filter.value = '';
  popup.value = '';
}
function close() {
  popup.value = '';
}
function changeProtocol(value: AiProtocol) {
  const p = current.value;
  if (!p) return;
  p.protocol = value;
  p.models = p.models.filter((m) => m.capabilities.every((c) => permits(value, c)));
  p.key = null;
}
function changeAddress(value: string) {
  const p = current.value;
  if (!p) return;
  if (value !== p.baseUrl && p.key) {
    p.key = null;
    show.value = false;
  }
  p.baseUrl = value;
}
function keyChanged(value: string) {
  const p = current.value;
  if (p) p.key = value.trim() || null;
}
function editModel(row?: AiModel) {
  originalId.value = row?.id ?? '';
  modelId.value = originalId.value;
  modelName.value = row?.name ?? '';
  modelPurpose.value = row
    ? row.capabilities.includes('image')
      ? 'image'
      : 'chat'
    : purposes.value[0].value;
  multimodal.value = !!(row?.capabilities.includes('vision') || row?.capabilities.includes('edit'));
  popup.value = 'model';
}
function saveModel() {
  const p = current.value;
  if (!validModel.value || !p) return;
  const spec: AiModel = {
    id: modelId.value.trim(),
    name: modelName.value.trim() || modelId.value.trim(),
    enabled: true,
    capabilities: [modelPurpose.value],
  };
  if (multimodal.value) spec.capabilities.push(modelPurpose.value === 'chat' ? 'vision' : 'edit');
  const idx = p.models.findIndex((v) => v.id === originalId.value);
  if (idx >= 0) p.models.splice(idx, 1, spec);
  else p.models.unshift(spec);
  modelQuery.value = '';
  close();
}
function removeModel() {
  const p = current.value;
  if (p) p.models = p.models.filter((v) => v.id !== originalId.value);
  close();
}
async function deleteService() {
  const p = current.value;
  if (
    !p ||
    !(await w.confirmAction(
      '移除服务？',
      '保存后将移除“' + p.name + '”的模型配置与本机密钥。对话和作品会保留。',
      '移除服务'
    ))
  )
    return;
  edits.value = edits.value.filter((v) => v.id !== p.id);
  select(edits.value[0]?.id ?? '');
}
function asInput(p: Editable): AiProviderEdit {
  const { credential: _, ...payload } = p;
  return copyValue(payload);
}
async function probe(refresh: boolean) {
  const p = current.value;
  if (!p || busy.value) return;
  busy.value = true;
  error.value = '';
  status.value = refresh ? '正在刷新模型…' : '正在测试连接…';
  try {
    const result = await w.api.probe(asInput(p));
    if (refresh) {
      const added = result.models.filter((m) => !p.models.some((local) => local.id === m.id));
      p.models.push(...added);
      status.value =
        '获取 ' +
        result.models.length +
        ' 个模型，新增 ' +
        added.length +
        ' 个。请核对用途后启用并保存。';
    } else
      status.value =
        '连接成功 · ' + result.elapsedMs + ' ms · 已获取 ' + result.models.length + ' 个模型';
  } catch (e) {
    status.value = '';
    error.value = friendly(e);
  } finally {
    busy.value = false;
  }
}
async function save() {
  if (busy.value) return;
  const changed = edits.value.some((row) => {
    const prev = w.providers.find((p) => p.id === row.id);
    return (
      prev &&
      prev.credential !== 'none' &&
      !row.key &&
      (row.protocol !== prev.protocol || row.baseUrl.trim().replace(/\/+$/, '') !== prev.baseUrl)
    );
  });
  if (
    changed &&
    !(await w.confirmAction(
      '确认变更服务地址',
      '新地址和协议不会继承旧密钥。保存后需要重新配置密钥。',
      '继续保存'
    ))
  )
    return;
  busy.value = true;
  error.value = '';
  status.value = '';
  try {
    const rows = await w.api.saveProviders(edits.value.map(asInput));
    w.onSaved(rows);
    edits.value = copyValue(rows);
    show.value = false;
    status.value = rows.some((row) => row.credential === 'session')
      ? '系统安全存储不可用，密钥仅在本次会话中有效。'
      : '已保存配置。';
    w.inform(status.value);
  } catch (e) {
    error.value = friendly(e);
  } finally {
    busy.value = false;
  }
}
async function leave(discard = false) {
  if (busy.value) return;
  if (
    !discard &&
    dirty.value &&
    !(await w.confirmAction(
      '放弃未保存的更改？',
      '放弃后将恢复为上次保存的服务和模型配置。',
      '放弃更改'
    ))
  )
    return;
  w.go(w.backPage);
}
onBeforeRouteLeave(async () => {
  if (busy.value) return false;
  if (
    dirty.value &&
    !(await w.confirmAction('放弃未保存的更改？', '切换页面将丢弃未保存的服务配置。', '放弃更改'))
  )
    return false;
  edits.value = copyValue(w.providers);
  show.value = false;
  return true;
});
watch(
  () => w.active,
  (active) => {
    if (!active) {
      show.value = false;
      close();
    }
  }
);
watch(
  () => [current.value?.baseUrl, current.value?.protocol, current.value?.key],
  () => {
    error.value = '';
    status.value = '';
  }
);
</script>
<template>
  <div class="commandbar">
    <gt-button id="back" size="sm" :disabled="busy" @click="leave()"
      ><ArrowLeft slot="prefix" class="ico" />返回工作台</gt-button
    >
    <span class="vline" />
    <h1>模型与服务</h1>
    <div class="grow" />
    <gt-button size="sm" id="addService" variant="primary" :disabled="busy" @click="openAdd"
      ><Plus slot="prefix" class="ico" />新增服务</gt-button
    >
  </div>
  <section class="workspace service-workspace" :class="{ 'has-drawer': w.drawer }">
    <gt-button
      variant="ghost"
      v-if="w.drawer && w.narrow"
      class="action scrim"
      aria-label="关闭侧栏"
      @click="w.drawer = false"
    />
    <aside class="rail service-rail" :inert="w.narrow && !w.drawer" aria-label="服务商">
      <h2>服务商</h2>
      <gt-input
        size="sm"
        aria-label="搜索服务商"
        placeholder="搜索服务商"
        :value="filter"
        @gt-input="filter = $event.detail.value"
        ><Search class="ico" slot="prefix"
      /></gt-input>
      <div class="service-nav">
        <gt-button
          variant="ghost"
          v-for="p in available"
          :key="p.id"
          class="action rail-item"
          :disabled="busy"
          :class="{ selected: p.id === selectedId }"
          @click="select(p.id)"
        >
          <component :is="glyph(p)" class="ico" /><span>{{ p.name }}</span
          ><i
            class="dot"
            :class="{
              live: p.enabled && (!!p.key || (p.key === undefined && p.credential !== 'none')),
            }"
          />
        </gt-button>
        <small v-if="!available.length">没有匹配的服务商</small>
      </div>
      <div class="rail-foot">
        <HardDrive class="ico" /><span>本机配置</span>
        <div class="grow" />
        <gt-button variant="ghost" class="action link" @click="popup = 'licenses'"
          >开源声明</gt-button
        >
      </div>
    </aside>
    <main class="stage service-stage ui-glass-surface" :inert="w.narrow && w.drawer">
      <template v-if="current">
        <div class="stage-head">
          <gt-icon-button
            class="only-narrow"
            size="sm"
            aria-label="查看服务商"
            @click="w.drawer = true"
            ><PanelLeft class="ico"
          /></gt-icon-button>
          <em class="avatar service-icon"><component :is="glyph(current)" class="ico" /></em>
          <h2>{{ current.name }}</h2>
          <span class="status"
            ><i class="dot" :class="{ live: current.enabled && hasKey }" />{{
              current.enabled ? (hasKey ? '已配置' : '待配置') : '未启用'
            }}</span
          >
          <div class="grow" />
          <gt-icon-button
            v-if="!['google', 'openai'].includes(current.id)"
            aria-label="移除服务商"
            size="sm"
            :disabled="busy"
            @click="deleteService"
            ><Trash2 class="ico"
          /></gt-icon-button>
          <span class="small">启用服务</span
          ><gt-switch
            id="enabled"
            :disabled="busy"
            aria-label="启用服务"
            :checked="current.enabled"
            @gt-change="current.enabled = $event.detail.checked"
          />
        </div>
        <div class="service-scroll" :key="current.id">
          <div class="serv-inner">
            <h3><Link2 class="ico" />连接设置</h3>
            <div class="form-grid" :inert="busy">
              <div>
                <div class="f-label">API 协议</div>
                <gt-select
                  aria-label="API 协议"
                  :options="protocols"
                  :value="current.protocol"
                  @gt-change="changeProtocol($event.detail.value)"
                />
              </div>
              <div>
                <div class="f-label">服务地址 <span>Base URL</span></div>
                <gt-input
                  aria-label="服务地址"
                  :value="current.baseUrl"
                  @gt-input="changeAddress($event.detail.value)"
                  placeholder="https://api.example.com/v1"
                />
              </div>
            </div>
            <div class="f-label">
              API Key <small v-if="mismatch">地址或协议已更改，请重新填写密钥。</small>
            </div>
            <div class="key-line">
              <div class="key-field">
                <gt-input
                  aria-label="API Key"
                  :type="show ? 'text' : 'password'"
                  :value="current.key || ''"
                  :disabled="busy"
                  :placeholder="hasKey ? '已保存 · 输入新密钥可替换' : '填写服务商 API Key'"
                  :spell-check="false"
                  @gt-input="keyChanged($event.detail.value)"
                />
                <gt-icon-button
                  v-if="current.key"
                  size="sm"
                  :aria-label="show ? '隐藏新密钥' : '显示新密钥'"
                  @click="show = !show"
                  ><EyeOff v-if="show" class="ico" /><Eye v-else class="ico"
                /></gt-icon-button>
              </div>
              <gt-button
                v-if="hasKey"
                id="key-action"
                :disabled="busy"
                @click="
                  current.key = null;
                  show = false;
                "
                >移除</gt-button
              >
              <gt-button id="test" :disabled="busy" @click="probe(false)"
                ><Radio class="ico" slot="prefix" />测试连接</gt-button
              >
            </div>
            <small v-if="status" class="probe" role="status">{{ status }}</small>
            <div class="models-head">
              <h3><Layers class="ico" />可用模型</h3>
              <span class="small">{{ current.models.length }}</span>
              <div class="grow" />
              <gt-button variant="ghost" size="sm" :disabled="busy" @click="probe(true)"
                ><RefreshCw slot="prefix" class="ico" />刷新模型</gt-button
              >
              <gt-button size="sm" id="manual" :disabled="busy" @click="editModel()"
                ><Plus slot="prefix" class="ico" />手动添加</gt-button
              >
            </div>
            <gt-input
              v-if="current.models.length > 7"
              class="model-search"
              size="sm"
              aria-label="筛选模型"
              placeholder="按名称或模型 ID 筛选"
              :value="modelQuery"
              @gt-input="modelQuery = $event.detail.value"
            />
            <div class="table" :inert="busy">
              <div class="model-row table-top">
                <span>模型名称 / ID</span><span>模型能力</span><span>启用</span>
              </div>
              <div class="model-row" v-for="m in rows" :key="m.id">
                <gt-button
                  variant="ghost"
                  class="action model-title"
                  title="编辑模型与用途"
                  @click="editModel(m)"
                >
                  <b>{{ m.name }} <Pencil class="ico" /></b
                  ><small v-if="m.id !== m.name">{{ m.id }}</small>
                </gt-button>
                <div class="flags">
                  <span v-for="tag in m.capabilities" :key="tag"
                    ><component :is="capabilityIcon[tag]" class="ico" />{{
                      capabilityLabels[tag]
                    }}</span
                  >
                </div>
                <gt-switch
                  size="sm"
                  :aria-label="'启用 ' + m.name"
                  :checked="m.enabled"
                  @gt-change="m.enabled = $event.detail.checked"
                />
              </div>
              <div v-if="!rows.length" class="empty-table">
                <p>{{ modelQuery ? '没有匹配的模型' : '还没有可用模型' }}</p>
                <gt-button variant="ghost" class="action link" @click="editModel()"
                  >手动添加模型</gt-button
                >
              </div>
            </div>
          </div>
        </div>
      </template>
      <div v-else class="grow empty-chat">
        <h2>添加第一个服务</h2>
        <p>配置模型后即可开始对话与生图。</p>
        <gt-button @click="openAdd">新增服务</gt-button>
      </div>
      <div class="job-error" v-if="error" role="alert">{{ error }}</div>
      <footer class="service-footer">
        <LockKeyhole class="ico" /><span class="small">{{
          current?.credential === 'session' ? '密钥仅在本次会话有效' : '密钥仅用于本机请求'
        }}</span>
        <div class="grow" />
        <gt-button id="reset-service" size="sm" :disabled="busy" @click="leave(true)"
          >取消</gt-button
        >
        <gt-button id="save-service" size="sm" variant="primary" :disabled="busy" @click="save"
          >保存更改</gt-button
        >
      </footer>
    </main>
  </section>
  <gt-dialog
    v-if="popup && w.active"
    :key="popup"
    :open="true"
    :aria-label="names[popup]"
    @gt-open-change="close"
  >
    <div slot="header" class="ai-workbench-overlay">
      <div class="dialog-head">
        <h2>{{ names[popup] }}</h2>
        <div class="grow" />
        <gt-icon-button size="sm" aria-label="关闭" @click="close"
          ><X class="ico"
        /></gt-icon-button>
      </div>
    </div>
    <div class="ai-workbench-overlay">
      <div class="dialog-body">
        <template v-if="popup === 'add'">
          <div class="f-label">服务名称</div>
          <gt-input
            aria-label="服务名称"
            :value="serviceName"
            placeholder="例如 我的图片服务"
            @gt-input="serviceName = $event.detail.value"
          />
          <div class="f-label">API 协议</div>
          <gt-select
            aria-label="新增服务协议"
            :options="protocols"
            :value="protocol"
            @gt-change="protocol = $event.detail.value"
          />
          <div class="f-label">服务地址</div>
          <gt-input
            aria-label="新增服务地址"
            placeholder="https://api.example.com/v1"
            :value="address"
            @gt-input="address = $event.detail.value"
          />
          <p class="small">
            请填写受信任的 HTTPS 服务根地址。自定义路径应包含版本段，地址中不要填写密钥。
          </p>
        </template>
        <template v-else-if="popup === 'model'">
          <div class="f-label">模型 ID</div>
          <gt-input
            aria-label="模型 ID"
            :value="modelId"
            @gt-input="modelId = $event.detail.value"
            placeholder="服务商提供的完整模型 ID"
          />
          <p v-if="duplicate" class="warning">列表中已有该模型。</p>
          <div class="f-label">显示名称</div>
          <gt-input
            aria-label="显示名称"
            :value="modelName"
            @gt-input="modelName = $event.detail.value"
            placeholder="默认与模型 ID 相同"
          />
          <div class="row">
            <b>模型用途</b
            ><gt-tabs
              size="sm"
              variant="segmented"
              aria-label="模型用途"
              :items="purposes"
              :value="modelPurpose"
              @gt-change="modelPurpose = $event.detail.value"
            />
          </div>
          <div class="row">
            <b>{{ modelPurpose === 'chat' ? '支持读图' : '支持参考图编辑' }}</b><gt-switch
              aria-label="支持图片输入"
              :checked="multimodal"
              @gt-change="multimodal = $event.detail.checked"
            />
          </div>
        </template>
        <pre v-else class="licenses">{{ licenses }}</pre>
      </div>
    </div>
    <div slot="footer" class="ai-workbench-overlay">
      <div class="dialog-foot">
        <gt-button
          v-if="popup === 'model' && originalId"
          variant="danger"
          size="sm"
          @click="removeModel"
          >移除模型</gt-button
        >
        <div class="grow" />
        <gt-button size="sm" @click="close">{{ popup === 'licenses' ? '关闭' : '取消' }}</gt-button>
        <gt-button
          v-if="popup === 'model'"
          size="sm"
          variant="primary"
          :disabled="!validModel"
          @click="saveModel"
          >{{ originalId ? '确定' : '添加模型' }}</gt-button
        >
        <gt-button
          v-if="popup === 'add'"
          size="sm"
          variant="primary"
          :disabled="!serviceName.trim() || !address.trim()"
          @click="add"
          >添加服务</gt-button
        >
      </div>
    </div>
  </gt-dialog>
</template>
