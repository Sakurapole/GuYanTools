<script lang="ts" setup>
import { computed, inject, ref } from 'vue';
import type {
  MusicCollections,
  MusicPlaylist,
  MusicQueueSnapshot,
  MusicRemoteCollection,
  MusicSong,
  MusicSourceAuthState,
  MusicSourceInfo,
  MusicSourceSection,
} from '@/contracts/music';
import UiButton from '../../components/ui/UiButton.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import MusicTrackList from './MusicTrackList.vue';
import MusicArtwork from './MusicArtwork.vue';
import MusicIcon, { type MusicIconName } from './MusicIcon.vue';
import type { LibraryDialog } from './useMusicCollections';
import { MUSIC_THEME_KEY } from './useMusicTheme';
import type { RemoteQuickSection, RemoteSectionState } from './useRemoteMusicSource';

export type PillarMode = 'library' | 'playlist' | 'search';

export interface ActivePlaylistState {
  list: MusicPlaylist;
  editable: boolean;
  isRemote: boolean;
  quickSection?: RemoteQuickSection;
  openListByDefault?: boolean;
  loading: boolean;
  syncing?: boolean;
  error: string;
  needsAuth: boolean;
  filter: string;
  sortReverse: boolean;
  activeLyric: string;
}

export interface PillarFaceSnapshot {
  mode: PillarMode;
  activeSource: string;
  remoteSection: MusicSourceSection;
  activePlaylist?: {
    id: string;
    name: string;
    count: number;
    isRemote: boolean;
    editable: boolean;
    filter: string;
    activeLyric: string;
  };
  searchQuery?: string;
  searchResultCount?: number;
  localCount?: number;
}

const props = withDefaults(
  defineProps<{
    mode: PillarMode;
    activeSource: string;
    collections: MusicCollections;
    local: MusicSong[];
    queue: MusicQueueSnapshot;
    currentSong: MusicSong | null;
    playing: boolean;
    sources: readonly MusicSourceInfo[];
    authState?: MusicSourceAuthState;
    remoteSectionState: RemoteSectionState;
    remoteSection: MusicSourceSection;
    searchSourceId: string;
    searchQuery: string;
    searchResults: MusicSong[];
    searchLoading: boolean;
    finiteWall: boolean;
    refreshing: boolean;
    filtering: boolean;
    keyword: string;
    moreOpen?: boolean;
    activePlaylist?: ActivePlaylistState | null;
    playlistSongs?: MusicSong[];
    playlistListOpen?: boolean;
    snapshotOnly?: PillarFaceSnapshot | null;
  }>(),
  {
    authState: undefined,
    moreOpen: false,
    activePlaylist: null,
    playlistSongs: () => [],
    playlistListOpen: false,
    snapshotOnly: null,
  }
);

const emit = defineEmits<{
  'select-source': [id: string];
  'select-nav': [section: MusicSourceSection];
  'open-mode': [mode: PillarMode];
  'open-remote-quick': [section: RemoteQuickSection];
  history: [mode: 'listening' | 'recent'];
  'open-daily-playlist': [collection: MusicRemoteCollection];
  'open-local-quick': [kind: 'favorites' | 'recent'];
  'back-from-playlist': [];
  'update:finiteWall': [value: boolean];
  'update:filtering': [value: boolean];
  'update:keyword': [value: string];
  'update:searchSourceId': [sourceId: string];
  'update:searchQuery': [value: string];
  'update:playlistFilter': [value: string];
  'toggle-playlist-sort': [];
  search: [offset?: number];
  dialog: [request: LibraryDialog];
  auth: [];
  files: [];
  refresh: [];
  'open-theme-popover': [anchor: HTMLElement];
  'regenerate-theme': [];
  'toggle-more': [];
  'play-local-index': [index: number];
  'play-search-index': [index: number];
  'toggle-playlist-list': [];
  'play-playlist-index': [index: number];
  'show-search-results': [];
  'show-queue': [];
  'playlist-play-all': [];
  'playlist-shuffle': [];
  'playlist-enqueue-all': [];
  'playlist-add-queue': [];
  'open-plugins': [];
}>();

const detailMoreOpen = ref(false);
const musicTheme = inject(MUSIC_THEME_KEY, null);

interface SourceTab {
  id: string;
  label: string;
  fullTitle: string;
  isRemote: boolean;
}

const effectiveMode = computed<PillarMode>(() => props.snapshotOnly?.mode ?? props.mode);
const effectiveSource = computed(() => props.snapshotOnly?.activeSource ?? props.activeSource);
const effectiveSection = computed(() => props.snapshotOnly?.remoteSection ?? props.remoteSection);

const searchSources = computed(() =>
  props.sources.filter((source) => source.capabilities.includes('search'))
);
const canLogin = computed(() =>
  props.sources.some(
    (source) =>
      source.id ===
        (effectiveMode.value === 'search' ? props.searchSourceId : effectiveSource.value) &&
      source.capabilities.includes('auth')
  )
);
const sourceTabs = computed<SourceTab[]>(() => {
  const remoteTabs: SourceTab[] = props.sources.map((source) => ({
    id: source.id,
    label: source.shortName || source.displayName,
    fullTitle: source.shortName || source.displayName,
    isRemote: true,
  }));
  if (!remoteTabs.length) {
    remoteTabs.push({
      id: 'remote-placeholder',
      label: '在线',
      fullTitle: '在线音乐',
      isRemote: true,
    });
  }
  return [
    { id: 'guyan', label: 'GuYan', fullTitle: 'GuYan', isRemote: false },
    ...remoteTabs,
    { id: 'local', label: '本地', fullTitle: '本地音乐', isRemote: false },
  ];
});

const currentSourceTab = computed(
  () => sourceTabs.value.find((tab) => tab.id === effectiveSource.value) ?? sourceTabs.value[0]
);

const isRemoteActive = computed(() => currentSourceTab.value.isRemote);
const isRemotePlaceholder = computed(() => effectiveSource.value === 'remote-placeholder');
const sourceCapabilities = computed(
  () => props.sources.find((source) => source.id === effectiveSource.value)?.capabilities ?? []
);
const isHeart = computed(() => props.activePlaylist?.quickSection === 'heart');
const dailyPlaylists = computed(() =>
  props.remoteSectionState.items.filter(
    (item) => item.kind === 'playlist' && item.sourceId === effectiveSource.value
  )
);

