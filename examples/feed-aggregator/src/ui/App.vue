<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useWidget } from '@guyantools/plugin-sdk/vue';
import type { AggregatorStore } from '../store';
import type { ActivePageView, SourceKind } from '../types';
import HomeFeedPage from './HomeFeedPage.vue';
import SourceFeedPage from './SourceFeedPage.vue';
import SettingsPage from './SettingsPage.vue';
import Icon, { type IconName } from './Icon.vue';

const props = defineProps<{
  store: AggregatorStore;
}>();

const activeView = ref<ActivePageView>({ kind: 'home' });
const widget = useWidget();
const compact = computed(() => widget.width <= 700);
const sidebarCollapsed = computed(() => props.store.state.layout.sidebarCollapsed);
const sidebarToggleLabel = computed(() =>
  sidebarCollapsed.value ? '展开信息源栏' : '收起信息源栏'
);
const sourceFormKey = ref(0);
const targetArticle = widget.pageTarget
  ? props.store.state.items.find((item) => item.id === widget.pageTarget)
  : undefined;
const pendingArticleId = ref(targetArticle?.id);
if (targetArticle) activeView.value = { kind: 'source', sourceId: targetArticle.sourceId };

const activeSource = computed(() => {
  const view = activeView.value;
  if (view.kind !== 'source') return null;
  return props.store.state.sources.find((s) => s.id === view.sourceId) ?? null;
});

// 如果当前正在查看的信息源被删除，自动回退到主页聚合页
watch([activeView, activeSource], ([view, source]) => {
  if (view.kind === 'source' && !source) {
    activeView.value = { kind: 'home' };
  }
});

function goHome() {
  pendingArticleId.value = undefined;
  activeView.value = { kind: 'home' };
}

function goSource(sourceId: string) {
  pendingArticleId.value = undefined;
  activeView.value = { kind: 'source', sourceId };
}

function goSettings(editSourceId?: string) {
  pendingArticleId.value = undefined;
  activeView.value = { kind: 'settings', tab: 'sources', editSourceId };
}

function addSource() {
  sourceFormKey.value += 1;
  goSettings();
}

function kindIcon(kind: SourceKind): IconName {
  if (kind === 'rss') return 'rss';
  if (kind === 'web-html') return 'globe';
  return 'braces';
}
</script>

