<script lang="ts" setup>
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  provide,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { useRouter } from 'vue-router';
import type {
  MusicPlaylist,
  MusicRemoteCollection,
  MusicSong,
  MusicSourceAuthState,
  MusicSourceInfo,
  MusicSourceMutation,
  MusicSourceSection,
} from '@/contracts/music';
import UiButton from '../../components/ui/UiButton.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import MusicLibraryHome, { type BentoCardData, type PillarMode } from './MusicLibraryHome.vue';
import MusicPlaylistDialog from './MusicPlaylistDialog.vue';
import MusicArtwork from './MusicArtwork.vue';
import { useMusicCollections, importPlaylistText } from './useMusicCollections';
import { useRemoteMusicSource } from './useRemoteMusicSource';
import { peekFavoritesCache, readFavoritesCache } from './remoteFavoritesCache';
import MusicIcon from './MusicIcon.vue';
import MusicStage from './MusicStage.vue';
import MusicControls from './MusicControls.vue';
import MusicAudioEffectsDialog from './MusicAudioEffectsDialog.vue';
import MusicThemePopover from './MusicThemePopover.vue';
import { useMusicLyrics } from './useMusicLyrics';
import { MUSIC_PLAYBACK_KEY, musicError, useMusicPlayback } from './useMusicPlayback';
import { MUSIC_THEME_KEY, useMusicTheme } from './useMusicTheme';
import type { ActivePlaylistState } from './MusicPillarContent.vue';

const router = useRouter();
const {
  queue,
  state,
  song,
  preview,
  error,
  operate,
  changeQueue,
  toggle,
  seek,
  setQuality,
  preferredQuality,
  actualQuality,
  qualitySwitching,
  duration,
  position,
} = useMusicPlayback();

const api = window.musicApi;
const sources = shallowRef<readonly MusicSourceInfo[]>([]);
const selected = ref('');
const activeCanvasSource = ref('guyan');
const pillarMode = ref<PillarMode>('library');
const remoteSection = ref<MusicSourceSection>('playlists');
const finiteWall = ref(false);

const authState = shallowRef<MusicSourceAuthState>();
const authOpen = ref(false);
const authBusy = ref(false);
const authError = ref('');
const refreshingLibrary = ref(false);

let authTimer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

const {
  view,
  collections,
  playlist,
  liked: localLiked,
  dialog,
  save,
  change,
  toggleLike: toggleLocalLike,
  collectionError,
} = useMusicCollections();
const remoteStore = useRemoteMusicSource();
const importFile = ref<HTMLInputElement>();

const homeRef = ref<InstanceType<typeof MusicLibraryHome>>();
let homeCoords = { x: 0, y: 0 };
const selectedCardId = ref('');
const selectedRenderKey = ref('');
const playlistFilter = ref('');
const playlistSortReverse = ref(false);

const activeDetailCard = shallowRef<{
  list: MusicPlaylist;
  editable: boolean;
  isRemote: boolean;
  quickSection?: 'favorites' | 'recent' | 'cloud';
} | null>(null);

interface PlayToast {
  title: string;
  subtitle?: string;
  coverUrl?: string;
  seed?: string;
}
const playToast = shallowRef<PlayToast | null>(null);

const library = shallowRef<MusicSong[]>([]);
const searchQuery = ref('');
const searchSourceId = ref('');
const searchResults = shallowRef<MusicSong[]>([]);
const searchLoading = ref(false);
const searchError = ref('');
const nextOffset = ref<number>();
const expanded = ref(false);

// The home shortcut is a one-time request, including when this page is kept alive.
watch(
  () => router?.currentRoute.value,
  (route, previous) => {
    if (route?.path !== '/music') return;
    if (route.query.player === 'fullscreen') {
      expanded.value = true;
      void router.replace({
        path: route.path,
        query: { ...route.query, player: undefined },
        hash: route.hash,
      });
    } else if (previous?.path === '/home') {
      expanded.value = false;
    }
  },
  { immediate: true }
);

const queueOpen = ref(false);
const audioEffectsOpen = ref(false);
const lyricFocusOpen = ref(false);
const focusedPreviewSong = shallowRef<MusicSong | null>(null);
const themePopoverOpen = ref(false);
const themePopoverAnchor = shallowRef<HTMLElement | null>(null);
let searchVersion = 0;

provide(MUSIC_PLAYBACK_KEY, {
  position,
  duration,
  status: computed(() => state.value?.status),
  seekable: computed(() => Boolean(state.value?.seekable)),
  toggle,
  seek,
});
let sourcesVersion = 0;
let favoritesOpenSeq = 0;
let removeSources: (() => void) | undefined;

function showToast(payload: PlayToast) {
  playToast.value = payload;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    playToast.value = null;
  }, 2400);
}

const selectedSource = computed(() => sources.value.find((source) => source.id === selected.value));
const isRemoteTabActive = computed(() =>
  sources.value.some((source) => source.id === activeCanvasSource.value)
);

function writableSource(track: MusicSong) {
  return sources.value.find(
    (source) => source.id === track.sourceId && source.capabilities.includes('mutations')
  );
}
const dialogSource = computed(() =>
  dialog.value && 'song' in dialog.value ? writableSource(dialog.value.song) : undefined
);
const remoteLiked = shallowRef(new Set<string>());
const liked = computed(() => {
  const refs = new Set([...localLiked.value, ...remoteLiked.value]);
  if (activeDetailCard.value?.quickSection === 'favorites') {
    for (const item of activeDetailCard.value.list.items) refs.add(item.ref);
  }
  return refs;
});

function setRemoteLiked(track: MusicSong, value: boolean) {
  const refs = new Set(remoteLiked.value);
  if (value) refs.add(track.ref);
  else refs.delete(track.ref);
  remoteLiked.value = refs;
}

