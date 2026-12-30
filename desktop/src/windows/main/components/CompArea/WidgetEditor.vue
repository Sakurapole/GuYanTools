<script lang="ts" setup>
import { computed, defineAsyncComponent, ref, shallowRef, watch, type Ref } from 'vue';
import PluginWidgetFields from '../../widgets/home/PluginWidgetFields.vue';
import ShortcutActionFields from '../../widgets/home/ShortcutActionFields.vue';
import { useShortcutAction } from '../../widgets/home/shortcut_action';
import { usePluginWidgetSettings } from '../../widgets/home/widget_settings';
import {
  constrainWidgetSpan,
  pluginWidgetSizes,
  findPluginWidget,
  usePluginWidgets,
} from '../../widgets/home/plugin_widgets';
import type {
  GridItem,
  WidgetConfig,
  WidgetEditPayload,
  ResponsiveWidgetBreakpoint,
  ResponsiveWidgetSizes,
  BackgroundStyleConfig,
} from '../../types/grid';
import type { CompressQuality } from '@/contracts/media';
import { useAppConfigStore } from '../../stores/app_config_store';
import { resolveThemeBackground, withThemeBackground } from '@/contracts/background';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiField from '../ui/UiField.vue';
import UiFileInput from '../ui/UiFileInput.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiRange from '../ui/UiRange.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiTabs from '../ui/UiTabs.vue';
import IconPicker from '../ui/IconPicker.vue';
import IconRenderer from '../ui/IconRenderer.vue';
import HomeWidgetConfigFields from '../../widgets/home/HomeWidgetConfigFields.vue';
import {
  findWidgetSizePreset,
  getHomeWidgetDefinition,
  getWidgetSizeDefinition,
  normalizeWidgetConfig,
} from '../../widgets/home/registry';
import { buildBackgroundTextVars } from '../../utils/backgroundTextColor';
import { notifyError, notifyWarning } from '../../composables/useInAppNotification';
import { normalizeWidgetSpan } from '../../widgets/home/widget_size';
import {
  normalizeResponsiveWidgetSizes,
  resolveResponsiveWidgetBreakpoint,
} from '../../widgets/home/responsive_widget_size';
import {
  formatMediaBytes,
  isInlineVideoWithinLimit,
  MAX_INLINE_VIDEO_BYTES,
  saveHomeLayoutMediaDataUrl,
  saveHomeLayoutMediaFile,
} from '../../utils/inlineMedia';

const ImageCropper = defineAsyncComponent(() => import('./ImageCropper.vue'));
const VideoCropper = defineAsyncComponent(() => import('../ui/VideoCropper.vue'));

const props = withDefaults(
  defineProps<{
    visible: boolean;
    item: GridItem;
    previewWidth?: number;
    previewHeight?: number;
  }>(),
  {
    previewWidth: 320,
    previewHeight: 200,
  }
);

const emit = defineEmits<{
  close: [];
  confirm: [payload: WidgetEditPayload];
}>();

type EditorTab = 'basic' | 'size' | 'background';

const activeTab = ref<EditorTab>('basic');
const editorTabTransition = ref('ui-tab-forward');
const editorTabOrder: EditorTab[] = ['basic', 'size', 'background'];

// ─── 基础信息 ───
const editLabel = ref('');
const editIcon = ref('');

const shortcut = useShortcutAction();

// ─── 尺寸 ───
const editColSpan = ref(1);
const editRowSpan = ref(1);
const activeResponsiveBreakpoint = ref<ResponsiveWidgetBreakpoint>(
  resolveResponsiveWidgetBreakpoint(window.innerWidth)
);
const editResponsiveSizes = ref<ResponsiveWidgetSizes>(
  normalizeResponsiveWidgetSizes(props.item.responsiveSizes, props.item)
);
const editSizePreset = ref<'2x2' | '4x2' | '4x3' | 'custom'>('custom');
const editWidgetConfig = ref<WidgetConfig | undefined>(undefined);

// ─── 背景 ───
type BackgroundTab = 'color' | 'image' | 'video';
const bgTab = ref<BackgroundTab>('color');
const bgTabTransition = ref('ui-tab-forward');
const bgTabOrder: BackgroundTab[] = ['color', 'image', 'video'];
const selectedColor = ref('');
const selectedImage = ref('');
const selectedVideo = ref('');
const bgSize = ref('cover');
const bgPosition = ref('center');
const bgRepeat = ref('no-repeat');
const bgFitMode = ref<'crop' | 'style'>('crop');
const bgOpacity = ref(1);
const selectedTextColor = ref('');
const backgroundFileSave = shallowRef<ReturnType<typeof saveHomeLayoutMediaFile> | null>(null);

const imageInput = ref<InstanceType<typeof UiFileInput> | null>(null);
const videoInput = ref<InstanceType<typeof UiFileInput> | null>(null);

// 图片裁剪
const showCropper = ref(false);
const originalImage = ref('');

// 视频裁剪
const showVideoCropper = ref(false);
const originalVideoUrl = ref('');
const originalVideoFilePath = ref('');

// ─── FFmpeg 处理选项 ───
const appConfigStore = useAppConfigStore();
const activeWidgetBackground = computed(() =>
  resolveThemeBackground(
    {
      type: props.item.backgroundVideo ? 'video' : props.item.backgroundImage ? 'image' : 'color',
      color: props.item.color,
      image: props.item.backgroundImage,
      video: props.item.backgroundVideo,
      backgroundStyle: props.item.backgroundStyle,
    },
    appConfigStore.config.appearance.theme
  )
);
const imageProcessMode = ref<'canvas' | 'ffmpeg'>('canvas');
const videoProcessMode = ref<'browser' | 'ffmpeg'>('browser');
const compressQuality = ref<CompressQuality>('high');

const ffmpegAvailable = computed(() => {
  return !!appConfigStore.config.tools?.ffmpegPath;
});
const bgOpacityPercent = computed({
  get: () => Math.round(bgOpacity.value * 100),
  set: (value) => {
    bgOpacity.value = Math.max(0, Math.min(100, value)) / 100;
  },
});

const imageProcessOptions = computed(() => [
  { label: '原始处理', value: 'canvas' },
  { label: 'FFmpeg 压缩', value: 'ffmpeg', disabled: !ffmpegAvailable.value },
]);

const videoProcessOptions = computed(() => [
  { label: '原始处理', value: 'browser' },
  { label: 'FFmpeg 压缩', value: 'ffmpeg', disabled: !ffmpegAvailable.value },
]);

