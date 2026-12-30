<script lang="ts" setup>
import { computed, ref, shallowRef, watch } from 'vue';
import type {
  BackgroundConfirmPayload,
  GridItem,
  HomeWidgetType,
  ResponsiveWidgetBreakpoint,
  ResponsiveWidgetSizes,
  WidgetConfig,
  WidgetCreatePayload,
  WidgetSpan,
} from '../../types/grid';
import {
  resolveThemeBackground,
  withThemeBackground,
  type BackgroundSourceInput,
} from '@/contracts/background';
import { useAppConfigStore } from '../../stores/app_config_store';
import HomeWidgetConfigFields from '../../widgets/home/HomeWidgetConfigFields.vue';
import PluginWidgetFields from '../../widgets/home/PluginWidgetFields.vue';
import ShortcutActionFields from '../../widgets/home/ShortcutActionFields.vue';
import { useShortcutAction } from '../../widgets/home/shortcut_action';
import { usePluginWidgetSettings } from '../../widgets/home/widget_settings';
import {
  findWidgetSizePreset,
  getHomeWidgetDefinition,
  normalizeWidgetConfig,
} from '../../widgets/home/registry';
import { normalizeWidgetSpan } from '../../widgets/home/widget_size';
import {
  normalizeResponsiveWidgetSizes,
  resolveResponsiveWidgetBreakpoint,
} from '../../widgets/home/responsive_widget_size';
import {
  constrainWidgetSpan,
  describePluginWidgetSize,
  findPluginWidget,
  pluginWidgetConfig,
  pluginWidgetSizes,
  usePluginWidgets,
  type HomePluginWidget,
} from '../../widgets/home/plugin_widgets';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiColorPicker from '../ui/UiColorPicker.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiField from '../ui/UiField.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiRange from '../ui/UiRange.vue';
import UiScrollbar from '../ui/UiScrollbar.vue';
import UiTabs from '../ui/UiTabs.vue';
import IconPicker from '../ui/IconPicker.vue';
import IconRenderer from '../ui/IconRenderer.vue';
import UiPersonalizationConfig from '../ui/UiPersonalizationConfig.vue';
import GridItemComponent from './GridItem.vue';
import WidgetTypeMenu from './WidgetTypeMenu.vue';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    unitSize?: number;
    gridGap?: number;
  }>(),
  { unitSize: 72, gridGap: 8 }
);
const emit = defineEmits<{ close: []; confirm: [payload: WidgetCreatePayload] }>();

const type = ref<HomeWidgetType>('pomodoro');
const definition = computed(() => getHomeWidgetDefinition(type.value));
const label = ref('');
const icon = ref('');
const widgetConfig = shallowRef<WidgetConfig>();
const menuOpen = ref(false);
const showIconPicker = ref(false);
const showBackgroundPicker = ref(false);
const shortcut = useShortcutAction();
const plugins = usePluginWidgets();
const plugin = computed(() =>
  type.value === 'plugin' ? findPluginWidget(plugins.value, widgetConfig.value) : undefined
);
const contribution = computed(() => plugin.value?.contribution);
const settings = usePluginWidgetSettings(() => (props.visible ? plugin.value : undefined));
const showPluginSettings = computed(
  () =>
    plugin.value &&
    (settings.fields.value.length ||
      settings.busy.value ||
      settings.error.value ||
      settings.canChooseOpenMode.value)
);
const canCreate = computed(() => {
  if (!label.value.trim()) return false;
  if (type.value === 'shortcut') return shortcut.valid.value;
  if (type.value === 'plugin')
    return !!plugin.value && !settings.busy.value && !settings.invalid.value;
  return true;
});

const appConfigStore = useAppConfigStore();
const theme = computed(() => appConfigStore.config.appearance.theme);
const background = shallowRef<BackgroundSourceInput>({});
const activeBackground = computed(() => resolveThemeBackground(background.value, theme.value));
const backgroundLabel = computed(
  () =>
    ({
      color: '颜色与渐变',
      image: '图片背景',
      video: '视频背景',
    })[activeBackground.value.type]
);
const opacity = computed(() =>
  Math.round((activeBackground.value.backgroundStyle.opacity ?? 1) * 100)
);

