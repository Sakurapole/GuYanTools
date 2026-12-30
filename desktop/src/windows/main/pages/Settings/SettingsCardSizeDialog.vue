<script lang="ts" setup>
import { computed, ref } from 'vue';
import { SETTINGS_CARD_SIZE_LIMITS as limits } from '@/contracts/app_config';
import UiButton from '../../components/ui/UiButton.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiField from '../../components/ui/UiField.vue';
import UiInput from '../../components/ui/UiInput.vue';
import type { SettingsCardRect } from './settingsCardLayout';

type Size = Pick<SettingsCardRect, 'width' | 'height'>;
const props = defineProps<{ title: string; current: Size; defaults: Size }>();
const emit = defineEmits<{ close: []; apply: [size: Size | undefined] }>();
const width = ref(String(props.current.width));
const height = ref(String(props.current.height));
const presets = [
  { label: '紧凑', width: 240, height: 120 },
  { label: '标准', width: 320, height: 192 },
  { label: '宽幅', width: 480, height: 216 },
  { label: '纵向', width: 280, height: 460 },
];
const size = computed(() => ({ width: Number(width.value), height: Number(height.value) }));
const valid = computed(() => {
  const { width, height } = size.value;
  return (
    Number.isInteger(width) &&
    width >= limits.minWidth &&
    width <= limits.maxWidth &&
    Number.isInteger(height) &&
    height >= limits.minHeight &&
    height <= limits.maxHeight
  );
});
function choose(preset: Size) {
  width.value = String(preset.width);
  height.value = String(preset.height);
}
function apply() {
  if (valid.value) emit('apply', size.value);
}
</script>

<template>
  <UiDialog
    :model-value="true"
    :width="480"
    max-width="calc(100vw - 24px)"
    :aria-label="`调整${title}卡片大小`"
    @close="emit('close')"
  >
    <template #header>
      <div class="size-heading">
        调整卡片大小 <span>{{ title }}</span>
      </div>
    </template>
    <div class="size-editor">
      <div class="size-presets">
        <UiButton
          v-for="preset in presets"
          :key="preset.label"
          size="sm"
          :active="size.width === preset.width && size.height === preset.height"
          :aria-label="preset.label"
          :title="`${preset.width} × ${preset.height} px`"
          @click="choose(preset)"
        >
          <span class="size-choice">
            <span class="size-shape" aria-hidden="true">
              <span :style="{ aspectRatio: `${preset.width} / ${preset.height}` }" />
            </span>
            {{ preset.label }}
            <small>{{ preset.width }} × {{ preset.height }}</small>
          </span>
        </UiButton>
      </div>
      <div class="size-fields" @keydown.enter.prevent="!$event.isComposing && apply()">
        <UiField label="宽度 (px)">
          <UiInput
            v-model="width"
            aria-label="卡片宽度"
            type="number"
            :min="limits.minWidth"
            :max="limits.maxWidth"
          />
        </UiField>
        <UiField label="高度 (px)">
          <UiInput
            v-model="height"
            aria-label="卡片高度"
            type="number"
            :min="limits.minHeight"
            :max="limits.maxHeight"
          />
        </UiField>
      </div>
      <span :class="{ 'size-error': !valid }" aria-live="polite">
        <template v-if="valid"
          >默认尺寸为 {{ defaults.width }} × {{ defaults.height }} px，随窗口变化。</template
        >
        <template v-else
          >请填写整数，宽度 {{ limits.minWidth }}–{{ limits.maxWidth }}，高度
          {{ limits.minHeight }}–{{ limits.maxHeight }}。</template
        >
      </span>
    </div>
    <template #footer>
      <div class="size-actions">
        <UiButton variant="ghost" size="sm" @click="emit('apply', undefined)">恢复自适应</UiButton>
        <UiButton size="sm" @click="emit('close')">取消</UiButton>
        <UiButton size="sm" variant="primary" :disabled="!valid" @click="apply">应用</UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.size-heading,
.size-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.size-heading {
  padding: 14px 18px;
  font-size: var(--ui-font-size-lg);
  font-weight: 650;
  color: var(--ui-text-primary);
}
.size-heading span,
.size-editor > span {
  font-weight: 400;
  font-size: var(--ui-font-size-sm);
  color: var(--ui-text-secondary);
}
.size-editor {
  display: grid;
  gap: 14px;
  padding: 16px 18px;
  container-type: inline-size;
}
.size-fields,
.size-presets {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.size-presets {
  grid-template-columns: repeat(4, minmax(0, 1fr));

  gt-button {
    height: auto;
    min-width: 0;
    padding: 10px 2px;
    box-shadow: none;
  }

  gt-button[active] {
    border-color: var(--gt-color-primary);
    background: color-mix(in srgb, var(--primary-color) 14%, var(--ui-surface-panel));
  }
}
.size-choice {
  display: grid;
  justify-items: center;
  gap: 4px;
  font-size: var(--ui-font-size-sm);

  small {
    font-size: var(--ui-font-size-xs);
    font-weight: 400;
    color: var(--ui-text-secondary);
    font-variant-numeric: tabular-nums;
  }
}
.size-shape {
  display: grid;
  place-items: center;
  height: 22px;

  span {
    height: 20px;
    border: 1px solid var(--gt-color-primary);
    background: color-mix(in srgb, var(--primary-color) 22%, transparent);
  }
}
.size-editor .size-error {
  color: var(--ui-danger-color);
}
.size-actions {
  justify-content: flex-end;
  padding: 10px 18px;
  > :first-child {
    margin-right: auto;
  }
}
@container (width < 20rem) {
  .size-presets {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