const qualityOptions = [
  { label: '高质量', value: 'high' },
  { label: '中等质量', value: 'medium' },
  { label: '低质量', value: 'low' },
];

const bgFitModeOptions = [
  { key: 'crop', label: '裁剪模式' },
  { key: 'style', label: '填充模式' },
];

const editorTabs = computed(() => [
  { key: 'basic', label: '基础信息' },
  { key: 'size', label: '尺寸配置' },
  ...(props.item.widgetType === 'music' ? [] : [{ key: 'background', label: '个性化配置' }]),
]);

const backgroundSubTabs = [
  { key: 'color', label: '颜色' },
  { key: 'image', label: '图片' },
  { key: 'video', label: '视频' },
];

watch(activeTab, (next, previous) => {
  editorTabTransition.value =
    editorTabOrder.indexOf(next) >= editorTabOrder.indexOf(previous)
      ? 'ui-tab-forward'
      : 'ui-tab-back';
});

watch(bgTab, (next, previous) => {
  bgTabTransition.value =
    bgTabOrder.indexOf(next) >= bgTabOrder.indexOf(previous) ? 'ui-tab-forward' : 'ui-tab-back';
});

const showIconPicker = ref(false);
const widgetDefinition = computed(() => getHomeWidgetDefinition(props.item.widgetType));
const isShortcutWidget = computed(() => props.item.widgetType === 'shortcut');
const pluginWidgets = usePluginWidgets();
const pluginWidget = computed(() =>
  props.item.widgetType === 'plugin'
    ? findPluginWidget(pluginWidgets.value, props.item.widgetConfig)
    : undefined
);
const limits = computed(() => ({
  min: pluginWidget.value?.contribution.minSize ?? { colSpan: 1, rowSpan: 1 },
  max: pluginWidget.value?.contribution.maxSize ?? { colSpan: 12, rowSpan: 12 },
}));
const settings = usePluginWidgetSettings(
  () => (props.visible ? pluginWidget.value : undefined),
  () => props.item.id
);
const fixedSize = computed(() => {
  if (props.item.widgetType !== 'plugin') return false;
  if (pluginWidget.value) return pluginWidget.value.contribution.layout === 'fixed';
  const config = props.item.widgetConfig;
  return config && typeof config === 'object' && 'layout' in config && config.layout === 'fixed';
});
const hasWidgetConfig = computed(
  () =>
    props.item.widgetType !== 'plugin' &&
    !isShortcutWidget.value &&
    props.item.widgetType !== 'music' &&
    props.item.widgetType !== 'music_queue' &&
    props.item.widgetType !== 'webview_keepalive' &&
    props.item.widgetType !== 'running_plugins'
);
const sizePresetOptions = computed(() => widgetDefinition.value.supportedSizes);
const responsiveBreakpointOptions = [
  { key: 'narrow', label: '窄窗 ≤1024' },
  { key: 'standard', label: '标准窗 1025–1599' },
  { key: 'wide', label: '宽窗 ≥1600' },
] satisfies Array<{ key: ResponsiveWidgetBreakpoint; label: string }>;

watch([editColSpan, editRowSpan], ([colSpan, rowSpan]) => {
  editSizePreset.value = findWidgetSizePreset(props.item.widgetType, colSpan, rowSpan);
  editResponsiveSizes.value = {
    ...editResponsiveSizes.value,
    [activeResponsiveBreakpoint.value]: normalizeWidgetSpan(colSpan, rowSpan),
  };
});

function handleResponsiveBreakpointChange(value: string | number) {
  const breakpoint = String(value) as ResponsiveWidgetBreakpoint;
  if (!['narrow', 'standard', 'wide'].includes(breakpoint)) return;

  activeResponsiveBreakpoint.value = breakpoint;
  const size = editResponsiveSizes.value[breakpoint];
  editColSpan.value = size.colSpan;
  editRowSpan.value = size.rowSpan;
  editSizePreset.value = findWidgetSizePreset(props.item.widgetType, size.colSpan, size.rowSpan);
}

function updateWidgetSpan(axis: 'column' | 'row', value: string) {
  const normalized = constrainWidgetSpan(
    pluginWidget.value?.contribution,
    normalizeWidgetSpan(
      axis === 'column' ? value : editColSpan.value,
      axis === 'row' ? value : editRowSpan.value
    )
  );
  editColSpan.value = normalized.colSpan;
  editRowSpan.value = normalized.rowSpan;
}

watch(editSizePreset, (preset) => {
  if (preset === 'custom') {
    return;
  }

  const size = getWidgetSizeDefinition(props.item.widgetType, preset);
  if (!size) {
    return;
  }

  editColSpan.value = size.colSpan;
  editRowSpan.value = size.rowSpan;
});

const bgSizeOptions = [
  { label: '覆盖 (cover)', value: 'cover' },
  { label: '适应 (contain)', value: 'contain' },
  { label: '原始 (auto)', value: 'auto' },
  { label: '拉伸 (100% 100%)', value: '100% 100%' },
];

const bgRepeatOptions = [
  { label: '不重复', value: 'no-repeat' },
  { label: '平铺', value: 'repeat' },
  { label: '水平平铺', value: 'repeat-x' },
  { label: '垂直平铺', value: 'repeat-y' },
];

const positionGrid = [
  { label: '↖', value: 'top left' },
  { label: '↑', value: 'top center' },
  { label: '↗', value: 'top right' },
  { label: '←', value: 'center left' },
  { label: '•', value: 'center' },
  { label: '→', value: 'center right' },
  { label: '↙', value: 'bottom left' },
  { label: '↓', value: 'bottom center' },
  { label: '↘', value: 'bottom right' },
];

const presetGradients = [
  'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
  'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)',
  'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)',
  'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)',
  'linear-gradient(135deg, #fa709a 0%, #fee140 100%)',
  'linear-gradient(135deg, #30cfd0 0%, #330867 100%)',
  'linear-gradient(135deg, #a8edea 0%, #fed6e3 100%)',
  'linear-gradient(135deg, #ff9a9e 0%, #fecfef 100%)',
  'linear-gradient(135deg, #ffecd2 0%, #fcb69f 100%)',
  'linear-gradient(135deg, #ff6e7f 0%, #bfe9ff 100%)',
  'linear-gradient(135deg, #e0c3fc 0%, #8ec5fc 100%)',
  'linear-gradient(135deg, #f8b500 0%, #fceabb 100%)',
];