function setBackground(next: BackgroundConfirmPayload) {
  background.value = withThemeBackground(background.value, theme.value, next);
  showBackgroundPicker.value = false;
}

function updateAppearance(style: { opacity?: number; textColor?: string }) {
  const current = activeBackground.value;
  setBackground({ ...current, backgroundStyle: { ...current.backgroundStyle, ...style } });
}

const breakpoints = [
  { key: 'narrow', label: '窄窗', hint: '≤ 1024 px' },
  { key: 'standard', label: '标准窗', hint: '1025 – 1599 px' },
  { key: 'wide', label: '宽窗', hint: '≥ 1600 px' },
] as const;
const windowSize = () => resolveResponsiveWidgetBreakpoint(window.innerWidth);
const breakpoint = ref<ResponsiveWidgetBreakpoint>(windowSize());
const syncSizes = ref(true);
const sizes = shallowRef<ResponsiveWidgetSizes>(
  normalizeResponsiveWidgetSizes(undefined, { colSpan: 2, rowSpan: 2 })
);
const fixedSize = computed(() => contribution.value?.layout === 'fixed');
const currentSize = computed(() => sizes.value[breakpoint.value]);
const activePreset = computed(() =>
  findWidgetSizePreset(type.value, currentSize.value.colSpan, currentSize.value.rowSpan)
);
const minSize = computed(() => contribution.value?.minSize ?? { colSpan: 1, rowSpan: 1 });
const maxSize = computed(() => contribution.value?.maxSize ?? { colSpan: 12, rowSpan: 12 });
const breakpointHint = computed(
  () => breakpoints.find((item) => item.key === breakpoint.value)?.hint
);

function selectWidget(next: HomeWidgetType, widget?: HomePluginWidget) {
  if (next === type.value && widget === plugin.value) return;
  resetWidget(next, widget);
}

function resetWidget(next: HomeWidgetType, widget?: HomePluginWidget) {
  const selected = getHomeWidgetDefinition(next);
  type.value = next;
  label.value = widget?.contribution.title ?? selected.defaultLabel;
  icon.value = selected.defaultIcon ?? '';
  shortcut.action.value = undefined;
  widgetConfig.value = widget ? pluginWidgetConfig(widget) : selected.createDefaultConfig();
  breakpoint.value = windowSize();
  syncSizes.value = !widget;
  sizes.value = widget
    ? pluginWidgetSizes(widget.contribution)
    : normalizeResponsiveWidgetSizes(
        undefined,
        selected.supportedSizes[0] ?? { colSpan: 2, rowSpan: 2 }
      );
  background.value = {
    type: 'color',
    color: selected.defaultColor,
    backgroundStyle: { opacity: 1 },
  };
}

function setSize(size: WidgetSpan) {
  const span = constrainWidgetSpan(
    contribution.value,
    normalizeWidgetSpan(size.colSpan, size.rowSpan)
  );
  sizes.value = syncSizes.value
    ? normalizeResponsiveWidgetSizes(undefined, span)
    : { ...sizes.value, [breakpoint.value]: span };
}
function setSyncSizes(sync: boolean) {
  syncSizes.value = sync;
  if (sync) setSize(currentSize.value);
}
function setBreakpoint(value: string) {
  const option = breakpoints.find((item) => item.key === value);
  if (option) breakpoint.value = option.key;
}

function buildPayload(target: ResponsiveWidgetBreakpoint): WidgetCreatePayload {
  const widget = plugin.value;
  const responsiveSizes = widget
    ? pluginWidgetSizes(widget.contribution, sizes.value)
    : sizes.value;
  const size = responsiveSizes[target];
  const config = widgetConfig.value;
  const active = activeBackground.value;
  return {
    label: label.value.trim() || contribution.value?.title || definition.value.defaultLabel,
    icon: icon.value || undefined,
    action: definition.value.allowAction ? shortcut.result.value : undefined,
    sourceType: definition.value.sourceType,
    widgetType: type.value,
    sizePreset: findWidgetSizePreset(type.value, size.colSpan, size.rowSpan),
    widgetConfig: widget
      ? { ...config, ...pluginWidgetConfig(widget) }
      : normalizeWidgetConfig(type.value, config),
    responsiveSizes,
    ...size,
    color: active.color,
    backgroundImage: active.image,
    backgroundVideo: active.video,
    backgroundStyle: background.value.backgroundStyle,
  };
}

