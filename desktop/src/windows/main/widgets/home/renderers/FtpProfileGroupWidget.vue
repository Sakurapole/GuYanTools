<script lang="ts" setup>
import { openCardPage } from '../cardNavigation';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { FtpProfile, FtpSessionFolder } from '@/contracts/ftp';
import { resolveWidgetSizeTier } from '../widget_size';
import type { FtpProfileGroupWidgetConfig, GridItem } from '../../../types/grid';
import { useFtpStore } from '../../../stores/ftp_store';
import { normalizeWidgetConfig } from '../registry';
import { openFtpProfileFromHome } from '../ftpWidgetNavigation';
import UiIconButton from '../../../components/ui/UiIconButton.vue';
import IconRenderer from '../../../components/ui/IconRenderer.vue';

const props = withDefaults(
  defineProps<{
    item: GridItem;
    interactive?: boolean;
  }>(),
  {
    interactive: true,
  }
);

const ftpStore = useFtpStore();
const loading = ref(false);
const config = computed(
  () =>
    normalizeWidgetConfig(
      'ftp_profile_group',
      props.item.widgetConfig
    ) as FtpProfileGroupWidgetConfig
);
const groupTabs = computed(() =>
  config.value.folderIds
    .map((folderId) =>
      folderId
        ? ftpStore.folders.find((folder) => folder.id === folderId)
        : { id: '', label: '未分组' }
    )
    .filter((folder): folder is { id: string; label: string } => Boolean(folder))
);
const activeFolderId = ref('');
watch(
  () => groupTabs.value.map((folder) => `${folder.id}\0${folder.label}`).join('\u0001'),
  () => {
    if (!groupTabs.value.some((folder) => folder.id === activeFolderId.value)) {
      activeFolderId.value = groupTabs.value[0]?.id ?? '';
    }
    void nextTick(updateTabScrollState);
  },
  { immediate: true }
);
const profiles = computed(() => {
  const folderId = activeFolderId.value;
  const profileList = folderId
    ? ftpStore.profiles.filter((profile) => isProfileInsideFolder(profile, folderId))
    : ftpStore.profiles.filter((profile) => !profile.folderId);

  return profileList.sort(
    (left, right) =>
      left.sortOrder - right.sortOrder || left.label.localeCompare(right.label, 'zh-CN')
  );
});
const sizeTier = computed(() => resolveWidgetSizeTier(props.item.colSpan, props.item.rowSpan));
const isCompact = computed(() => sizeTier.value === 'compact');
const isExpanded = computed(() => sizeTier.value === 'expanded');

const tabsRef = ref<HTMLElement | null>(null);
const hasTabOverflow = ref(false);
const canScrollLeft = ref(false);
const canScrollRight = ref(false);
let tabsResizeObserver: ResizeObserver | null = null;

function updateTabScrollState() {
  const tabs = tabsRef.value;
  if (!tabs) {
    hasTabOverflow.value = false;
    canScrollLeft.value = false;
    canScrollRight.value = false;
    return;
  }

  const maxScrollLeft = Math.max(0, tabs.scrollWidth - tabs.clientWidth);
  hasTabOverflow.value = maxScrollLeft > 1;
  canScrollLeft.value = tabs.scrollLeft > 1;
  canScrollRight.value = tabs.scrollLeft < maxScrollLeft - 1;
}

function scrollTabs(direction: -1 | 1) {
  const tabs = tabsRef.value;
  if (!tabs) return;

  tabs.scrollBy({
    left: direction * Math.max(tabs.clientWidth * 0.75, 80),
    behavior: 'smooth',
  });
}

function isProfileInsideFolder(profile: FtpProfile, folderId: string) {
  let currentId = profile.folderId || '';
  while (currentId) {
    if (currentId === folderId) return true;
    const folder: FtpSessionFolder | undefined = ftpStore.folders.find(
      (item) => item.id === currentId
    );
    currentId = folder?.parentId || '';
  }
  return false;
}

function profileMeta(profile: FtpProfile) {
  return `${profile.protocol.toUpperCase()} · ${profile.username}@${profile.host}`;
}

