<script lang="ts" setup>
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch,
  shallowRef,
} from 'vue';
import { useWindowSize } from '@vueuse/core';
import type { HomeCanvasApi, HomeLayout } from './homeLayouts';
import { useContextMenu, type ContextMenuItem } from '../../composables/useContextMenu';
import type {
  CategoryItem,
  GridConfig,
  GridItem,
  WidgetCreatePayload,
  WidgetEditPayload,
} from '../../types/grid';
import { openCardPage } from '../../widgets/home/cardNavigation';
import WidgetEditor from './WidgetEditor.vue';
import WidgetSizePicker from './WidgetSizePicker.vue';
import AddIcon from '../svgs/icons/AddIcon.vue';
import EditIcon from '../svgs/icons/EditIcon.vue';
import WallpaperIcon from '../svgs/icons/WallpaperIcon.vue';
import { registerPluginRoutes, router } from '../../routes/router';
import { useBarStore } from '../../stores/bar_store';
import { resolvePluginPageRoute } from './plugin_page_navigation';
import { notifyError } from '../../composables/useInAppNotification';
import { useAppConfigStore } from '../../stores/app_config_store';
import { buildBackgroundTextVars } from '../../utils/backgroundTextColor';
import { resolveThemeBackground } from '@/contracts/background';
import {
  normalizeResponsiveWidgetSizes,
  resolveResponsiveWidgetBreakpoint,
} from '../../widgets/home/responsive_widget_size';
import {
  findPluginWidget,
  pluginWidgetConfig,
  pluginWidgetSizes,
  usePluginWidgets,
} from '../../widgets/home/plugin_widgets';
import type { ResponsiveWidgetBreakpoint } from '@/contracts/home_widget';

const props = defineProps<{
  category: CategoryItem;
  config: GridConfig;
  widgetsActive?: boolean;
  wallpaperActive?: boolean;
  layout: HomeLayout;
}>();

const emit = defineEmits<{
  layoutChange: [categoryId: string, gridItems: GridItem[]];
  itemDeleted: [categoryId: string, itemId: string];
  itemCreated: [
    categoryId: string,
    item: GridItem,
    onPersisted?: () => void,
    pluginSettings?: WidgetCreatePayload['pluginSettings'],
  ];
  changeBackground: [];
  chooseWallpaper: [];
}>();

const canvas = shallowRef<HomeCanvasApi>();
const { width: windowWidth } = useWindowSize();
const activeResponsiveBreakpoint = computed(() =>
  resolveResponsiveWidgetBreakpoint(windowWidth.value)
);
let createAt: { x: number; y: number } | undefined;
const gridItems = computed(() => props.category.gridItems);
const appConfigStore = useAppConfigStore();
const activeCategoryBackground = computed(() =>
  resolveThemeBackground(
    {
      type: props.category.backgroundVideo
        ? 'video'
        : props.category.backgroundImage
          ? 'image'
          : 'color',
      color: props.category.backgroundColor,
      image: props.category.backgroundImage,
      video: props.category.backgroundVideo,
      backgroundStyle: props.category.backgroundStyle,
    },
    appConfigStore.config.appearance.theme
  )
);
const pluginWidgets = usePluginWidgets();

function applyResponsiveWidgetSizes(breakpoint: ResponsiveWidgetBreakpoint) {
  let changed = false;
  for (const item of gridItems.value) {
    if (item.widgetType === 'plugin') {
      const widget = findPluginWidget(pluginWidgets.value, item.widgetConfig);
      const config = item.widgetConfig;
      if (widget) {
        const next = pluginWidgetConfig(widget);
        const sameLayout = config && 'layout' in config && config.layout === next.layout;
        item.responsiveSizes = pluginWidgetSizes(
          widget.contribution,
          sameLayout ? item.responsiveSizes : undefined
        );
        if (!sameLayout) {
          if (
            config &&
            'openMode' in config &&
            (config.openMode === 'window' ||
              config.openMode === 'main' ||
              config.openMode === 'inherit')
          ) {
            next.openMode = config.openMode;
          }
          item.widgetConfig = next;
        }
      }
    }
    item.responsiveSizes = normalizeResponsiveWidgetSizes(item.responsiveSizes, item);
    const size = item.responsiveSizes[breakpoint];
    if (item.colSpan !== size.colSpan || item.rowSpan !== size.rowSpan) {
      item.colSpan = size.colSpan;
      item.rowSpan = size.rowSpan;
      changed = true;
    }
  }
  return changed;
}