function confirm() {
  if (!canCreate.value) return;
  const payload = buildPayload(windowSize());
  if (plugin.value && settings.fields.value.length) payload.pluginSettings = settings.changes();
  emit('confirm', payload);
  emit('close');
}

const previewItem = computed<GridItem>(() => ({
  ...buildPayload(breakpoint.value),
  id: 'widget-preview',
  col: 1,
  row: 1,
  isDragging: false,
  preferredCol: 1,
  preferredRow: 1,
  priority: 1,
  hidden: false,
}));
const previewCanvas = ref<HTMLElement>();
const canvasSize = ref({ width: 320, height: 210 });
watch(previewCanvas, (canvas, _, cleanup) => {
  if (!canvas || typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (width && height) canvasSize.value = { width, height };
  });
  observer.observe(canvas);
  cleanup(() => observer.disconnect());
});
function dimension(span: number) {
  return span * props.unitSize + (span - 1) * props.gridGap;
}
const previewWidth = computed(() => dimension(previewItem.value.colSpan));
const previewHeight = computed(() => dimension(previewItem.value.rowSpan));
const previewStyle = computed(() => {
  const scale = Math.min(
    1,
    canvasSize.value.width / previewWidth.value,
    canvasSize.value.height / previewHeight.value
  );
  return {
    width: previewWidth.value + 'px',
    height: previewHeight.value + 'px',
    transform: 'scale(' + scale + ')',
  };
});

watch(
  () => props.visible,
  (visible) => {
    menuOpen.value = false;
    showIconPicker.value = false;
    showBackgroundPicker.value = false;
    if (visible) resetWidget('pomodoro');
    else {
      shortcut.action.value = undefined;
      background.value = {};
      widgetConfig.value = undefined;
    }
  },
  { immediate: true }
);
</script>

