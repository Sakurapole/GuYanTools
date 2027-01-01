<script setup lang="ts">
import PluginExtensionHost from '@/windows/shared/PluginExtensionHost.vue';
import { useElementSize } from '@vueuse/core';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppNotificationHost from './components/AppNotificationHost.vue';
import { useInAppNotificationStore } from './stores/in_app_notification_store';
import type { NotificationPayload } from '@/contracts/notification';
import ConfirmDialog from './components/ui/ConfirmDialog.vue';
import WorkerRunDialog from './components/WorkerRunDialog.vue';
import GlobalContextMenu from './components/ui/GlobalContextMenu.vue';
import MainWindowPluginItem from './components/MainWindowPluginItem.vue';
import { useScreenshotStore } from './stores/screenshot_store';
import ScreenshotCapturePanel from './components/screenshot/ScreenshotCapturePanel.vue';
import UiIconButton from './components/ui/UiIconButton.vue';
import TextPromptDialog from './components/ui/TextPromptDialog.vue';
import Sidebar from './components/sidebar/sidebar.vue';
import Topbar from './components/topbar/topbar.vue';
import TrayContextMenu from './components/TrayContextMenu.vue';
import WebViewKeepAlive from './components/webview/WebViewKeepAlive.vue';
import {
  cancelScheduledPageSnapshot,
  captureMissingPageSnapshot,
  invalidatePageSnapshots,
  schedulePageSnapshot,
} from './composables/useTabSnapshot';
import { useWebviewStore } from './stores/webview_store';
import { useAppConfigStore } from './stores/app_config_store';
import { getPageCardRadiusStyle, getPageKeepAlive } from './page_management';
import { getRouteLoadingProgress } from './route_loading_progress';
import { resolveRouteViewKey } from './route_view_key';
import { installCardNavigation } from './widgets/home/cardNavigation';
import {
  WORKSPACE_WINDOW_DEFINITIONS,
  type WorkspaceDetachedWindowState,
  type WorkspaceWindowContext,
  type WorkspaceWindowKey,
} from '@/contracts/workspace_window';

const { ipcRenderer } = window;
const router = useRouter();
const route = useRoute();
const pageContainerRef = ref<HTMLElement | null>(null);
const { width: containerWidth, height: containerHeight } = useElementSize(pageContainerRef);
let removeNavigationListener: (() => void) | undefined;
const webviewStore = useWebviewStore();
const appConfigStore = useAppConfigStore();
const pageCardRadiusStyle = computed(() =>
  getPageCardRadiusStyle(resolveRouteViewKey(route), appConfigStore.config.pageManagement)
);
const screenshot = useScreenshotStore();
const inAppNotifications = useInAppNotificationStore();
const removeCardNavigation = installCardNavigation(router, () => pageContainerRef.value);
const firstVisitProgressVisible = ref(false);
const firstVisitProgress = ref(0);
const workspaceWindowState = ref<WorkspaceDetachedWindowState>({ detached: {} });
const workspaceWindowContext = ref<WorkspaceWindowContext>({ role: 'main' });
let routeRenderTimer: number | undefined;
let routeFirstVisitTimer: number | undefined;
let routeProgressInterval: number | undefined;
let overnightSnapshotTimer: number | undefined;
let initialSnapshotTimer: number | undefined;
let removeWorkspaceWindowStateListener: (() => void) | undefined;
let removePluginInAppNotificationListener: (() => void) | undefined;
let routeFirstVisitStartedAt = 0;
const visitedPagePaths = new Set<string>();
const initialViewKey = resolveRouteViewKey(route);
if (initialViewKey && initialViewKey !== '/') {
  visitedPagePaths.add(initialViewKey);
}

