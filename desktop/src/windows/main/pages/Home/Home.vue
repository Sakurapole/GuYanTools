<script lang="ts" setup>
import PluginExtensionHost from '@/windows/shared/PluginExtensionHost.vue';
import {
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from 'vue';
import HomeWidgetArea from '../../components/CompArea/HomeWidgetArea.vue';
import { resolveHomeLayout } from '../../components/CompArea/homeLayouts';
import CategoryRing from './CategoryRing.vue';
import UiButton from '../../components/ui/UiButton.vue';
import HomeWallpaperSurface from './HomeWallpaperSurface.vue';
import HomeWallpaperDialog from './HomeWallpaperDialog.vue';
import type { HomeWallpaperSelection } from '@/contracts/home_wallpaper';
import UiPersonalizationConfig from '../../components/ui/UiPersonalizationConfig.vue';
import IconPicker from '../../components/ui/IconPicker.vue';
import HomeIcon from '../../widgets/home/HomeIcon.vue';
import { notifyError } from '../../composables/useInAppNotification';
import AddIconComponent from '../../components/svgs/icons/AddIcon.vue';
import ChevronIconComponent from '../../components/svgs/icons/ChevronIcon.vue';
import EditIcon from '../../components/svgs/icons/EditIcon.vue';
import { provideWidgetOverlay } from '../../widgets/home/plugin_widget_viewport';
import { persistWidgetCreation, providePluginWidgets } from '../../widgets/home/plugin_widgets';
import { saveWidgetSettings, type WidgetSettingChanges } from '../../widgets/home/widget_settings';
import { useGridPersistence } from '../../composables/useGridPersistence';
import { useContextMenu, type ContextMenuItem } from '../../composables/useContextMenu';
import { useHomeProfileStore } from '../../stores/home_profile_store';
import { useAppConfigStore } from '../../stores/app_config_store';
import type {
  CategoryItem,
  GridConfig,
  GridItem,
  BackgroundConfirmPayload,
} from '../../types/grid';
import type { CreateHomeWidgetPayload } from '@/contracts/home_layout';
import { resolveThemeBackground, withThemeBackground } from '@/contracts/background';
import { buildBackgroundTextVars } from '../../utils/backgroundTextColor';
import { defineCustomElements } from '@guyantools/ui-core';

defineCustomElements();

const homeLayout = resolveHomeLayout();
const useSidebar = homeLayout.navigation === 'sidebar';
const ringOpen = ref(false);
const ringDragging = ref(false);
const GRID_GAP = homeLayout.gap;
const MIN_UNIT_SIZE = 1;
// Keep the original 80px grid pitch when the gap changes.
const FIXED_UNIT_SIZE = 80 - GRID_GAP;
const STORAGE_KEY = 'comp-area-grid-items';
const GRID_PADDING = GRID_GAP / 2;
const HOLD_DELAY_MS = 200;
const FIXED_COLUMNS = 16;
const MIN_VIEWPORT_WIDTH = 1024;
const MIN_VIEWPORT_HEIGHT = 640;

const gridConfig: GridConfig = {
  GRID_GAP,
  MIN_UNIT_SIZE,
  FIXED_UNIT_SIZE,
  STORAGE_KEY,
  GRID_PADDING,
  HOLD_DELAY_MS,
  FIXED_COLUMNS,
  MIN_VIEWPORT_WIDTH,
  MIN_VIEWPORT_HEIGHT,
};

const homeShellRef = ref<HTMLElement | null>(null);
const pointerOutside = ref(false);

function trackWindowPointer(event: MouseEvent) {
  // Watch the entire document, including title bar and overlays. Moving from the
  // card area to another part of the main window must not reveal the wallpaper.
  pointerOutside.value =
    event.type === 'mouseleave' ||
    event.clientX < 0 ||
    event.clientY < 0 ||
    event.clientX >= window.innerWidth ||
    event.clientY >= window.innerHeight;
}

function watchWindowPointer() {
  const root = document.documentElement;
  pointerOutside.value = !root.matches(':hover');
  root.addEventListener('mouseenter', trackWindowPointer);
  root.addEventListener('mouseleave', trackWindowPointer);
  window.addEventListener('mousemove', trackWindowPointer, true);
}

function unwatchWindowPointer() {
  const root = document.documentElement;
  root.removeEventListener('mouseenter', trackWindowPointer);
  root.removeEventListener('mouseleave', trackWindowPointer);
  window.removeEventListener('mousemove', trackWindowPointer, true);
}
const compAreaWrapper = ref<HTMLElement | null>(null);
const compAreaStageRef = ref<HTMLElement | null>(null);
const categoryListRef = ref<HTMLElement | null>(null);
const sidebarPanelRef = ref<HTMLElement | { $el?: Element } | null>(null);

// ─── 分类选中滑块 ───
const sliderStyle = reactive({
  top: 0,
  height: 0,
  visible: false,
});

const categories = reactive<CategoryItem[]>([]);
const activeCategoryIndex = ref(0);
const slotAIndex = ref(0);
const slotBIndex = ref(-1);
const activeSlot = ref<'A' | 'B'>('A');
const isTransitioning = ref(false);
const transitionDirection = ref<'up' | 'down'>('down');
const isLoading = ref(true);
const loadError = ref('');

let mutationQueue = Promise.resolve();

const slotACategory = computed<CategoryItem | null>(() =>
  slotAIndex.value >= 0 ? (categories[slotAIndex.value] ?? null) : null
);
const slotBCategory = computed<CategoryItem | null>(() =>
  slotBIndex.value >= 0 ? (categories[slotBIndex.value] ?? null) : null
);
const activeSlotCategory = computed<CategoryItem | null>(() =>
  activeSlot.value === 'A' ? slotACategory.value : slotBCategory.value
);
const activeCategory = computed<CategoryItem | null>(
  () => categories[activeCategoryIndex.value] ?? activeSlotCategory.value
);
const activeCategoryBackground = computed(() => {
  const category = activeCategory.value;
  return resolveThemeBackground(
    {
      type: category?.backgroundVideo ? 'video' : category?.backgroundImage ? 'image' : 'color',
      color: category?.backgroundColor,
      image: category?.backgroundImage,
      video: category?.backgroundVideo,
      backgroundStyle: category?.backgroundStyle,
    },
    appConfigStore.config.appearance.theme
  );
});
const showAddCategoryDialog = ref(false);
const showCategoryIconPicker = ref(false);
const canScrollCategoryUp = ref(false);
const canScrollCategoryDown = ref(false);
const newCategoryForm = reactive({
  label: '',
  icon: 'iconify:mdi:wrench',
});

let sidebarResizeObserver: ResizeObserver | null = null;

const {
  loadHomeLayout,
  loadHomeCategory,
  createCategory,
  persistLayout,
  deleteWidget,
  createWidget,
  updateCategoryBackground,
  discardLegacyLayoutIfNeeded,
} = useGridPersistence(STORAGE_KEY);

const loadedCategoryIds = new Set<string>();
const categoryLoadPromises = new Map<string, Promise<CategoryItem>>();
let categorySwitchRequest = 0;
let layoutGeneration = 0;

const showCategoryBgPicker = ref(false);
const showWallpaperDialog = ref(false);
const wallpaperAvailable = Boolean(window.homeWallpaperApi);
const wallpaperReady = ref(false);
const wallpaper = computed(() => activeCategoryBackground.value.backgroundStyle.wallpaper);
const wallpaperVisible = computed(() => !!wallpaper.value && wallpaperReady.value);
const contextMenu = useContextMenu();
providePluginWidgets();
provideWidgetOverlay();
const homeProfileStore = useHomeProfileStore();
const appConfigStore = useAppConfigStore();
let profileReloadReady = false;
const homeInitStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

function reportHomeInit(label: string) {
  const elapsedMs =
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - homeInitStartedAt;
  window.ipcRenderer?.send('diagnostics:renderer-timing', { label, elapsedMs });
}

function getMeasuredSize(
  target: HTMLElement | { $el?: Element } | null,
  fallback: { width: number; height: number }
) {
  const element =
    target instanceof HTMLElement ? target : target?.$el instanceof HTMLElement ? target.$el : null;

  if (!element) return fallback;

  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0
    ? { width: Math.round(rect.width), height: Math.round(rect.height) }
    : fallback;
}

const categoryBgPreviewSize = computed(() =>
  getMeasuredSize(compAreaStageRef.value ?? compAreaWrapper.value, { width: 800, height: 500 })
);
const sidebarBgPreviewSize = computed(() =>
  useSidebar
    ? getMeasuredSize(sidebarPanelRef.value, { width: 200, height: 600 })
    : { width: 316, height: 316 }
);

function toObjectFit(backgroundSizeValue?: string): 'contain' | 'cover' | 'fill' | 'none' {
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

function buildPanelTextStyle(textColor?: string) {
  return buildBackgroundTextVars(textColor, {
    aliases: {
      primary: ['--ui-text-primary'],
      secondary: ['--ui-text-secondary'],
      muted: ['--ui-text-muted'],
      subtle: ['--ui-text-subtle'],
    },
  });
}

// ─── 侧边栏背景 ───
const SIDEBAR_BG_STORAGE_KEY = 'home-sidebar-background';
const sidebarBg = reactive({
  color: '',
  image: '',
  video: '',
  style: undefined as import('../../types/grid').BackgroundStyleConfig | undefined,
});
const showSidebarBgPicker = ref(false);
const widgetsActive = computed(
  () =>
    !isLoading.value &&
    !ringOpen.value &&
    !ringDragging.value &&
    !isTransitioning.value &&
    !showCategoryBgPicker.value &&
    !showWallpaperDialog.value &&
    !showAddCategoryDialog.value &&
    !showCategoryIconPicker.value &&
    !showSidebarBgPicker.value
);
const activeSidebarBg = computed(() =>
  resolveThemeBackground(
    {
      type: sidebarBg.video ? 'video' : sidebarBg.image ? 'image' : 'color',
      color: sidebarBg.color,
      image: sidebarBg.image,
      video: sidebarBg.video,
      backgroundStyle: sidebarBg.style,
    },
    appConfigStore.config.appearance.theme
  )
);

const sidebarBgStyle = computed(() => {
  const background = activeSidebarBg.value;
  const s: Record<string, string> = {};
  if (background.image) {
    s.backgroundImage = `url(${background.image})`;
    s.backgroundSize = background.backgroundStyle?.backgroundSize || 'cover';
    s.backgroundPosition = background.backgroundStyle?.backgroundPosition || 'center';
    s.backgroundRepeat = background.backgroundStyle?.backgroundRepeat || 'no-repeat';
  } else if (background.color) {
    s.background = background.color;
  }
  if (background.backgroundStyle?.opacity !== undefined && background.backgroundStyle.opacity < 1) {
    s.opacity = String(background.backgroundStyle.opacity);
  }
  Object.assign(s, buildPanelTextStyle(background.backgroundStyle?.textColor));
  return s;
});

const sidebarBgVideoStyle = computed(() => ({
  objectFit: toObjectFit(activeSidebarBg.value.backgroundStyle?.backgroundSize),
  objectPosition: activeSidebarBg.value.backgroundStyle?.backgroundPosition || 'center',
}));

function handleSidebarContextMenu(e: MouseEvent) {
  e.preventDefault();
  const menuItems: ContextMenuItem[] = [
    {
      id: 'sidebar-add-category',
      label: '添加类别',
      icon: AddIconComponent,
      action: () => {
        openAddCategoryDialog();
      },
    },
    {
      id: 'sidebar-bg',
      label: useSidebar ? '侧边栏个性化配置' : '分类圆环个性化配置',
      icon: EditIcon,
      action: () => {
        showSidebarBgPicker.value = true;
      },
    },
  ];
  contextMenu.open(e.clientX, e.clientY, menuItems);
}

function handleSidebarBgConfirm(payload: BackgroundConfirmPayload) {
  const background = withThemeBackground(
    {
      type: sidebarBg.video ? 'video' : sidebarBg.image ? 'image' : 'color',
      color: sidebarBg.color,
      image: sidebarBg.image,
      video: sidebarBg.video,
      backgroundStyle: sidebarBg.style,
    },
    appConfigStore.config.appearance.theme,
    {
      type: payload.type,
      color: payload.color ?? '',
      image: payload.image ?? '',
      video: payload.video ?? '',
      backgroundStyle: payload.backgroundStyle ?? {},
    }
  );

  sidebarBg.color = background.color;
  sidebarBg.image = background.image;
  sidebarBg.video = background.video;
  sidebarBg.style = background.backgroundStyle;

  try {
    window.homeWorkspaceApi
      ?.updateBackground({
        sidebar: {
          color: sidebarBg.color,
          image: sidebarBg.image,
          video: sidebarBg.video,
          style: background.backgroundStyle as Record<string, unknown>,
        },
      })
      .catch(() => {
        localStorage.setItem(
          SIDEBAR_BG_STORAGE_KEY,
          JSON.stringify({
            color: sidebarBg.color,
            image: sidebarBg.image,
            video: sidebarBg.video,
            style: sidebarBg.style,
          })
        );
      });
  } catch {
    /* ignore */
  }
}

let transitionTimer: ReturnType<typeof setTimeout> | undefined;

function resetCategorySelection(hasCategories: boolean) {
  clearTimeout(transitionTimer);
  showWallpaperDialog.value = false;
  wallpaperReady.value = false;
  ringOpen.value = false;
  activeCategoryIndex.value = 0;
  slotAIndex.value = hasCategories ? 0 : -1;
  slotBIndex.value = -1;
  activeSlot.value = 'A';
  isTransitioning.value = false;
  transitionDirection.value = 'down';
}

function applyCategories(nextCategories: CategoryItem[], options: { resetActive?: boolean } = {}) {
  const previousActiveCategoryId = categories[activeCategoryIndex.value]?.id;
  categories.splice(0, categories.length, ...nextCategories);

  if (categories.length === 0) {
    resetCategorySelection(false);
    return;
  }

  if (options.resetActive) {
    resetCategorySelection(true);
    void nextTick(() => {
      updateCategoryScrollState();
      updateSliderPosition();
    });
    return;
  }

  const matchedIndex = previousActiveCategoryId
    ? categories.findIndex((category) => category.id === previousActiveCategoryId)
    : -1;
  const resolvedIndex =
    matchedIndex >= 0 ? matchedIndex : Math.min(activeCategoryIndex.value, categories.length - 1);

  activeCategoryIndex.value = resolvedIndex;
  if (activeSlot.value === 'A') {
    slotAIndex.value = resolvedIndex;
  } else {
    slotBIndex.value = resolvedIndex;
  }
  void nextTick(() => {
    updateCategoryScrollState();
    updateSliderPosition();
  });
}

async function reloadHomeLayout(options: { resetActive?: boolean } = {}) {
  categorySwitchRequest += 1;
  layoutGeneration += 1;
  loadedCategoryIds.clear();
  categoryLoadPromises.clear();
  const nextCategories = await loadHomeLayout();
  applyCategories(nextCategories, options);
  for (const category of categories) loadedCategoryIds.add(category.id);
  loadError.value = '';
}

async function ensureCategoryLoaded(categoryId: string): Promise<CategoryItem> {
  const generation = layoutGeneration;
  const existing = categories.find((category) => category.id === categoryId);
  if (!existing) {
    throw new Error(`首页分类 ${categoryId} 不存在`);
  }

  if (loadedCategoryIds.has(categoryId)) {
    return existing;
  }

  let request = categoryLoadPromises.get(categoryId);
  if (!request) {
    request = loadHomeCategory(categoryId);
    categoryLoadPromises.set(categoryId, request);
  }

  try {
    const loaded = await request;
    const currentIndex = categories.findIndex((category) => category.id === categoryId);
    if (generation === layoutGeneration && currentIndex >= 0) {
      categories[currentIndex] = loaded;
      loadedCategoryIds.add(categoryId);
    }
    return loaded;
  } finally {
    if (categoryLoadPromises.get(categoryId) === request) {
      categoryLoadPromises.delete(categoryId);
    }
  }
}

function enqueueMutation(task: () => Promise<void>) {
  mutationQueue = mutationQueue.then(task).catch(async (error) => {
    console.error('Failed to persist home layout mutation:', error);
    loadError.value = '首页布局保存失败，已自动重新加载。';
    notifyError(error, '首页布局保存失败');

    try {
      await reloadHomeLayout();
    } catch (reloadError) {
      console.error('Failed to reload home layout after mutation error:', reloadError);
      notifyError(reloadError, '首页布局重新加载失败');
    }
  });

  return mutationQueue;
}

async function loadWorkspaceBackgrounds() {
  sidebarBg.color = '';
  sidebarBg.image = '';
  sidebarBg.video = '';
  sidebarBg.style = undefined;

  if (!window.homeWorkspaceApi) {
    return;
  }

  try {
    const bgState = await window.homeWorkspaceApi.getBackground();
    const s = bgState.sidebar;

    // 旧版 localStorage 迁移只归入 default 配置，避免新配置被旧数据污染。
    if (homeProfileStore.activeProfileKey === 'default') {
      const hasDbSidebar = s.color || s.image || s.video;

      if (!hasDbSidebar) {
        const raw = localStorage.getItem(SIDEBAR_BG_STORAGE_KEY);
        if (raw) {
          const saved = JSON.parse(raw);
          s.color = saved.color || '';
          s.image = saved.image || '';
          s.video = saved.video || '';
          s.style = saved.style;
          await window.homeWorkspaceApi.updateBackground({ sidebar: s });
          localStorage.removeItem(SIDEBAR_BG_STORAGE_KEY);
        }
      }
    }

    sidebarBg.color = s.color || '';
    sidebarBg.image = s.image || '';
    sidebarBg.video = s.video || '';
    sidebarBg.style = s.style as import('../../types/grid').BackgroundStyleConfig | undefined;
  } catch (e) {
    console.warn('[Home] 加载工作区背景失败，使用空背景:', e);
    notifyError(e, '首页背景加载失败');
  }
}

async function initializeHomeLayout(options: { resetActive?: boolean } = {}) {
  ringOpen.value = false;
  isLoading.value = true;
  loadError.value = '';
  reportHomeInit('start');

  try {
    await loadWorkspaceBackgrounds();
    reportHomeInit('workspace-backgrounds');
    await reloadHomeLayout({ resetActive: options.resetActive });
    reportHomeInit('layout-metadata');
    const discarded =
      homeProfileStore.activeProfileKey === 'default' ? discardLegacyLayoutIfNeeded() : false;
    reportHomeInit(discarded ? 'legacy-discarded' : 'legacy-skipped');
  } catch (error) {
    console.error('Failed to initialize home layout:', error);
    loadError.value = '首页布局加载失败。';
    notifyError(error, '首页布局加载失败');
  } finally {
    isLoading.value = false;
    reportHomeInit('ready');
  }
}

async function switchCategory(index: number) {
  if (
    categories.length === 0 ||
    index === activeCategoryIndex.value ||
    index < 0 ||
    index >= categories.length
  ) {
    return;
  }

  if (isTransitioning.value) {
    return;
  }

  const categoryId = categories[index]?.id;
  if (!categoryId) {
    return;
  }

  const requestId = ++categorySwitchRequest;
  try {
    await ensureCategoryLoaded(categoryId);
  } catch (error) {
    console.error(`Failed to load home category ${categoryId}:`, error);
    notifyError(error, '首页分类加载失败');
    return;
  }

  if (requestId !== categorySwitchRequest || categories[index]?.id !== categoryId) {
    return;
  }

  transitionDirection.value = index > activeCategoryIndex.value ? 'down' : 'up';
  // 将新分类加载到隐藏插槽，作为 incoming-page 滑入
  if (activeSlot.value === 'A') {
    slotBIndex.value = index;
  } else {
    slotAIndex.value = index;
  }
  activeCategoryIndex.value = index;
  isTransitioning.value = true;

  clearTimeout(transitionTimer);
  transitionTimer = setTimeout(() => {
    // 动画结束：直接交换角色，视频元素不会被销毁
    activeSlot.value = activeSlot.value === 'A' ? 'B' : 'A';
    isTransitioning.value = false;
  }, 220);
}

function getSlotClasses(slot: 'A' | 'B') {
  const isActive = activeSlot.value === slot;
  const isIncoming = !isActive && isTransitioning.value;
  return {
    'current-page': isActive,
    'incoming-page': isIncoming,
    'slide-in-up': isIncoming && transitionDirection.value === 'up',
    'slide-in-down': isIncoming && transitionDirection.value === 'down',
  };
}

function getSlotStyle(slot: 'A' | 'B'): Record<string, string> {
  const isActive = activeSlot.value === slot;
  const isVisible = isActive || isTransitioning.value;
  return isVisible ? {} : { visibility: 'hidden', pointerEvents: 'none' };
}

function openAddCategoryDialog() {
  newCategoryForm.label = '';
  newCategoryForm.icon = 'iconify:mdi:wrench';
  showAddCategoryDialog.value = true;
}

function closeAddCategoryDialog() {
  showAddCategoryDialog.value = false;
}

function handleAddCategoryDialogChange(event: Event) {
  const detail = (event as CustomEvent<{ open: boolean }>).detail;
  showAddCategoryDialog.value = detail.open;
}

function handleCategoryLabelKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.isComposing) {
    // Closing the dialog restores focus to the ring trigger before the default click.
    event.preventDefault();
    event.stopPropagation();
    confirmAddCategory();
  }
}