function toggleLike(track: MusicSong) {
  if (writableSource(track)) dialog.value = { mode: 'like', song: track };
  else void toggleLocalLike(track);
}

let previousAccountSource: string | undefined;

function restoreAccountSource() {
  if (previousAccountSource !== undefined) {
    selected.value = previousAccountSource;
    previousAccountSource = undefined;
  }
}

async function loginForSong(sourceId: string) {
  dialog.value = undefined;
  if (sourceId !== selected.value) previousAccountSource = selected.value;
  selected.value = sourceId;
  await nextTick();
  openAuthDialog();
}

function onSourceSaved(track: MusicSong, mutation: MusicSourceMutation, accountId: string) {
  const sourceId = track.sourceId;
  const name = writableSource(track)?.displayName ?? sourceId;
  const detail = activeDetailCard.value;
  const sameSource = activeCanvasSource.value === sourceId && detail?.isRemote;
  if (mutation.action === 'setFavorite') {
    setRemoteLiked(track, mutation.liked);
    void remoteStore.updateFavorite(track, accountId, mutation.liked);
    if (sameSource && detail.quickSection === 'favorites') {
      const rest = detail.list.items.filter((item) => item.ref !== track.ref);
      const items = mutation.liked ? [track, ...rest] : rest;
      activeDetailCard.value = { ...detail, list: { ...detail.list, items } };
    }
  } else if (
    sameSource &&
    detail.list.id === 'remote:' + mutation.playlistId &&
    !detail.list.items.some((item) => item.ref === track.ref)
  ) {
    activeDetailCard.value = {
      ...detail,
      list: { ...detail.list, items: [track, ...detail.list.items] },
    };
  }
  const action =
    mutation.action === 'addToPlaylist' ? '已添加到歌单' : mutation.liked ? '已喜欢' : '已取消喜欢';
  showToast({
    title: name + ' · ' + action,
    subtitle: track.title,
    coverUrl: track.coverUrl,
    seed: track.ref,
  });
  void remoteStore.loadSection(sourceId, 'playlists', true);
}

const currentRemoteSectionState = computed(() =>
  remoteStore.getSection(activeCanvasSource.value, remoteSection.value)
);

const resolvedPlaylistMeta = computed(() => {
  if (playlist.value) {
    return {
      list: playlist.value,
      editable: playlist.value.id !== 'favorites',
      isRemote: false,
    };
  }
  return activeDetailCard.value;
});

function pickLatestCover(items: readonly MusicSong[]): string | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const cover = items[index].coverUrl || items[index].album?.coverUrl;
    if (cover) return cover;
  }
  return undefined;
}

const musicThemeSource = computed(() => {
  if (song.value) {
    return {
      seed: song.value.ref,
      coverUrl: song.value.coverUrl || song.value.album?.coverUrl,
      label: song.value.title,
    };
  }

  if (focusedPreviewSong.value) {
    return {
      seed: focusedPreviewSong.value.ref,
      coverUrl: focusedPreviewSong.value.coverUrl || focusedPreviewSong.value.album?.coverUrl,
      label: focusedPreviewSong.value.title,
    };
  }

  const activeList = resolvedPlaylistMeta.value?.list;
  if (activeList) {
    const listCover = pickLatestCover(activeList.items);
    if (listCover) {
      return { seed: activeList.id, coverUrl: listCover, label: activeList.name };
    }
  }

  const remoteCover = currentRemoteSectionState.value.items.find((item) => item.coverUrl);
  if (remoteCover?.coverUrl) {
    return {
      seed: `remote:${remoteCover.sourceId}:${remoteCover.id}`,
      coverUrl: remoteCover.coverUrl,
      label: remoteCover.title,
    };
  }

  const favoriteCover = pickLatestCover(collections.value.favorites.items);
  if (favoriteCover) {
    return { seed: 'favorites', coverUrl: favoriteCover, label: '我喜欢的音乐' };
  }

  for (const list of collections.value.playlists) {
    const cover = pickLatestCover(list.items);
    if (cover) {
      return { seed: list.id, coverUrl: cover, label: list.name };
    }
  }

  const recentCover = pickLatestCover(collections.value.recent);
  if (recentCover) {
    return { seed: 'recent', coverUrl: recentCover, label: '最近播放' };
  }

  const localCover = pickLatestCover(library.value);
  if (localCover) {
    return { seed: 'local', coverUrl: localCover, label: '本地音乐' };
  }

  return { seed: 'guyantools-music', label: '默认封面' };
});

const musicTheme = useMusicTheme(musicThemeSource);
provide(MUSIC_THEME_KEY, musicTheme);

function openThemePopover(anchor: HTMLElement | null) {
  if (!anchor) return;
  if (themePopoverOpen.value && themePopoverAnchor.value === anchor) {
    themePopoverOpen.value = false;
    return;
  }
  themePopoverAnchor.value = anchor;
  themePopoverOpen.value = true;
}

function handleRegenerateTheme() {
  musicTheme.regenerate();
  showToast({
    title: `主题配色 · ${musicTheme.displayName.value}`,
    subtitle: musicTheme.description.value || undefined,
    coverUrl: musicThemeSource.value.coverUrl,
    seed: musicThemeSource.value.seed,
  });
}

const currentSongInPlaylist = computed(() =>
  resolvedPlaylistMeta.value?.list.items.find((item) => item.ref === song.value?.ref)
);

const { lines: playlistLines, activeIndex } = useMusicLyrics(currentSongInPlaylist, position);
const activeLyricLine = computed(() => playlistLines.value[activeIndex.value]?.fullText ?? '');

