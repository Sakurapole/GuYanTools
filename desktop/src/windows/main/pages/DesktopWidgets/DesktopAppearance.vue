<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  normalizeDesktopColor,
  type DesktopLook,
  type DesktopKey,
} from '@/contracts/desktop_widgets';
import UiButton from '../../components/ui/UiButton.vue';
import UiColorPicker from '../../components/ui/UiColorPicker.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiRange from '../../components/ui/UiRange.vue';
import { useDesktopPanel } from './useDesktopPanel';
const { snapshot, current, selected, apply, ask, readonly } = useDesktopPanel();
const scope = ref(current.value?.card.id ?? 0);
const options = computed(() => [
  { label: '默认外观 · 全部组件', value: 0 },
  ...(snapshot.value?.cards.map((r) => ({ label: r.card.title, value: r.card.id })) ?? []),
]);
const row = computed(() => snapshot.value?.cards.find((r) => r.card.id === scope.value));
const look = computed(() => row.value?.card.look ?? snapshot.value!.look);
const font = ref('');
const colors = ['#357FB5', '#328A66', '#8E5EBC', '#697380', '#2A888D', '#BE8132'];
const colorLabels = ['蓝', '绿', '紫', '灰', '青', '橙'];
const colorDraft = ref('');
const colorValue = computed(() => normalizeDesktopColor(colorDraft.value));
watch(
  [scope, () => look.value.customColor, () => look.value.palette],
  () => {
    colorDraft.value = look.value.customColor ?? '';
  },
  { immediate: true }
);
async function applyColor() {
  const text = colorValue.value;
  if (!text || text === look.value.customColor || readonly.value) return;
  const target = scope.value;
  if (await apply({ key: 'custom-color', card: target || undefined, text })) {
    if (target === scope.value) colorDraft.value = text;
  }
}
async function preset(index: number) {
  const target = scope.value;
  if (await change('color', index)) {
    if (target === scope.value) colorDraft.value = '';
  }
}
const modes = ['followApp', 'light', 'dark'],
  materials = ['followApp', 'normal', 'acrylic', 'liquid-glass'];