/** 新窗口弹窗模式：隐藏顶栏和侧栏 */
const isPopupMode = computed(() => route.query.popup === '1');
/** 页面自带标题栏（如脚本编辑器），popup 模式下跳过 App 自带的标题栏 */
const hasSelfTitlebar = computed(() => false);
const detachedRouteKey = computed<WorkspaceWindowKey | null>(() => {
  const matched = Object.values(WORKSPACE_WINDOW_DEFINITIONS).find(
    (definition) => definition.route === route.path
  );
  return matched?.key ?? null;
});
const isDetachedWindow = computed(() => workspaceWindowContext.value.role === 'detached');
const isCurrentPageDetached = computed(
  () =>
    workspaceWindowContext.value.role === 'main' &&
    Boolean(detachedRouteKey.value && workspaceWindowState.value.detached[detachedRouteKey.value])
);
const isMusicAutoHideTopbar = computed(
  () => route.path === '/music' && !isPopupMode.value && !isCurrentPageDetached.value
);
const musicTopbarRevealed = ref(false);
const musicTopbarFocused = ref(false);
let musicTopbarHideTimer: number | undefined;

function revealMusicTopbar() {
  window.clearTimeout(musicTopbarHideTimer);
  if (isMusicAutoHideTopbar.value) musicTopbarRevealed.value = true;
}

function scheduleHideMusicTopbar() {
  window.clearTimeout(musicTopbarHideTimer);
  if (!isMusicAutoHideTopbar.value || musicTopbarFocused.value) return;
  musicTopbarHideTimer = window.setTimeout(() => {
    if (!musicTopbarFocused.value) musicTopbarRevealed.value = false;
  }, 260);
}

function handleMusicTopbarFocusOut(event: FocusEvent) {
  const next = event.relatedTarget;
  if (!(next instanceof Node) || !(event.currentTarget as HTMLElement).contains(next)) {
    musicTopbarFocused.value = false;
    scheduleHideMusicTopbar();
  }
}

watch(isMusicAutoHideTopbar, () => {
  window.clearTimeout(musicTopbarHideTimer);
  musicTopbarFocused.value = false;
  musicTopbarRevealed.value = false;
});
const currentDetachedDefinition = computed(() =>
  detachedRouteKey.value ? WORKSPACE_WINDOW_DEFINITIONS[detachedRouteKey.value] : null
);

function markRouteRenderBusy() {
  const root = document.documentElement;
  root.classList.add('app-rendering-busy');
  window.clearTimeout(routeRenderTimer);
  routeRenderTimer = window.setTimeout(() => {
    root.classList.remove('app-rendering-busy');
  }, 700);
}

function beginFirstVisitLoad() {
  routeFirstVisitStartedAt = window.performance.now();
  firstVisitProgress.value = 0;
  firstVisitProgressVisible.value = true;
  window.clearTimeout(routeFirstVisitTimer);
  window.clearInterval(routeProgressInterval);
  routeProgressInterval = window.setInterval(() => {
    const elapsed = window.performance.now() - routeFirstVisitStartedAt;
    firstVisitProgress.value = getRouteLoadingProgress(elapsed);
  }, 50);
}

function endFirstVisitLoad() {
  if (!firstVisitProgressVisible.value) return;

  window.clearInterval(routeProgressInterval);
  routeProgressInterval = undefined;
  firstVisitProgress.value = 100;

  const elapsed = window.performance.now() - routeFirstVisitStartedAt;
  const remainingVisibleTime = Math.max(180, 220 - elapsed);
  window.clearTimeout(routeFirstVisitTimer);
  routeFirstVisitTimer = window.setTimeout(() => {
    firstVisitProgressVisible.value = false;
    firstVisitProgress.value = 0;
  }, remainingVisibleTime);
}

function resetFirstVisitLoad() {
  window.clearTimeout(routeFirstVisitTimer);
  window.clearInterval(routeProgressInterval);
  routeProgressInterval = undefined;
  firstVisitProgressVisible.value = false;
  firstVisitProgress.value = 0;
}