watch(
  [gridItems, activeResponsiveBreakpoint, pluginWidgets],
  () => {
    if (applyResponsiveWidgetSizes(activeResponsiveBreakpoint.value)) canvas.value?.invalidate?.();
  },
  { immediate: true }
);

function handleLayoutChange(items: GridItem[]) {
  emit('layoutChange', props.category.id, items);
}

function widgetConfigForItem(item: GridItem) {
  return item.widgetType === 'plugin' && item.widgetConfig && typeof item.widgetConfig === 'object'
    ? (item.widgetConfig as { openMode?: 'inherit' | 'main' | 'window' })
    : undefined;
}

// 打开小组件
const barStore = useBarStore();

async function handleItemOpen(item: GridItem) {
  const navigate = (route: string) => openCardPage(item.id, () => router.push(route));
  const widget =
    item.widgetType === 'plugin'
      ? findPluginWidget(pluginWidgets.value, item.widgetConfig)
      : undefined;
  const action: GridItem['action'] =
    item.widgetType === 'plugin'
      ? widget?.contribution.pageId
        ? {
            type: 'plugin_page' as const,
            pluginId: widget.pluginId,
            pageId: widget.contribution.pageId,
          }
        : undefined
      : item.action;
  const opensPluginWindow =
    item.widgetType === 'plugin' &&
    Boolean(widget?.contribution.pageId || widget?.contribution.windowId);
  if ((!action || action.type === 'none') && !opensPluginWindow) return;

  try {
    if (item.widgetType === 'plugin' && widget?.contribution.pageId) {
      const config = widgetConfigForItem(item);
      const target = await window.pluginHostApi?.resolvePluginPageTarget(
        widget.pluginId,
        widget.contribution.pageId,
        config?.openMode ?? 'inherit'
      );
      if (target?.mode === 'window' && target.windowId) {
        await window.pluginHostApi.openPluginWindow(widget.pluginId, target.windowId);
      } else {
        const pluginPages = await window.pluginHostApi?.listPages();
        registerPluginRoutes(pluginPages ?? []);
        const routePath = resolvePluginPageRoute(
          pluginPages,
          widget.pluginId,
          widget.contribution.pageId
        );
        barStore.openTab(routePath, item.label || '插件页面', item.icon);
        await navigate(routePath);
      }
    } else if (item.widgetType === 'plugin' && widget?.contribution.windowId) {
      await window.pluginHostApi?.openPluginWindow(widget.pluginId, widget.contribution.windowId);
    } else if (action?.type === 'external_app' && action.target) {
      await window.shellApi.openPath(action.target);
    } else if (action?.type === 'internal_route' && action.target) {
      // 添加到底栏（可关闭）并导航
      barStore.openTab(action.target, item.label || '页面', item.icon);
      await navigate(action.target);
    } else if (action?.type === 'plugin_page' && action.pluginId && action.pageId) {
      const pluginPages = await window.pluginHostApi?.listPages();
      if (
        widget &&
        !pluginPages?.some(
          (page) => page.pluginId === action.pluginId && page.pageId === action.pageId
        )
      )
        return;
      registerPluginRoutes(pluginPages ?? []);
      const config = widget?.pluginId === action.pluginId ? widgetConfigForItem(item) : undefined;
      const target = await window.pluginHostApi?.resolvePluginPageTarget(
        action.pluginId,
        action.pageId,
        config?.openMode ?? 'inherit'
      );
      if (target?.mode === 'window' && target.windowId) {
        await window.pluginHostApi.openPluginWindow(action.pluginId, target.windowId);
      } else {
        const routePath =
          target?.routePath ?? resolvePluginPageRoute(pluginPages, action.pluginId, action.pageId);
        barStore.openTab(routePath, item.label || '插件页面', item.icon);
        await navigate(routePath);
      }
    } else if (action?.type === 'plugin_command' && action.pluginId && action.commandId) {
      await window.pluginHostApi?.executePluginCommand(
        action.pluginId,
        action.commandId,
        action.payload
      );
    } else if (action?.type === 'open_webpage' && action.url) {
      if (action.openMode === 'new_window') {
        // 新窗口打开 → 独立 Electron 窗口
        await window.webviewApi.openNewWindow(action.url);
      } else {
        // 主窗口内打开 → webview 页面
        const encodedUrl = encodeURIComponent(action.url);
        const routePath = `/webview?url=${encodedUrl}`;
        barStore.openTab(routePath, item.label || '网页', item.icon);
        await navigate(routePath);
      }
    }
  } catch (error) {
    notifyError(error, '打开小组件失败');
  }
}