<template>
  <UiDialog
    class="widget-size-picker"
    :model-value="visible"
    width="960px"
    aria-label="创建组件"
    :close-on-mask="false"
    :close-on-esc="!menuOpen && !showIconPicker && !showBackgroundPicker"
    @close="emit('close')"
  >
    <template #header>
      <div class="widget-size-picker__header">
        <svg
          width="21"
          height="21"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="7" height="7" rx="2" />
          <rect x="3" y="14" width="7" height="7" rx="2" />
          <rect x="14" y="3" width="7" height="7" rx="2" />
          <path d="M14 17.5h7m-3.5-3.5v7" stroke-linecap="round" />
        </svg>
        <h2>创建组件</h2>
        <UiIconButton title="关闭" aria-label="关闭" size="sm" @click="emit('close')">
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path
              d="m4 4 10 10M4 14 14 4"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-width="1.6"
            />
          </svg>
        </UiIconButton>
      </div>
    </template>

    <UiScrollbar class="widget-size-picker__scroll" :x="false" :size="6" @scroll="menuOpen = false">
      <div v-if="visible" class="widget-size-picker__body">
        <div class="widget-size-picker__form">
          <section>
            <div class="widget-size-picker__fields">
              <UiField label="组件类型">
                <WidgetTypeMenu
                  v-model:open="menuOpen"
                  :widget-type="type"
                  :plugin-widget="plugin"
                  @select="selectWidget"
                />
              </UiField>
              <UiField label="组件名称" required>
                <UiInput v-model="label" placeholder="输入组件名称" />
              </UiField>
            </div>
            <p v-if="type === 'plugin' && !plugin" role="alert">
              {{
                plugins?.length
                  ? '卡片已不可用，请重新选择。'
                  : '暂无可用卡片，请在插件平台启用提供首页卡片的插件。'
              }}
            </p>
            <p v-else-if="contribution?.description || type !== 'plugin'">
              {{ contribution?.description ?? definition.description }}
            </p>
          </section>

          <section v-if="type === 'shortcut'">
            <h3>快捷操作</h3>
            <div class="widget-size-picker__fields">
              <UiField v-if="definition.allowCustomIcon" label="卡片图标">
                <UiButton block @click="showIconPicker = true">
                  <template #prefix>
                    <IconRenderer v-if="icon" :icon="icon" :size="18" />
                  </template>
                  {{ icon ? '更换图标' : '选择图标' }}
                </UiButton>
              </UiField>
              <ShortcutActionFields :shortcut="shortcut" />
            </div>
          </section>
          <section v-else-if="plugin && showPluginSettings">
            <div class="widget-size-picker__row">
              <h3>卡片设置</h3>
              <span v-if="settings.fields.value.length">仅应用于这张卡片</span>
            </div>
            <div class="widget-size-picker__fields">
              <PluginWidgetFields v-model="widgetConfig" :settings="settings" />
            </div>
          </section>
          <section v-else-if="type !== 'plugin' && widgetConfig">
            <h3>{{ definition.title }}设置</h3>
            <HomeWidgetConfigFields v-model="widgetConfig" :widget-type="type" />
          </section>

          <section v-if="type !== 'music'">
            <div class="widget-size-picker__row">
              <h3>卡片外观</h3>
              <span>{{ theme === 'dark' ? '深色主题' : '浅色主题' }}</span>
            </div>
            <div class="widget-size-picker__fields">
              <UiField label="背景">
                <UiButton
                  block
                  class="widget-size-picker__background"
                  title="选择颜色、渐变、图片或视频背景"
                  @click="showBackgroundPicker = true"
                >
                  <template #prefix>
                    <span
                      class="widget-size-picker__swatch"
                      :style="{ background: activeBackground.color }"
                    >
                      <img v-if="activeBackground.image" :src="activeBackground.image" alt="" />
                    </span>
                  </template>
                  {{ backgroundLabel }}
                  <template #suffix>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path
                        d="m6 4 4 4-4 4"
                        stroke="currentColor"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="1.5"
                      />
                    </svg>
                  </template>
                </UiButton>
              </UiField>
              <UiField label="文字颜色">
                <UiColorPicker
                  size="md"
                  :model-value="activeBackground.backgroundStyle.textColor ?? ''"
                  allow-empty
                  aria-label="文字颜色"
                  placeholder="默认颜色"
                  @update:model-value="updateAppearance({ textColor: $event || undefined })"
                />
              </UiField>
            </div>
            <div class="widget-size-picker__opacity">
              <span>背景不透明度</span>
              <UiRange
                :model-value="opacity"
                aria-label="背景不透明度"
                @update:model-value="updateAppearance({ opacity: $event / 100 })"
              />
              <span>{{ opacity }}%</span>
            </div>
          </section>
        </div>

        <aside class="widget-size-picker__preview">
          <div class="widget-size-picker__row">
            <h3>
              {{
                ['custom', 'remote'].includes(contribution?.render ?? '') ? '静态预览' : '实时预览'
              }}
            </h3>
            <span>{{ previewItem.colSpan }} × {{ previewItem.rowSpan }} 格</span>
          </div>
          <div ref="previewCanvas" class="widget-size-picker__canvas" inert>
            <GridItemComponent
              :item="previewItem"
              :is-dragging="false"
              :style="previewStyle"
              preview
            />
          </div>
          <section>
            <div class="widget-size-picker__row">
              <h3>组件尺寸</h3>
              <UiCheckbox
                v-if="!fixedSize"
                :model-value="syncSizes"
                size="sm"
                @update:model-value="setSyncSizes"
              >
                同步所有窗口
              </UiCheckbox>
            </div>
            <p v-if="fixedSize && contribution">
              {{ describePluginWidgetSize(contribution) }}，所有窗口使用相同尺寸。
            </p>
            <template v-else>
              <UiTabs
                :items="breakpoints.map(({ key, label }) => ({ key, label }))"
                :model-value="breakpoint"
                size="sm"
                variant="segmented"
                stretch
                @update:model-value="setBreakpoint"
              />
              <p>{{ contribution ? '响应式' : '窗口宽度' }} · {{ breakpointHint }}</p>
              <div v-if="definition.supportedSizes.length" class="widget-size-picker__presets">
                <UiButton
                  v-for="size in definition.supportedSizes"
                  :key="size.preset"
                  :active="activePreset === size.preset"
                  :aria-pressed="activePreset === size.preset"
                  :title="size.description"
                  size="sm"
                  @click="setSize(size)"
                >
                  <template #prefix>
                    <span
                      class="widget-size-picker__outline"
                      :style="{ width: size.colSpan * 4 + 'px', height: size.rowSpan * 4 + 'px' }"
                    />
                  </template>
                  {{ size.label }}
                </UiButton>
              </div>
              <div v-if="!definition.presetOnly" class="widget-size-picker__fields">
                <UiField label="宽度（列）">
                  <UiInput
                    type="number"
                    :model-value="String(currentSize.colSpan)"
                    :min="minSize.colSpan"
                    :max="maxSize.colSpan"
                    @update:model-value="setSize({ ...currentSize, colSpan: Number($event) })"
                  />
                </UiField>
                <UiField label="高度（行）">
                  <UiInput
                    type="number"
                    :model-value="String(currentSize.rowSpan)"
                    :min="minSize.rowSpan"
                    :max="maxSize.rowSpan"
                    @update:model-value="setSize({ ...currentSize, rowSpan: Number($event) })"
                  />
                </UiField>
              </div>
              <p v-if="contribution">
                可选范围为 {{ minSize.colSpan }}–{{ maxSize.colSpan }} 列、{{ minSize.rowSpan }}–{{
                  maxSize.rowSpan
                }}
                行
              </p>
            </template>
          </section>
        </aside>
      </div>
    </UiScrollbar>

    <template #footer>
      <div class="widget-size-picker__footer">
        <UiButton @click="emit('close')">取消</UiButton>
        <UiButton variant="primary" :disabled="!canCreate" @click="confirm">确认创建</UiButton>
      </div>
    </template>
  </UiDialog>
  <IconPicker :visible="showIconPicker" v-model="icon" @close="showIconPicker = false" />
  <UiPersonalizationConfig
    :visible="showBackgroundPicker"
    :current-background="activeBackground.color"
    :current-background-image="activeBackground.image"
    :current-background-video="activeBackground.video"
    :current-background-style="activeBackground.backgroundStyle"
    :preview-width="previewWidth"
    :preview-height="previewHeight"
    @close="showBackgroundPicker = false"
    @confirm="setBackground"
  />