async function openCurrentPageDetached() {
  if (!detachedRouteKey.value) return;
  workspaceWindowState.value =
    (await window.workspaceWindowApi?.openDetached(detachedRouteKey.value, {
      routeOverride: route.fullPath,
    })) ?? workspaceWindowState.value;
}

async function openDetachedRouteFromDetachedWindow(key: WorkspaceWindowKey, fullPath: string) {
  workspaceWindowState.value =
    (await window.workspaceWindowApi?.openDetached(key, { routeOverride: fullPath })) ??
    workspaceWindowState.value;
}

async function returnDetachedPageToMain() {
  const key = workspaceWindowContext.value.detachedKey ?? detachedRouteKey.value;
  if (!key) return;
  workspaceWindowState.value =
    (await window.workspaceWindowApi?.returnToMain(key)) ?? workspaceWindowState.value;
}

let removeBeforeEach: (() => void) | undefined;
let removeAfterEach: (() => void) | undefined;
let removeRouterError: (() => void) | undefined;
removeBeforeEach = router.beforeEach(async (to, from) => {
  if (workspaceWindowContext.value.role === 'detached' && from.query.detached) {
    const targetDefinition = Object.values(WORKSPACE_WINDOW_DEFINITIONS).find(
      (definition) => definition.route === to.path
    );
    if (targetDefinition) {
      void openDetachedRouteFromDetachedWindow(targetDefinition.key, to.fullPath);
    }
    return false;
  }

  const toViewKey = resolveRouteViewKey(to);
  const fromViewKey = resolveRouteViewKey(from);
  const isSameViewShell = toViewKey === fromViewKey;

  if (!isSameViewShell && to.fullPath !== from.fullPath) {
    await captureMissingPageSnapshot(
      from.fullPath,
      () => router.currentRoute.value.fullPath === from.fullPath
    );
  }

  if (isSameViewShell) {
    resetFirstVisitLoad();
    return;
  }

  markRouteRenderBusy();
  const isFirstPageVisit =
    toViewKey !== fromViewKey && toViewKey !== '/' && !visitedPagePaths.has(toViewKey);
  if (isFirstPageVisit) {
    beginFirstVisitLoad();
  } else {
    resetFirstVisitLoad();
  }
});

removeAfterEach = router.afterEach((to, from, failure) => {
  const toViewKey = resolveRouteViewKey(to);
  const fromViewKey = resolveRouteViewKey(from);
  if (!failure && toViewKey && toViewKey !== '/') {
    visitedPagePaths.add(toViewKey);
  }

  if (failure) {
    resetFirstVisitLoad();
  } else if (toViewKey !== fromViewKey) {
    endFirstVisitLoad();
    schedulePageSnapshot(
      to.fullPath,
      650,
      () => router.currentRoute.value.fullPath === to.fullPath
    );
  } else {
    resetFirstVisitLoad();
  }
});

removeRouterError = router.onError(() => {
  resetFirstVisitLoad();
});

function scheduleCurrentPageSnapshot() {
  const current = router.currentRoute.value;
  schedulePageSnapshot(
    current.fullPath,
    0,
    () => router.currentRoute.value.fullPath === current.fullPath
  );
}

watch(
  [
    () => appConfigStore.config.appearance.theme,
    () => appConfigStore.config.appearance.surfaceMode,
    () => appConfigStore.config.appearance.cardRadius,
  ],
  () => {
    invalidatePageSnapshots();
    scheduleCurrentPageSnapshot();
  }
);

watch(
  () => appConfigStore.config.pageManagement.pages,
  (pages, previous) => {
    for (const path of new Set([...Object.keys(previous), ...Object.keys(pages)])) {
      if (pages[path]?.cardRadius === previous[path]?.cardRadius) continue;
      invalidatePageSnapshots(path);
      if (path === resolveRouteViewKey(route)) scheduleCurrentPageSnapshot();
    }
  }
);