const activePlaylistState = computed<ActivePlaylistState | null>(() => {
  const meta = resolvedPlaylistMeta.value;
  if (!meta) return null;
  return {
    list: meta.list,
    editable: meta.editable,
    isRemote: meta.isRemote,
    loading: meta.isRemote && remoteStore.detailLoading.value,
    syncing: meta.isRemote && remoteStore.detailSyncing.value,
    error: meta.isRemote ? remoteStore.detailError.value : '',
    needsAuth: meta.isRemote && remoteStore.detailNeedsAuth.value,
    filter: playlistFilter.value,
    sortReverse: playlistSortReverse.value,
    activeLyric: activeLyricLine.value,
  };
});

watch(
  () => (state.value?.status === 'playing' ? song.value?.ref : null),
  (active) => {
    if (active) void change();
  }
);

watch(activeCanvasSource, (next) => {
  favoritesOpenSeq++;
  if (next === 'guyan') {
    if (!['playlists', 'recommend'].includes(remoteSection.value)) {
      remoteSection.value = 'playlists';
    }
    return;
  }
  if (next === 'local') return;
  const source = sources.value.find((entry) => entry.id === next);
  if (source) {
    selected.value = next;
    if (source.capabilities.includes('search')) searchSourceId.value = next;
    void remoteStore.loadSection(next, remoteSection.value);
  }
});

watch(remoteSection, (section) => {
  if (isRemoteTabActive.value) {
    void remoteStore.loadSection(activeCanvasSource.value, section);
  }
});

let authVersion = 0;
watch(selected, () => {
  authVersion++;
  authBusy.value = false;
  authOpen.value = false;
  authState.value = undefined;
  authError.value = '';
  clearTimeout(authTimer);
  if (selectedSource.value?.capabilities.includes('auth')) void refreshAuth();
});

watch([pillarMode, searchSourceId], ([mode, sourceId]) => {
  const accountSource = mode === 'search' ? sourceId : activeCanvasSource.value;
  if (sources.value.some((source) => source.id === accountSource)) selected.value = accountSource;
});

watch(searchSourceId, () => {
  searchVersion++;
  nextOffset.value = undefined;
  searchResults.value = [];
  searchError.value = '';
  searchLoading.value = false;
});

function openCardFromHome(payload: { card: BentoCardData; renderKey: string }) {
  selectedCardId.value = payload.card.id;
  selectedRenderKey.value = payload.renderKey;
  playlistFilter.value = '';
  playlistSortReverse.value = false;
  error.value = collectionError.value = '';
  expanded.value = false;

  const { card } = payload;
  if (card.remoteCollection && card.sourceId && card.remoteKind) {
    if (card.remoteKind === 'favorites') {
      void openRemoteFavorites(card.sourceId, card.remoteCollection);
      return;
    }
    favoritesOpenSeq++;
    const col = card.remoteCollection;
    activeDetailCard.value = {
      list: {
        id: `remote:${col.id}`,
        name: col.title,
        description: col.description || col.subtitle || '',
        tags: col.tags ?? [],
        items: col.items ?? [],
      },
      editable: false,
      isRemote: true,
    };
    view.value = 'detail-remote';
    pillarMode.value = 'playlist';
    void remoteStore.loadDetail(card.sourceId, col.id, card.remoteKind).then((detail) => {
      if (
        !detail ||
        activeCanvasSource.value !== col.sourceId ||
        activeDetailCard.value?.list.id !== `remote:${col.id}`
      )
        return;
      activeDetailCard.value = {
        list: {
          id: `remote:${detail.collection.id}`,
          name: detail.collection.title,
          description: detail.collection.description || detail.collection.subtitle || '',
          tags: detail.collection.tags ?? [],
          items: detail.items,
        },
        editable: false,
        isRemote: true,
      };
    });
    return;
  }

  if (card.kind === 'favorites') {
    favoritesOpenSeq++;
    activeDetailCard.value = null;
    view.value = 'favorites';
    pillarMode.value = 'playlist';
    return;
  }

  if (card.kind === 'playlist' && card.playlist) {
    favoritesOpenSeq++;
    activeDetailCard.value = null;
    view.value = card.playlist.id;
    pillarMode.value = 'playlist';
    return;
  }

  if (card.kind === 'recent') {
    favoritesOpenSeq++;
    activeDetailCard.value = {
      list: {
        id: 'detail-recent',
        name: '最近播放',
        description: 'GuYan 本地播放记录',
        tags: ['最近'],
        items: collections.value.recent,
      },
      editable: false,
      isRemote: false,
    };
    view.value = 'detail-local-recent';
    pillarMode.value = 'playlist';
    return;
  }

  favoritesOpenSeq++;

  activeDetailCard.value = {
    list: {
      id: card.id,
      name: card.title,
      description: card.subtitle,
      tags: card.tags,
      items: card.items,
    },
    editable: false,
    isRemote: false,
  };
  view.value = 'detail-virtual';
  pillarMode.value = 'playlist';
}

function onCanvasMove(coords: { x: number; y: number }) {
  homeCoords = coords;
}