const presetColors = [
  '#667eea',
  '#f093fb',
  '#4facfe',
  '#43e97b',
  '#fa709a',
  '#30cfd0',
  '#a8edea',
  '#ff9a9e',
  '#ffecd2',
  '#ff6e7f',
  '#e0c3fc',
  '#f8b500',
];

// ─── 背景预览 ───
const backgroundMediaStyle = computed(() => ({
  backgroundSize: bgFitMode.value === 'crop' ? 'cover' : bgSize.value,
  backgroundPosition: bgFitMode.value === 'crop' ? 'center' : bgPosition.value,
  backgroundRepeat:
    bgFitMode.value === 'crop' || bgTab.value === 'video' ? 'no-repeat' : bgRepeat.value,
}));

const bgPreviewBoxStyle = computed(() => {
  const maxW = 500;
  const maxH = 140;
  const aspect = props.previewWidth / props.previewHeight;
  let w = maxW;
  let h = w / aspect;

  if (h > maxH) {
    h = maxH;
    w = h * aspect;
  }

  const base: Record<string, string> = {
    width: `${w}px`,
    height: `${h}px`,
    margin: '0 auto',
    ...buildBackgroundTextVars(selectedTextColor.value, {
      aliases: {
        primary: ['--grid-item-text-color'],
      },
    }),
  };

  if (bgTab.value === 'color') {
    base.background = selectedColor.value || '#2a2a2a';
    if (bgOpacity.value < 1) base.opacity = String(bgOpacity.value);
  } else if (bgTab.value === 'image' && selectedImage.value) {
    base.backgroundImage = `url(${selectedImage.value})`;
    Object.assign(base, backgroundMediaStyle.value);
    if (bgOpacity.value < 1) base.opacity = String(bgOpacity.value);
  } else if (bgTab.value === 'video') {
    base.background = '#1a1a2e';
    if (bgOpacity.value < 1) base.opacity = String(bgOpacity.value);
  } else {
    base.background = '#2a2a2a';
  }

  return base;
});

function toObjectFit(backgroundSizeValue: string): 'contain' | 'cover' | 'fill' | 'none' {
  switch (backgroundSizeValue) {
    case 'contain':
      return 'contain';
    case '100% 100%':
      return 'fill';
    case 'auto':
      return 'none';
    default:
      return 'cover';
  }
}

const bgPreviewVideoStyle = computed(() => ({
  objectFit: toObjectFit(backgroundMediaStyle.value.backgroundSize),
  objectPosition: backgroundMediaStyle.value.backgroundPosition,
}));

async function saveBackgroundFile(file: File, selectedMedia: Ref<string>) {
  const save = saveHomeLayoutMediaFile(file);
  backgroundFileSave.value = save;

  try {
    const result = await save;
    if (backgroundFileSave.value !== save) return;
    if (!result?.url) throw new Error('无法保存所选文件');
    selectedMedia.value = result.url;
  } catch (error) {
    if (backgroundFileSave.value === save) notifyError(error, '卡片背景保存失败');
  } finally {
    if (backgroundFileSave.value === save) backgroundFileSave.value = null;
  }
}

// ─── 图片处理 ───
function handleImageSelect() {
  imageInput.value?.click();
}

async function handleImageChange(event: Event) {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;

  if (bgFitMode.value === 'style') {
    target.value = '';
    await saveBackgroundFile(file, selectedImage);
    return;
  }

  const reader = new FileReader();
  reader.onload = (e) => {
    originalImage.value = e.target?.result as string;
    showCropper.value = true;
  };
  reader.readAsDataURL(file);
}

function handleCropperClose() {
  showCropper.value = false;
  originalImage.value = '';
  imageInput.value?.clear();
}

async function handleCropperConfirm(croppedImage: string) {
  selectedImage.value =
    (await saveHomeLayoutMediaDataUrl(croppedImage, 'widget-background.jpg'))?.url || croppedImage;
  showCropper.value = false;
  originalImage.value = '';
}

function handleClearImage() {
  selectedImage.value = '';
  imageInput.value?.clear();
}

// ─── 视频处理 ───
function handleVideoSelect() {
  videoInput.value?.click();
}

async function handleVideoChange(event: Event) {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;

  if (bgFitMode.value === 'style') {
    target.value = '';
    if (file.size > MAX_INLINE_VIDEO_BYTES) {
      notifyWarning(
        `视频文件为 ${formatMediaBytes(file.size)}，首页媒体不能超过 ${formatMediaBytes(MAX_INLINE_VIDEO_BYTES)}。`,
        '视频文件过大'
      );
      return;
    }

    await saveBackgroundFile(file, selectedVideo);
    return;
  }

  const url = URL.createObjectURL(file);
  originalVideoUrl.value = url;
  // Electron 的 File 对象有 path 属性，存储真实磁盘路径供 FFmpeg 使用
  originalVideoFilePath.value = (file as any).path || '';
  showVideoCropper.value = true;
}

function handleVideoCropperClose() {
  showVideoCropper.value = false;
  if (originalVideoUrl.value) {
    URL.revokeObjectURL(originalVideoUrl.value);
    originalVideoUrl.value = '';
  }
  originalVideoFilePath.value = '';
  videoInput.value?.clear();
}

async function handleVideoCropperConfirm(videoDataUrl: string) {
  if (!isInlineVideoWithinLimit(videoDataUrl)) {
    notifyWarning(
      `处理后的视频超过 ${formatMediaBytes(MAX_INLINE_VIDEO_BYTES)}，未保存到组件配置。`,
      '视频文件过大'
    );
    handleVideoCropperClose();
    return;
  }
  selectedVideo.value =
    (await saveHomeLayoutMediaDataUrl(videoDataUrl, 'widget-background.webm'))?.url || videoDataUrl;
  showVideoCropper.value = false;
  if (originalVideoUrl.value) {
    URL.revokeObjectURL(originalVideoUrl.value);
    originalVideoUrl.value = '';
  }
  originalVideoFilePath.value = '';
}

function handleVideoCropperError(message: string) {
  notifyWarning(message, '视频处理失败');
  handleVideoCropperClose();
}

function handleClearVideo() {
  selectedVideo.value = '';
  videoInput.value?.clear();
}

// ─── 确认 / 关闭 ───