onMounted(() => {
  removePluginInAppNotificationListener = ipcRenderer?.on(
    'plugin-host:in-app-notification',
    (payload: NotificationPayload) => {
      if (!payload || typeof payload.message !== 'string') return;
      inAppNotifications.notify(payload);
    }
  );
  removeNavigationListener = ipcRenderer?.on('plugin-host:navigate', (route: string) => {
    void router.push(route);
    ipcRenderer?.send('plugin-host:navigate-complete');
  });

  // 保留页面预览快照，但只在首屏稳定后的浏览器空闲期生成，避免参与启动和路由切换。
  initialSnapshotTimer = window.setTimeout(scheduleCurrentPageSnapshot, 2200);
  // 夜间保留快照更新，但仅在 00:00-06:00 且页面空闲时排队，不参与白天交互。
  overnightSnapshotTimer = window.setInterval(
    () => {
      const hour = new Date().getHours();
      if (hour >= 0 && hour < 6) {
        scheduleCurrentPageSnapshot();
      }
    },
    10 * 60 * 1000
  );

  void window.workspaceWindowApi?.getState().then((state) => {
    workspaceWindowState.value = state;
  });
  void window.workspaceWindowApi?.getContext().then((context) => {
    workspaceWindowContext.value = context;
  });
  removeWorkspaceWindowStateListener = window.workspaceWindowApi?.onStateChanged((state) => {
    workspaceWindowState.value = state;
  });
});

onBeforeUnmount(() => {
  removePluginInAppNotificationListener?.();
  removePluginInAppNotificationListener = undefined;
  removeNavigationListener?.();
  removeWorkspaceWindowStateListener?.();
  removeBeforeEach?.();
  removeAfterEach?.();
  removeRouterError?.();
  removeCardNavigation();
  window.clearTimeout(routeRenderTimer);
  window.clearTimeout(routeFirstVisitTimer);
  window.clearInterval(routeProgressInterval);
  window.clearInterval(overnightSnapshotTimer);
  window.clearTimeout(initialSnapshotTimer);
  window.clearTimeout(musicTopbarHideTimer);
  cancelScheduledPageSnapshot();
  document.documentElement.classList.remove('app-rendering-busy');
});
</script>