const guyanNavItems: {
  id: 'playlists' | 'recommend';
  index: string;
  label: string;
  icon: MusicIconName;
}[] = [
  { id: 'playlists', index: '01', label: '歌单', icon: 'list' },
  { id: 'recommend', index: '02', label: '推荐', icon: 'source' },
];

const remoteNavItems: {
  id: MusicSourceSection;
  index: string;
  label: string;
  icon: MusicIconName;
}[] = [
  { id: 'playlists', index: '01', label: '歌单', icon: 'list' },
  { id: 'recommend', index: '02', label: '推荐', icon: 'source' },
  { id: 'explore', index: '03', label: '探索', icon: 'compass' },
  { id: 'albums', index: '04', label: '专辑', icon: 'disc' },
];

const activeNavItems = computed(() => (isRemoteActive.value ? remoteNavItems : guyanNavItems));

const playlistTitle = computed(
  () => props.snapshotOnly?.activePlaylist?.name ?? props.activePlaylist?.list.name ?? '歌单'
);
const playlistCount = computed(
  () => props.snapshotOnly?.activePlaylist?.count ?? props.activePlaylist?.list.items.length ?? 0
);
const playlistLyric = computed(
  () => props.snapshotOnly?.activePlaylist?.activeLyric ?? props.activePlaylist?.activeLyric ?? ''
);
const playlistIsRemote = computed(
  () => props.snapshotOnly?.activePlaylist?.isRemote ?? props.activePlaylist?.isRemote ?? false
);
const playlistEditable = computed(
  () => props.snapshotOnly?.activePlaylist?.editable ?? props.activePlaylist?.editable ?? false
);
const playlistTitleClass = computed(() => {
  const len = playlistTitle.value.trim().length;
  if (len <= 4) return 'focal-title--xl';
  if (len <= 10) return 'focal-title--lg';
  return 'focal-title--md';
});

function toggleFilter() {
  emit('update:filtering', !props.filtering);
  if (props.filtering) emit('update:keyword', '');
}
</script>