const choices = (labels: string[]) => labels.map((label, value) => ({ label, value }));
const sliders: [keyof DesktopLook, DesktopKey, string, number, number, string][] = [
  ['opacity', 'opacity', '背景不透明度', 30, 100, '%'],
  ['radius', 'radius', '圆角', 0, 30, 'px'],
  ['iconSize', 'icons', '图标尺寸', 24, 54, 'px'],
  ['fontSize', 'text-size', '图标字号', 11, 18, 'px'],
  ['titleSize', 'title-size', '标题字号', 11, 22, 'px'],
  ['tabSize', 'tab-size', '标签字号', 10, 16, 'px'],
  ['titleShade', 'shade', '标题底色', 0, 50, '%'],
];
const flags: [keyof DesktopLook, DesktopKey, string][] = [
  ['border', 'border', '显示边框'],
  ['hoverOpaque', 'opaque', '悬停时加深背景'],
  ['shadow', 'shadow', '文字阴影'],
  ['titleBar', 'title', '常显标题'],
  ['titleBottom', 'title-bottom', '标题置底'],
  ['tabsBottom', 'tabs-bottom', '分类标签置底'],
];
const changes = ref<Partial<Record<DesktopKey, number>>>({});
let timer: number | undefined;
let flushing = false;
function change(key: DesktopKey, value?: number, text?: string) {
  return apply({ key, value, text, card: scope.value || undefined });
}
async function flush() {
  if (flushing || readonly.value) return;
  flushing = true;
  const target = scope.value;
  try {
    while (target === scope.value) {
      const key = Object.keys(changes.value)[0] as DesktopKey | undefined;
      if (!key) break;
      const value = changes.value[key];
      delete changes.value[key];
      if (!(await change(key, value))) break;
    }
  } finally {
    flushing = false;
  }
}
function range(key: DesktopKey, value: number) {
  changes.value[key] = value;
  window.clearTimeout(timer);
  timer = window.setTimeout(flush, 140);
}
watch(readonly, (value) => {
  if (!value && Object.keys(changes.value).length) void flush();
});
watch(scope, (id) => {
  changes.value = {};
  if (id) selected.value = id;
});
watch(options, (opts) => {
  if (!opts.some((o) => o.value === scope.value)) scope.value = 0;
});
watch(
  () => look.value.font,
  (s) => {
    font.value = s;
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  window.clearTimeout(timer);
  if (Object.keys(changes.value).length) void flush();
});
</script>
<template>
  <div class="dw-section" v-if="snapshot">
    <div class="dw-subhead">
      <div>
        <h2>外观</h2>
        <p>
          {{
            scope
              ? row?.card.look
                ? '仅修改当前组件。'
                : '此组件跟随默认外观，修改后单独保存。'
              : '应用到所有未单独设置的组件。'
          }}
        </p>
      </div>
      <div class="dw-tools">
        <UiSelect :options="options" v-model="scope" aria-label="选择外观设置范围" />
        <UiButton
          :disabled="readonly || !!(scope && !row?.card.look)"
          @click="
            ask(
              { key: 'reset-theme', card: scope || undefined },
              scope ? '跟随默认外观？' : '恢复默认外观？',
              '当前范围的自定义外观会被清除。',
              '确认恢复'
            )
          "
          >{{ scope ? '跟随默认' : '恢复默认' }}</UiButton
        >
      </div>
    </div>
    <div class="dw-appearance">
      <div>
        <div class="dw-row">
          <strong>主题</strong
          ><UiSelect
            :options="choices(['跟随主应用', '浅色', '深色'])"
            :disabled="readonly"
            :model-value="modes.indexOf(look.colorMode)"
            aria-label="组件主题"
            @update:model-value="change('color-mode', Number($event))"
          />
        </div>
        <div class="dw-row">
          <strong>背景材质</strong
          ><UiSelect
            :options="choices(['跟随主应用', '普通', '实时透色', '液态玻璃'])"
            :disabled="readonly"
            :model-value="materials.indexOf(look.material)"
            aria-label="背景材质"
            @update:model-value="change('material', Number($event))"
          />
        </div>
        <div class="dw-row">
          <strong>配色</strong>
          <div class="dw-palette">
            <button
              v-for="(color, i) in colors"
              :key="color"
              :style="{ background: color }"
              :aria-pressed="!look.customColor && look.palette === i"
              :aria-label="colorLabels[i] + '色'"
              :disabled="readonly"
              @click="preset(i)"
            >
              {{ !look.customColor && look.palette === i ? '✓' : '' }}
            </button>
          </div>
        </div>
        <div class="dw-row dw-custom-color">
          <strong>自定义背景色</strong>
          <div class="dw-tools">
            <UiColorPicker
              :model-value="colorValue ?? look.customColor ?? colors[look.palette]"
              :inert="readonly"
              :show-input="false"
              aria-label="选择背景色"
              @update:model-value="colorDraft = $event"
            />
            <UiInput
              v-model="colorDraft"
              :disabled="readonly"
              aria-label="背景颜色值"
              :aria-invalid="!!colorDraft && !colorValue"
              placeholder="#RRGGBB"
              size="sm"
              @keydown.enter.prevent="applyColor"
            />
            <UiButton
              size="sm"
              :disabled="readonly || !colorValue || colorValue === look.customColor"
              @click="applyColor"
              >应用</UiButton
            >
          </div>
          <small v-if="colorDraft && !colorValue" class="dw-warn" role="alert"
            >请输入 #RGB 或 #RRGGBB，例如 #4085CD。</small
          >
        </div>
        <div class="dw-row">
          <div>
            <strong>背景图片</strong
            ><small class="dw-path">{{ look.picture || '使用当前材质' }}</small>
          </div>
          <div class="dw-tools">
            <UiButton size="sm" :disabled="readonly" @click="change('picture')">选择图片</UiButton>
            <UiButton
              v-if="look.picture"
              size="sm"
              variant="ghost"
              :disabled="readonly"
              @click="change('clear-picture')"
              >移除</UiButton
            >
          </div>
        </div>
        <div v-if="look.picture" class="dw-row">
          <span>图片铺满</span
          ><UiSwitch
            aria-label="图片铺满"
            :model-value="look.cover"
            :disabled="readonly"
            @update:model-value="change('cover')"
          />
        </div>
        <div v-if="look.picture" class="dw-row">
          <span>图片模糊</span
          ><UiRange
            :min="0"
            :max="16"
            :model-value="changes.blur ?? look.blur"
            aria-label="图片模糊"
            :disabled="!!snapshot.readOnly"
            @change="range('blur', $event)"
          />
        </div>
        <div v-for="[prop, key, label] in flags" :key="key" class="dw-row">
          <span>{{ label }}</span><UiSwitch
            :aria-label="label"
            :disabled="readonly"
            :model-value="!!look[prop]"
            @update:model-value="change(key)"
          />
        </div>
      </div>
      <div>
        <div v-for="[prop, key, label, min, max, unit] in sliders" :key="key" class="dw-slider">
          <div>
            <strong>{{ label }}</strong><span>{{ changes[key] ?? look[prop] }} {{ unit }}</span>
          </div>
          <UiRange
            :model-value="changes[key] ?? Number(look[prop])"
            :min="min"
            :max="max"
            :aria-label="label"
            :disabled="!!snapshot.readOnly"
            @change="range(key, $event)"
          />
        </div>
        <div class="dw-row">
          <span>字体</span>
          <div class="dw-tools">
            <UiInput aria-label="字体" size="sm" v-model="font" /><UiButton
              size="sm"
              :disabled="readonly || !font.trim() || font === look.font"
              @click="change('font', undefined, font)"
              >应用</UiButton
            >
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