async function handleConfirm() {
  if (backgroundFileSave.value) return;
  if (isShortcutWidget.value && !shortcut.valid.value) return;
  if (bgTab.value === 'video' && !isInlineVideoWithinLimit(selectedVideo.value)) {
    notifyWarning(
      `视频超过 ${formatMediaBytes(MAX_INLINE_VIDEO_BYTES)}，未保存到组件配置。`,
      '视频文件过大'
    );
    return;
  }
  const textColor = selectedTextColor.value.trim() || undefined;
  const backgroundStyle: BackgroundStyleConfig = {
    ...backgroundMediaStyle.value,
    fitMode: bgFitMode.value,
    opacity: bgOpacity.value,
    textColor,
  };

  // 根据当前 bgTab 来决定保留哪些背景数据
  let color = '';
  let backgroundImage = '';
  let backgroundVideo = '';
  let finalBgStyle = backgroundStyle;

  if (bgTab.value === 'color') {
    color = selectedColor.value;
    finalBgStyle = { opacity: bgOpacity.value, textColor };
  } else if (bgTab.value === 'image') {
    backgroundImage = selectedImage.value;
  } else if (bgTab.value === 'video') {
    backgroundVideo = selectedVideo.value;
  }

  const scopedBackground = withThemeBackground(
    {
      type: props.item.backgroundVideo ? 'video' : props.item.backgroundImage ? 'image' : 'color',
      color: props.item.color,
      image: props.item.backgroundImage,
      video: props.item.backgroundVideo,
      backgroundStyle: props.item.backgroundStyle,
    },
    appConfigStore.config.appearance.theme,
    {
      type: bgTab.value,
      color,
      image: backgroundImage,
      video: backgroundVideo,
      backgroundStyle: finalBgStyle,
    }
  );

  const responsiveSizes = pluginWidget.value
    ? pluginWidgetSizes(pluginWidget.value.contribution, editResponsiveSizes.value)
    : normalizeResponsiveWidgetSizes(
        fixedSize.value ? undefined : editResponsiveSizes.value,
        fixedSize.value
          ? props.item
          : {
              colSpan: editColSpan.value,
              rowSpan: editRowSpan.value,
            }
      );

  const activeSize = responsiveSizes[resolveResponsiveWidgetBreakpoint(window.innerWidth)];
  const payload: WidgetEditPayload = {
    label: editLabel.value,
    icon: isShortcutWidget.value ? editIcon.value || undefined : props.item.icon,
    action: isShortcutWidget.value ? shortcut.result.value : props.item.action,
    colSpan: activeSize.colSpan,
    rowSpan: activeSize.rowSpan,
    responsiveSizes,
    sizePreset: findWidgetSizePreset(props.item.widgetType, activeSize.colSpan, activeSize.rowSpan),
    widgetConfig: normalizeWidgetConfig(props.item.widgetType, editWidgetConfig.value),
    color: scopedBackground.color,
    backgroundImage: scopedBackground.image || undefined,
    backgroundVideo: scopedBackground.video || undefined,
    backgroundStyle: scopedBackground.backgroundStyle,
  };

  if (settings.fields.value.length && !(await settings.save())) return;
  emit('confirm', payload);
  emit('close');
}

function handleClose() {
  emit('close');
}

function handleDialogModelValueChange(value: boolean) {
  if (!value) handleClose();
}

// ─── 同步 props ───
watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      activeTab.value = 'basic';

      // 基础信息
      editLabel.value = props.item.label || '';
      editIcon.value = props.item.icon || '';

      shortcut.action.value =
        isShortcutWidget.value && props.item.action ? { ...props.item.action } : undefined;

      // 尺寸
      editResponsiveSizes.value = pluginWidget.value
        ? pluginWidgetSizes(pluginWidget.value.contribution, props.item.responsiveSizes)
        : normalizeResponsiveWidgetSizes(props.item.responsiveSizes, props.item);
      handleResponsiveBreakpointChange(resolveResponsiveWidgetBreakpoint(window.innerWidth));
      editSizePreset.value = findWidgetSizePreset(
        props.item.widgetType,
        editColSpan.value,
        editRowSpan.value
      );
      editWidgetConfig.value = normalizeWidgetConfig(
        props.item.widgetType,
        props.item.widgetConfig
      );

      // 背景
      const background = activeWidgetBackground.value;
      selectedColor.value = background.color || 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
      selectedImage.value = background.image || '';
      selectedVideo.value = background.video || '';
      bgSize.value = background.backgroundStyle?.backgroundSize || 'cover';
      bgPosition.value = background.backgroundStyle?.backgroundPosition || 'center';
      bgRepeat.value = background.backgroundStyle?.backgroundRepeat || 'no-repeat';
      bgFitMode.value =
        background.backgroundStyle?.fitMode ??
        (bgSize.value !== 'cover' || bgPosition.value !== 'center' || bgRepeat.value !== 'no-repeat'
          ? 'style'
          : 'crop');
      bgOpacity.value = background.backgroundStyle?.opacity ?? 1;
      selectedTextColor.value = background.backgroundStyle?.textColor || '';

      if (background.video) {
        bgTab.value = 'video';
      } else if (background.image) {
        bgTab.value = 'image';
      } else {
        bgTab.value = 'color';
      }
    } else {
      backgroundFileSave.value = null;
      shortcut.action.value = undefined;
    }
  }
);
</script>