</template>

<style lang="scss" scoped>
.widget-size-picker {
  --gt-dialog-radius: var(--ui-radius-lg);
}

.widget-size-picker__header,
.widget-size-picker__footer,
.widget-size-picker__row,
.widget-size-picker__opacity {
  display: flex;
  align-items: center;
  gap: 10px;
}

.widget-size-picker__header {
  color: var(--gt-color-primary);
  padding: 15px 20px 15px 24px;

  h2 {
    flex: 1;
    margin: 0;
    color: var(--ui-text-primary);
    font-size: 18px;
    font-weight: 650;
  }
}

.widget-size-picker__footer {
  justify-content: flex-end;
  padding: 14px 24px;

  gt-button {
    min-width: 88px;
  }
}

.widget-size-picker__scroll {
  display: block;
  --picker-body-height: min(590px, calc(100vh - 186px));
  height: var(--picker-body-height);
  min-height: 0;
}

.widget-size-picker__body {
  --widget-config-columns: repeat(2, minmax(0, 1fr));
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(350px, 42%);
  min-height: var(--picker-body-height);
  color: var(--ui-text-primary);
  font-size: 14px;

  h3 {
    font-size: 15px;
    font-weight: 650;
    line-height: 22px;
    margin: 0;
  }

  p,
  .widget-size-picker__row > span {
    color: var(--ui-text-muted);
    font-size: 13px;
    line-height: 1.5;
    margin: 0;
    overflow-wrap: anywhere;
  }

  section {
    display: grid;
    gap: 10px;
    grid-template-columns: minmax(0, 1fr);
  }

  section + section {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--ui-border-subtle);
  }
}