function handleCategoryLabelInput(event: Event) {
  newCategoryForm.label = (event as CustomEvent<{ value: string }>).detail.value;
}

function getCategoryListViewport() {
  return categoryListRef.value;
}

function updateCategoryScrollState() {
  const el = getCategoryListViewport();
  if (!el) {
    canScrollCategoryUp.value = false;
    canScrollCategoryDown.value = false;
    return;
  }

  const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
  canScrollCategoryUp.value = el.scrollTop > 4;
  canScrollCategoryDown.value = maxScrollTop - el.scrollTop > 4;
}

function updateSliderPosition() {
  const listEl = categoryListRef.value;
  if (!listEl || categories.length === 0) {
    sliderStyle.visible = false;
    return;
  }

  const buttons = listEl.querySelectorAll('.category-item');
  const activeBtn = buttons[activeCategoryIndex.value] as HTMLElement | undefined;
  if (!activeBtn) {
    sliderStyle.visible = false;
    return;
  }

  sliderStyle.top = activeBtn.offsetTop;
  sliderStyle.height = activeBtn.offsetHeight;
  sliderStyle.visible = true;
}

function scrollCategoryList(direction: 'up' | 'down') {
  const el = getCategoryListViewport();
  if (!el) {
    return;
  }

  const offset = Math.max(88, Math.floor(el.clientHeight * 0.35));
  el.scrollBy({
    top: direction === 'down' ? offset : -offset,
    behavior: 'smooth',
  });
}