async function openRemoteFavorites(
  sourceId: string,
  knownCollection?: MusicRemoteCollection,
  force = false
) {
  const openSeq = ++favoritesOpenSeq;
  const accountKey = authState.value?.accountId || 'default';
  let cached = peekFavoritesCache(sourceId, accountKey);
  if (!cached) {
    cached = await readFavoritesCache(sourceId, accountKey);
    if (openSeq !== favoritesOpenSeq || activeCanvasSource.value !== sourceId) return;
  }

  if (!force || activeDetailCard.value?.quickSection !== 'favorites') {
    playlistFilter.value = '';
    playlistSortReverse.value = false;
  }

  if (cached) {
    remoteStore.detailLoading.value = false;
    remoteStore.detailSyncing.value = true;
    remoteStore.detailError.value = '';
    remoteStore.detailNeedsAuth.value = false;
    activeDetailCard.value = {
      list: {
        id: `remote:${cached.collection.id}`,
        name: cached.collection.title || knownCollection?.title || '我喜欢的音乐',
        description:
          cached.collection.description ||
          cached.collection.subtitle ||
          knownCollection?.description ||
          knownCollection?.subtitle ||
          selectedSource.value?.displayName ||
          '',
        tags: cached.collection.tags ?? knownCollection?.tags ?? [],
        items: cached.items,
      },
      editable: false,
      isRemote: true,
      quickSection: 'favorites',
    };
  } else if (
    force &&
    activeDetailCard.value?.quickSection === 'favorites' &&
    activeDetailCard.value.list.items.length > 0
  ) {
    remoteStore.detailSyncing.value = true;
  } else {
    remoteStore.detailLoading.value = true;
    remoteStore.detailSyncing.value = true;
    remoteStore.detailError.value = '';
    remoteStore.detailNeedsAuth.value = false;
    const initialId = knownCollection ? `remote:${knownCollection.id}` : 'remote-quick:favorites';
    activeDetailCard.value = {
      list: {
        id: initialId,
        name: knownCollection?.title || '我喜欢的音乐',
        description:
          knownCollection?.description ||
          knownCollection?.subtitle ||
          selectedSource.value?.displayName ||
          '',
        tags: knownCollection?.tags ?? [],
        items: knownCollection?.items ?? [],
      },
      editable: false,
      isRemote: true,
      quickSection: 'favorites',
    };
  }
  view.value = 'detail-remote';
  pillarMode.value = 'playlist';

  await remoteStore.loadFavoritesWithCache({
    sourceId,
    accountId: authState.value?.accountId,
    knownCollectionId: knownCollection?.id,
    knownCollection,
    preloadedCache: cached,
    force,
    onUpdate: ({ collection, items, fromCache, syncing, diff }) => {
      if (
        openSeq !== favoritesOpenSeq ||
        activeCanvasSource.value !== sourceId ||
        activeDetailCard.value?.quickSection !== 'favorites'
      )
        return;
      const nextId = `remote:${collection.id}`;
      const current = activeDetailCard.value.list;
      if (fromCache && current.id === nextId && current.items === items) {
        return;
      }
      if (
        !fromCache ||
        current.id !== nextId ||
        current.name !== (collection.title || '我喜欢的音乐') ||
        current.items !== items
      ) {
        activeDetailCard.value = {
          list: {
            id: nextId,
            name: collection.title || '我喜欢的音乐',
            description: collection.description || collection.subtitle || '',
            tags: collection.tags ?? [],
            items,
          },
          editable: false,
          isRemote: true,
          quickSection: 'favorites',
        };
      }
      if (!syncing && !fromCache && diff?.changed) {
        const parts: string[] = [];
        if (diff.added.length) parts.push(`+${diff.added.length} 首`);
        if (diff.removedRefs.length) parts.push(`-${diff.removedRefs.length} 首`);
        const subtitle = parts.join(' · ') || (diff.reordered ? '排序已同步' : '歌单信息已更新');
        showToast({
          title: '我喜欢的音乐已同步',
          subtitle,
          coverUrl: collection.coverUrl,
          seed: collection.id,
        });
      }
    },
  });
}

async function openRemoteQuickCollection(section: 'favorites' | 'recent' | 'cloud', force = false) {
  const sourceId = activeCanvasSource.value;
  if (!isRemoteTabActive.value) return;
  if (
    selectedSource.value?.capabilities.includes('auth') &&
    authState.value?.status !== 'signed-in'
  ) {
    openAuthDialog();
    return;
  }

  if (section === 'favorites') {
    await openRemoteFavorites(sourceId, undefined, force);
    return;
  }

  favoritesOpenSeq++;
  playlistFilter.value = '';
  playlistSortReverse.value = false;
  const labelMap = {
    recent: '最近播放',
    cloud: '音乐云盘',
  };
  const tempId = `remote-quick:${section}`;
  // Mark loading before switching views so the wall renders placeholders instead of an empty flash.
  remoteStore.detailLoading.value = true;
  remoteStore.detailError.value = '';
  remoteStore.detailNeedsAuth.value = false;
  activeDetailCard.value = {
    list: {
      id: tempId,
      name: labelMap[section],
      description: selectedSource.value?.displayName || '',
      tags: [],
      items: [],
    },
    editable: false,
    isRemote: true,
    quickSection: section,
  };
  view.value = 'detail-remote';
  pillarMode.value = 'playlist';

  const collections = await remoteStore.loadSection(sourceId, section, force);
  if (activeCanvasSource.value !== sourceId || activeDetailCard.value?.list.id !== tempId) return;
  const collection = collections.find(
    (item) => item.sourceId === sourceId && item.kind === section
  );
  if (!collection) {
    const state = remoteStore.getSection(sourceId, section);
    remoteStore.detailLoading.value = false;
    remoteStore.detailNeedsAuth.value = state.needsAuth;
    remoteStore.detailError.value = state.error;
    return;
  }
  const detail = await remoteStore.loadDetail(sourceId, collection.id, section);
  if (
    !detail ||
    activeCanvasSource.value !== sourceId ||
    activeDetailCard.value?.list.id !== tempId
  )
    return;
  activeDetailCard.value = {
    list: {
      id: `remote:${detail.collection.id}`,
      name: detail.collection.title || labelMap[section],
      description: detail.collection.description || detail.collection.subtitle || '',
      tags: detail.collection.tags ?? [],
      items: detail.items,
    },
    editable: false,
    isRemote: true,
    quickSection: section,
  };
}