.widget-size-picker__form,
.widget-size-picker__preview section {
  --gt-space-sm: 6px;
}

.widget-size-picker__form {
  min-width: 0;
  padding: 18px 24px;
}

.widget-size-picker__row {
  justify-content: space-between;
}

.widget-size-picker__fields {
  display: grid;
  grid-template-columns: var(--widget-config-columns);
  gap: 14px;
  align-items: start;

  :deep(gt-field) {
    min-width: 0;
  }
}

.widget-size-picker__background {
  width: 100%;

  &::part(label) {
    flex: 1;
    text-align: left;
  }

  svg {
    display: block;
  }
}

.widget-size-picker__swatch {
  display: block;
  box-sizing: border-box;
  width: 22px;
  height: 22px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-xs);
  overflow: hidden;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.widget-size-picker__opacity {
  font-size: 13px;
  color: var(--ui-text-secondary);

  gt-range {
    flex: 1;
    min-width: 0;
  }

  span:last-child {
    min-width: 38px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
}

.widget-size-picker__preview {
  min-width: 0;
  padding: 22px 24px;
  border-left: 1px solid var(--ui-border-subtle);
  background: var(--ui-acrylic-inset);

  section {
    margin-top: 20px;
    gap: 10px;
  }
}

.widget-size-picker__canvas {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  box-sizing: border-box;
  overflow: hidden;
  height: clamp(184px, 28vh, 224px);
  padding: 14px;
  margin-top: 12px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background-color: var(--ui-acrylic-inset);
  background-image: radial-gradient(
    circle,
    color-mix(in srgb, var(--ui-text-primary) 16%, transparent) 1px,
    transparent 1px
  );
  background-size: 14px 14px;
  background-position: center;
}

.widget-size-picker__presets {
  display: flex;
  gap: 8px;

  gt-button {
    flex: 1;
    min-width: 0;
    padding-inline: 6px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  gt-button[active] {
    border-color: var(--gt-color-primary);
    background: var(--ui-select-option-selected-bg);
    color: var(--ui-text-primary);
    box-shadow: none;
  }
}

.widget-size-picker__outline {
  display: block;
  box-sizing: border-box;
  border: 1.5px solid currentColor;
  border-radius: 2px;
}

@media (min-width: 821px) and (min-height: 750px) {
  .widget-size-picker__preview {
    position: sticky;
    top: 0;
    align-self: start;
    box-sizing: border-box;
    min-height: var(--picker-body-height);
  }
}

@media (min-width: 821px) and (max-height: 749px) {
  .widget-size-picker__form,
  .widget-size-picker__preview section {
    --ui-control-height-md: var(--ui-control-height-sm);
    --gt-space-sm: 5px;
  }

  .widget-size-picker__preview,
  .widget-size-picker__form {
    padding-block: 14px;
  }
  .widget-size-picker__preview section {
    margin-top: 12px;
  }
  .widget-size-picker__body section + section {
    margin-top: 12px;
    padding-top: 12px;
  }
  .widget-size-picker__canvas {
    height: clamp(158px, 26vh, 194px);
  }
}

@media (max-width: 820px) {
  .widget-size-picker__body {
    grid-template-columns: minmax(0, 1fr);
  }

  .widget-size-picker__preview {
    border-left: 0;
    border-top: 1px solid var(--ui-border-subtle);
  }
}

@media (max-width: 530px) {
  .widget-size-picker__form {
    --widget-config-columns: minmax(0, 1fr);
  }

  .widget-size-picker__preview,
  .widget-size-picker__form {
    padding: 16px;
  }

  .widget-size-picker__presets {
    flex-wrap: wrap;
    gt-button {
      min-width: 74px;
    }
  }
}
</style>