<template>
  <UiDialog
    class="widget-editor"
    :model-value="visible"
    width="620px"
    max-width="620px"
    :close-on-mask="false"
    @update:modelValue="handleDialogModelValueChange"
  >
    <template #header>
      <div class="widget-editor__header">
        <h3>编辑组件</h3>
        <UiIconButton
          class="close-btn"
          variant="ghost"
          size="md"
          shape="square"
          title="关闭"
          @click="handleClose"
        >
          ✕
        </UiIconButton>
      </div>
    </template>

    <div class="widget-editor__tabs">
      <UiTabs v-model="activeTab" :items="editorTabs" variant="line" size="md" stretch />
    </div>

    <div class="widget-editor__content">
      <Transition :name="editorTabTransition" mode="out-in">
        <!-- ═══ 基础信息 ═══ -->
        <div v-if="activeTab === 'basic'" class="widget-editor__section">
          <UiField label="组件名称" required>
            <UiInput v-model="editLabel" placeholder="输入组件名称" size="md" />
          </UiField>
          <UiField v-if="widgetDefinition.allowCustomIcon" label="图标">
            <div class="icon-pick-trigger" @click="showIconPicker = true">
              <div v-if="editIcon" class="icon-pick-trigger__preview">
                <IconRenderer :icon="editIcon" :size="20" color="var(--ui-text-primary)" />
                <span class="icon-pick-trigger__label">更换图标</span>
              </div>
              <span v-else class="icon-pick-trigger__placeholder">点击选择图标</span>
              <span class="icon-pick-trigger__arrow" />
            </div>
          </UiField>

          <IconPicker
            :visible="showIconPicker"
            v-model="editIcon"
            @close="showIconPicker = false"
          />

          <div v-if="!isShortcutWidget" class="widget-editor__builtin-hint">
            <div class="widget-editor__builtin-title">
              {{ pluginWidget?.contribution.title ?? widgetDefinition.title }}
            </div>
            <div class="widget-editor__builtin-desc">
              {{ pluginWidget?.pluginName ?? widgetDefinition.description }}
            </div>
          </div>

          <div v-if="settings.fields.value.length" class="widget-editor__builtin-hint">
            以下设置仅应用于这张卡片
          </div>
          <PluginWidgetFields v-if="pluginWidget" v-model="editWidgetConfig" :settings="settings" />

          <HomeWidgetConfigFields
            v-if="hasWidgetConfig"
            v-model="editWidgetConfig"
            :widget-type="props.item.widgetType"
          />

          <ShortcutActionFields v-if="isShortcutWidget" :shortcut="shortcut" />
        </div>

        <!-- ═══ 尺寸配置 ═══ -->
        <div v-else-if="activeTab === 'size'" class="widget-editor__section">
          <div v-if="fixedSize" class="widget-editor__builtin-hint">
            插件指定了固定尺寸 {{ editColSpan }} × {{ editRowSpan }}，所有窗口宽度下保持一致。
          </div>
          <UiTabs
            v-else
            :model-value="activeResponsiveBreakpoint"
            :items="responsiveBreakpointOptions"
            variant="segmented"
            size="sm"
            stretch
            @update:modelValue="handleResponsiveBreakpointChange"
          />

          <div v-if="sizePresetOptions.length" class="widget-editor__size-preset-grid">
            <UiButton
              v-for="size in sizePresetOptions"
              :key="size.preset"
              type="button"
              variant="ghost"
              class="widget-editor__size-preset"
              :aria-pressed="editSizePreset === size.preset"
              :class="{ 'widget-editor__size-preset--active': editSizePreset === size.preset }"
              @click="editSizePreset = size.preset"
            >
              <strong>{{ size.label }}</strong>
              <span>{{ size.description }}</span>
            </UiButton>
          </div>

          <div v-if="!fixedSize && !widgetDefinition.presetOnly" class="widget-editor__size-fields">
            <UiField :label="'宽度 (列数，' + limits.min.colSpan + '–' + limits.max.colSpan + ')'">
              <UiInput
                :model-value="String(editColSpan)"
                type="number"
                :min="limits.min.colSpan"
                :max="limits.max.colSpan"
                size="md"
                @update:modelValue="
                  (value: string | number) => updateWidgetSpan('column', String(value))
                "
              />
            </UiField>
            <UiField :label="'高度 (行数，' + limits.min.rowSpan + '–' + limits.max.rowSpan + ')'">
              <UiInput
                :model-value="String(editRowSpan)"
                type="number"
                :min="limits.min.rowSpan"
                :max="limits.max.rowSpan"
                size="md"
                @update:modelValue="
                  (value: string | number) => updateWidgetSpan('row', String(value))
                "
              />
            </UiField>
          </div>

          <div class="widget-editor__size-preview">
            <div class="widget-editor__section-title">预览</div>
            <div class="widget-editor__size-preview-area">
              <div class="widget-editor__size-preview-grid">
                <template v-for="r in 12" :key="r">
                  <div
                    v-for="c in 12"
                    :key="`${r}-${c}`"
                    class="widget-editor__size-preview-cell"
                    :class="{
                      'widget-editor__size-preview-cell--active':
                        c <= editColSpan && r <= editRowSpan,
                    }"
                  />
                </template>
              </div>
              <div class="widget-editor__size-preview-label">
                {{ editColSpan }} × {{ editRowSpan }}
              </div>
            </div>
          </div>
        </div>

        <!-- ═══ 个性化配置 ═══ -->
        <div v-else class="widget-editor__section">
          <div class="widget-editor__bg-tabs">
            <UiTabs
              v-model="bgTab"
              :items="backgroundSubTabs"
              variant="segmented"
              size="sm"
              stretch
            />
          </div>

          <!-- 背景预览 -->
          <div class="widget-editor__bg-preview">
            <div
              class="widget-editor__bg-preview-wrapper"
              :class="{ 'widget-editor__bg-preview-wrapper--checker': bgOpacity < 1 }"
            >
              <div class="widget-editor__bg-preview-box" :style="bgPreviewBoxStyle">
                <video
                  v-if="bgTab === 'video' && selectedVideo"
                  :src="selectedVideo"
                  class="widget-editor__bg-preview-video"
                  autoplay
                  loop
                  muted
                  playsinline
                  :style="bgPreviewVideoStyle"
                />
                <span v-else class="widget-editor__bg-preview-text">预览</span>
              </div>
            </div>
          </div>

          <Transition :name="bgTabTransition" mode="out-in">
            <!-- 颜色选择 -->
            <div v-if="bgTab === 'color'" class="widget-editor__color-section">
              <div class="widget-editor__section-title">渐变色</div>
              <div class="widget-editor__gradient-grid">
                <div
                  v-for="(gradient, index) in presetGradients"
                  :key="index"
                  class="widget-editor__swatch"
                  :class="{ 'widget-editor__swatch--selected': selectedColor === gradient }"
                  :style="{ background: gradient }"
                  @click="selectedColor = gradient"
                >
                  <div v-if="selectedColor === gradient" class="widget-editor__swatch-check">✓</div>
                </div>
              </div>

              <div class="widget-editor__section-title">纯色</div>
              <div class="widget-editor__color-grid">
                <div
                  v-for="(color, index) in presetColors"
                  :key="index"
                  class="widget-editor__swatch"
                  :class="{ 'widget-editor__swatch--selected': selectedColor === color }"
                  :style="{ background: color }"
                  @click="selectedColor = color"
                >
                  <div v-if="selectedColor === color" class="widget-editor__swatch-check">✓</div>
                </div>
              </div>
            </div>

            <!-- 图片选择 -->
            <div v-else-if="bgTab === 'image'" class="widget-editor__image-section">
              <div class="widget-editor__fit-panel">
                <div class="widget-editor__section-title">适配方式</div>
                <UiTabs
                  v-model="bgFitMode"
                  :items="bgFitModeOptions"
                  variant="segmented"
                  size="sm"
                  stretch
                />
              </div>

              <div class="widget-editor__image-actions">
                <UiFileInput ref="imageInput" accept="image/*" @change="handleImageChange" />
                <UiButton
                  class="widget-editor__upload-btn"
                  variant="secondary"
                  size="md"
                  :disabled="!!backgroundFileSave"
                  @click="handleImageSelect"
                >
                  <span class="upload-icon">📁</span>
                  <span>选择图片</span>
                </UiButton>
                <UiButton
                  v-if="selectedImage"
                  variant="danger"
                  size="md"
                  :disabled="!!backgroundFileSave"
                  @click="handleClearImage"
                  >清除</UiButton
                >
              </div>

              <div v-if="selectedImage && bgFitMode === 'style'" class="widget-editor__style-panel">
                <div class="widget-editor__section-title">背景样式</div>
                <div class="widget-editor__style-grid">
                  <div class="widget-editor__style-field">
                    <label>缩放方式</label>
                    <UiSelect v-model="bgSize" :options="bgSizeOptions" size="sm" />
                  </div>
                  <div class="widget-editor__style-field">
                    <label>重复方式</label>
                    <UiSelect v-model="bgRepeat" :options="bgRepeatOptions" size="sm" />
                  </div>
                </div>

                <div class="widget-editor__section-title">定位</div>
                <div class="widget-editor__position-grid">
                  <UiButton
                    v-for="pos in positionGrid"
                    :key="pos.value"
                    class="widget-editor__pos-cell"
                    variant="ghost"
                    size="sm"
                    type="button"
                    :class="{ 'widget-editor__pos-cell--active': bgPosition === pos.value }"
                    :title="pos.value"
                    @click="bgPosition = pos.value"
                  >
                    {{ pos.label }}
                  </UiButton>
                </div>
              </div>

              <p class="widget-editor__hint">支持 JPG, PNG, GIF, WebP 格式</p>

              <div v-if="bgFitMode === 'crop'" class="widget-editor__process-options">
                <div class="widget-editor__section-title">处理方式</div>
                <div class="widget-editor__style-grid">
                  <div class="widget-editor__style-field">
                    <label>处理模式</label>
                    <UiSelect v-model="imageProcessMode" :options="imageProcessOptions" size="sm" />
                  </div>
                  <div v-if="imageProcessMode === 'ffmpeg'" class="widget-editor__style-field">
                    <label>压缩质量</label>
                    <UiSelect v-model="compressQuality" :options="qualityOptions" size="sm" />
                  </div>
                </div>
                <p v-if="!ffmpegAvailable" class="widget-editor__hint widget-editor__hint--warn">
                  ⚠️ 未配置 FFmpeg 路径，请前往 设置 → 工具 进行配置
                </p>
              </div>
            </div>

            <!-- 视频选择 -->
            <div v-else class="widget-editor__video-section">
              <div class="widget-editor__fit-panel">
                <div class="widget-editor__section-title">适配方式</div>
                <UiTabs
                  v-model="bgFitMode"
                  :items="bgFitModeOptions"
                  variant="segmented"
                  size="sm"
                  stretch
                />
              </div>

              <div class="widget-editor__image-actions">
                <UiFileInput ref="videoInput" accept="video/*" @change="handleVideoChange" />
                <UiButton
                  class="widget-editor__upload-btn"
                  variant="secondary"
                  size="md"
                  :disabled="!!backgroundFileSave"
                  @click="handleVideoSelect"
                >
                  <span class="upload-icon">🎬</span>
                  <span>选择视频</span>
                </UiButton>
                <UiButton
                  v-if="selectedVideo"
                  variant="danger"
                  size="md"
                  :disabled="!!backgroundFileSave"
                  @click="handleClearVideo"
                  >清除</UiButton
                >
              </div>
              <p class="widget-editor__hint">支持 MP4, WebM, MOV 格式</p>

              <div v-if="selectedVideo && bgFitMode === 'style'" class="widget-editor__style-panel">
                <div class="widget-editor__section-title">背景样式</div>
                <div class="widget-editor__style-grid">
                  <div class="widget-editor__style-field">
                    <label>缩放方式</label>
                    <UiSelect v-model="bgSize" :options="bgSizeOptions" size="sm" />
                  </div>
                </div>

                <div class="widget-editor__section-title">定位</div>
                <div class="widget-editor__position-grid">
                  <UiButton
                    v-for="pos in positionGrid"
                    :key="pos.value"
                    class="widget-editor__pos-cell"
                    variant="ghost"
                    size="sm"
                    type="button"
                    :class="{ 'widget-editor__pos-cell--active': bgPosition === pos.value }"
                    :title="pos.value"
                    @click="bgPosition = pos.value"
                  >
                    {{ pos.label }}
                  </UiButton>
                </div>
              </div>

              <div v-if="bgFitMode === 'crop'" class="widget-editor__process-options">
                <div class="widget-editor__section-title">处理方式</div>
                <div class="widget-editor__style-grid">
                  <div class="widget-editor__style-field">
                    <label>处理模式</label>
                    <UiSelect v-model="videoProcessMode" :options="videoProcessOptions" size="sm" />
                  </div>
                  <div v-if="videoProcessMode === 'ffmpeg'" class="widget-editor__style-field">
                    <label>压缩质量</label>
                    <UiSelect v-model="compressQuality" :options="qualityOptions" size="sm" />
                  </div>
                </div>
                <p v-if="!ffmpegAvailable" class="widget-editor__hint widget-editor__hint--warn">
                  ⚠️ 未配置 FFmpeg 路径，请前往 设置 → 工具 进行配置
                </p>
              </div>
            </div>
          </Transition>

          <!-- 透明度（通用） -->
          <div class="widget-editor__opacity-panel">
            <div class="widget-editor__section-title">透明度</div>
            <div class="widget-editor__opacity-row">
              <UiRange
                v-model="bgOpacityPercent"
                class="widget-editor__opacity-slider"
                :min="0"
                :max="100"
                :step="1"
                aria-label="背景透明度"
              />
              <span class="widget-editor__opacity-value">{{ Math.round(bgOpacity * 100) }}%</span>
            </div>
          </div>

          <div class="widget-editor__text-color-panel">
            <div class="widget-editor__section-title">文字颜色</div>
            <div class="widget-editor__text-color-row">
              <UiInput
                class="widget-editor__text-color-swatch"
                type="color"
                :model-value="selectedTextColor || '#ffffff'"
                @update:modelValue="selectedTextColor = $event"
              />
              <UiInput
                v-model="selectedTextColor"
                class="widget-editor__text-color-input"
                placeholder="默认文字颜色"
              />
              <UiButton
                class="widget-editor__text-color-reset"
                variant="ghost"
                size="sm"
                type="button"
                @click="selectedTextColor = ''"
              >
                重置
              </UiButton>
            </div>
          </div>
        </div>
      </Transition>
    </div>

    <template #footer>
      <div class="widget-editor__footer">
        <UiButton variant="secondary" @click="handleClose">取消</UiButton>
        <UiButton
          variant="primary"
          :disabled="
            !editLabel.trim() ||
            !!backgroundFileSave ||
            (isShortcutWidget && !shortcut.valid.value) ||
            settings.busy.value ||
            settings.invalid.value
          "
          @click="handleConfirm"
          >保存</UiButton
        >
      </div>
    </template>

    <!-- 图片裁剪器 -->
    <ImageCropper
      v-if="showCropper"
      :visible="showCropper"
      :image="originalImage"
      :target-width="props.previewWidth"
      :target-height="props.previewHeight"
      :processing-mode="imageProcessMode"
      :quality="compressQuality"
      @close="handleCropperClose"
      @confirm="handleCropperConfirm"
    />

    <!-- 视频裁剪器 -->
    <VideoCropper
      v-if="showVideoCropper"
      :visible="showVideoCropper"
      :video-url="originalVideoUrl"
      :file-path="originalVideoFilePath"
      :target-width="props.previewWidth"
      :target-height="props.previewHeight"
      :processing-mode="videoProcessMode"
      :quality="compressQuality"
      @close="handleVideoCropperClose"
      @confirm="handleVideoCropperConfirm"
      @error="handleVideoCropperError"
    />
  </UiDialog>