<template>
  <div class="app-shell" :class="{ 'app-shell--popup': isPopupMode }">
    <!-- 弹窗模式：精简标题栏（ScriptEditor 等自带标题栏的页面跳过） -->
    <div v-if="isPopupMode && !hasSelfTitlebar" class="popup-titlebar">
      <div class="popup-titlebar__title">
        {{ route.meta.title || '网页' }}
      </div>
      <div class="popup-titlebar__drag" />
      <div class="popup-titlebar__actions">
        <UiIconButton
          v-if="isDetachedWindow"
          class="popup-titlebar__btn popup-titlebar__return"
          size="sm"
          variant="ghost"
          title="回到主窗口"
          @click="returnDetachedPageToMain"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path
              d="M5 2 1.5 5.5 5 9M2 5.5h8"
              stroke="currentColor"
              stroke-width="1.4"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </UiIconButton>
        <UiIconButton
          class="popup-titlebar__btn"
          size="sm"
          variant="ghost"
          title="最小化"
          @click="ipcRenderer.send('window:minimize')"
        >
          <svg width="10" height="1" viewBox="0 0 10 1">
            <line x1="0" y1="0.5" x2="10" y2="0.5" stroke="currentColor" stroke-width="1" />
          </svg>
        </UiIconButton>
        <UiIconButton
          class="popup-titlebar__btn"
          size="sm"
          variant="ghost"
          title="最大化"
          @click="ipcRenderer.send('window:maximize')"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <rect
              x="0.5"
              y="0.5"
              width="9"
              height="9"
              rx="1"
              stroke="currentColor"
              stroke-width="1"
            />
          </svg>
        </UiIconButton>
        <UiIconButton
          class="popup-titlebar__btn popup-titlebar__btn--close"
          size="sm"
          variant="ghost"
          title="关闭"
          @click="ipcRenderer.send('window:close')"
        >
          <svg width="10" height="10" viewBox="0 0 10 10">
            <path
              d="M1 1l8 8M9 1l-8 8"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
          </svg>
        </UiIconButton>
      </div>
    </div>
    <div
      v-if="isMusicAutoHideTopbar"
      class="music-topbar-hotzone"
      aria-hidden="true"
      @pointerenter="revealMusicTopbar"
      @mouseenter="revealMusicTopbar"
    />
    <div
      v-if="!isPopupMode"
      class="topbar-shell"
      :class="{
        'topbar-shell--auto-hide': isMusicAutoHideTopbar,
        'topbar-shell--revealed': isMusicAutoHideTopbar && musicTopbarRevealed,
      }"
      @mouseenter="revealMusicTopbar"
      @mouseleave="scheduleHideMusicTopbar"
      @focusin="
        musicTopbarFocused = true;
        revealMusicTopbar();
      "
      @focusout="handleMusicTopbarFocusOut"
    >
      <Topbar
        :acrylic-overlay="isMusicAutoHideTopbar"
        :can-detach-current-page="Boolean(detachedRouteKey && !isCurrentPageDetached)"
        :detached-page-title="currentDetachedDefinition?.title ?? ''"
        @detach-current-page="openCurrentPageDetached"
      />
    </div>
    <div class="page-container" ref="pageContainerRef">
      <Sidebar
        v-if="!isPopupMode"
        :parent-height="containerHeight"
        :parent-width="containerWidth"
      />
      <PluginExtensionHost v-if="!isPopupMode" location="sidebar.left" />
      <div class="page-router-viewport" :style="pageCardRadiusStyle">
        <div
          v-show="firstVisitProgressVisible"
          class="page-first-visit-progress"
          role="progressbar"
          aria-label="页面加载进度"
          :aria-valuenow="firstVisitProgress"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <div
            class="page-first-visit-progress__bar"
            :style="{ width: firstVisitProgress + '%' }"
          />
        </div>
        <section
          v-if="isCurrentPageDetached && currentDetachedDefinition"
          class="workspace-detached-placeholder"
        >
          <div class="workspace-detached-placeholder__panel">
            <div class="workspace-detached-placeholder__eyebrow">独立窗口</div>
            <h2>当前页面已独立显示</h2>
            <p>
              {{ currentDetachedDefinition.title }} 已在独立窗口中打开。主窗口可以继续查看其它页面。
            </p>
            <button
              class="workspace-detached-placeholder__button"
              type="button"
              @click="returnDetachedPageToMain"
            >
              回到主窗口
            </button>
          </div>
        </section>
        <router-view v-slot="{ Component, route }">
          <KeepAlive
            v-if="
              getPageKeepAlive(
                resolveRouteViewKey(route),
                appConfigStore.config.pageManagement,
                route.meta.keepAlive === true
              ) && !isCurrentPageDetached
            "
          >
            <component
              :is="Component"
              :key="resolveRouteViewKey(route)"
              v-show="!webviewStore.hasActiveInstance"
            />
          </KeepAlive>
          <component
            v-else-if="!isCurrentPageDetached"
            :is="Component"
            :key="resolveRouteViewKey(route)"
            v-show="!webviewStore.hasActiveInstance"
          />
        </router-view>
      </div>
      <!-- WebView 保活容器：与 router-view 平级 -->
      <WebViewKeepAlive v-if="!isPopupMode" />
      <PluginExtensionHost v-if="!isPopupMode" location="sidebar.right" />
    </div>
    <PluginExtensionHost v-if="!isPopupMode" location="statusbar" />
    <GlobalContextMenu />
    <ConfirmDialog />
    <WorkerRunDialog />
    <TextPromptDialog />
    <!-- Tray context menu (custom renderer-side popup) -->
    <TrayContextMenu />
    <AppNotificationHost :popup="isPopupMode" />
    <PluginExtensionHost v-if="!isPopupMode" v-slot="{ items }" location="main.floating">
      <div
        v-if="items.length"
        v-show="!screenshot.capturing && !screenshot.panelOpen"
        class="main-window-extensions"
        role="group"
        aria-label="主窗口插件"
      >
        <MainWindowPluginItem
          v-for="(item, index) in items"
          :key="JSON.stringify([item.pluginId, item.id])"
          :item="item"
          :fallback-index="index"
        />
      </div>
    </PluginExtensionHost>
    <ScreenshotCapturePanel v-if="!isPopupMode" />
  </div>