// 删除小组件
function handleItemDelete(item: GridItem) {
  const index = gridItems.value.findIndex((i) => i.id === item.id);
  if (index !== -1) {
    gridItems.value.splice(index, 1);
    if (editorItem.value?.id === item.id) editorItem.value = undefined;
    canvas.value?.invalidate?.();
    emit('itemDeleted', props.category.id, item.id);
  }
}

// One editor per category. It receives the stored dimensions, even when a card is enlarged.
const editorItem = shallowRef<GridItem>();
const showWidgetEditor = ref(false);
const previewPixels = (span: number) =>
  span * (props.config.FIXED_UNIT_SIZE + props.config.GRID_GAP) - props.config.GRID_GAP;

async function editWidget(item: GridItem) {
  editorItem.value = item;
  // The editor initializes its fields on the false -> true visibility change.
  await nextTick();
  if (editorItem.value === item && gridItems.value.includes(item)) showWidgetEditor.value = true;
}

watch(gridItems, () => {
  showWidgetEditor.value = false;
  editorItem.value = undefined;
});

function handleItemUpdateWidget(payload: WidgetEditPayload) {
  const item = editorItem.value;
  if (!item) return;
  const index = gridItems.value.findIndex((i) => i.id === item.id);
  if (index !== -1) {
    const widget = gridItems.value[index];
    const contribution =
      widget.widgetType === 'plugin' && findPluginWidget(pluginWidgets.value, widget.widgetConfig);
    if (contribution) {
      const responsiveSizes = pluginWidgetSizes(contribution.contribution, payload.responsiveSizes);
      payload = {
        ...payload,
        ...responsiveSizes[activeResponsiveBreakpoint.value],
        responsiveSizes,
      };
    }
    const sizeChanged = widget.colSpan !== payload.colSpan || widget.rowSpan !== payload.rowSpan;

    // 基础信息
    widget.label = payload.label;
    widget.icon = payload.icon;
    widget.action = payload.action;

    // 尺寸
    widget.colSpan = payload.colSpan;
    widget.rowSpan = payload.rowSpan;
    widget.sizePreset = payload.sizePreset;
    widget.widgetConfig = payload.widgetConfig;
    widget.responsiveSizes = payload.responsiveSizes;

    // 背景
    widget.color = payload.color;
    widget.backgroundImage = payload.backgroundImage || '';
    widget.backgroundVideo = payload.backgroundVideo || '';
    widget.backgroundStyle = payload.backgroundStyle;

    if (sizeChanged) canvas.value?.invalidate?.();
    handleLayoutChange([widget]);
  }
}

// ─── 空白区域右键菜单 ───
const showSizePicker = ref(false);
const contextMenu = useContextMenu();

function openSizePicker(pointer?: { x: number; y: number }) {
  createAt = pointer;
  showSizePicker.value = true;
}