<template>
  <main class="fa-shell" data-ui-components="guyantools">
    <div class="fa-layout" :data-sidebar-collapsed="sidebarCollapsed ? 'true' : 'false'">
      <nav class="fa-sidebar" aria-label="信息源聚合导航">
        <div class="fa-brand">
          <span v-if="!sidebarCollapsed" class="fa-brand__mark">
            <Icon name="rss" />
          </span>
          <h1 v-if="!sidebarCollapsed">信息源聚合</h1>
          <gt-icon-button
            class="fa-panel-toggle"
            variant="ghost"
            size="sm"
            data-action-key="toggle-sidebar"
            :aria-label="sidebarToggleLabel"
            :aria-expanded="!sidebarCollapsed"
            :title="sidebarToggleLabel"
            @click="store.setPanelCollapsed('sidebarCollapsed', !sidebarCollapsed)"
          >
            <Icon :name="sidebarCollapsed ? 'chevron-right' : 'chevron-left'" />
          </gt-icon-button>
        </div>

        <gt-button
          v-if="!sidebarCollapsed"
          class="fa-nav-item fa-nav-item--home"
          variant="ghost"
          size="sm"
          block
          :active="activeView.kind === 'home'"
          :aria-current="activeView.kind === 'home' ? 'page' : undefined"
          data-action-key="nav-home"
          @click="goHome"
        >
          <Icon name="home" slot="prefix" />
          <span class="fa-nav-label">
            <span class="fa-nav-item__label">聚合</span>
            <gt-badge v-if="store.totalUnreadCount.value > 0" class="fa-count">
              {{ store.totalUnreadCount.value }}
            </gt-badge>
          </span>
        </gt-button>

        <div v-if="!sidebarCollapsed" class="fa-nav-sources">
          <div class="fa-nav-section">
            <span>信息源</span>
            <gt-icon-button
              class="fa-icon-btn"
              variant="ghost"
              size="sm"
              data-action-key="nav-add-source"
              aria-label="新增信息源"
              title="新增信息源"
              @click="addSource"
            >
              <Icon name="plus" />
            </gt-icon-button>
          </div>

          <gt-scrollbar
            class="fa-source-scroll"
            size="6"
            smooth-wheel="true"
            :x="compact ? 'true' : 'false'"
            :y="compact ? 'false' : 'true'"
          >
            <ul class="fa-source-nav">
              <li v-for="src in store.state.sources" :key="src.id">
                <gt-button
                  class="fa-nav-item"
                  variant="ghost"
                  size="sm"
                  block
                  :active="activeSource?.id === src.id"
                  :title="src.name"
                  :aria-current="activeSource?.id === src.id ? 'page' : undefined"
                  :data-action-key="'nav-source-' + src.id"
                  @click="goSource(src.id)"
                >
                  <span class="fa-nav-label">
                    <span class="fa-dot" :style="{ backgroundColor: src.color }" />
                    <span class="fa-nav-item__label">{{ src.name }}</span>
                    <gt-badge v-if="!src.enabled" class="fa-badge">停用</gt-badge>
                    <gt-badge
                      v-else-if="src.lastStatus === 'error'"
                      class="fa-badge fa-badge--error"
                    >
                      异常
                    </gt-badge>
                    <gt-badge
                      v-else-if="(store.unreadCountBySource.value[src.id] ?? 0) > 0"
                      class="fa-badge fa-count"
                    >
                      {{ store.unreadCountBySource.value[src.id] }}
                    </gt-badge>
                    <span v-else class="fa-nav-kind">
                      <Icon :name="kindIcon(src.kind)" />
                    </span>
                  </span>
                </gt-button>
              </li>
            </ul>
          </gt-scrollbar>
        </div>

        <gt-button
          v-if="!sidebarCollapsed"
          class="fa-nav-item fa-nav-item--settings"
          variant="ghost"
          size="sm"
          block
          :active="activeView.kind === 'settings'"
          :aria-current="activeView.kind === 'settings' ? 'page' : undefined"
          data-action-key="nav-settings"
          @click="goSettings()"
        >
          <Icon name="settings" slot="prefix" />
          <span class="fa-nav-item__label">设置</span>
        </gt-button>
      </nav>

      <section class="fa-workspace">
        <div
          v-if="
            !store.state.networkOnline ||
            store.state.storageWarning ||
            store.state.errorBanner ||
            store.state.statusBanner
          "
          class="fa-feedback"
        >
          <p v-if="!store.state.networkOnline" class="fa-notice fa-notice--warn" role="status">
            当前离线，可以继续阅读已缓存的文章。
          </p>
          <p v-if="store.state.storageWarning" class="fa-notice fa-notice--warn" role="status">
            {{ store.state.storageWarning }}
          </p>
          <p v-if="store.state.errorBanner" class="fa-notice fa-notice--error" role="alert">
            {{ store.state.errorBanner }}
          </p>
          <p v-else-if="store.state.statusBanner" class="fa-notice" role="status">
            {{ store.state.statusBanner }}
          </p>
        </div>

        <HomeFeedPage
          v-if="activeView.kind === 'home'"
          :store="store"
          :on-open-source="goSource"
          :on-open-settings="addSource"
        />

        <SourceFeedPage
          v-else-if="activeView.kind === 'source' && activeSource"
          :key="activeSource.id"
          :store="store"
          :source="activeSource"
          :initial-article-id="pendingArticleId"
          :on-edit-source="(id) => goSettings(id)"
          :on-open-source="goSource"
        />

        <SettingsPage
          v-else
          :key="sourceFormKey"
          :store="store"
          :initial-tab="activeView.kind === 'settings' ? activeView.tab : 'sources'"
          :initial-edit-source-id="
            activeView.kind === 'settings' ? activeView.editSourceId : undefined
          "
          :on-open-source="goSource"
          :on-open-home="goHome"
        />
      </section>
    </div>
  </main>
</template>