</template>

<style lang="scss" scoped>
@use '../../assets/scroll' as *;

.widget-editor__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px 24px;

  h3 {
    margin: 0;
    color: var(--ui-text-primary);
    font-size: 18px;
    font-weight: 600;
  }
}

.widget-editor__tabs {
  padding: 0 24px;
}

.widget-editor__content {
  flex: 1;
  @include thin-scroll;
  padding: 20px 24px;
  max-height: 420px;
}

.widget-editor__section {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.widget-editor__builtin-hint {
  padding: 14px 16px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-overlay);
}

.widget-editor__builtin-title {
  color: var(--ui-text-primary);
  font-size: 14px;
  font-weight: 700;
}

.widget-editor__builtin-desc {
  margin-top: 6px;
  color: var(--ui-text-secondary);
  font-size: 12px;
  line-height: 1.5;
}

.widget-editor__section-title {
  color: var(--modal-section-title-color);
  font-size: 13px;
  font-weight: 500;
  margin-bottom: 10px;
  margin-top: 16px;

  &:first-child {
    margin-top: 0;
  }
}

/* ─── 尺寸配置 ─── */
.widget-editor__size-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.widget-editor__size-preset-grid {
  display: grid;
  gap: 10px;
}

:is(gt-button).widget-editor__size-preset {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 4px;
  height: auto;
  min-height: 70px;
  padding: 14px;
  border-radius: var(--ui-radius-sm);
  border: var(--ui-border-width-thin) solid var(--ui-border-subtle);
  background: var(--ui-surface-overlay);
  color: var(--ui-text-primary);
  text-align: left;
  font-weight: inherit;
  white-space: normal;
  cursor: pointer;
  transform: none;

  &:hover:not([disabled]),
  &:active:not([disabled]) {
    transform: none;
  }

  span {
    color: var(--ui-text-secondary);
    font-size: 12px;
  }
}