<template>
  <!-- Playlist Detail Pillar (Full-width 316px face) -->
  <div
    v-if="effectiveMode === 'playlist'"
    class="pillar-shell pillar-shell--playlist"
    data-no-drag
    @wheel.stop
  >
    <header class="detail-breadcrumb">
      <UiIconButton
        class="detail-back-btn"
        shape="circle"
        size="sm"
        aria-label="返回书库"
        title="返回书库"
        @click="emit('back-from-playlist')"
      >
        <MusicIcon name="back" />
      </UiIconButton>
      <span
        class="breadcrumb-text"
        role="button"
        tabindex="0"
        :title="`书库 · ${playlistTitle}`"
        @click="emit('back-from-playlist')"
        @keydown.enter.prevent="emit('back-from-playlist')"
        @keydown.space.prevent="emit('back-from-playlist')"
      >
        书库 · {{ playlistTitle }}
      </span>
    </header>

    <div class="detail-filter">
      <UiInput
        :model-value="snapshotOnly?.activePlaylist?.filter ?? activePlaylist?.filter ?? ''"
        class="pillar-input"
        size="sm"
        type="search"
        placeholder="过滤当前页"
        aria-label="过滤当前页"
        @update:model-value="emit('update:playlistFilter', $event)"
      >
        <template #prefix><MusicIcon name="filter" /></template>
      </UiInput>
    </div>

    <div v-if="isHeart && !snapshotOnly" class="heart-batch">
      <MusicIcon name="heartbeat" />
      <span :title="activePlaylist?.list.description">心动模式 · 自动续播</span>
      <UiButton
        size="sm"
        variant="ghost"
        title="换一批并播放"
        :disabled="activePlaylist?.loading"
        @click="emit('refresh')"
        >换一批</UiButton
      >
    </div>
    <MusicTrackList
      v-if="playlistListOpen && playlistSongs.length"
      :key="(activePlaylist?.filter ?? '') + ':' + activePlaylist?.sortReverse"
      :items="playlistSongs"
      :current-ref="currentSong?.ref"
      label="歌单曲目"
      @play="emit('play-playlist-index', $event)"
    />
    <div v-else-if="playlistListOpen" class="inline-empty">
      <span>{{
        activePlaylist?.loading
          ? '正在加载…'
          : activePlaylist?.error || (activePlaylist?.filter ? '没有匹配的歌曲' : '歌单还没有歌曲')
      }}</span>
      <UiButton v-if="activePlaylist?.needsAuth" size="sm" variant="primary" @click="emit('auth')"
        >扫码登录</UiButton
      >
      <UiButton
        v-else-if="activePlaylist?.error"
        size="sm"
        variant="secondary"
        @click="emit('refresh')"
        >重试</UiButton
      >
    </div>
    <div v-else class="focal-frame">
      <svg
        class="focal-quote focal-quote--top"
        width="14"
        height="12"
        viewBox="0 0 14 12"
        aria-hidden="true"
      >
        <path
          d="M3.2 1 1 5.6V11h4.2V5.6H3.3L5.2 1H3.2Zm6.8 0L7.8 5.6V11H12V5.6h-1.9L12 1h-2Z"
          fill="currentColor"
        />
      </svg>

      <h1 class="focal-title" :class="playlistTitleClass" :title="playlistTitle">
        {{ playlistTitle }}
      </h1>

      <p v-if="playlistLyric" class="focal-lyric">{{ playlistLyric }}</p>

      <svg
        class="focal-quote focal-quote--bottom"
        width="14"
        height="12"
        viewBox="0 0 14 12"
        aria-hidden="true"
      >
        <path
          d="M3.2 1 1 5.6V11h4.2V5.6H3.3L5.2 1H3.2Zm6.8 0L7.8 5.6V11H12V5.6h-1.9L12 1h-2Z"
          fill="currentColor"
        />
      </svg>
    </div>

    <footer class="detail-footer">
      <div class="detail-meta">
        <span>{{
          activePlaylist?.loading && !snapshotOnly
            ? '加载中…'
            : activePlaylist?.syncing && !snapshotOnly && playlistCount > 0
              ? `${playlistCount} 首 · 同步中`
              : `${playlistCount} 首`
        }}</span>
        <UiIconButton
          size="sm"
          :class="{
            'is-spinning': refreshing || activePlaylist?.loading || activePlaylist?.syncing,
          }"
          v-if="!isHeart"
          aria-label="刷新歌单"
          title="刷新歌单"
          :disabled="activePlaylist?.loading"
          @click="emit('refresh')"
        >
          <MusicIcon name="refresh" />
        </UiIconButton>
      </div>

      <div class="detail-primary-actions">
        <div class="play-pill">
          <div
            class="play-pill-main"
            :class="{ 'is-disabled': !playlistCount }"
            role="button"
            tabindex="0"
            aria-label="播放全部"
            @click="emit('playlist-play-all')"
          >
            <MusicIcon name="play" />
            <span>播放全部</span>
          </div>
          <span class="play-pill-sep" aria-hidden="true" />
          <div
            class="play-pill-shuffle"
            :class="{ 'is-disabled': !playlistCount }"
            role="button"
            tabindex="0"
            aria-label="随机播放"
            title="随机播放"
            @click="emit('playlist-shuffle')"
          >
            <MusicIcon name="shuffle" />
          </div>
        </div>

        <div
          class="enqueue-btn"
          :class="{ 'is-disabled': !playlistCount }"
          role="button"
          tabindex="0"
          aria-label="加入队列"
          @click="emit('playlist-enqueue-all')"
        >
          <MusicIcon name="addList" />
          <span>加入队列</span>
        </div>
      </div>

      <div class="detail-icon-bar">
        <UiIconButton
          size="sm"
          :active="playlistListOpen"
          :aria-pressed="playlistListOpen"
          :aria-label="playlistListOpen ? '收起歌单列表' : '显示歌单列表'"
          :title="playlistListOpen ? '收起歌单列表' : '显示歌单列表'"
          @click="emit('toggle-playlist-list')"
        >
          <MusicIcon name="list" />
        </UiIconButton>
        <UiIconButton
          size="sm"
          :active="activePlaylist?.sortReverse"
          aria-label="切换排序"
          title="切换排序"
          @click="emit('toggle-playlist-sort')"
        >
          <MusicIcon name="sort" />
        </UiIconButton>
        <UiIconButton
          v-if="!playlistIsRemote"
          size="sm"
          :aria-label="playlistEditable ? '编辑歌单' : '从本地添加歌曲'"
          :title="playlistEditable ? '编辑歌单' : '从本地添加歌曲'"
          @click="
            playlistEditable && activePlaylist
              ? emit('dialog', { mode: 'edit', playlist: activePlaylist.list })
              : emit('files')
          "
        >
          <MusicIcon :name="playlistEditable ? 'edit' : 'folder'" />
        </UiIconButton>
        <UiIconButton
          size="sm"
          aria-label="搜索曲目"
          title="搜索曲目"
          @click="emit('open-mode', 'search')"
        >
          <MusicIcon name="search" />
        </UiIconButton>
        <UiIconButton
          v-if="musicTheme"
          size="sm"
          :active="musicTheme.enabled.value"
          :aria-label="`封面主题配色（当前：${musicTheme.displayName.value}）`"
          :title="`封面主题配色（当前：${musicTheme.displayName.value}）`"
          @click="emit('open-theme-popover', $event.currentTarget as HTMLElement)"
        >
          <MusicIcon name="palette" />
        </UiIconButton>
        <UiIconButton
          v-if="!playlistIsRemote"
          size="sm"
          :active="detailMoreOpen"
          aria-label="更多操作"
          title="更多操作"
          @click="detailMoreOpen = !detailMoreOpen"
        >
          <MusicIcon name="more" />
        </UiIconButton>
      </div>
    </footer>

    <div v-if="detailMoreOpen && !playlistIsRemote" class="detail-popover" role="menu">
      <div
        class="popover-item"
        role="menuitem"
        tabindex="0"
        @click="
          detailMoreOpen = false;
          emit('files');
        "
      >
        <MusicIcon name="folder" /><span>从本地导入音频</span>
      </div>
      <div
        v-if="queue.items.length"
        class="popover-item"
        role="menuitem"
        tabindex="0"
        @click="
          detailMoreOpen = false;
          emit('playlist-add-queue');
        "
      >
        <MusicIcon name="addList" /><span>将当前队列加入歌单</span>
      </div>
      <div
        v-if="playlistEditable && activePlaylist"
        class="popover-item popover-item--danger"
        role="menuitem"
        tabindex="0"
        @click="
          detailMoreOpen = false;
          emit('dialog', { mode: 'delete', playlist: activePlaylist.list });
        "
      >
        <MusicIcon name="remove" /><span>删除歌单</span>
      </div>
    </div>
  </div>

  <!-- Standard Dual-Column Pillar (Library / Local Songs / Search / Queue) -->
  <div v-else class="pillar-shell pillar-shell--dual" data-no-drag @wheel.stop>
    <nav class="rail" aria-label="音源切换">
      <span class="rail-brand">书库</span>
      <UiIconButton
        class="rail-plus"
        size="sm"
        aria-label="新建歌单"
        title="新建歌单"
        @click="emit('dialog', { mode: 'create' })"
      >
        <MusicIcon name="plus" />
      </UiIconButton>

      <div class="rail-sources" role="tablist" aria-orientation="vertical">
        <div
          v-for="tab in sourceTabs"
          :key="tab.id"
          class="rail-tab"
          :class="{
            'rail-tab--active': effectiveMode === 'library' && currentSourceTab.id === tab.id,
          }"
          role="tab"
          tabindex="0"
          :aria-selected="effectiveMode === 'library' && currentSourceTab.id === tab.id"
          @click="emit('select-source', tab.id)"
          @keydown.enter.prevent="emit('select-source', tab.id)"
          @keydown.space.prevent="emit('select-source', tab.id)"
        >
          <span>{{ tab.label }}</span>
        </div>
      </div>

      <div class="rail-bottom" aria-label="音乐工具">
        <div
          class="rail-avatar"
          role="button"
          tabindex="0"
          :aria-label="authState?.nickname ? `账号：${authState.nickname}` : '账号登录'"
          :title="authState?.nickname ? `账号：${authState.nickname}` : '账号登录'"
          @click="emit('auth')"
        >
          <MusicArtwork
            class="rail-avatar-art"
            seed="profile"
            :url="authState?.avatarUrl"
            :size="96"
          />
          <span
            v-if="authState?.status === 'signed-in'"
            class="rail-avatar-dot"
            aria-hidden="true"
          />
        </div>

        <UiIconButton
          size="sm"
          :active="effectiveMode === 'search'"
          aria-label="搜索"
          title="搜索"
          @click="emit('open-mode', effectiveMode === 'search' ? 'library' : 'search')"
        >
          <MusicIcon name="search" />
        </UiIconButton>
        <UiIconButton
          size="sm"
          :active="finiteWall"
          :aria-label="finiteWall ? '切换为无限画布' : '切换为有限墙'"
          :title="finiteWall ? '切换为无限画布' : '切换为有限墙'"
          @click="emit('update:finiteWall', !finiteWall)"
        >
          <MusicIcon name="wallGrid" />
        </UiIconButton>
        <UiIconButton
          size="sm"
          :class="{ 'is-spinning': refreshing || remoteSectionState.loading }"
          aria-label="刷新书库"
          title="刷新书库"
          @click="emit('refresh')"
        >
          <MusicIcon name="refresh" />
        </UiIconButton>
        <UiIconButton
          v-if="musicTheme && !snapshotOnly"
          class="rail-theme-btn"
          size="sm"
          :active="musicTheme.enabled.value"
          :aria-label="`封面主题配色（当前：${musicTheme.displayName.value}）`"
          :title="`封面主题配色（当前：${musicTheme.displayName.value}）`"
          @click="emit('open-theme-popover', $event.currentTarget as HTMLElement)"
        >
          <MusicIcon name="palette" />
        </UiIconButton>
        <UiIconButton
          size="sm"
          data-menu-trigger
          :active="moreOpen"
          aria-label="更多操作"
          title="更多操作"
          @click="emit('toggle-more')"
        >
          <MusicIcon name="more" />
        </UiIconButton>
      </div>
    </nav>

    <!-- Search Face -->
    <div v-if="effectiveMode === 'search'" class="menu menu--search">
      <header class="menu-header menu-header--row">
        <UiIconButton
          size="sm"
          shape="circle"
          aria-label="返回书库"
          title="返回书库"
          @click="emit('open-mode', 'library')"
        >
          <MusicIcon name="back" />
        </UiIconButton>
        <h1>搜索</h1>
        <UiButton v-if="canLogin" size="sm" variant="ghost" @click="emit('auth')">
          {{ authState?.status === 'signed-in' ? authState.nickname || '已登录' : '登录' }}
        </UiButton>
      </header>

      <div class="search-source-pills" role="tablist" aria-label="搜索来源">
        <div
          v-for="source in searchSources"
          :key="source.id"
          class="source-pill"
          :class="{ 'source-pill--active': searchSourceId === source.id }"
          role="tab"
          tabindex="0"
          @click="emit('update:searchSourceId', source.id)"
        >
          {{ source.shortName || source.displayName }}
        </div>
        <div
          class="source-pill"
          :class="{ 'source-pill--active': searchSourceId === 'local' }"
          role="tab"
          tabindex="0"
          @click="emit('update:searchSourceId', 'local')"
        >
          本地
        </div>
      </div>

      <div class="search-box">
        <UiInput
          :model-value="snapshotOnly?.searchQuery ?? searchQuery"
          class="pillar-input"
          size="sm"
          type="search"
          placeholder="搜索歌曲、歌手或专辑"
          aria-label="搜索关键词"
          @update:model-value="emit('update:searchQuery', $event)"
          @keydown.enter="!$event.isComposing && emit('search', 0)"
        >
          <template #prefix><MusicIcon name="search" /></template>
        </UiInput>
        <UiButton
          size="sm"
          variant="primary"
          block
          :disabled="searchLoading || !(snapshotOnly?.searchQuery ?? searchQuery).trim()"
          @click="emit('search', 0)"
        >
          {{ searchLoading ? '搜索中…' : '搜索' }}
        </UiButton>
      </div>

      <div v-if="searchResults.length" class="search-stats">
        <UiButton size="sm" variant="ghost" @click="emit('show-search-results')">
          结果 · {{ searchResults.length }} 首
        </UiButton>
        <UiButton size="sm" variant="ghost" @click="emit('play-search-index', 0)">
          播放全部
        </UiButton>
      </div>

      <div v-if="!searchSources.length" class="inline-notice">
        <span>当前未启用在线音源插件</span>
        <UiButton size="sm" variant="secondary" @click="emit('open-plugins')">管理插件</UiButton>
      </div>
    </div>

    <!-- Local Tab Face -->
    <div v-else-if="effectiveSource === 'local'" class="menu menu--list">
      <header class="menu-header menu-header--row">
        <h1>本地音乐</h1>
        <UiIconButton size="sm" aria-label="导入音频" title="导入音频" @click="emit('files')">
          <MusicIcon name="plus" />
        </UiIconButton>
      </header>

      <UiInput
        :model-value="keyword"
        class="pillar-input"
        size="sm"
        type="search"
        placeholder="过滤本地歌曲"
        aria-label="过滤本地歌曲"
        @update:model-value="emit('update:keyword', $event)"
      >
        <template #prefix><MusicIcon name="filter" /></template>
      </UiInput>

      <div class="inline-toolbar">
        <UiButton
          size="sm"
          variant="primary"
          :disabled="!local.length"
          @click="emit('play-local-index', 0)"
        >
          播放全部
        </UiButton>
        <span class="header-count">{{ snapshotOnly?.localCount ?? local.length }} 首</span>
      </div>

      <MusicTrackList
        v-if="local.length"
        :key="keyword"
        :items="local"
        :current-ref="currentSong?.ref"
        label="本地音乐"
        @play="emit('play-local-index', $event)"
      />
      <div v-else class="inline-empty">
        <MusicIcon name="folder" />
        <span>{{ keyword ? '无匹配本地歌曲' : '尚未导入本地音频' }}</span>
        <UiButton v-if="!local.length" size="sm" variant="primary" @click="emit('files')">
          导入音频
        </UiButton>
      </div>
    </div>

    <div
      v-else-if="isRemoteActive && effectiveSection === 'daily-playlists'"
      class="menu menu--list"
    >
      <header class="menu-header menu-header--row">
        <UiIconButton
          size="sm"
          aria-label="返回音源书库"
          title="返回音源书库"
          @click="emit('select-nav', 'playlists')"
        >
          <MusicIcon name="back" />
        </UiIconButton>
        <h1>日推歌单</h1>
        <UiIconButton
          size="sm"
          aria-label="刷新日推歌单"
          title="刷新日推歌单"
          :disabled="remoteSectionState.loading"
          @click="emit('refresh')"
        >
          <MusicIcon name="refresh" :class="{ 'is-spinning': remoteSectionState.loading }" />
        </UiIconButton>
      </header>
      <div class="daily-meta">
        <span>{{ currentSourceTab.fullTitle }}</span>
        <span v-if="dailyPlaylists.length">{{ dailyPlaylists.length }} 张歌单</span>
      </div>
      <UiScrollbar
        v-if="dailyPlaylists.length"
        class="daily-playlists"
        :x="false"
        :size="5"
        track-color="transparent"
        thumb-color="var(--music-scroll-thumb, var(--ui-text-muted))"
      >
        <button
          v-for="collection in dailyPlaylists"
          :key="collection.id"
          type="button"
          class="daily-entry"
          :title="collection.title"
          @click="emit('open-daily-playlist', collection)"
        >
          <MusicArtwork
            class="daily-cover"
            :seed="collection.sourceId + ':' + collection.id"
            :url="collection.coverUrl"
            :size="96"
          />
          <span class="daily-copy">
            <strong>{{ collection.title }}</strong>
            <small>{{
              collection.description || collection.subtitle || collection.creator || '每日推荐'
            }}</small>
          </span>
          <MusicIcon name="arrowRight" />
        </button>
      </UiScrollbar>
      <div v-else class="inline-empty">
        <span v-if="remoteSectionState.loading">正在加载日推歌单…</span>
        <template v-else-if="remoteSectionState.needsAuth">
          <span>登录{{ currentSourceTab.fullTitle }}后查看日推歌单</span>
          <UiButton size="sm" variant="primary" @click="emit('auth')">扫码登录</UiButton>
        </template>
        <template v-else>
          <span>{{ remoteSectionState.error || '今天暂无推荐歌单' }}</span>
          <UiButton size="sm" variant="secondary" @click="emit('refresh')">重新加载</UiButton>
        </template>
      </div>
    </div>

    <!-- Library Navigation Face -->
    <div v-else class="menu menu--library" :class="{ 'menu--remote': isRemoteActive }">
      <header class="menu-header menu-header--row">
        <h1>{{ currentSourceTab.fullTitle }}</h1>
        <UiButton v-if="canLogin" size="sm" variant="ghost" @click="emit('auth')">
          {{ authState?.status === 'signed-in' ? authState.nickname || '已登录' : '登录' }}
        </UiButton>
      </header>

      <div class="menu-nav" role="navigation" aria-label="书库分类">
        <div
          v-for="item in activeNavItems"
          :key="item.id"
          class="menu-nav-item"
          :class="{ 'menu-nav-item--active': effectiveSection === item.id }"
          role="button"
          tabindex="0"
          :aria-current="effectiveSection === item.id ? 'page' : undefined"
          @click="emit('select-nav', item.id)"
          @keydown.enter.prevent="emit('select-nav', item.id)"
          @keydown.space.prevent="emit('select-nav', item.id)"
        >
          <span class="menu-nav-index">{{ item.index }}</span>
          <span class="menu-nav-label">{{ item.label }}</span>
          <MusicIcon
            class="menu-nav-icon"
            :name="effectiveSection === item.id ? 'arrowRight' : item.icon"
          />
        </div>
      </div>

      <div class="menu-divider" aria-hidden="true" />

      <div class="menu-group">
        <span class="menu-group-label">我的</span>
        <template v-if="isRemoteActive">
          <div v-if="!isRemotePlaceholder" class="personal-links">
            <button
              v-if="sourceCapabilities.includes('recommendations.daily')"
              type="button"
              @click="emit('open-remote-quick', 'daily')"
            >
              <MusicIcon name="daily" />日推歌曲
            </button>
            <button
              v-if="sourceCapabilities.includes('recommendations.daily-playlists')"
              type="button"
              @click="emit('select-nav', 'daily-playlists')"
            >
              <MusicIcon name="library" />日推歌单
            </button>
            <button
              v-if="sourceCapabilities.includes('recommendations.heart')"
              type="button"
              title="根据喜欢的歌曲推荐并播放"
              @click="emit('open-remote-quick', 'heart')"
            >
              <MusicIcon name="heartbeat" />心动模式
            </button>
            <button
              v-if="sourceCapabilities.includes('library')"
              type="button"
              @click="emit('open-remote-quick', 'cloud')"
            >
              <MusicIcon name="cloud" />音乐云盘
            </button>
          </div>
          <button type="button" class="menu-link" @click="emit('open-remote-quick', 'favorites')">
            <MusicIcon class="menu-link-icon" name="heart" />
            <span>我喜欢的音乐</span>
          </button>
          <button
            v-if="
              sourceCapabilities.some((cap) =>
                [
                  'history.day',
                  'history.week',
                  'history.month',
                  'history.year',
                  'history.total',
                ].includes(cap)
              )
            "
            type="button"
            class="menu-link"
            @click="emit('history', 'listening')"
          >
            <MusicIcon class="menu-link-icon" name="wave" />
            <span>听歌足迹</span>
          </button>
          <button
            type="button"
            class="menu-link"
            @click="
              sourceCapabilities.includes('history.song')
                ? emit('history', 'recent')
                : emit('open-remote-quick', 'recent')
            "
          >
            <MusicIcon class="menu-link-icon" name="history" />
            <span>最近播放</span>
          </button>
        </template>
        <template v-else>
          <div
            class="menu-link"
            role="button"
            tabindex="0"
            @click="emit('open-local-quick', 'favorites')"
          >
            <MusicIcon class="menu-link-icon" name="heart" />
            <span>我喜欢的音乐</span>
          </div>
          <div
            class="menu-link"
            role="button"
            tabindex="0"
            @click="emit('open-local-quick', 'recent')"
          >
            <MusicIcon class="menu-link-icon" name="history" />
            <span>最近播放</span>
          </div>
          <div
            class="menu-link"
            role="button"
            tabindex="0"
            @click="emit('show-queue')"
            @keydown.enter.prevent="emit('show-queue')"
          >
            <MusicIcon class="menu-link-icon" name="queue" />
            <span>播放队列 ({{ queue.items.length }})</span>
          </div>
        </template>
      </div>

      <div
        v-if="
          isRemoteActive &&
          !snapshotOnly &&
          (isRemotePlaceholder || remoteSectionState.needsAuth || remoteSectionState.error)
        "
        class="inline-notice"
      >
        <span v-if="isRemotePlaceholder">未检测到在线音源插件</span>
        <span v-else-if="remoteSectionState.needsAuth"
          >登录后加载你的{{ currentSourceTab.fullTitle }}数据</span
        >
        <span v-else>{{ remoteSectionState.error }}</span>
        <UiButton
          v-if="isRemotePlaceholder"
          size="sm"
          variant="secondary"
          @click="emit('open-plugins')"
        >
          去启用
        </UiButton>
        <UiButton
          v-else-if="remoteSectionState.needsAuth && canLogin"
          size="sm"
          variant="primary"
          @click="emit('auth')"
        >
          扫码登录
        </UiButton>
        <UiButton v-else size="sm" variant="secondary" @click="emit('refresh')">重试</UiButton>
      </div>

      <div class="menu-spacer" />

      <div class="menu-tools">
        <span class="menu-group-label">本页工具</span>
        <div
          class="menu-link"
          :class="{ 'menu-link--active': filtering }"
          role="button"
          tabindex="0"
          @click="toggleFilter"
        >
          <MusicIcon class="menu-link-icon" name="filter" />
          <span>过滤当前页</span>
        </div>
        <UiInput
          v-if="filtering && !snapshotOnly"
          :model-value="keyword"
          class="pillar-input"
          size="sm"
          type="search"
          placeholder="输入歌单名或标签"
          @update:model-value="emit('update:keyword', $event)"
        />
        <div
          class="menu-link"
          :class="{ 'menu-link--active': finiteWall }"
          role="button"
          tabindex="0"
          @click="emit('update:finiteWall', !finiteWall)"
        >
          <MusicIcon class="menu-link-icon" name="grid" />
          <span>{{ finiteWall ? '有限墙模式 · 开' : '无限墙模式 · 开' }}</span>
        </div>
        <div v-if="musicTheme && !snapshotOnly" class="theme-tool-row">
          <div
            class="menu-link theme-tool-toggle"
            :class="{ 'menu-link--active': musicTheme.enabled.value }"
            role="button"
            tabindex="0"
            :aria-pressed="musicTheme.enabled.value"
            :title="`封面主题：${musicTheme.displayName.value}（点击打开主题面板）`"
            @click="emit('open-theme-popover', $event.currentTarget as HTMLElement)"
            @keydown.enter.prevent="emit('open-theme-popover', $event.currentTarget as HTMLElement)"
            @keydown.space.prevent="emit('open-theme-popover', $event.currentTarget as HTMLElement)"
          >
            <MusicIcon class="menu-link-icon" name="palette" />
            <span class="theme-tool-label">{{ musicTheme.displayName.value }}</span>
            <span v-if="musicTheme.enabled.value" class="theme-swatch-dots" aria-hidden="true">
              <i
                v-for="(swatch, idx) in musicTheme.swatches.value"
                :key="idx"
                class="theme-swatch-dot"
                :style="{ backgroundColor: swatch }"
              />
            </span>
          </div>
          <UiIconButton
            class="theme-regen-btn"
            size="sm"
            aria-label="重新生成封面主题"
            title="换一组封面主题配色"
            @click="emit('regenerate-theme')"
          >
            <MusicIcon name="refresh" />
          </UiIconButton>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.pillar-shell {
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  pointer-events: auto;
  color: var(--music-ink, var(--ui-text-primary));
  background: var(--music-pillar-bg);
  border-inline: 1px solid var(--music-pillar-border);
  box-shadow:
    inset 1px 0 0 var(--music-pillar-highlight),
    inset -1px 0 0 var(--music-pillar-highlight),
    var(--music-panel-shadow, var(--ui-panel-shadow));
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  transition:
    background-color 280ms ease,
    border-color 280ms ease,
    color 240ms ease;
}