</template>

<style lang="scss">
@use './assets/foundation.scss';
@use './assets/theme.scss';
@use './assets/patterns.scss';
@use './assets/motion.scss';
@use './assets/tooltip.scss';
@use './assets/app.scss';
@import '@guyantools/ui-core/tokens.css';
@import '@guyantools/ui-core/overlay.css';

.logo {
  height: 6em;
  padding: 1.5em;
  will-change: filter;
  transition: filter 300ms;
}

.logo:hover {
  filter: drop-shadow(0 0 2em rgba(102, 204, 255, 0.6));
}

.logo.vue:hover {
  filter: drop-shadow(0 0 2.4em rgba(102, 204, 255, 0.85));
}

/* ─── 弹窗模式标题栏 ─── */
.popup-titlebar {
  display: flex;
  align-items: center;
  height: 32px;
  flex-shrink: 0;
  background: var(--ui-surface-elevated);
  border-bottom: 1px solid var(--ui-border-subtle);
}

.popup-titlebar__title {
  padding: 0 12px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-app-region: drag;
  flex-shrink: 0;
}

.popup-titlebar__drag {
  flex: 1;
  height: 100%;
  -webkit-app-region: drag;
}

.popup-titlebar__actions {
  display: flex;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

:is(gt-icon-button).popup-titlebar__btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 32px;
  border-radius: 0;
  border: none;
  background: transparent;
  color: var(--ui-text-secondary);
  cursor: pointer;
  transition:
    background 0.15s,
    color 0.15s;

  &:hover:not(:disabled) {
    background: rgba(128, 128, 128, 0.12);
    color: var(--ui-text-secondary);
    transform: none;
  }

  &:active:not(:disabled) {
    transform: none;
  }

  svg {
    fill: none;
    stroke: currentColor;
  }

  &.popup-titlebar__btn--close:hover:not(:disabled) {
    background: #e81123;
    color: #fff;
  }
}

.page-first-visit-progress {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  z-index: var(--ui-z-sticky);
  overflow: hidden;
  pointer-events: none;
  background: color-mix(in srgb, var(--primary-color) 10%, transparent);
}

.page-first-visit-progress__bar {
  width: 0;
  height: 100%;
  border-radius: var(--ui-radius-full);
  background: var(--primary-color);
  transition: width 70ms linear;
}

.workspace-detached-placeholder__button {
  min-height: 30px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--ui-border-subtle) 82%, transparent);
  border-radius: 7px;
  color: var(--ui-text-secondary);
  background: color-mix(in srgb, var(--ui-surface-panel) 88%, transparent);
  font: inherit;
  font-size: var(--ui-font-size-xs);
  font-weight: 700;
  cursor: pointer;
  pointer-events: auto;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}

.workspace-detached-placeholder__button:hover {
  border-color: color-mix(in srgb, var(--ui-primary-color) 42%, var(--ui-border-subtle));
  color: var(--ui-text-primary);
  background: color-mix(in srgb, var(--ui-primary-color) 9%, var(--ui-surface-panel));
}

.workspace-detached-placeholder {
  display: grid;
  min-height: 100%;
  place-items: center;
  padding: 32px;
  color: var(--ui-text-primary);
}