:is(.widget-editor__size-preset, .widget-editor__size-preset gt-button)::part(label) {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  width: 100%;
}

gt-button.widget-editor__size-preset--active {
  border-color: var(--ui-button-primary-border);
  box-shadow: var(--ui-shadow-sm);
}

.widget-editor__size-preview-area {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 20px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-overlay);
}

.widget-editor__size-preview-grid {
  display: grid;
  grid-template-columns: repeat(12, 18px);
  grid-template-rows: repeat(12, 18px);
  gap: 4px;
}

.widget-editor__size-preview-cell {
  border-radius: 6px;
  border: var(--ui-border-width-thin) solid var(--ui-border-subtle);
  background: transparent;
  transition: all 0.22s ease;

  &--active {
    background: var(--ui-button-primary-bg);
    border-color: var(--ui-button-primary-border);
    box-shadow: var(--ui-shadow-sm);
  }
}

.widget-editor__size-preview-label {
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-text-primary);
  font-variant-numeric: tabular-nums;
}

/* ─── 个性化配置 ─── */
.widget-editor__bg-tabs {
  margin-bottom: 16px;
}

.widget-editor__bg-preview {
  margin-bottom: 16px;

  .widget-editor__bg-preview-wrapper {
    border-radius: var(--ui-radius-sm);
    overflow: hidden;
    box-shadow: var(--ui-shadow-md);

    &--checker {
      background-image: repeating-conic-gradient(
        rgba(128, 128, 128, 0.15) 0% 25%,
        transparent 0% 50%
      );
      background-size: 16px 16px;
    }
  }

  .widget-editor__bg-preview-box {
    border-radius: var(--ui-radius-sm);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    position: relative;
  }

  .widget-editor__bg-preview-video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .widget-editor__bg-preview-text {
    color: var(--grid-item-text-color);
    font-size: 15px;
    font-weight: 600;
    text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
  }
}

.widget-editor__gradient-grid,
.widget-editor__color-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(60px, 1fr));
  gap: 10px;
  margin-bottom: 16px;
}