function openLocalQuickCollection(kind: 'favorites' | 'recent') {
  playlistFilter.value = '';
  playlistSortReverse.value = false;
  if (kind === 'favorites') {
    activeDetailCard.value = null;
    view.value = 'favorites';
    pillarMode.value = 'playlist';
    return;
  }
  activeDetailCard.value = {
    list: {
      id: 'detail-recent',
      name: '最近播放',
      description: 'GuYan 本地播放记录',
      tags: ['最近'],
      items: collections.value.recent,
    },
    editable: false,
    isRemote: false,
  };
  view.value = 'detail-local-recent';
  pillarMode.value = 'playlist';
}

function backFromPlaylist() {
  favoritesOpenSeq++;
  remoteStore.cancelDetail();
  activeDetailCard.value = null;
  view.value = 'home';
  pillarMode.value = 'library';
}

function switchPillarMode(mode: PillarMode) {
  favoritesOpenSeq++;
  expanded.value = false;
  if (mode !== 'playlist') {
    remoteStore.cancelDetail();
    activeDetailCard.value = null;
    view.value = 'home';
  }
  pillarMode.value = mode;
}

function locatePlayingCard() {
  const active = song.value;
  if (!active || expanded.value) return;
  if (homeRef.value?.locateCurrentSong()) return;

  if (queue.value.items.some((item) => item.ref === active.ref)) {
    queueOpen.value = true;
    return;
  }

  showToast({
    title: '未找到当前播放卡片',
    subtitle: active.title,
    coverUrl: active.coverUrl,
    seed: active.ref,
  });
}

function handleQueueAction(action: 'clear' | 'shuffle' | 'save') {
  if (action === 'clear') {
    void changeQueue({ action: 'clear' });
  } else if (action === 'shuffle') {
    void changeQueue({ action: 'shuffle' });
  } else {
    dialog.value = {
      mode: 'create',
      items: queue.value.items,
      notice: '将当前队列保存为本地歌单，重复歌曲只保存一次。',
    };
  }
}

async function importList(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  input.value = '';
  error.value = '';
  if (file.size > 1024 * 1024) {
    error.value = '请选择小于 1 MB 的 M3U 或 M3U8 文件。';
    return;
  }
  try {
    const { items, skipped } = importPlaylistText(await file.text(), library.value);
    if (!items.length) {
      error.value = '没有匹配到本地歌曲。请先导入音频文件，再选择对应的 M3U 或 M3U8 歌单。';
      return;
    }
    dialog.value = {
      mode: 'create',
      items,
      title: file.name.replace(/\.m3u8?$/i, ''),
      notice:
        '已匹配 ' +
        items.length +
        ' 首本地歌曲' +
        (skipped ? '，跳过 ' + skipped + ' 条未匹配或重名的记录。' : '。'),
    };
  } catch {
    error.value = '歌单读取失败，请检查文件是否可用。';
  }
}

function addQueue() {
  if (playlist.value) {
    void change({ action: 'add', id: playlist.value.id, items: queue.value.items });
  }
}

function createWithSong() {
  if (dialog.value?.mode === 'add') dialog.value = { mode: 'create', items: [dialog.value.song] };
}

async function reloadSources() {
  const version = ++sourcesVersion;
  try {
    const available = (await api?.listSources()) ?? [];
    if (version !== sourcesVersion) return;
    sources.value = available.filter((entry) => entry.id !== 'local' && entry.id !== 'guyan');
    const searchSources = sources.value.filter((entry) => entry.capabilities.includes('search'));
    if (
      searchSourceId.value !== 'local' &&
      !searchSources.some((entry) => entry.id === searchSourceId.value)
    ) {
      searchSourceId.value = searchSources[0]?.id ?? 'local';
    }
    if (
      activeCanvasSource.value === 'remote-placeholder' ||
      (!isRemoteTabActive.value && !['guyan', 'local'].includes(activeCanvasSource.value))
    ) {
      activeCanvasSource.value = sources.value[0]?.id ?? 'remote-placeholder';
    }
    const authSources = sources.value.filter((entry) => entry.capabilities.includes('auth'));
    const activeSource =
      pillarMode.value === 'search' ? searchSourceId.value : activeCanvasSource.value;
    const accountSource = sources.value.some((source) => source.id === activeSource)
      ? activeSource
      : (authSources.find((entry) => entry.id === selected.value)?.id ?? authSources[0]?.id ?? '');
    if (accountSource !== selected.value) selected.value = accountSource;
    else if (authState.value?.status !== 'checking') void refreshAuth();
  } catch (cause) {
    if (version === sourcesVersion) searchError.value = musicError(cause);
  }
}

function scheduleAuthPoll(nextState: MusicSourceAuthState) {
  clearTimeout(authTimer);
  if (nextState.status !== 'checking' || !nextState.sessionId) return;
  const delay = Math.max(1000, nextState.pollAfterMs ?? 2000);
  authTimer = setTimeout(() => void pollAuth(), delay);
}

async function refreshAuth() {
  if (!api || !selectedSource.value?.capabilities.includes('auth') || authBusy.value) return;
  const version = ++authVersion;
  try {
    const next = await api.getSourceAuthState(selected.value);
    if (version !== authVersion) return;
    const wasSignedIn = authState.value?.status === 'signed-in';
    authState.value = next;
    if (
      next.status === 'signed-in' &&
      !wasSignedIn &&
      activeCanvasSource.value === selected.value
    ) {
      void remoteStore.loadSection(activeCanvasSource.value, remoteSection.value, true);
    }
  } catch (cause) {
    if (version === authVersion) authError.value = musicError(cause);
  }
}