.pillar-shell--dual {
  display: grid;
  grid-template-columns: 54px 262px;
  grid-template-rows: minmax(0, 1fr);
}

.pillar-shell--playlist {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: calc(24px + var(--pillar-tilt-pad, 0px)) 18px calc(76px + var(--pillar-tilt-pad, 0px));
}

.rail {
  min-height: 0;
  margin-bottom: 64px;
  overflow-y: auto;
  scrollbar-width: none;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: calc(18px + var(--pillar-tilt-pad, 0px)) 4px calc(16px + var(--pillar-tilt-pad, 0px));
  border-right: 1px solid var(--music-pillar-border);
  box-sizing: border-box;
}

.rail > * {
  flex-shrink: 0;
}

.rail-brand {
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-text-secondary);
  letter-spacing: 0.04em;
}

.rail-plus {
  --gt-icon-button-color: var(--ui-text-secondary);
  --gt-icon-button-size: 28px;
}

.rail-sources {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.rail-tab {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px 6px;
  border-radius: 999px;
  border: 1px solid transparent;
  color: var(--ui-text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.12em;
  writing-mode: vertical-rl;
  text-orientation: mixed;
  cursor: pointer;
  transition:
    color 160ms ease,
    background-color 160ms ease,
    border-color 160ms ease;
}

.rail-tab:hover {
  color: var(--ui-text-primary);
  background: var(--music-hover-bg);
}

.rail-tab--active {
  color: var(--music-ink, var(--ui-text-primary));
  font-weight: 650;
  border-color: var(--music-border-accent-soft, var(--music-pillar-border));
  background: var(--music-active-bg);
  box-shadow: inset 0 1px 0 var(--music-pillar-highlight);
}

.rail-bottom {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding-top: 12px;
}

.rail-bottom gt-icon-button {
  --gt-icon-button-color: var(--ui-text-secondary);
  --gt-icon-button-size: 28px;
}

.rail-bottom gt-icon-button[active] {
  --gt-icon-button-color: var(--music-accent-ink, var(--primary-color));
  --ui-icon-button-hover-bg: var(--music-active-bg);
  --ui-icon-button-hover-text: var(--music-accent-ink, var(--primary-color));
}

.rail-avatar {
  position: relative;
  width: 30px;
  height: 30px;
  margin-bottom: 4px;
  border-radius: 50%;
  overflow: hidden;
  border: 1px solid var(--music-pillar-border);
  cursor: pointer;
  transition:
    transform 160ms ease,
    border-color 160ms ease;
}

.rail-avatar:hover {
  transform: scale(1.06);
  border-color: var(--music-accent, var(--primary-color));
}

.rail-avatar-art {
  width: 100%;
  height: 100%;
}

.rail-avatar-dot {
  position: absolute;
  right: 1px;
  bottom: 1px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ui-state-success);
  border: 1px solid var(--music-surface-solid, var(--theme-surface));
}

.is-spinning :deep(svg),
svg.is-spinning {
  animation: pillar-icon-spin 720ms linear infinite;
}

@keyframes pillar-icon-spin {
  to {
    transform: rotate(360deg);
  }
}

.menu {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  padding: calc(20px + var(--pillar-tilt-pad, 0px)) 14px calc(18px + var(--pillar-tilt-pad, 0px));
  box-sizing: border-box;
  gap: 8px;
}

.menu--library {
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--music-scroll-thumb, var(--ui-text-muted)) transparent;
}
.menu--remote {
  height: auto;
  margin-bottom: 64px;
  overscroll-behavior: contain;
}
.menu--remote .menu-nav {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.personal-links {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin: 2px 0 4px;
}
.personal-links button,
.daily-entry,
button.menu-link {
  font-family: inherit;
  background: transparent;
  border: 0;
  text-align: left;
  cursor: pointer;
}
.personal-links button,
.daily-entry,
.heart-batch,
.daily-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--ui-text-primary);
  font-size: 12.5px;
}
.personal-links button {
  padding: 10px 8px;
  justify-content: center;
  background: var(--music-surface-panel-muted, var(--music-hover-bg));
  border-radius: 8px;
  box-shadow: inset 0 0 0 1px var(--music-border, var(--music-pillar-border));
}
.personal-links svg,
.heart-batch svg {
  color: var(--music-accent-ink, var(--primary-color));
  flex: none;
  width: 16px;
}
.daily-playlists {
  flex: 1 1 0;
  min-height: 0;
}
.daily-meta {
  justify-content: space-between;
  padding: 0 6px;
}
.daily-entry {
  width: 100%;
  padding: 7px 6px;
  border-radius: 7px;
}
.daily-copy,
.heart-batch span {
  flex: 1;
  min-width: 0;
}
.daily-entry strong,
.daily-entry small,
.heart-batch span {
  display: block;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.daily-entry strong {
  font-weight: 600;
}
.daily-entry small,
.daily-meta,
.heart-batch {
  font-size: 11.5px;
  color: var(--ui-text-secondary);
}
.daily-entry small {
  margin-top: 4px;
}
.daily-entry svg {
  width: 13px;
  opacity: 0.65;
}
.daily-cover {
  flex: none;
  width: 38px;
  height: 38px;
  border-radius: 6px;
}
.daily-entry:hover,
.personal-links button:hover {
  background: var(--music-active-bg, var(--music-hover-bg));
}
.menu--list {
  padding-bottom: calc(74px + var(--pillar-tilt-pad, 0px));
}

.menu-header {
  padding: 0 4px 6px;
}

.menu-header--row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.menu-header h1 {
  margin: 0;
  margin-right: auto;
  font-size: 19px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--ui-text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.header-count {
  font-size: 11.5px;
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.menu-nav {
  display: grid;
  gap: 3px;
}

.menu-nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 7px;
  color: var(--ui-text-secondary);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 160ms ease,
    color 160ms ease,
    box-shadow 160ms ease;
}

.menu-nav-item:hover {
  color: var(--ui-text-primary);
  background: var(--music-hover-bg);
}

.menu-nav-item--active {
  color: var(--music-ink, var(--ui-text-primary));
  font-weight: 600;
  background: var(--music-active-bg);
  box-shadow: inset 0 0 0 1px var(--music-border-accent-soft, var(--music-pillar-border));
}

.menu-nav-index {
  flex: 0 0 20px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.menu-nav-item--active .menu-nav-index,
.menu-nav-item--active .menu-nav-icon {
  color: var(--music-accent-ink, var(--primary-color));
  opacity: 1;
}

.menu-nav-label {
  flex: 1;
  min-width: 0;
}

.menu-nav-icon {
  width: 14px;
  height: 14px;
  opacity: 0.65;
}

.menu-divider {
  height: 1px;
  margin: 8px 4px;
  background: var(--music-border-accent-soft, var(--music-pillar-border));
}

.menu-group,
.menu-tools {
  display: grid;
  gap: 4px;
}

.menu-group-label {
  padding: 0 8px 2px;
  font-size: 11px;
  color: var(--ui-text-muted);
  letter-spacing: 0.04em;
}

.menu-link {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 8px;
  border-radius: 6px;
  color: var(--ui-text-secondary);
  font-size: 12.5px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.menu-link:hover,
.menu-link--active {
  color: var(--ui-text-primary);
  background: var(--music-hover-bg);
}

.menu-link-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  opacity: 0.8;
}

.pillar-input {
  --gt-input-background: var(--music-surface-input, var(--music-hover-bg));
  --gt-input-border-color: var(--music-pillar-border);
  --gt-input-color: var(--music-ink, var(--ui-text-primary));
  --ui-input-focus-border: var(--music-border-accent, var(--primary-color));
}

.theme-tool-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.theme-tool-toggle {
  flex: 1 1 auto;
  min-width: 0;
}

.theme-tool-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.theme-swatch-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.theme-swatch-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: 1px solid var(--music-pillar-border);
  box-sizing: border-box;
}

.theme-regen-btn {
  flex: 0 0 auto;
  --gt-icon-button-size: 26px;
  --gt-icon-button-color: var(--ui-text-secondary);
}

.menu-spacer {
  flex: 1 1 auto;
  min-height: 12px;
}

.search-source-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.source-pill {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--music-pillar-border);
  color: var(--ui-text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.source-pill--active,
.source-pill:hover {
  color: var(--music-ink, var(--ui-text-primary));
  background: var(--music-active-bg);
  border-color: var(--music-border-accent-soft, var(--music-pillar-border));
}

.search-box {
  display: grid;
  gap: 8px;
}

.search-stats,
.inline-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  color: var(--ui-text-secondary);
}

.inline-notice {
  display: grid;
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--music-pillar-border);
  background: var(--music-hover-bg);
  font-size: 12px;
  color: var(--ui-text-secondary);
}

.inline-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  text-align: center;
  color: var(--ui-text-secondary);
  font-size: 12.5px;
}