function isProfileConnected(profileId: string) {
  return ftpStore.sessions.some((session) => session.profileId === profileId);
}

async function loadProfiles() {
  loading.value = true;
  try {
    await Promise.all([ftpStore.refreshProfiles(), ftpStore.refreshFolders()]);
  } finally {
    loading.value = false;
  }
}

async function openProfile(profile: FtpProfile) {
  if (!props.interactive) return;
  await openCardPage(props.item.id, () => openFtpProfileFromHome(profile));
}

onMounted(() => {
  void loadProfiles();
  void nextTick(() => {
    updateTabScrollState();
    const tabs = tabsRef.value;
    if (!tabs || typeof ResizeObserver === 'undefined') return;

    tabsResizeObserver = new ResizeObserver(updateTabScrollState);
    tabsResizeObserver.observe(tabs);
  });
});

onBeforeUnmount(() => {
  tabsResizeObserver?.disconnect();
  tabsResizeObserver = null;
});
</script>

<template>
  <div
    class="ftp-group-widget"
    :class="{ 'ftp-group-widget--compact': isCompact, 'ftp-group-widget--expanded': isExpanded }"
  >
    <header class="ftp-group-widget__header">
      <div class="ftp-group-widget__header-main">
        <div class="ftp-group-widget__title-row">
          <div class="ftp-group-widget__eyebrow">FTP 分组</div>
          <span class="ftp-group-widget__count">{{ profiles.length }}</span>
        </div>
        <div v-if="groupTabs.length" class="ftp-group-widget__tab-strip">
          <UiIconButton
            v-if="hasTabOverflow"
            class="ftp-group-widget__tab-scroll-button"
            type="button"
            size="sm"
            variant="ghost"
            title="向左滚动分组"
            aria-label="向左滚动分组"
            :disabled="!canScrollLeft"
            @click="scrollTabs(-1)"
          >
            <IconRenderer icon="iconify:lucide:chevron-left" :size="14" />
          </UiIconButton>

          <div
            ref="tabsRef"
            class="ftp-group-widget__tabs"
            role="tablist"
            aria-label="FTP 分组"
            @scroll="updateTabScrollState"
          >
            <button
              v-for="folder in groupTabs"
              :key="folder.id || 'ungrouped'"
              type="button"
              class="ftp-group-widget__tab"
              role="tab"
              :aria-selected="folder.id === activeFolderId"
              :title="folder.label"
              @click="activeFolderId = folder.id"
            >
              {{ folder.label }}
            </button>
          </div>

          <UiIconButton
            v-if="hasTabOverflow"
            class="ftp-group-widget__tab-scroll-button"
            type="button"
            size="sm"
            variant="ghost"
            title="向右滚动分组"
            aria-label="向右滚动分组"
            :disabled="!canScrollRight"
            @click="scrollTabs(1)"
          >
            <IconRenderer icon="iconify:lucide:chevron-right" :size="14" />
          </UiIconButton>
        </div>
      </div>
    </header>

    <div v-if="loading && !profiles.length" class="ftp-group-widget__state">读取配置中...</div>
    <div v-else-if="!groupTabs.length" class="ftp-group-widget__state">尚未选择分组。</div>
    <div v-else-if="!profiles.length" class="ftp-group-widget__state">这个分组还没有配置。</div>
    <div v-else class="ftp-group-widget__list">
      <div
        v-for="profile in profiles"
        :key="profile.id"
        class="ftp-group-widget__item"
        role="button"
        tabindex="0"
        :title="`${profile.label} · ${profileMeta(profile)}`"
        @dblclick.stop="openProfile(profile)"
        @keydown.enter.prevent.stop="openProfile(profile)"
      >
        <span
          class="ftp-group-widget__status"
          :class="{ 'ftp-group-widget__status--connected': isProfileConnected(profile.id) }"
        />
        <div class="ftp-group-widget__item-main">
          <span class="ftp-group-widget__item-title">{{ profile.label }}</span>
          <span class="ftp-group-widget__item-meta">{{ profileMeta(profile) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.ftp-group-widget {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  max-width: 100%;
  height: 100%;
  min-height: 0;
  padding: 14px;
  color: var(--widget-text-primary, rgba(255, 255, 255, 0.94));
  overflow: hidden;
}

.ftp-group-widget__header {
  flex: 0 0 auto;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}

.ftp-group-widget__header > div {
  min-width: 0;
}

.ftp-group-widget__header-main {
  flex: 1 1 auto;
  min-width: 0;
}

.ftp-group-widget__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ftp-group-widget__tab-strip {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  margin-top: 5px;
}

.ftp-group-widget__tabs {
  display: flex;
  gap: 4px;
  flex: 1 1 auto;
  max-width: 100%;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.ftp-group-widget__tabs::-webkit-scrollbar {
  display: none;
}

:is(gt-icon-button).ftp-group-widget__tab-scroll-button {
  flex: 0 0 auto;
  width: 22px;
  min-width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 5px;
  color: var(--widget-text-primary, rgba(255, 255, 255, 0.88));
}

:is(gt-icon-button).ftp-group-widget__tab-scroll-button:hover:not([disabled]) {
  background: color-mix(in srgb, var(--widget-text-primary, white) 15%, transparent);
}

.ftp-group-widget__tab {
  flex: 0 0 auto;
  max-width: 140px;
  overflow: hidden;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--widget-text-muted, rgba(255, 255, 255, 0.7));
  font: inherit;
  font-size: 0.7rem;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.ftp-group-widget__tab[aria-selected='true'] {
  border-color: color-mix(in srgb, var(--widget-text-primary, white) 20%, transparent);
  background: color-mix(in srgb, var(--widget-text-primary, white) 13%, transparent);
  color: var(--widget-text-primary, white);
}

.ftp-group-widget__eyebrow {
  color: var(--widget-text-muted, rgba(255, 255, 255, 0.66));
  font-size: 0.68rem;
  font-weight: 700;
}

.ftp-group-widget__title {
  max-width: 100%;
  margin-top: 2px;
  overflow: hidden;
  font-size: 1rem;
  font-weight: 750;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ftp-group-widget__count {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 22px;
  border: 1px solid color-mix(in srgb, var(--widget-text-primary, white) 24%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--widget-text-primary, white) 12%, transparent);
  font-size: 0.72rem;
  font-weight: 800;
}

.ftp-group-widget__list {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  overflow: hidden;
}

.ftp-group-widget__item {
  box-sizing: border-box;
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  min-height: 38px;
  padding: 7px 8px;
  border: 1px solid color-mix(in srgb, var(--widget-text-primary, white) 16%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--widget-text-primary, white) 10%, transparent);
}

.ftp-group-widget__item:hover {
  background: color-mix(in srgb, var(--widget-text-primary, white) 17%, transparent);
}

.ftp-group-widget__status {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--widget-text-primary, white) 42%, transparent);
}

.ftp-group-widget__status--connected {
  background: #86efac;
  box-shadow: 0 0 0 3px rgba(134, 239, 172, 0.16);
}

.ftp-group-widget__item-main {
  min-width: 0;
}

.ftp-group-widget__item-title,
.ftp-group-widget__item-meta {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ftp-group-widget__item-title {
  font-size: 0.82rem;
  font-weight: 720;
}

.ftp-group-widget__item-meta {
  margin-top: 1px;
  color: var(--widget-text-muted, rgba(255, 255, 255, 0.64));
  font-size: 0.68rem;
}

.ftp-group-widget__state {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  min-height: 0;
  overflow: hidden;
  color: var(--widget-text-secondary, rgba(255, 255, 255, 0.72));
  font-size: 0.8rem;
}

.ftp-group-widget--compact {
  padding: 12px;
}

.ftp-group-widget--compact .ftp-group-widget__item {
  min-height: 32px;
  padding-block: 5px;
}

.ftp-group-widget--expanded .ftp-group-widget__item {
  min-height: 46px;
  padding-block: 9px;
}
</style>
