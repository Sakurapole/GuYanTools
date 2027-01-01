<script lang="ts" setup>
// Parameter choices adapted from Banacanvas (MIT), ParameterPanel.vue. See THIRD_PARTY.md.
import { computed, ref, watch } from 'vue';
import {
  Aperture,
  ChevronsLeftRight,
  Cloud,
  Columns2,
  Download,
  History,
  Image as Picture,
  ImagePlus,
  LoaderCircle,
  MessageSquare,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  SquareStop,
  Trash2,
  Undo2,
  WandSparkles,
  X,
  Check,
} from '@lucide/vue';
import { AI_MAX_REFERENCES, AI_PROMPT_LIMIT, type AiCreation } from '@/contracts/ai_workbench';
import { imageControls, estimateImageOutput } from '@/shared/ai-workbench/models';
import { useWorkbench } from './workbench';
import AssetImage from './AssetImage.vue';
const w = useWorkbench();
const picker = ref<
    HTMLElement & { files: () => Promise<FileList | null>; clear: () => Promise<void> }
  >(),
  strip = ref<HTMLElement>();
const fraction = ref(50),
  compare = ref(false),
  before = ref(''),
  records = ref(false);
const imageModel = computed(() => w.imageModel);
const controls = computed(() =>
  imageControls(imageModel.value?.provider.protocol ?? 'gemini', imageModel.value?.model.id || '')
);
const gradeNames: Record<string, string> = { low: '低', medium: '中', high: '高' };
const display = (q: string) => gradeNames[q] ?? q.replace('x', '×');
const canEdit = computed(
  () => !w.studio.references.length || imageModel.value?.model.capabilities.includes('edit')
);
const valid = computed(
  () =>
    !!imageModel.value &&
    canEdit.value &&
    w.studio.prompt.trim() &&
    controls.value.formats.includes(w.studio.format) &&
    controls.value.qualities.includes(w.studio.quality)
);
const price = computed(() => {
  const option = imageModel.value;
  if (!option) return '';
  return estimateImageOutput(option.provider, option.model, w.studio);
});
const current = computed(() => w.selected);
const at = computed(() => w.results.findIndex((c) => c.id === current.value?.id));
const alt = computed(
  () =>
    w.results.find((c) => c.id === before.value && c.id !== current.value?.id) ??
    w.results.find((c) => c.id !== current.value?.id)
);
const original = computed(() => w.assets.get(current.value?.assetId || ''));
const ratio = computed(() =>
  original.value ? original.value.width / original.value.height : 16 / 9
);
const working = computed(() => w.generating || !!w.pending);
const last = w.creations.find((c) => c.status === 'done');
const name = (a: AiCreation) => a.prompt.trim().replace(/\s+/g, ' ').slice(0, 25) || '未命名作品';
const stamp = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const shown = ref(24);
const timeline = computed(() => {
  const first = w.results.slice(0, shown.value);
  if (current.value && !first.includes(current.value)) return [...first, current.value];
  return first;
});
function choose(a: AiCreation) {
  if (!a.assetId) return;
  if (compare.value && current.value) before.value = current.value.id;
  w.preferences.activeCreationId = a.id;
  fraction.value = 50;
}
function changeModel(id: string) {
  w.chooseImage(id);
  w.inform('已按模型更新画幅和输出选项。');
}
function reset() {
  const im = imageModel.value;
  w.preferences.studio = {
    model: im?.ref,
    format: controls.value.formats[0],
    quality: controls.value.qualities[1],
    prompt: '',
    references: [],
  };
}
async function selectFiles() {
  const input = picker.value;
  if (!input) return;
  const files = Array.from((await input.files()) ?? []);
  await input.clear();
  await w.upload('studio', files);
}
function drop(e: DragEvent) {
  if (working.value) return;
  if (e.dataTransfer?.files.length) void w.upload('studio', Array.from(e.dataTransfer.files));
}
function move(i: number, next: number) {
  if (
    !Number.isInteger(i) ||
    i < 0 ||
    i >= w.studio.references.length ||
    next < 0 ||
    next >= w.studio.references.length
  )
    return;
  const values = w.studio.references;
  const first = values.splice(i, 1)[0];
  values.splice(next, 0, first);
}
function reference(id: string) {
  if (w.attach('studio', id) && w.narrow) w.drawer = true;
}
function useEntry(c: AiCreation) {
  if (c.status === 'done') choose(c);
  w.reuse(c);
  records.value = false;
}
watch(
  () => w.pending,
  (job) => {
    if (job) compare.value = false;
  }
);
watch(
  () => w.results[0]?.id,
  (id) => {
    if (id && id !== last?.id) strip.value?.scrollTo({ left: 0 });
  },
  { flush: 'post' }
);
watch(
  () => w.active,
  (active) => {
    if (!active) records.value = false;
  }
);
</script>
<template>
  <section
    class="workspace image-workspace"
    :class="{ 'has-drawer': w.drawer }"
    @dragover.prevent
    @drop.prevent="drop"
  >
    <gt-button
      variant="ghost"
      v-if="w.drawer && w.narrow"
      class="action scrim"
      aria-label="收起参数"
      @click="w.drawer = false"
    />
    <aside class="rail studio-rail" aria-label="创作参数" :inert="w.narrow && !w.drawer">
      <div class="section-head">
        <h2>创作参数</h2>
        <div class="grow" />
        <gt-button
          variant="ghost"
          class="action link"
          title="清空草稿并还原参数"
          @click="reset"
          :disabled="working"
        >
          <Undo2 class="ico" />还原
        </gt-button>
        <gt-button
          variant="ghost"
          class="action iconlink only-narrow"
          aria-label="关闭参数"
          @click="w.drawer = false"
        >
          <X class="ico" />
        </gt-button>
      </div>
      <div class="fields" :inert="working" @paste="w.paste('studio', $event)">
        <div class="f-label">图像模型</div>
        <gt-select
          v-if="w.imageOptions.length"
          id="pic"
          aria-label="图像模型"
          placeholder="请选择可用模型"
          :options="w.imageOptions"
          :value="imageModel?.value ?? ''"
          @gt-change="changeModel($event.detail.value)"
        >
          <Sparkles v-if="controls.gemini" slot="prefix" class="ico" /><Aperture
            v-else
            slot="prefix"
            class="ico"
          />
        </gt-select>
        <gt-button v-else block @click="w.go('service')">配置图像服务</gt-button>
        <div class="f-label">
          提示词<small>{{ w.studio.prompt.length }} 字</small>
        </div>
        <gt-textarea
          id="prompt"
          resize="none"
          :maxlength="AI_PROMPT_LIMIT"
          :rows="5"
          :value="w.studio.prompt"
          @gt-input="w.studio.prompt = $event.detail.value"
          aria-label="生图提示词"
          placeholder="描述画面主体、构图和光线…"
        />
        <div class="f-label">
          参考图<small>{{ w.studio.references.length }} / {{ AI_MAX_REFERENCES }}</small>
        </div>
        <div class="thumbs">
          <gt-button
            variant="ghost"
            class="action refshot"
            v-for="(id, i) in w.studio.references"
            :key="id"
            draggable="true"
            :aria-label="'移除参考图 ' + (i + 1)"
            title="点击移除，拖动或使用左右键排序"
            @dragstart="$event.dataTransfer?.setData('application/x-gt-ref', String(i))"
            @dragover.prevent
            @drop.prevent="
              move(Number($event.dataTransfer?.getData('application/x-gt-ref') || -1), i)
            "
            @keydown.left.prevent="move(i, i - 1)"
            @keydown.right.prevent="move(i, i + 1)"
            @click="w.studio.references.splice(i, 1)"
          >
            <AssetImage :id="id" thumbnail /><X class="ico" />
          </gt-button>
          <gt-file-input
            hidden
            multiple
            accept="image/png,image/jpeg,image/webp"
            ref="picker"
            @gt-change="selectFiles"
          />
          <gt-button
            variant="ghost"
            v-if="w.studio.references.length < AI_MAX_REFERENCES"
            class="action add-tile"
            :disabled="w.importing"
            id="moreRef"
            aria-label="添加参考图"
            title="选择图片，也可拖入或粘贴"
            @click="picker?.click()"
          >
            <Plus class="ico" />
          </gt-button>
        </div>
        <template v-if="imageModel">
          <div class="f-label">{{ controls.gemini ? '画面比例' : '输出尺寸' }}</div>
          <div class="choices" id="formats">
            <gt-button
              class="action"
              variant="ghost"
              v-for="(f, i) in controls.formats"
              :key="f"
              :aria-pressed="w.studio.format === f"
              @click="w.studio.format = f"
            >
              <i v-if="controls.gemini" :class="'ratio-' + i" />{{ display(f) }}
            </gt-button>
          </div>
          <div class="f-label">{{ controls.gemini ? '分辨率' : '质量' }}</div>
          <div class="choices" id="grades">
            <gt-button
              class="action"
              variant="ghost"
              v-for="grade in controls.qualities"
              :key="grade"
              :aria-pressed="w.studio.quality === grade"
              @click="w.studio.quality = grade"
            >
              {{ display(grade) }}
            </gt-button>
          </div>
          <div class="context-hint">
            <Cloud class="ico" />{{ imageModel.provider.name }} ·
            {{ w.studio.references.length ? '参考图编辑' : '文生图' }}
          </div>
          <p v-if="!canEdit" class="warning">该模型仅支持文生图，请更换模型或移除参考图。</p>
        </template>
        <p class="small empty-slot" v-else>启用图像模型后可选择画幅和输出规格。</p>
      </div>
      <div class="generate">
        <div class="bet">
          <span>预计图片输出费</span><strong>{{ price ? '约 $' + price : '按服务计费' }}</strong>
        </div>
        <gt-button
          v-if="!working"
          id="generate"
          variant="primary"
          block
          :disabled="!valid || w.importing"
          @click="w.generate"
          ><WandSparkles slot="prefix" class="ico" />生成 1 张</gt-button
        >
        <gt-button v-else block @click="w.pending && w.stop(w.pending.id)"
          ><SquareStop slot="prefix" class="ico" />停止</gt-button
        >
        <small>输入与渠道费用另计，实际以服务商为准</small>
      </div>
    </aside>
    <main class="stage studio-stage ui-glass-surface" :inert="w.narrow && w.drawer">
      <div class="stage-head">
        <gt-icon-button class="only-narrow" size="sm" aria-label="打开参数" @click="w.drawer = true"
          ><SlidersHorizontal class="ico"
        /></gt-icon-button>
        <h2 :title="current?.prompt">{{ current ? name(current) : '图片预览' }}</h2>
        <small v-if="current">{{ at + 1 }} / {{ w.results.length }}</small>
        <div class="grow" />
        <gt-button
          size="sm"
          id="compare"
          :disabled="working || !alt"
          :active="compare"
          :variant="compare ? 'secondary' : 'ghost'"
          @click="compare = !compare"
          ><Columns2 class="ico" slot="prefix" />对比</gt-button
        >
        <gt-button
          size="sm"
          id="download"
          :disabled="!current || working"
          variant="ghost"
          @click="current?.assetId && w.download(current.assetId)"
          ><Download class="ico" slot="prefix" />保存原图</gt-button
        >
        <gt-button
          size="sm"
          id="return"
          :disabled="!current || working"
          @click="current && w.backWithImage(current)"
          ><MessageSquare class="ico" slot="prefix" />带回对话</gt-button
        >
      </div>
      <div v-if="w.lastError && !working" class="job-error" role="alert">
        <span>{{ w.lastError.error }}</span><gt-button
          variant="ghost"
          class="action link"
          @click="w.reuse(w.lastError)"
        >
          <RefreshCw class="ico" />载入重试
        </gt-button>
      </div>
      <div class="art-stage">
        <div
          class="art"
          id="art"
          v-if="current?.assetId"
          :style="{ aspectRatio: String(ratio), width: 'min(100cqw,' + 100 * ratio + 'cqh)' }"
        >
          <AssetImage
            :id="current.assetId"
            :key="current.assetId"
            :label="name(current)"
            class="result"
          />
          <template v-if="compare && alt?.assetId">
            <AssetImage
              :id="alt.assetId"
              class="compared"
              :style="{ clipPath: 'inset(0 ' + (100 - fraction) + '% 0 0)' }"
            />
            <div class="split-line" :style="{ left: fraction + '%' }">
              <ChevronsLeftRight class="ico" />
            </div>
            <gt-range
              id="slider"
              aria-label="拖动对比图片"
              :min="3"
              :max="97"
              :value="fraction"
              @gt-change="fraction = $event.detail.value"
            />
            <span class="compare-tag">{{ alt.modelName }}</span><span class="compare-tag right">{{
              current.modelName
            }}</span>
          </template>
        </div>
        <div v-else class="empty-chat">
          <em class="avatar"><Picture class="ico" /></em>
          <h2>创作第一张图片</h2>
          <p>输入提示词生成新图，或添加参考图继续编辑。</p>
          <gt-button v-if="!w.imageOptions.length" size="sm" @click="w.go('service')"
            >配置图像模型</gt-button
          >
          <gt-button v-else-if="w.narrow" size="sm" @click="w.drawer = true"
            >填写创作参数</gt-button
          >
          <gt-button v-else size="sm" @click="picker?.click()">选择参考图</gt-button>
        </div>
        <div v-if="w.pending" class="pending">
          <LoaderCircle class="ico" /><b>{{ w.pending.modelName }} 正在生成…</b
          ><gt-button id="cancel" size="sm" @click="w.stop(w.pending.id)">停止</gt-button>
        </div>
      </div>
      <div class="art-caption" v-if="current?.assetId">
        <small
          >{{ current.modelName }} · {{ original?.width }} × {{ original?.height }} ·
          {{ display(current.quality) }}</small
        >
        <span class="vline" /><gt-button
          variant="ghost"
          class="action link"
          id="useCurrent"
          :disabled="working"
          @click="reference(current.assetId)"
        >
          <ImagePlus class="ico" />用作参考
        </gt-button>
      </div>
      <footer class="film">
        <div class="film-head">
          <gt-button variant="ghost" class="action link" id="records" @click="records = true">
            <History class="ico" />创作记录</gt-button
          ><span class="small">{{ w.results.length }} 张</span>
          <div class="grow" />
          <gt-button
            variant="ghost"
            class="action link"
            id="reuse"
            :disabled="working || !current"
            @click="current && w.reuse(current)"
          >
            <Undo2 class="ico" />载入参数
          </gt-button>
        </div>
        <div v-if="w.results.length" class="strip" ref="strip">
          <gt-button
            class="action"
            variant="ghost"
            v-for="a in timeline"
            :key="a.id"
            :title="a.prompt"
            :aria-pressed="current?.id === a.id"
            :disabled="working"
            @click="choose(a)"
          >
            <AssetImage :id="a.assetId!" thumbnail :label="name(a)" /><Check
              v-if="current?.id === a.id"
              class="ico"
            />
          </gt-button>
          <gt-button
            class="action"
            variant="ghost"
            v-if="shown < w.results.length"
            @click="shown += 24"
            >更多</gt-button
          >
        </div>
      </footer>
    </main>
    <gt-dialog
      v-if="records && w.active"
      :open="true"
      aria-label="创作记录"
      @gt-open-change="records = false"
    >
      <div slot="header" class="ai-workbench-overlay">
        <div class="dialog-head"><h2>创作记录</h2></div>
      </div>
      <div class="ai-workbench-overlay">
        <div class="dialog-body">
          <p v-if="!w.creations.length">生成任务和结果将保存在这里。</p>
          <div class="history-row" v-for="item in w.creations.slice(0, shown)" :key="item.id">
            <AssetImage v-if="item.assetId" :id="item.assetId" thumbnail />
            <div>
              <b>{{ name(item) }}</b><small
                >{{ stamp.format(item.createdAt) }} · {{ item.providerName }} /
                {{ item.modelName }} · {{ display(item.format) }} ·
                {{ display(item.quality) }}</small
              >
              <p v-if="item.error" class="warning">{{ item.error }}</p>
              <small v-else-if="item.status === 'running'">生成中</small>
            </div>
            <gt-button size="sm" :disabled="working" @click="useEntry(item)">载入</gt-button>
            <gt-icon-button
              size="sm"
              aria-label="删除创作记录"
              :disabled="working"
              @click="
                records = false;
                w.removeCreation(item);
              "
              ><Trash2 class="ico"
            /></gt-icon-button>
          </div>
          <gt-button v-if="w.creations.length > shown" block size="sm" @click="shown += 24"
            >更多记录</gt-button
          >
        </div>
      </div>
      <div slot="footer" class="ai-workbench-overlay">
        <div class="dialog-foot">
          <div class="grow" />
          <gt-button size="sm" @click="records = false">关闭</gt-button>
        </div>
      </div>
    </gt-dialog>
  </section>
</template>