async function loginSource(method = 'qr') {
  if (!api || !selectedSource.value?.capabilities.includes('auth')) return;
  const version = ++authVersion;
  authBusy.value = method === 'qr';
  authError.value = '';
  try {
    const next = await api.loginSource(selected.value, method);
    if (version !== authVersion) return;
    authState.value = next;
    if (next.status === 'signed-in') {
      if (!next.accountId) {
        const account = await api.getSourceAuthState(selected.value);
        if (version !== authVersion) return;
        authState.value = account;
        if (account.status !== 'signed-in') {
          authError.value = account.message || '登录状态已失效，请重新扫码。';
          return;
        }
      }
      remoteLiked.value = new Set(
        [...remoteLiked.value].filter((key) => !key.startsWith(selected.value + ':'))
      );
      remoteStore.resetAll(selected.value);
      if (activeCanvasSource.value === selected.value) {
        void remoteStore.loadSection(activeCanvasSource.value, remoteSection.value, true);
      }
      showToast({
        title: `已登录 · ${authState.value.nickname || selectedSource.value?.displayName}`,
        coverUrl: authState.value.avatarUrl,
        seed: 'profile',
      });
      authOpen.value = false;
      restoreAccountSource();
      return;
    }
    scheduleAuthPoll(next);
  } catch (cause) {
    if (version === authVersion) authState.value = { status: 'error', message: musicError(cause) };
  } finally {
    if (version === authVersion) authBusy.value = false;
  }
}

function openAuthDialog() {
  if (!selectedSource.value?.capabilities.includes('auth')) return;
  authOpen.value = true;
  if (authState.value?.status === 'checking') scheduleAuthPoll(authState.value);
  else void refreshAuth();
}

function closeAuthDialog() {
  authOpen.value = false;
  restoreAccountSource();
  authVersion++;
  authBusy.value = false;
  clearTimeout(authTimer);
}

async function pollAuth() {
  if (authState.value?.sessionId) await loginSource('qr:poll:' + authState.value.sessionId);
}

async function logoutSource() {
  if (!api || !selected.value) return;
  const version = ++authVersion;
  authBusy.value = true;
  clearTimeout(authTimer);
  try {
    await api.logoutSource(selected.value);
    if (version !== authVersion) return;
    authState.value = { status: 'signed-out' };
    remoteStore.clearAccountData(selected.value);
    remoteLiked.value = new Set(
      [...remoteLiked.value].filter((key) => !key.startsWith(selected.value + ':'))
    );
    if (activeDetailCard.value?.isRemote) backFromPlaylist();
    if (isRemoteTabActive.value) {
      void remoteStore.loadSection(activeCanvasSource.value, remoteSection.value, true);
    }
  } catch (cause) {
    if (version === authVersion) authError.value = musicError(cause);
  } finally {
    if (version === authVersion) authBusy.value = false;
  }
}
async function runSearch(offset = 0) {
  const keyword = searchQuery.value.trim();
  if (!keyword) return;
  if (searchSourceId.value === 'local') {
    const q = keyword.toLowerCase();
    searchResults.value = library.value.filter((item) =>
      [item.title, item.album?.name, ...item.artists.map((a) => a.name)].some((part) =>
        part?.toLowerCase().includes(q)
      )
    );
    nextOffset.value = undefined;
    searchError.value = '';
    return;
  }
  const sourceId = searchSourceId.value;
  if (!api || !sourceId) return;
  const version = ++searchVersion;
  const pageOffset = offset ? (nextOffset.value ?? offset) : 0;
  searchLoading.value = true;
  searchError.value = '';
  try {
    const result = await api.search(sourceId, keyword, { limit: 30, offset: pageOffset });
    if (version !== searchVersion) return;
    searchResults.value = offset ? [...searchResults.value, ...result.items] : result.items;
    const next = result.nextOffset ?? pageOffset + result.items.length;
    nextOffset.value = result.hasMore && next > pageOffset ? next : undefined;
  } catch (cause) {
    if (version === searchVersion) searchError.value = musicError(cause);
  } finally {
    if (version === searchVersion) searchLoading.value = false;
  }
}

async function importSongs() {
  const destination = playlist.value?.id;
  if (!api) return;
  try {
    const imported = await api.importFiles();
    if (!imported.length) return;
    library.value = await api.listLocalSongs();
    if (destination) {
      await change({ action: 'add', id: destination, items: imported });
      showToast({
        title: `已导入 ${imported.length} 首歌曲`,
        subtitle: playlist.value?.name,
        seed: destination,
      });
      return;
    }
    showToast({
      title: `已导入 ${imported.length} 首本地音乐`,
      subtitle: imported[0]?.title,
      coverUrl: imported[0]?.coverUrl,
      seed: imported[0]?.ref,
    });
    if (!song.value) await changeQueue({ action: 'replace', items: imported, index: 0 });
  } catch (cause) {
    error.value = musicError(cause);
  }
}

function playList(items: MusicSong[], index: number) {
  const playable = items.filter((item) => item.availability !== 'unavailable');
  const start = playable.indexOf(items[index]);
  if (start !== -1) return changeQueue({ action: 'replace', items: playable, index: start });
}

function playShuffled(items: MusicSong[]) {
  const copy = items.filter((item) => item.availability !== 'unavailable');
  for (let index = copy.length - 1; index > 0; index--) {
    const swap = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  if (copy.length) void changeQueue({ action: 'replace', items: copy, index: 0 });
}

async function enqueueAll(items: MusicSong[]) {
  const playable = items.filter((item) => item.availability !== 'unavailable');
  if (!playable.length) return;
  if (!queue.value.items.length) {
    await changeQueue({ action: 'replace', items: playable, index: 0 });
    return;
  }
  for (const entry of playable) {
    await changeQueue({ action: 'enqueue', song: entry, placement: 'last' });
  }
}

function handleKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.isComposing)
    return;
  if (dialog.value || authOpen.value) return;
  if (event.key === 'Escape') {
    if (queueOpen.value) queueOpen.value = false;
    else if (expanded.value) expanded.value = false;
    else if (homeRef.value?.dismissSongFocus()) return;
    else if (pillarMode.value === 'playlist') backFromPlaylist();
    else if (pillarMode.value !== 'library') pillarMode.value = 'library';
    return;
  }
  if (
    event
      .composedPath()
      .some(
        (node) =>
          node instanceof HTMLElement &&
          (node.isContentEditable ||
            node.matches(
              'input,textarea,select,button,[role=button],[role=slider],gt-select,gt-tabs,gt-input'
            ))
      )
  )
    return;
  if (!song.value) return;
  if (event.code === 'Space') void toggle();
  else if (event.key === 'ArrowRight') seek(position.value + 5);
  else if (event.key === 'ArrowLeft') seek(position.value - 5);
  else return;
  event.preventDefault();
}