function confirmAddCategory() {
  const label = newCategoryForm.label.trim();
  if (!label) {
    return;
  }

  const sortOrder = categories.reduce((max, category) => Math.max(max, category.sortOrder), 0) + 1;
  const newCategory: CategoryItem = {
    id: `category-${Date.now()}`,
    label,
    icon: newCategoryForm.icon || 'iconify:mdi:wrench',
    sortOrder,
    gridItems: [],
  };

  const wasEmpty = categories.length === 0;
  categories.push(newCategory);
  loadedCategoryIds.add(newCategory.id);
  closeAddCategoryDialog();
  if (wasEmpty) {
    resetCategorySelection(true);
    void nextTick(() => {
      updateCategoryScrollState();
      updateSliderPosition();
    });
  } else {
    switchCategory(categories.length - 1);
  }

  void enqueueMutation(async () => {
    await createCategory(newCategory);
  });
}

function handleLayoutChange(categoryId: string, gridItems: GridItem[]) {
  void enqueueMutation(async () => {
    await persistLayout(categoryId, gridItems);
  });
}

function handleItemDeleted(_categoryId: string, itemId: string) {
  void enqueueMutation(async () => {
    await deleteWidget(itemId);
  });
}

function handleItemCreated(
  categoryId: string,
  item: GridItem,
  onPersisted?: () => void,
  pluginSettings?: WidgetSettingChanges
) {
  const generation = layoutGeneration;
  const profile = homeProfileStore.activeProfileKey;
  const isCurrent = () =>
    generation === layoutGeneration && profile === homeProfileStore.activeProfileKey;
  void enqueueMutation(async () => {
    const payload: CreateHomeWidgetPayload = {
      id: item.id,
      categoryId,
      label: item.label,
      icon: item.icon,
      action: item.action ? { ...item.action } : undefined,
      sourceType: item.sourceType,
      widgetType: item.widgetType,
      sizePreset: item.sizePreset,
      widgetConfig: item.widgetConfig ? { ...item.widgetConfig } : undefined,
      responsiveSizes: item.responsiveSizes ? { ...item.responsiveSizes } : undefined,
      col: item.col,
      row: item.row,
      colSpan: item.colSpan,
      rowSpan: item.rowSpan,
      preferredCol: item.preferredCol,
      preferredRow: item.preferredRow,
      priority: item.priority,
      color: item.color,
      backgroundImage: item.backgroundImage,
      backgroundVideo: item.backgroundVideo,
      backgroundStyle: item.backgroundStyle ? { ...item.backgroundStyle } : undefined,
      hidden: item.hidden,
    };
    await persistWidgetCreation(
      async () => {
        await createWidget(payload);
        // 实例落库后才能通过宿主归属校验，首次挂载前写入这张卡片的设置。
        const config = payload.widgetConfig;
        if (
          pluginSettings &&
          config &&
          'pluginId' in config &&
          typeof config.pluginId === 'string'
        ) {
          try {
            await saveWidgetSettings(config.pluginId, item.id, pluginSettings, isCurrent);
          } catch (error) {
            notifyError(error, '卡片已创建，部分设置保存失败，请在编辑组件中重试');
          }
        }
      },
      isCurrent,
      onPersisted
    );
  });
}