.widget-editor__swatch {
  aspect-ratio: 1;
  border-radius: var(--ui-radius-sm);
  cursor: pointer;
  position: relative;
  transition: all 0.2s;
  border: var(--ui-border-width-strong) solid transparent;

  &:hover {
    transform: scale(1.06);
    box-shadow: var(--ui-shadow-sm);
  }

  &--selected {
    border-color: var(--ui-text-inverse);
    box-shadow: var(--ui-shadow-sm);
  }
}

.widget-editor__swatch-check {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  color: white;
  font-size: 20px;
  font-weight: bold;
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.5);
}

.widget-editor__image-actions {
  display: flex;
  gap: 10px;
  margin-bottom: 10px;
}

.widget-editor__upload-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-style: dashed;
  border-color: var(--modal-upload-border-color);
  background: var(--modal-upload-bg-color);

  .upload-icon {
    font-size: 17px;
  }
}

.widget-editor__hint {
  color: var(--modal-hint-color);
  font-size: 12px;
  margin: 4px 0 0;
  text-align: center;

  &--warn {
    color: var(--ui-warning-color, #e6a23c);
    font-weight: 500;
  }
}

.widget-editor__process-options {
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-overlay);
}

.widget-editor__fit-panel {
  margin-bottom: 12px;
  padding: 12px 14px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-overlay);
}

.widget-editor__style-panel {
  margin-top: 4px;
  padding: 14px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-overlay);
}

.widget-editor__style-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.widget-editor__style-field {
  display: flex;
  flex-direction: column;
  gap: 6px;

  label {
    font-size: 12px;
    color: var(--ui-text-muted);
    font-weight: 500;
  }
}

.widget-editor__position-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  max-width: 160px;
}

:is(gt-button).widget-editor__pos-cell {
  aspect-ratio: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: auto;
  padding: 0;
  font-size: 15px;
  border: var(--ui-border-width-thin) solid var(--ui-border-subtle);
  border-radius: calc(var(--ui-radius-xs) - 2px);
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
  transition: all 0.15s ease;
  transform: none;

  &:hover:not([disabled]) {
    background: var(--ui-select-option-hover-bg);
    color: var(--ui-text-primary);
    transform: none;
  }

  &--active {
    background: var(--ui-select-option-selected-bg);
    color: var(--ui-select-option-selected-text);
    border-color: var(--ui-select-focus-border);
    font-weight: 600;
  }
}

/* ─── 透明度 ─── */
.widget-editor__opacity-panel {
  margin-top: 16px;
  padding: 14px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-overlay);
}

.widget-editor__text-color-panel {
  margin-top: 16px;
  padding: 14px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-overlay);
}

.widget-editor__text-color-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

:is(gt-input).widget-editor__text-color-swatch {
  flex: 0 0 38px;
  width: 38px;
  height: 32px;
  padding: 0;
  --gt-input-background: transparent;
  --gt-input-border-color: var(--ui-border-subtle);
  border-radius: var(--ui-radius-xs);
  background: transparent;
  cursor: pointer;
}

.widget-editor__text-color-swatch::part(control) {
  height: 100%;
  padding: 2px;
  cursor: pointer;
}

:is(gt-input).widget-editor__text-color-input {
  flex: 1;
  min-width: 0;
  height: 32px;
  border-radius: var(--ui-radius-xs);
  --gt-input-background: var(--ui-input-bg, transparent);
  --gt-input-border-color: var(--ui-border-subtle);
  --gt-input-color: var(--ui-text-primary);
  color: var(--ui-text-primary);
  font-size: 12px;
  font-family: 'Consolas', 'Monaco', monospace;
  outline: none;

  &:focus-within::part(base) {
    box-shadow: var(--ui-focus-ring);
  }

  &::part(control)::placeholder {
    color: var(--ui-text-muted);
    opacity: 0.65;
  }
}

.widget-editor__text-color-input::part(control) {
  padding: 5px 10px;
}

:is(gt-button).widget-editor__text-color-reset {
  flex: 0 0 auto;
  height: 32px;
  padding: 0 10px;
  border-radius: var(--ui-radius-xs);
  border: var(--ui-border-width-thin) solid var(--ui-border-subtle);
  background: transparent;
  color: var(--ui-text-muted);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.18s ease;
  transform: none;

  &:hover:not([disabled]) {
    border-color: var(--ui-select-focus-border);
    color: var(--ui-text-primary);
    background: var(--ui-select-option-hover-bg);
    transform: none;
  }
}

.widget-editor__opacity-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

:is(gt-range).widget-editor__opacity-slider {
  flex: 1;
  --gt-range-thumb-size: 18px;
  --gt-range-thumb-shadow: var(--ui-shadow-sm);
}

.widget-editor__opacity-value {
  min-width: 42px;
  text-align: right;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-text-primary);
  font-variant-numeric: tabular-nums;
}

/* ─── Footer ─── */
.widget-editor__footer {
  display: flex;
  gap: 12px;
  padding: 16px 24px;

  :is(gt-button) {
    flex: 1;
  }
}

/* ─── 图标选择触发器 ─── */
.icon-pick-trigger {
  display: flex;
  align-items: center;
  width: 100%;
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  border: var(--ui-border-width-thin) solid var(--ui-select-border);
  background: var(--ui-select-bg);
  color: var(--ui-select-text);
  border-radius: var(--ui-radius-sm);
  min-height: var(--ui-control-height-md);
  padding: var(--ui-control-padding-y-md) 40px var(--ui-control-padding-y-md)
    var(--ui-control-padding-x-md);
  font-size: 0.95rem;
  position: relative;
  transition:
    border-color 0.2s cubic-bezier(0.4, 0, 0.2, 1),
    box-shadow 0.2s cubic-bezier(0.4, 0, 0.2, 1);

  &:hover {
    border-color: var(--ui-select-hover-border);
  }
}

.icon-pick-trigger__preview {
  display: flex;
  align-items: center;
  gap: 10px;
}

.icon-pick-trigger__label {
  color: var(--ui-text-secondary);
  font-size: 0.92rem;
}

.icon-pick-trigger__placeholder {
  color: var(--ui-select-placeholder);
  font-size: 0.92rem;
}

.icon-pick-trigger__arrow {
  position: absolute;
  top: 50%;
  right: var(--ui-control-padding-x-md);
  width: 7px;
  height: 7px;
  border-right: var(--ui-border-width-strong) solid var(--ui-select-arrow);
  border-bottom: var(--ui-border-width-strong) solid var(--ui-select-arrow);
  transform: translateY(-60%) rotate(45deg);
  pointer-events: none;
}
</style>