.inline-empty svg {
  width: 28px;
  height: 28px;
  opacity: 0.6;
}

/* Playlist Detail Face */
.detail-breadcrumb {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.detail-back-btn {
  --gt-icon-button-size: 28px;
  --gt-icon-button-background: var(--music-hover-bg);
  --gt-icon-button-border-color: var(--music-pillar-border);
  --gt-icon-button-color: var(--ui-text-primary);
  flex-shrink: 0;
}

.breadcrumb-text {
  font-size: 12.5px;
  color: var(--ui-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.breadcrumb-text:hover {
  color: var(--ui-text-primary);
}

.detail-filter {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--music-pillar-border);
}

.focal-frame {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 28px 16px;
  border-radius: 10px;
  border: 1px solid var(--music-border-accent-soft, var(--music-pillar-border));
  background:
    radial-gradient(
      85% 65% at 15% 10%,
      color-mix(in srgb, var(--music-accent, var(--primary-color)) 16%, transparent),
      transparent 70%
    ),
    var(--music-surface-panel-muted, var(--music-hover-bg));
  box-shadow: inset 0 1px 0 var(--music-pillar-highlight);
  overflow: hidden;
}

.focal-quote {
  position: absolute;
  color: var(--music-accent-ink, var(--ui-text-muted));
  opacity: 0.65;
}

.focal-quote--top {
  top: 14px;
  right: 16px;
}

.focal-quote--bottom {
  bottom: 14px;
  left: 16px;
  transform: rotate(180deg);
}

.focal-title {
  margin: 0;
  writing-mode: vertical-rl;
  text-orientation: mixed;
  letter-spacing: 0.14em;
  font-weight: 700;
  line-height: 1.35;
  max-height: 100%;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--ui-text-primary);
  text-align: center;
}

.focal-title--xl {
  font-size: 38px;
}

.focal-title--lg {
  font-size: 26px;
}

.focal-title--md {
  font-size: 19px;
}

.focal-lyric {
  position: absolute;
  right: 14px;
  bottom: 34px;
  left: 14px;
  margin: 0;
  text-align: center;
  font-size: 11px;
  color: var(--ui-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail-footer {
  display: grid;
  gap: 12px;
  padding-top: 4px;
}

.detail-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ui-text-secondary);
  font-variant-numeric: tabular-nums;
}

.detail-meta gt-icon-button {
  --gt-icon-button-size: 24px;
  --gt-icon-button-color: var(--ui-text-secondary);
}

.detail-primary-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.play-pill {
  display: inline-flex;
  align-items: center;
  height: 36px;
  border-radius: 999px;
  border: 1px solid var(--music-button-primary-border, var(--music-pillar-border));
  background: var(--music-button-primary-bg, var(--music-hover-bg));
  box-shadow: var(--music-button-primary-shadow, inset 0 1px 0 var(--music-pillar-highlight));
  backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  overflow: hidden;
  color: var(--music-button-primary-text, var(--ui-text-primary));
}

.play-pill-main,
.play-pill-shuffle,
.enqueue-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 100%;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.play-pill-main {
  padding: 0 12px 0 14px;
}

.play-pill-shuffle {
  padding: 0 11px;
}

.play-pill-sep {
  width: 1px;
  height: 16px;
  background: color-mix(in srgb, currentColor 24%, transparent);
}

.play-pill-main:hover,
.play-pill-shuffle:hover {
  background: var(--music-button-primary-hover-bg, var(--music-active-bg));
}

.enqueue-btn {
  height: 36px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--music-button-secondary-border, var(--music-pillar-border));
  background: var(--music-button-secondary-bg, transparent);
  box-shadow: var(--music-button-secondary-shadow, inset 0 1px 0 var(--music-pillar-highlight));
  backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  color: var(--music-ink, var(--ui-text-secondary));
  font-weight: 500;
}