function activate() {
  if (removeSources || !api) return;
  removeSources = api.onSourcesChanged(reloadSources);
  window.addEventListener('keydown', handleKey);
  void reloadSources();
  void change();
  void api
    .listLocalSongs()
    .then((items) => {
      library.value = items;
    })
    .catch((cause) => {
      error.value = musicError(cause);
    });
}

function deactivate() {
  dialog.value = undefined;
  queueOpen.value = false;
  lyricFocusOpen.value = false;
  themePopoverOpen.value = false;
  closeAuthDialog();
  sourcesVersion++;
  removeSources?.();
  removeSources = undefined;
  clearTimeout(authTimer);
  clearTimeout(toastTimer);
  clearTimeout(refreshTimer);
  window.removeEventListener('keydown', handleKey);
}

function refreshLibrary() {
  refreshingLibrary.value = true;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshingLibrary.value = false;
  }, 650);
  void reloadSources();
  void change();
  if (activeDetailCard.value?.quickSection) {
    void openRemoteQuickCollection(activeDetailCard.value.quickSection, true);
  } else if (isRemoteTabActive.value) {
    void remoteStore.loadSection(activeCanvasSource.value, remoteSection.value, true);
  }
  void api
    ?.listLocalSongs()
    .then((items) => {
      library.value = items;
    })
    .catch((cause) => {
      error.value = musicError(cause);
    });
}

onMounted(activate);
onActivated(activate);
onDeactivated(() => {
  audioEffectsOpen.value = false;
  deactivate();
});
onBeforeUnmount(() => {
  favoritesOpenSeq++;
  remoteStore.cancelDetail();
  deactivate();
});
</script>