function openWallpaperDialog() {
  showCategoryBgPicker.value = false;
  showWallpaperDialog.value = true;
}

function applyWallpaper(selection?: HomeWallpaperSelection) {
  const current = activeCategoryBackground.value;
  const backgroundStyle = { ...current.backgroundStyle };
  if (selection) backgroundStyle.wallpaper = selection;
  else delete backgroundStyle.wallpaper;
  handleCategoryBgConfirm({ ...current, backgroundStyle });
  showWallpaperDialog.value = false;
}

function openCategoryBgPicker() {
  showCategoryBgPicker.value = true;
}

function closeCategoryBgPicker() {
  showCategoryBgPicker.value = false;
}

function handleCategoryBgConfirm(payload: BackgroundConfirmPayload) {
  const cat = activeCategory.value;
  if (!cat) return;

  const background = withThemeBackground(
    {
      type: cat.backgroundVideo ? 'video' : cat.backgroundImage ? 'image' : 'color',
      color: cat.backgroundColor,
      image: cat.backgroundImage,
      video: cat.backgroundVideo,
      backgroundStyle: cat.backgroundStyle,
    },
    appConfigStore.config.appearance.theme,
    {
      type: payload.type,
      color: payload.color ?? '',
      image: payload.image ?? '',
      video: payload.video ?? '',
      backgroundStyle: payload.backgroundStyle ?? {},
    }
  );

  cat.backgroundColor = background.color;
  cat.backgroundImage = background.image;
  cat.backgroundVideo = background.video;
  cat.backgroundStyle = background.backgroundStyle;

  void enqueueMutation(async () => {
    await updateCategoryBackground(cat.id, {
      backgroundColor: cat.backgroundColor,
      backgroundImage: cat.backgroundImage,
      backgroundVideo: cat.backgroundVideo,
      backgroundStyle: cat.backgroundStyle,
    });
  });
}