.workspace-detached-placeholder__panel {
  display: grid;
  width: min(440px, 100%);
  gap: 10px;
  justify-items: start;
  padding: 22px;
  border: 1px solid color-mix(in srgb, var(--ui-border-subtle) 84%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--ui-surface-panel) 72%, transparent);
}

.workspace-detached-placeholder__eyebrow {
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 750;
}

.workspace-detached-placeholder h2 {
  margin: 0;
  font-size: 1.05rem;
  line-height: 1.35;
}

.workspace-detached-placeholder p {
  margin: 0;
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-sm);
  line-height: 1.6;
}

.topbar-shell {
  position: relative;
  flex: 0 0 auto;
}

.topbar-shell--auto-hide {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: var(--ui-z-topbar);
  transform: translateY(-100%);
  opacity: 0;
  pointer-events: none;
  transition:
    transform 280ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 220ms ease;
}

.topbar-shell--auto-hide.topbar-shell--revealed {
  transform: translateY(0);
  opacity: 1;
  pointer-events: auto;
}

.music-topbar-hotzone {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 8px;
  z-index: calc(var(--ui-z-topbar) - 1);
  background: transparent;
  -webkit-app-region: no-drag;
}

// One snapshot surface for every page. Only its images move, so the live
// route always occupies the entire viewport, including while KeepAlive swaps.
html[data-home-card-transition] {
  &::view-transition-group(home-card-page) {
    z-index: 2;
    animation-duration: 400ms;
    animation-timing-function: cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  &::view-transition-image-pair(home-card-page) {
    isolation: isolate;
    overflow: hidden;
  }

  &::view-transition-old(home-card-page),
  &::view-transition-new(home-card-page) {
    height: 100%;
    object-fit: cover;
    mix-blend-mode: normal;
  }

  &::view-transition-old(home-card-page) {
    animation: page-card-fade 130ms ease-out 60ms both;
  }

  &::view-transition-new(home-card-page) {
    animation: page-card-fade 160ms ease-in reverse both;
  }

  &::view-transition-old(root) {
    z-index: 0;
  }
  &::view-transition-new(root) {
    z-index: 1;
  }

  &[data-home-card-transition='open'] {
    &::view-transition-old(root) {
      z-index: 1;
    }
    &::view-transition-new(root) {
      z-index: 0;
    }
  }

  &[data-home-card-transition='return'] {
    &::view-transition-old(home-card-page) {
      animation-delay: 205ms;
    }
    &::view-transition-new(home-card-page) {
      animation-delay: 145ms;
    }
  }

  &[data-home-card-transition='switch'] {
    &::view-transition-group(home-card-page) {
      animation-duration: 300ms;
    }
    &::view-transition-old(home-card-page) {
      animation: page-card-recede 240ms var(--ui-motion-ease-standard) both;
    }
    &::view-transition-new(home-card-page) {
      animation: page-card-arrive 300ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
    }
  }
}

@keyframes page-card-fade {
  to {
    opacity: 0;
  }
}

@keyframes page-card-recede {
  to {
    transform: scale(0.96);
    opacity: 0;
    border-radius: var(--ui-layout-card-radius, 12px);
  }
}

@keyframes page-card-arrive {
  from {
    transform: translateY(2%) scale(0.9);
    opacity: 0;
    border-radius: var(--ui-layout-card-radius, 12px);
  }
  60% {
    opacity: 1;
  }
  to {
    transform: none;
    opacity: 1;
    border-radius: 0;
  }
}

.main-window-extensions {
  position: fixed;
  inset: 0;
  z-index: calc(var(--ui-z-sticky) + 8);
  overflow: visible;
  pointer-events: none;

  // Electron 会从标题栏扣除整个 no-drag 矩形，即使容器设置了 pointer-events: none。
  > .main-window-plugin {
    -webkit-app-region: no-drag;
  }
}
</style>