function handleAreaContextMenu(event: MouseEvent) {
  const target = event.target as HTMLElement;
  // 如果点击目标在 GridItem 内，不处理（交给 GridItem 自身的菜单）
  if (target.closest('.grid-item')) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();

  const menuItems: ContextMenuItem[] = [
    {
      id: 'area-create',
      label: '新建组件',
      icon: AddIcon,
      action: () => {
        openSizePicker({ x: event.clientX, y: event.clientY });
      },
    },
    {
      id: 'area-bg',
      label: '区域个性化配置',
      icon: EditIcon,
      divided: true,
      action: () => {
        emit('changeBackground');
      },
    },
  ];
  if (window.homeWallpaperApi) {
    menuItems.push({
      id: 'area-wallpaper',
      label: 'Wallpaper Engine 壁纸',
      icon: WallpaperIcon,
      action: () => emit('chooseWallpaper'),
    });
  }
  contextMenu.open(event.clientX, event.clientY, menuItems);
}

function handleSizePickerClose() {
  showSizePicker.value = false;
}

function handleCreateWidget(payload: WidgetCreatePayload) {
  // 构建临时 item 用于碰撞检测
  const tempItem: GridItem = {
    id: `widget-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    label: payload.label,
    icon: payload.icon,
    action: payload.action,
    sourceType: payload.sourceType,
    widgetType: payload.widgetType,
    sizePreset: payload.sizePreset,
    widgetConfig: payload.widgetConfig,
    responsiveSizes: payload.responsiveSizes,
    col: 1,
    row: 1,
    colSpan: payload.colSpan,
    rowSpan: payload.rowSpan,
    color: payload.color,
    backgroundImage: payload.backgroundImage,
    backgroundVideo: payload.backgroundVideo,
    backgroundStyle: payload.backgroundStyle,
    isDragging: false,
    preferredCol: 1,
    preferredRow: 1,
    priority: gridItems.value.length + 1,
    hidden: false,
  };

  const pos = canvas.value?.positionFor(tempItem, createAt);
  if (!pos) return;
  tempItem.col = pos.col;
  tempItem.row = pos.row;
  tempItem.preferredCol = pos.col;
  tempItem.preferredRow = pos.row;

  const category = props.category;
  function insert() {
    if (category.gridItems.some((existing) => existing.id === tempItem.id)) return;
    category.gridItems.push(tempItem);
    if (category === props.category) canvas.value?.invalidate?.();
  }

  // The host verifies instance ownership even on the first load or mount.
  if (tempItem.widgetType === 'plugin') {
    emit('itemCreated', category.id, tempItem, insert, payload.pluginSettings);
  } else {
    insert();
    emit('itemCreated', category.id, tempItem);
  }
}

// 类别背景 —— 独立追踪，避免拖拽时 gridItems 变化导致重新 diff 巨大 base64
const catBgColor = shallowRef('');
const catBgImage = shallowRef('');
const catBgVideo = shallowRef('');
const catBgSize = shallowRef('cover');
const catBgPosition = shallowRef('center');
const catBgRepeat = shallowRef('no-repeat');
const catBgOpacity = shallowRef(1);
const catBgTextColor = shallowRef('');
const categoryBgVideoRef = ref<HTMLVideoElement | null>(null);
const shouldAutoPlayCategoryVideo = ref(false);
let categoryVideoResumeTimer: ReturnType<typeof setTimeout> | null = null;
let categoryVideoWatchdogTimer: ReturnType<typeof setInterval> | null = null;

function syncCategoryBackground() {
  const background = activeCategoryBackground.value;
  catBgColor.value = background.color || '';
  catBgImage.value = background.image || '';
  catBgVideo.value = background.video || '';
  catBgSize.value = background.backgroundStyle?.backgroundSize || 'cover';
  catBgPosition.value = background.backgroundStyle?.backgroundPosition || 'center';
  catBgRepeat.value = background.backgroundStyle?.backgroundRepeat || 'no-repeat';
  catBgOpacity.value =
    background.backgroundStyle?.opacity != null &&
    Number.isFinite(background.backgroundStyle.opacity)
      ? background.backgroundStyle.opacity
      : 1;
  catBgTextColor.value = background.backgroundStyle?.textColor || '';
}

syncCategoryBackground();

watch(() => props.category.id, syncCategoryBackground);
watch(() => props.category.backgroundColor, syncCategoryBackground);
watch(() => props.category.backgroundImage, syncCategoryBackground);
watch(() => props.category.backgroundVideo, syncCategoryBackground);
watch(() => props.category.backgroundStyle, syncCategoryBackground, { deep: true });
watch(() => appConfigStore.config.appearance.theme, syncCategoryBackground);

const categoryBgStyle = computed(() => {
  const style: Record<string, string> = {};

  if (catBgColor.value) {
    style.background = catBgColor.value;
  }

  if (catBgImage.value) {
    style.backgroundImage = `url(${catBgImage.value})`;
    style.backgroundSize = catBgSize.value;
    style.backgroundPosition = catBgPosition.value;
    style.backgroundRepeat = catBgRepeat.value;
  }

  if (catBgOpacity.value < 1) {
    style.opacity = String(catBgOpacity.value);
  }

  return style;
});

const hasBackdropMedia = computed(() =>
  Boolean(props.wallpaperActive || catBgImage.value || catBgVideo.value)
);
const categoryTextStyle = computed(() => {
  let ink = catBgTextColor.value;
  // Estimate the composite colour without reading pixels from a wallpaper.
  // An explicit text colour on the category or on a widget always wins.
  if (
    !ink &&
    appConfigStore.config.appearance.surfaceMode === 'liquid-glass' &&
    !hasBackdropMedia.value &&
    catBgColor.value &&
    globalThis.CSS?.supports?.('color', 'contrast-color(white)') &&
    CSS.supports('color', catBgColor.value)
  ) {
    const backdrop = `color-mix(in srgb, ${catBgColor.value} ${catBgOpacity.value * 100}%, var(--ui-liquid-base))`;
    ink = `contrast-color(color-mix(in srgb, var(--theme-surface) var(--ui-liquid-strength), ${backdrop}))`;
  }
  return buildBackgroundTextVars(ink, {
    aliases: {
      primary: ['--ui-text-primary'],
      secondary: ['--ui-text-secondary'],
      muted: ['--ui-text-muted'],
      subtle: ['--ui-text-subtle'],
    },
  });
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

const categoryBgVideoStyle = computed(() => ({
  objectFit: toObjectFit(catBgSize.value),
  objectPosition: catBgPosition.value,
}));

const hasCategoryBackground = computed(() => {
  return Boolean(catBgColor.value || catBgImage.value || catBgVideo.value);
});

const categoryBackgroundMemoKey = computed(() =>
  [
    catBgColor.value,
    catBgImage.value,
    catBgVideo.value,
    catBgSize.value,
    catBgPosition.value,
    catBgRepeat.value,
    String(catBgOpacity.value),
    catBgTextColor.value,
  ].join('::')
);

function clearCategoryVideoResumeTimer() {
  if (categoryVideoResumeTimer) {
    clearTimeout(categoryVideoResumeTimer);
    categoryVideoResumeTimer = null;
  }
}

function ensureCategoryVideoPlayback() {
  const video = categoryBgVideoRef.value;
  if (!video || !shouldAutoPlayCategoryVideo.value || !catBgVideo.value) return;

  video.muted = true;
  video.loop = true;
  video.autoplay = true;
  video.playsInline = true;

  if (video.paused || video.ended) {
    void video.play().catch(() => {
      scheduleCategoryVideoPlayback(500);
    });
  }
}

function scheduleCategoryVideoPlayback(delay = 0) {
  clearCategoryVideoResumeTimer();
  categoryVideoResumeTimer = setTimeout(() => {
    categoryVideoResumeTimer = null;
    ensureCategoryVideoPlayback();
  }, delay);
}

function startCategoryVideoWatchdog() {
  if (categoryVideoWatchdogTimer) return;

  categoryVideoWatchdogTimer = setInterval(() => {
    const video = categoryBgVideoRef.value;
    if (!video || !catBgVideo.value || !shouldAutoPlayCategoryVideo.value) return;

    if (video.paused || video.ended || video.readyState < video.HAVE_CURRENT_DATA) {
      ensureCategoryVideoPlayback();
    }
  }, 1000);
}

function stopCategoryVideoWatchdog() {
  if (categoryVideoWatchdogTimer) {
    clearInterval(categoryVideoWatchdogTimer);
    categoryVideoWatchdogTimer = null;
  }
  clearCategoryVideoResumeTimer();
}

function enableCategoryVideoAutoplay() {
  shouldAutoPlayCategoryVideo.value = true;
  startCategoryVideoWatchdog();
  void nextTick(() => scheduleCategoryVideoPlayback());
}

function disableCategoryVideoAutoplay() {
  shouldAutoPlayCategoryVideo.value = false;
  stopCategoryVideoWatchdog();
}

watch(catBgVideo, () => {
  if (shouldAutoPlayCategoryVideo.value) {
    void nextTick(() => scheduleCategoryVideoPlayback());
  }
});

onMounted(enableCategoryVideoAutoplay);
onBeforeUnmount(disableCategoryVideoAutoplay);
onActivated(enableCategoryVideoAutoplay);
onDeactivated(disableCategoryVideoAutoplay);
</script>

<template>
  <div
    class="home-widget-area"
    :class="{ 'home-widget-area--media': hasBackdropMedia }"
    :style="categoryTextStyle"
    @contextmenu="handleAreaContextMenu"
  >
    <!-- 类别背景层 -->
    <div
      v-if="hasCategoryBackground && !wallpaperActive"
      v-memo="[categoryBackgroundMemoKey]"
      class="comp-area-bg"
      :style="categoryBgStyle"
    >
      <video
        v-if="catBgVideo"
        ref="categoryBgVideoRef"
        class="comp-area-bg__video"
        :src="catBgVideo"
        :style="categoryBgVideoStyle"
        autoplay
        loop
        muted
        playsinline
        @loadedmetadata="scheduleCategoryVideoPlayback()"
        @canplay="scheduleCategoryVideoPlayback()"
        @pause="scheduleCategoryVideoPlayback(250)"
        @ended="scheduleCategoryVideoPlayback()"
        @stalled="scheduleCategoryVideoPlayback(500)"
        @error="scheduleCategoryVideoPlayback(1000)"
      />
    </div>

    <component
      :is="layout.canvas"
      ref="canvas"
      :category="category"
      :config="config"
      :widgets-active="
        widgetsActive !== false &&
        !showSizePicker &&
        !showWidgetEditor &&
        !contextMenu.visible.value
      "
      @layout-change="handleLayoutChange"
      @open="handleItemOpen"
      @delete="handleItemDelete"
      @edit="editWidget"
      @create="openSizePicker()"
    />

    <WidgetEditor
      v-if="editorItem"
      :key="editorItem.id"
      :visible="showWidgetEditor"
      :item="editorItem"
      :preview-width="previewPixels(editorItem.colSpan)"
      :preview-height="previewPixels(editorItem.rowSpan)"
      @close="showWidgetEditor = false"
      @confirm="handleItemUpdateWidget"
    />
    <WidgetSizePicker
      :visible="showSizePicker"
      :unit-size="config.FIXED_UNIT_SIZE"
      :grid-gap="config.GRID_GAP"
      @close="handleSizePickerClose"
      @confirm="handleCreateWidget"
    />
  </div>
</template>

<style lang="scss" scoped>
.home-widget-area {
  position: relative;
  width: 100%;
  height: 100%;
  isolation: isolate;
}

.comp-area-bg {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
  contain: paint;
  transform: translateZ(0);
  backface-visibility: hidden;
  image-rendering: auto;
  -webkit-image-rendering: auto;

  &__video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
}
</style>