// ─── 首次挂载：仅初始化数据 ───
onMounted(() => {
  watchWindowPointer();
  void (async () => {
    try {
      await homeProfileStore.loadProfiles();
      reportHomeInit('profiles');
    } catch (error) {
      console.warn('[Home] 首页配置文件初始化失败，继续尝试加载默认布局:', error);
      notifyError(error, '首页配置文件加载失败');
    }
    await initializeHomeLayout();
    profileReloadReady = true;
  })();
});

// ─── 辅助函数：绑定/解绑事件监听 ───
function attachEventListeners() {
  if (!useSidebar) return;
  if (!sidebarResizeObserver) {
    sidebarResizeObserver = new ResizeObserver(() => {
      updateCategoryScrollState();
    });
  }

  window.addEventListener('resize', updateCategoryScrollState);
  void nextTick(() => {
    const viewport = getCategoryListViewport();
    if (viewport) {
      sidebarResizeObserver?.observe(viewport);
    }
    updateCategoryScrollState();
  });
}

function detachEventListeners() {
  sidebarResizeObserver?.disconnect();
  window.removeEventListener('resize', updateCategoryScrollState);
}

// ─── KeepAlive 激活 / 停用 ───
function resumeAllVideos() {
  if (!homeShellRef.value) return;
  const videos = homeShellRef.value.querySelectorAll('video');
  videos.forEach((video) => {
    if (video.paused && video.src) {
      video.play().catch(() => {
        /* 忽略自动播放被阻止的情况 */
      });
    }
  });
}