<template>
  <main
    class="music-page music-page--canvas"
    :class="{
      'music-page--expanded': expanded,
      'music-page--lyric-focus': lyricFocusOpen,
      'music-page--folia-theme': musicTheme.enabled.value,
    }"
    :style="musicTheme.pageStyle.value"
  >
    <input ref="importFile" type="file" hidden accept=".m3u,.m3u8" @change="importList" />

    <div v-if="expanded" class="stage-wrap">
      <MusicStage
        :song="song"
        :state="state"
        expanded
        :preview="preview"
        :duration="duration"
        @expand="expanded = false"
        @audio-effects="audioEffectsOpen = true"
        @open-theme-popover="openThemePopover"
        @regenerate-theme="handleRegenerateTheme"
        @seek="seek"
      />
    </div>

    <MusicLibraryHome
      v-else
      ref="homeRef"
      :collections="collections"
      :local="library"
      :queue="queue"
      :current-song="song"
      :playing="state?.status === 'playing'"
      :liked="liked"
      :sources="sources"
      :active-source="activeCanvasSource"
      :pillar-mode="pillarMode"
      :search-source-id="searchSourceId"
      :search-query="searchQuery"
      :search-results="searchResults"
      :search-loading="searchLoading"
      :search-error="searchError"
      :search-has-more="nextOffset !== undefined"
      :auth-state="authState"
      :remote-section-state="currentRemoteSectionState"
      :remote-section="remoteSection"
      :active-playlist="activePlaylistState"
      :selected-card-id="selectedCardId"
      :selected-render-key="selectedRenderKey"
      :initial-offset-x="homeCoords.x"
      :initial-offset-y="homeCoords.y"
      :finite-wall="finiteWall"
      :refreshing="refreshingLibrary"
      @update:active-source="activeCanvasSource = $event"
      @update:pillar-mode="switchPillarMode"
      @update:remote-section="remoteSection = $event"
      @update:finite-wall="finiteWall = $event"
      @update:search-source-id="searchSourceId = $event"
      @update:search-query="searchQuery = $event"
      @update:playlist-filter="playlistFilter = $event"
      @toggle-playlist-sort="playlistSortReverse = !playlistSortReverse"
      @search="runSearch($event ?? 0)"
      @canvas-move="onCanvasMove"
      @open-card="openCardFromHome"
      @open-remote-quick="openRemoteQuickCollection"
      @open-local-quick="openLocalQuickCollection"
      @back-from-playlist="backFromPlaylist"
      @play-card="playList"
      @play-song="playList([$event], 0)"
      @toggle-play="toggle"
      @seek="seek"
      @lyric-focus-change="lyricFocusOpen = $event"
      @focus-song-change="focusedPreviewSong = $event"
      @enqueue-song="changeQueue({ action: 'enqueue', song: $event })"
      @remove-playlist-song="
        resolvedPlaylistMeta?.editable &&
        change({ action: 'remove', id: resolvedPlaylistMeta.list.id, ref: $event.ref })
      "
      @toggle-like="toggleLike"
      @show-queue="queueOpen = true"
      @playlist-play-all="
        (items) => {
          const idx = items.findIndex((i) => i.availability !== 'unavailable');
          if (idx >= 0) playList(items, idx);
        }
      "
      @playlist-shuffle="playShuffled"
      @playlist-enqueue-all="enqueueAll"
      @playlist-add-queue="addQueue"
      @dialog="dialog = $event"
      @auth="openAuthDialog"
      @files="importSongs"
      @import="importFile?.click()"
      @refresh="refreshLibrary"
      @open-theme-popover="openThemePopover"
      @regenerate-theme="handleRegenerateTheme"
      @toast="showToast"
      @open-plugins="router.push('/plugins')"
    />

    <Transition name="play-toast">
      <div v-if="playToast" class="music-play-toast" role="status" aria-live="polite">
        <span class="music-play-toast__cover">
          <MusicArtwork
            :seed="playToast.seed || 'favorites'"
            :url="playToast.coverUrl"
            :size="96"
          />
        </span>
        <span class="music-play-toast__copy">
          <strong>{{ playToast.title }}</strong>
          <small v-if="playToast.subtitle">{{ playToast.subtitle }}</small>
        </span>
      </div>
    </Transition>

    <div class="corner-shortcuts" aria-label="画布快捷操作">
      <UiIconButton
        v-if="!expanded && song"
        class="corner-btn corner-btn--locate"
        shape="circle"
        aria-label="定位到当前播放卡片"
        title="定位到当前播放卡片"
        @click="locatePlayingCard"
      >
        <MusicIcon name="locate" />
      </UiIconButton>
      <UiIconButton
        v-if="!expanded"
        class="corner-btn"
        shape="circle"
        aria-label="一键回中画布"
        title="一键回中画布"
        @click="homeRef?.recenter()"
      >
        <MusicIcon name="crosshair" />
      </UiIconButton>
      <UiIconButton
        class="corner-btn"
        shape="circle"
        :active="expanded"
        :aria-label="expanded ? '退出全屏播放舞台' : '切换沉浸播放舞台'"
        :title="expanded ? '退出全屏播放舞台' : '切换沉浸播放舞台'"
        @click="expanded = !expanded"
      >
        <MusicIcon :name="expanded ? 'collapse' : 'sliders'" />
      </UiIconButton>
    </div>

    <UiDialog
      v-if="authOpen && selectedSource"
      :model-value="true"
      :width="420"
      :max-width="'calc(100vw - 40px)'"
      :aria-label="selectedSource.displayName + '登录'"
      :persistent="authBusy"
      @close="closeAuthDialog"
    >
      <template #header>
        <div class="music-auth__title music-themed-dialog">
          {{ selectedSource.displayName }}登录
        </div>
      </template>
      <div class="music-auth music-themed-dialog">
        <img
          v-if="authState?.qrImage"
          class="music-auth__qr"
          :src="authState.qrImage"
          alt="登录二维码"
        />
        <p v-if="authState?.status === 'checking'">
          {{ authState.message || `请使用${selectedSource.displayName} App 扫码并确认登录。` }}
        </p>
        <p v-else-if="authState?.status === 'signed-in'">
          {{ authState.nickname ? '已登录：' + authState.nickname : '已登录' }}
        </p>
        <p v-else-if="authState?.status === 'error'" role="alert">
          {{ authState.message || '登录失败，请重试。' }}
        </p>
        <p v-else-if="!authState?.message">
          登录后可查看你的{{ selectedSource.displayName }}音乐库。
        </p>
        <p
          v-if="
            authState?.message && authState.status !== 'error' && authState.status !== 'checking'
          "
        >
          {{ authState.message }}
        </p>
        <a v-if="authState?.qrUrl" :href="authState.qrUrl" target="_blank" rel="noreferrer"
          >在浏览器中打开二维码</a
        >
      </div>
      <template #footer>
        <div class="music-auth__actions">
          <UiButton size="sm" :disabled="authBusy" @click="closeAuthDialog">关闭</UiButton>
          <UiButton
            v-if="authState?.status === 'signed-in'"
            size="sm"
            variant="danger"
            :disabled="authBusy"
            @click="logoutSource"
            >退出登录</UiButton
          >
          <UiButton
            v-else
            size="sm"
            variant="primary"
            :disabled="authBusy || authState?.status === 'checking'"
            @click="loginSource()"
            >生成二维码</UiButton
          >
        </div>
      </template>
    </UiDialog>

    <MusicPlaylistDialog
      v-if="dialog"
      :key="dialog.mode + ('song' in dialog ? dialog.song.ref : '')"
      :source="dialogSource"
      @source-saved="onSourceSaved"
      @favorite-state="setRemoteLiked"
      @login="loginForSong"
      :dialog="dialog"
      :collections="collections"
      :save="save"
      @create="createWithSong"
      @close="dialog = undefined"
    />

    <div v-if="error || collectionError" class="music-error music-error--floating" role="alert">
      <span>{{ error || collectionError }}</span>
      <UiIconButton title="关闭" aria-label="关闭" size="sm" @click="error = collectionError = ''">
        <MusicIcon name="close" />
      </UiIconButton>
    </div>

    <MusicAudioEffectsDialog v-model="audioEffectsOpen" />

    <MusicThemePopover
      :open="themePopoverOpen"
      :anchor="themePopoverAnchor"
      @close="themePopoverOpen = false"
      @regenerate="handleRegenerateTheme"
    />

    <MusicControls
      :queue="queue"
      :state="state"
      :song="song"
      :duration="duration"
      :position="position"
      :expanded="expanded"
      :liked="!!song && liked.has(song.ref)"
      :can-locate="Boolean(song && !expanded)"
      :preferred-quality="preferredQuality"
      :actual-quality="actualQuality"
      :quality-switching="qualitySwitching"
      @queue="changeQueue"
      @toggle="toggle"
      @seek="seek"
      @quality="setQuality"
      @command="operate"
      :queue-open="queueOpen"
      @show-queue="queueOpen = !queueOpen"
      @close-queue="queueOpen = false"
      @queue-action="handleQueueAction"
      @audio-effects="audioEffectsOpen = true"
      @stage="expanded = !expanded"
      @like="song && toggleLike(song)"
      @locate="locatePlayingCard"
    />
  </main>
</template>

<style lang="scss" scoped src="./MusicPage.scss"></style>