.enqueue-btn:hover {
  background: var(--music-button-secondary-hover-bg, var(--music-active-bg));
  border-color: var(--music-button-secondary-hover-border, var(--music-border-accent));
}

.play-pill-main svg,
.play-pill-shuffle svg,
.enqueue-btn svg {
  width: 14px;
  height: 14px;
}

.is-disabled {
  opacity: 0.42;
  pointer-events: none;
}

.detail-icon-bar {
  display: flex;
  align-items: center;
  gap: 6px;
}

.detail-icon-bar gt-icon-button {
  --gt-icon-button-size: 30px;
  --gt-icon-button-color: var(--ui-text-secondary);
}

.detail-icon-bar gt-icon-button[active] {
  --gt-icon-button-color: var(--music-accent-ink, var(--primary-color));
  --ui-icon-button-hover-bg: var(--music-active-bg);
  --ui-icon-button-hover-text: var(--music-accent-ink, var(--primary-color));
}

.detail-popover {
  position: absolute;
  right: 16px;
  bottom: 72px;
  z-index: 15;
  min-width: 172px;
  padding: 6px;
  border-radius: 10px;
  background: var(--music-surface-elevated, var(--music-pillar-bg));
  border: 1px solid var(--music-pillar-border);
  box-shadow: var(--music-popover-shadow, var(--ui-panel-shadow));
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  display: grid;
  gap: 2px;
}

.popover-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 6px;
  font-size: 12.5px;
  color: var(--ui-text-secondary);
  cursor: pointer;
}

.popover-item:hover {
  color: var(--ui-text-primary);
  background: var(--music-hover-bg);
}

.popover-item--danger:hover {
  color: var(--ui-state-error);
  background: var(--ui-status-danger-bg);
}

.popover-item svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
</style>