function pauseAllVideos() {
  if (!homeShellRef.value) return;
  const videos = homeShellRef.value.querySelectorAll('video');
  videos.forEach((video) => {
    if (!video.paused) {
      video.pause();
    }
  });
}

onActivated(() => {
  watchWindowPointer();
  attachEventListeners();
  // 恢复所有背景视频播放
  void nextTick(() => resumeAllVideos());
  // 恢复滑块位置
  void nextTick(updateSliderPosition);
});

onDeactivated(() => {
  unwatchWindowPointer();
  detachEventListeners();
  // 暂停所有背景视频以节省资源
  pauseAllVideos();
});

// ─── 最终销毁时兜底清理 ───
onUnmounted(() => {
  unwatchWindowPointer();
  clearTimeout(transitionTimer);
  detachEventListeners();
  sidebarResizeObserver = null;
});

watch(
  () => categories.length,
  async () => {
    await nextTick();
    updateCategoryScrollState();
    updateSliderPosition();
  }
);

// ─── 监听活跃分类索引变化，更新滑块位置 ───
watch(activeCategoryIndex, async () => {
  await nextTick();
  updateSliderPosition();
});

watch(
  () => homeProfileStore.activeProfileKey,
  (key, previousKey) => {
    if (!profileReloadReady || key === previousKey) {
      return;
    }

    void initializeHomeLayout({ resetActive: true });
  }
);
</script>

