<script lang="ts" setup>
import { computed, ref } from 'vue';
import { ImagePlus, Palette, RotateCcw } from '@lucide/vue';
import {
  normalizeLiquidGlassBackground,
  type LiquidGlassBackground,
  type LiquidGlassImageFit,
} from '@/contracts/app_config';
import UiButton from '../../components/ui/UiButton.vue';
import UiColorPicker from '../../components/ui/UiColorPicker.vue';
import UiFileInput from '../../components/ui/UiFileInput.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSliderField from '../../components/ui/UiSliderField.vue';
import { useAppConfigStore } from '../../stores/app_config_store';
import { saveHomeLayoutMediaFile } from '../../utils/inlineMedia';

const store = useAppConfigStore();
const background = computed(() => store.config.appearance.liquidGlassBackground);
const fileInput = ref<InstanceType<typeof UiFileInput>>();
const showColors = ref(false);
const draft = ref('#8bc8e8');
const validColor = computed(() => /^#[0-9a-f]{6}$/i.test(draft.value));
const saving = ref(false);
const error = ref('');
const missing = ref(false);
const fits: { label: string; value: LiquidGlassImageFit }[] = [
  { label: '填满窗口', value: 'cover' },
  { label: '完整显示', value: 'contain' },
  { label: '拉伸铺满', value: 'stretch' },
];
const swatches = ['#91cce8', '#90c8be', '#e2b8a5', '#b2abd6', '#365772', '#243142'];
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const label = computed(() => {
  if (background.value?.type === 'image') return '自定义图片';
  if (background.value?.type === 'color') return background.value.color;
  return '内置图案';
});

async function save(value: LiquidGlassBackground | null) {
  if (saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    await store.updateConfig({ appearance: { liquidGlassBackground: value } });
    showColors.value = false;
  } catch {
    error.value = '背景保存失败，请重试。';
  } finally {
    saving.value = false;
  }
}

async function importImage(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file || saving.value) return;
  fileInput.value?.clear();
  if (!imageTypes.includes(file.type) || !file.size || file.size > 64 * 1024 * 1024) {
    error.value = '请选择 64 MB 以内的 JPG、PNG 或 WebP 图片。';
    return;
  }
  saving.value = true;
  error.value = '';
  let preview = '';
  try {
    preview = URL.createObjectURL(file);
    const image = new Image();
    image.src = preview;
    await image.decode();
    const asset = await saveHomeLayoutMediaFile(file);
    const current = background.value;
    const next = normalizeLiquidGlassBackground({
      type: 'image',
      url: asset?.url,
      fit: current?.type === 'image' ? current.fit : 'cover',
      opacity: current?.type === 'image' ? current.opacity : 0.7,
    });
    if (!next) throw new Error('Missing image asset');
    await store.updateConfig({ appearance: { liquidGlassBackground: next } });
    missing.value = false;
    showColors.value = false;
  } catch {
    error.value = '图片无法读取或保存，请换一张图片重试。';
  } finally {
    if (preview) URL.revokeObjectURL(preview);
    saving.value = false;
  }
}

function toggleColors() {
  if (!showColors.value) {
    draft.value =
      background.value?.type === 'color'
        ? background.value.color
        : store.config.appearance.theme === 'dark'
          ? '#365772'
          : '#91cce8';
    error.value = '';
  }
  showColors.value = !showColors.value;
}

function applyColor() {
  if (!validColor.value) return;
  void save({
    type: 'color',
    color: draft.value,
    opacity: background.value?.type === 'color' ? background.value.opacity : 0.7,
  });
}

function changeFit(value: string | number) {
  const fit = fits.find((entry) => entry.value === value)?.value;
  if (background.value?.type === 'image' && fit) void save({ ...background.value, fit });
}

function changeStrength(percent: number) {
  if (background.value && Number.isFinite(percent))
    void save({ ...background.value, opacity: percent / 100 });
}
</script>

<template>
  <div class="glass-background" data-testid="liquid-background">
    <div class="background-actions">
      <span class="thumbnail" :title="label" role="img" :aria-label="label">
        <img
          v-if="background?.type === 'image'"
          :key="background.url"
          :src="background.url"
          alt=""
          :class="{ unavailable: missing }"
          @error="missing = true"
          @load="missing = false"
        />
      </span>
      <UiFileInput
        ref="fileInput"
        hidden
        :accept="imageTypes.join(',')"
        :disabled="saving"
        @change="importImage"
      />
      <UiButton
        size="sm"
        :disabled="saving"
        data-testid="choose-glass-image"
        @click="fileInput?.click()"
      >
        <template #prefix><ImagePlus :size="15" /></template>
        {{ background?.type === 'image' ? '更换图片' : '选择图片' }}
      </UiButton>
      <UiButton
        size="sm"
        :disabled="saving"
        :active="showColors"
        :aria-expanded="showColors"
        data-testid="glass-color"
        @click="toggleColors"
      >
        <template #prefix><Palette :size="15" /></template>纯色
      </UiButton>
      <UiButton
        size="sm"
        variant="ghost"
        :disabled="saving || (!background && !showColors)"
        aria-label="恢复默认液态玻璃背景"
        @click="save(null)"
      >
        <template #prefix><RotateCcw :size="14" /></template>恢复默认
      </UiButton>
    </div>
    <div v-if="showColors" class="color-editor">
      <UiColorPicker v-model="draft" aria-label="液态玻璃背景颜色" :swatches="swatches" />
      <UiButton size="sm" variant="primary" :disabled="saving || !validColor" @click="applyColor"
        >应用</UiButton
      >
    </div>
    <template v-else-if="background">
      <div v-if="background.type === 'image'" class="option">
        <span>图片适配</span>
        <UiSelect
          size="sm"
          aria-label="玻璃背景图片适配"
          :model-value="background.fit"
          :options="fits"
          :disabled="saving"
          @update:model-value="changeFit"
        />
      </div>
      <div class="option">
        <span>背景强度</span>
        <UiSliderField
          :model-value="Math.round(background.opacity * 100)"
          :min="0"
          :max="100"
          :step="1"
          unit="%"
          aria-label="液态玻璃背景强度"
          :disabled="saving"
          @change="changeStrength"
        />
      </div>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="missing && background?.type === 'image'" role="status">
      找不到已保存的图片，已显示内置图案。
    </p>
  </div>
</template>

<style scoped lang="scss">
.glass-background {
  display: grid;
  gap: 10px;
  min-width: 0;
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-secondary);
}
.background-actions,
.color-editor,
.option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.background-actions,
.color-editor {
  flex-wrap: wrap;
}
.background-actions {
  --ui-control-padding-x-sm: 9px;
}
.thumbnail {
  display: block;
  width: 48px;
  height: 32px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: 7px;
  background: var(--ui-liquid-scene);
  box-shadow: var(--ui-liquid-control);
  overflow: hidden;
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .unavailable {
    visibility: hidden;
  }
}
.color-editor gt-color-picker {
  flex: 1 1 210px;
  min-width: 0;
}
.option > span {
  flex: none;
  min-width: 60px;
}
.option gt-select,
.option gt-slider-field {
  flex: 1;
  min-width: 0;
}
p {
  margin: 0;
  line-height: 1.5;
  color: var(--ui-state-error);
}
</style>