<template>
  <div
    class="home-shell"
    :class="{ 'home-shell--pointer-outside': pointerOutside }"
    ref="homeShellRef"
  >
    <div class="home-container">
      <CategoryRing
        v-if="!useSidebar"
        v-model:open="ringOpen"
        v-model:dragging="ringDragging"
        :profile-key="homeProfileStore.activeProfileKey"
        :categories="categories"
        :active-index="activeCategoryIndex"
        :background="sidebarBgStyle"
        :video="activeSidebarBg.video"
        :video-style="sidebarBgVideoStyle"
        @select="switchCategory"
        @add="openAddCategoryDialog"
        @settings="handleSidebarContextMenu"
      />
      <aside class="category-sidebar" v-else @contextmenu="handleSidebarContextMenu">
        <gt-card
          ref="sidebarPanelRef"
          class="sidebar-panel ui-acrylic-surface"
          variant="elevated"
          :bordered="false"
          padding="none"
          radius="none"
          :style="sidebarBgStyle"
        >
          <video
            v-if="activeSidebarBg.video"
            class="sidebar-panel__video"
            :src="activeSidebarBg.video"
            :style="sidebarBgVideoStyle"
            autoplay
            loop
            muted
            playsinline
          />
          <div class="sidebar-heading">
            <span class="sidebar-heading__title">分类导航</span>
          </div>

          <div class="category-list-shell">
            <gt-icon-button
              v-if="canScrollCategoryUp"
              class="category-scroll-btn category-scroll-btn--up"
              size="sm"
              variant="ghost"
              title="向上滚动分类列表"
              aria-label="向上滚动分类列表"
              @gt-click="scrollCategoryList('up')"
            >
              <span class="category-scroll-btn__icon">
                <ChevronIconComponent direction="up" :width="18" :height="18" />
              </span>
            </gt-icon-button>

            <div ref="categoryListRef" class="category-list" @scroll="updateCategoryScrollState">
              <div
                v-if="sliderStyle.visible"
                class="category-slider"
                :style="{
                  transform: `translateY(${sliderStyle.top}px)`,
                  height: `${sliderStyle.height}px`,
                }"
              />
              <gt-button
                v-for="(category, index) in categories"
                :key="category.id"
                class="category-item"
                variant="ghost"
                type="button"
                :active="index === activeCategoryIndex"
                :class="{ active: index === activeCategoryIndex }"
                :title="category.label"
                @gt-click="switchCategory(index)"
              >
                <div class="category-icon">
                  <HomeIcon :icon="category.icon" :label="category.label" :size="26" />
                </div>
                <div class="category-label">{{ category.label }}</div>
              </gt-button>
            </div>

            <gt-icon-button
              v-if="canScrollCategoryDown"
              class="category-scroll-btn category-scroll-btn--down"
              size="sm"
              variant="ghost"
              title="向下滚动分类列表"
              aria-label="向下滚动分类列表"
              @gt-click="scrollCategoryList('down')"
            >
              <span class="category-scroll-btn__icon">
                <ChevronIconComponent direction="down" :width="18" :height="18" />
              </span>
            </gt-icon-button>
          </div>
        </gt-card>
      </aside>

      <section class="home-stage">
        <PluginExtensionHost location="home" />
        <div class="comp-area-wrapper" ref="compAreaWrapper">
          <gt-card
            class="comp-area-panel"
            variant="elevated"
            :bordered="false"
            padding="none"
            radius="none"
          >
            <div v-if="isLoading" class="home-state">
              <gt-state-card
                class="home-state-card"
                state="loading"
                title="首页布局加载中..."
                description="正在恢复你的桌面工作台布局。"
              />
            </div>
            <div v-else-if="!activeSlotCategory" class="home-state">
              <gt-state-card
                class="home-state-card"
                :state="loadError ? 'error' : 'empty'"
                :title="loadError || '暂无首页分类'"
                :description="
                  loadError
                    ? '请稍后重试，或检查布局数据。'
                    : '点击分类按钮添加类别，开始组织你的工具。'
                "
              />
            </div>

            <div
              v-else
              ref="compAreaStageRef"
              class="comp-area-stage"
              :class="{ 'comp-area-stage--wallpaper': wallpaperVisible }"
            >
              <HomeWallpaperSurface
                v-if="wallpaper"
                :source="wallpaper"
                :opacity="activeCategoryBackground.backgroundStyle.opacity"
                @ready="wallpaperReady = $event"
                @configure="openWallpaperDialog"
              />
              <!-- Slot A -->
              <div
                class="comp-area-container"
                :class="getSlotClasses('A')"
                :style="getSlotStyle('A')"
              >
                <HomeWidgetArea
                  v-if="slotACategory"
                  :category="slotACategory"
                  :widgets-active="widgetsActive && activeSlot === 'A'"
                  :layout="homeLayout"
                  :wallpaper-active="wallpaperVisible"
                  :config="gridConfig"
                  @layout-change="handleLayoutChange"
                  @item-deleted="handleItemDeleted"
                  @item-created="handleItemCreated"
                  @change-background="openCategoryBgPicker"
                  @choose-wallpaper="openWallpaperDialog"
                />
              </div>

              <!-- Slot B -->
              <div
                class="comp-area-container"
                :class="getSlotClasses('B')"
                :style="getSlotStyle('B')"
              >
                <HomeWidgetArea
                  v-if="slotBCategory"
                  :category="slotBCategory"
                  :widgets-active="widgetsActive && activeSlot === 'B'"
                  :layout="homeLayout"
                  :wallpaper-active="wallpaperVisible"
                  :config="gridConfig"
                  @layout-change="handleLayoutChange"
                  @item-deleted="handleItemDeleted"
                  @item-created="handleItemCreated"
                  @change-background="openCategoryBgPicker"
                  @choose-wallpaper="openWallpaperDialog"
                />
              </div>
            </div>
          </gt-card>
        </div>
      </section>
    </div>

    <!-- 添加类别对话框 -->
    <gt-dialog
      :open="showAddCategoryDialog"
      class="dialog-container"
      style="--gt-dialog-width: 400px"
      aria-label="添加新类别"
      :close-on-mask="false"
      @gt-open-change="handleAddCategoryDialogChange"
    >
      <div slot="header" class="dialog-header">
        <h3>添加新类别</h3>
        <gt-icon-button
          class="dialog-close-btn"
          variant="ghost"
          size="md"
          shape="square"
          title="关闭"
          @gt-click="closeAddCategoryDialog"
        >
          ✕
        </gt-icon-button>
      </div>

      <div class="dialog-body">
        <gt-field label="类别名称" for="category-label">
          <gt-input
            id="category-label"
            :value="newCategoryForm.label"
            placeholder="请输入类别名称"
            @gt-input="handleCategoryLabelInput"
            @keydown="handleCategoryLabelKeydown"
          />
        </gt-field>
        <gt-field label="图标" for="category-icon">
          <div class="icon-pick-trigger" @click="showCategoryIconPicker = true">
            <div v-if="newCategoryForm.icon" class="icon-pick-trigger__preview">
              <HomeIcon :icon="newCategoryForm.icon" :label="newCategoryForm.label" :size="20" />
              <span class="icon-pick-trigger__label">更换图标</span>
            </div>
            <span v-else class="icon-pick-trigger__placeholder">点击选择图标</span>
            <span class="icon-pick-trigger__arrow" />
          </div>
        </gt-field>

        <IconPicker
          :visible="showCategoryIconPicker"
          v-model="newCategoryForm.icon"
          @close="showCategoryIconPicker = false"
        />
      </div>

      <div slot="footer" class="dialog-footer">
        <gt-button variant="secondary" @gt-click="closeAddCategoryDialog">取消</gt-button>
        <gt-button
          variant="primary"
          :disabled="!newCategoryForm.label.trim()"
          @gt-click="confirmAddCategory"
          >确认</gt-button
        >
      </div>
    </gt-dialog>

    <!-- 类别区域个性化配置 -->
    <UiPersonalizationConfig
      :visible="showCategoryBgPicker"
      :currentBackground="activeCategoryBackground.color"
      :currentBackgroundImage="activeCategoryBackground.image"
      :currentBackgroundVideo="activeCategoryBackground.video"
      :currentBackgroundStyle="activeCategoryBackground.backgroundStyle"
      :preview-width="categoryBgPreviewSize.width"
      :preview-height="categoryBgPreviewSize.height"
      @close="closeCategoryBgPicker"
      @confirm="handleCategoryBgConfirm"
    >
      <template v-if="wallpaperAvailable" #additional-action>
        <UiButton size="sm" variant="ghost" @click="openWallpaperDialog">Wallpaper Engine</UiButton>
      </template>
    </UiPersonalizationConfig>
    <HomeWallpaperDialog
      v-if="showWallpaperDialog"
      :current="wallpaper"
      @close="showWallpaperDialog = false"
      @confirm="applyWallpaper"
    />

    <!-- 侧边栏个性化配置 -->
    <UiPersonalizationConfig
      :visible="showSidebarBgPicker"
      :currentBackground="activeSidebarBg.color"
      :currentBackgroundImage="activeSidebarBg.image"
      :currentBackgroundVideo="activeSidebarBg.video"
      :currentBackgroundStyle="activeSidebarBg.backgroundStyle"
      :preview-width="sidebarBgPreviewSize.width"
      :preview-height="sidebarBgPreviewSize.height"
      @close="showSidebarBgPicker = false"
      @confirm="handleSidebarBgConfirm"
    />
  </div>
</template>

<style lang="scss">
@use './home.scss';
</style>
