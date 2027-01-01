<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { StorageSerializers, useLocalStorage } from '@vueuse/core';
import type {
  MusicCollections,
  MusicPlaylist,
  MusicQueueSnapshot,
  MusicRemoteCollection,
  MusicSong,
  MusicSourceAuthState,
  MusicSourceCollectionKind,
  MusicSourceInfo,
  MusicSourceSection,
} from '@/contracts/music';
import UiButton from '../../components/ui/UiButton.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import MusicTrackList from './MusicTrackList.vue';
import MusicArtwork from './MusicArtwork.vue';
import {
  artworkCacheVersion,
  DEFAULT_CARD_ARTWORK_SIZE,
  isArtworkReady,
  optimizeArtworkUrl,
  preloadArtwork,
} from './artworkPreload';
import MusicIcon, { type MusicIconName } from './MusicIcon.vue';
import MusicSongFocusCard from './MusicSongFocusCard.vue';
import MusicPillarContent, {
  type ActivePlaylistState,
  type PillarFaceSnapshot,
  type PillarMode,
} from './MusicPillarContent.vue';
import type { LibraryDialog } from './useMusicCollections';
import {
  computeVisibleWallSlots,
  findRenderKeyForItemIndex,
  resolveExpandedSlotBounds,
  type VirtualWallPlacement,
} from './virtualBento';
import { useCanvasPhysics } from './useCanvasPhysics';
import type { RemoteQuickSection, RemoteSectionState } from './useRemoteMusicSource';

export type { PillarMode };

export interface BentoCardData {
  id: string;
  kind:
    | 'playlist'
    | 'favorites'
    | 'local'
    | 'recent'
    | 'album'
    | 'cloud'
    | 'daily'
    | 'heart'
    | 'song'
    | 'skeleton';
  badgePrefix: string;
  badgeIcon?: MusicIconName;
  count?: number;
  title: string;
  subtitle: string;
  coverUrl?: string;
  items: MusicSong[];
  tags: string[];
  editable?: boolean;
  playlist?: MusicPlaylist;
  song?: MusicSong;
  songIndex?: number;
  sourceId?: string;
  remoteCollection?: MusicRemoteCollection;
  remoteKind?: MusicSourceCollectionKind;
}

const PILLAR_WIDTH = 316;
const CARD_GAP = 4;

const props = withDefaults(
  defineProps<{
    collections: MusicCollections;
    local: MusicSong[];
    queue: MusicQueueSnapshot;
    currentSong: MusicSong | null;
    playing: boolean;
    liked: Set<string>;
    sources: readonly MusicSourceInfo[];
    activeSource: string;
    pillarMode: PillarMode;
    searchSourceId: string;
    searchQuery: string;
    searchResults: MusicSong[];
    searchLoading: boolean;
    searchError: string;
    searchHasMore: boolean;
    authState?: MusicSourceAuthState;
    remoteSectionState: RemoteSectionState;
    remoteSection: MusicSourceSection;
    activePlaylist?: ActivePlaylistState | null;
    selectedCardId?: string;
    selectedRenderKey?: string;
    initialOffsetX?: number;
    initialOffsetY?: number;
    finiteWall?: boolean;
    refreshing?: boolean;
  }>(),
  {
    authState: undefined,
    activePlaylist: null,
    selectedCardId: '',
    selectedRenderKey: '',
    initialOffsetX: 0,
    initialOffsetY: 0,
    finiteWall: false,
    refreshing: false,
  }
);

const emit = defineEmits<{
  'open-card': [payload: { card: BentoCardData; renderKey: string }];
  'open-remote-quick': [section: RemoteQuickSection];
  history: [mode: 'listening' | 'recent'];
  'open-local-quick': [kind: 'favorites' | 'recent'];
  'back-from-playlist': [];
  'update:activeSource': [id: string];
  'update:pillarMode': [mode: PillarMode];
  'update:remoteSection': [section: MusicSourceSection];
  'update:finiteWall': [value: boolean];
  'update:searchSourceId': [sourceId: string];
  'update:searchQuery': [value: string];
  'update:playlistFilter': [value: string];
  'toggle-playlist-sort': [];
  search: [offset?: number];
  'canvas-move': [coords: { x: number; y: number }];
  dialog: [request: LibraryDialog];
  auth: [];
  files: [];
  import: [];
  refresh: [];
  'open-theme-popover': [anchor: HTMLElement];
  'regenerate-theme': [];
  'play-card': [items: MusicSong[], index: number];
  'play-song': [song: MusicSong];
  'toggle-play': [];
  seek: [seconds: number];
  'lyric-focus-change': [open: boolean];
  'focus-song-change': [song: MusicSong | null];
  'enqueue-song': [song: MusicSong];
  'remove-playlist-song': [song: MusicSong];
  'toggle-like': [song: MusicSong];
  comments: [song: MusicSong];
  'show-queue': [];
  'playlist-play-all': [items: MusicSong[]];
  'playlist-shuffle': [items: MusicSong[]];
  'playlist-enqueue-all': [items: MusicSong[]];
  'playlist-add-queue': [];
  toast: [payload: { title: string; subtitle?: string; coverUrl?: string; seed?: string }];
  'open-plugins': [];
}>();

const viewport = ref<HTMLElement>();
const worldRef = ref<HTMLElement>();
const pillarTrackRef = ref<HTMLElement>();
const filtering = ref(false);
const keyword = ref('');
const moreOpen = ref(false);
const contextMenu = ref<{ x: number; y: number; card: BentoCardData } | null>(null);

// Dual-sided 180-degree pillar flip state (mounted only during transition to preserve backdrop-filter).
const pillarFlipActive = ref(false);
const pillarFlipAngle = ref(0);
const pillarFrontSnapshot = shallowRef<PillarFaceSnapshot | null>(null);
let pillarFlipTimer: ReturnType<typeof setTimeout> | undefined;

interface SlotFlipState {
  id: number;
  front: BentoCardData | null;
  started: boolean;
  direction: 1 | -1;
  delay: number;
  duration: number;
  timer?: ReturnType<typeof setTimeout>;
}

interface PendingViewTransition {
  fromViewKey: string;
  originKey: string;
  originCenter: { x: number; y: number };
  direction: 1 | -1;
  frontMap: Record<string, BentoCardData>;
}

// Per-slot image-gated 180-degree flip state.
const slotFlips = ref<Record<string, SlotFlipState>>({});
const waitingSlots = new Map<string, string>();
let nextFlipId = 1;
let pendingTransition: PendingViewTransition | null = null;
let pendingTransitionTimer: ReturnType<typeof setTimeout> | undefined;
let activeFlipOriginKey = '';
let activeFlipOriginCenter = { x: 0, y: 0 };
let activeFlipDirection: 1 | -1 = 1;

interface FocusedSongEntry {
  song: MusicSong;
  renderKey: string;
  displayIndex: number;
  side: 'left' | 'right';
  listContext: { items: MusicSong[]; index: number };
  previewOnExit?: FocusedSongEntry;
}

const focusedSong = shallowRef<FocusedSongEntry | null>(null);
const lyricFocusMode = ref(false);
const shrinkingRenderKey = ref('');
let shrinkingTimer: ReturnType<typeof setTimeout> | undefined;

const enlargingFlipKey = ref('');
let activeEnlargeAnim: Animation | null = null;
let enlargingFlipTimer: ReturnType<typeof setTimeout> | undefined;

function cancelEnlargeFlip() {
  clearTimeout(enlargingFlipTimer);
  if (activeEnlargeAnim) {
    try {
      activeEnlargeAnim.cancel();
    } catch {
      // Ignore cancellation errors on detached animations.
    }
    activeEnlargeAnim = null;
  }
  enlargingFlipKey.value = '';
}

function startEnlargeFlip(
  renderKey: string,
  fromRect: { worldX: number; worldY: number; width: number; height: number }
) {
  cancelEnlargeFlip();
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const supportsWaapi =
    typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
  if (reducedMotion || !supportsWaapi) return;

  const targetBounds = resolveExpandedSlotBounds({
    renderKey,
    pillarWidth: PILLAR_WIDTH,
    gap: CARD_GAP,
    cellSize: cellSize.value,
    uniformSquare: false,
  });
  if (!targetBounds || targetBounds.width <= 0 || targetBounds.height <= 0) return;

  const uniformScale = Math.max(fromRect.width, fromRect.height) / targetBounds.width;
  if (!Number.isFinite(uniformScale) || uniformScale <= 0 || uniformScale >= 0.999) return;

  const visibleLocalW = fromRect.width / uniformScale;
  const visibleLocalH = fromRect.height / uniformScale;
  const trimX = Math.max(0, (targetBounds.width - visibleLocalW) / 2);
  const trimY = Math.max(0, (targetBounds.height - visibleLocalH) / 2);
  const invertX = fromRect.worldX - trimX * uniformScale;
  const invertY = fromRect.worldY - trimY * uniformScale;

  enlargingFlipKey.value = renderKey;
  const needsClip = trimX >= 0.5 || trimY >= 0.5;
  const keyframes: Keyframe[] = needsClip
    ? [
        {
          transform: `translate3d(${invertX.toFixed(2)}px, ${invertY.toFixed(2)}px, 0) scale(${uniformScale.toFixed(5)})`,
          clipPath: `inset(${trimY.toFixed(1)}px ${trimX.toFixed(1)}px)`,
        },
        {
          transform: `translate3d(${targetBounds.worldX}px, ${targetBounds.worldY}px, 0) scale(1)`,
          clipPath: 'inset(0px 0px)',
        },
      ]
    : [
        {
          transform: `translate3d(${invertX.toFixed(2)}px, ${invertY.toFixed(2)}px, 0) scale(${uniformScale.toFixed(5)})`,
        },
        {
          transform: `translate3d(${targetBounds.worldX}px, ${targetBounds.worldY}px, 0) scale(1)`,
        },
      ];

  void nextTick(() => {
    if (enlargingFlipKey.value !== renderKey) return;
    const el = worldRef.value?.querySelector<HTMLElement>('.bento-slot--focused');
    if (!el || typeof el.animate !== 'function') {
      enlargingFlipKey.value = '';
      return;
    }
    const anim = el.animate(keyframes, {
      duration: 460,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
    activeEnlargeAnim = anim;
    const finish = () => {
      if (activeEnlargeAnim === anim) {
        activeEnlargeAnim = null;
        enlargingFlipKey.value = '';
        clearTimeout(enlargingFlipTimer);
      }
    };
    anim.onfinish = finish;
    anim.oncancel = finish;
    enlargingFlipTimer = setTimeout(finish, 500);
  });
}

// Staggered progressive entrance wave scoped to slots already ready when the wave begins.
const staggerWaveActive = ref(false);
const staggerEligibleKeys = shallowRef<Set<string>>(new Set());
let staggerWaveTimer: ReturnType<typeof setTimeout> | undefined;

function markShrinkingSlot(renderKey: string | undefined) {
  clearTimeout(shrinkingTimer);
  shrinkingRenderKey.value = renderKey || '';
  if (!renderKey) return;
  shrinkingTimer = setTimeout(() => {
    shrinkingRenderKey.value = '';
  }, 480);
}

function applyWorldTransform(x: number, y: number) {
  const rx = Math.round(x * 10) / 10;
  const ry = Math.round(y * 10) / 10;
  if (worldRef.value) {
    worldRef.value.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
  }
  if (pillarTrackRef.value) {
    pillarTrackRef.value.style.transform = `translate3d(${rx}px, 0, 0)`;
  }
}

const {
  bucketX,
  bucketY,
  viewportWidth,
  viewportHeight,
  isDragging,
  isSettling,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onWheel,
  shouldIgnoreClick,
  centerTo,
  computeBounds,
  getOffset,
} = useCanvasPhysics({
  viewport,
  infinite: () => !props.finiteWall,
  includeOffset: () => (props.pillarMode === 'playlist' ? focusedCardOffset.value : undefined),
  bucketSize: () => Math.max(96, Math.round(cellSize.value * 0.55)),
  initialX: props.initialOffsetX,
  initialY: props.initialOffsetY,
  onFrame: applyWorldTransform,
  onChange: (x, y) => emit('canvas-move', { x, y }),
});

function closeFocusedSong(recenter = false) {
  cancelEnlargeFlip();
  const prevKey = focusedSong.value?.renderKey;
  const wasOpen = Boolean(prevKey || lyricFocusMode.value);
  if (prevKey) markShrinkingSlot(prevKey);
  lyricFocusMode.value = false;
  focusedSong.value = null;
  if (wasOpen && recenter) {
    centerTo(0, getOffset().y);
  }
}

function exitLyricToPreview() {
  cancelEnlargeFlip();
  const entry = focusedSong.value;
  if (!entry) return;
  lyricFocusMode.value = false;
  if (entry.previewOnExit) focusedSong.value = entry.previewOnExit;
  frameFocusedCard();
}

function enterLyricFromPreview() {
  cancelEnlargeFlip();
  const entry = focusedSong.value;
  if (!entry) return;
  lyricFocusMode.value = true;
  frameFocusedCard();
}

function dismissSongFocus(): boolean {
  if (lyricFocusMode.value) {
    exitLyricToPreview();
    return true;
  }
  if (focusedSong.value) {
    closeFocusedSong(false);
    return true;
  }
  return false;
}

function locateCurrentSong(forceLyricMode?: boolean): boolean {
  const active = props.currentSong;
  if (!active) return false;
  const targetLyricMode = forceLyricMode ?? lyricFocusMode.value;

  if (focusedSong.value && focusedSong.value.song.ref === active.ref) {
    lyricFocusMode.value = targetLyricMode;
    frameFocusedCard();
    return true;
  }

  const offset = getOffset();
  const centerX = -offset.x;
  const centerY = -offset.y;

  let bestSlot: VirtualWallPlacement<BentoCardData> | null = null;
  let bestDist = Infinity;
  for (const slot of visibleSlots.value) {
    if (slot.item.kind !== 'song' || slot.item.song?.ref !== active.ref) continue;
    const dist = Math.hypot(
      slot.worldX + slot.width / 2 - centerX,
      slot.worldY + slot.height / 2 - centerY
    );
    if (dist < bestDist) {
      bestDist = dist;
      bestSlot = slot;
    }
  }

  let targetRenderKey = bestSlot?.renderKey ?? '';
  let targetCard: BentoCardData | null = bestSlot?.item ?? null;

  if (!targetRenderKey || !targetCard) {
    const rawIndex = rawCards.value.findIndex(
      (card) => card.kind === 'song' && card.song?.ref === active.ref
    );
    if (rawIndex < 0) return false;
    const candidate = rawCards.value[rawIndex];
    const resolvedKey = findRenderKeyForItemIndex({
      itemIndex: rawIndex,
      itemId: candidate.id,
      itemCount: rawCards.value.length,
      finiteWall: props.finiteWall,
      uniformSquare: false,
    });
    if (!resolvedKey) return false;
    targetRenderKey = resolvedKey;
    targetCard = candidate;
  }

  if (!targetCard.song) return false;
  const fromRect = bestSlot
    ? {
        worldX: bestSlot.worldX,
        worldY: bestSlot.worldY,
        width: bestSlot.width,
        height: bestSlot.height,
      }
    : null;
  if (focusedSong.value && focusedSong.value.renderKey !== targetRenderKey) {
    markShrinkingSlot(focusedSong.value.renderKey);
  }
  clearSlotFlip(targetRenderKey);
  const expandedBounds = resolveExpandedSlotBounds({
    renderKey: targetRenderKey,
    pillarWidth: PILLAR_WIDTH,
    gap: CARD_GAP,
    cellSize: cellSize.value,
    uniformSquare: false,
  });
  const side: 'left' | 'right' =
    expandedBounds?.side ?? (bestSlot && bestSlot.worldX < 0 ? 'left' : 'right');
  focusedSong.value = {
    song: targetCard.song,
    renderKey: targetRenderKey,
    displayIndex: (targetCard.songIndex ?? 0) + 1,
    side,
    listContext: resolveSongListContext(targetCard),
  };
  lyricFocusMode.value = targetLyricMode;
  if (fromRect) startEnlargeFlip(targetRenderKey, fromRect);
  else cancelEnlargeFlip();
  frameFocusedCard();
  return true;
}

defineExpose({
  recenter: (immediate = false) => centerTo(0, 0, immediate),
  dismissSongFocus,
  locateCurrentSong,
});

function buildPillarSnapshot(): PillarFaceSnapshot {
  return {
    mode: props.pillarMode,
    activeSource: props.activeSource,
    remoteSection: props.remoteSection,
    activePlaylist: props.activePlaylist
      ? {
          id: props.activePlaylist.list.id,
          name: props.activePlaylist.list.name,
          count: props.activePlaylist.list.items.length,
          isRemote: props.activePlaylist.isRemote,
          editable: props.activePlaylist.editable,
          filter: props.activePlaylist.filter,
          activeLyric: props.activePlaylist.activeLyric,
        }
      : undefined,
    searchQuery: props.searchQuery,
    searchResultCount: props.searchResults.length,
    localCount: props.local.length,
  };
}

let lastPillarSnapshot: PillarFaceSnapshot = buildPillarSnapshot();

function startPillarFlip(direction: 1 | -1 = 1) {
  clearTimeout(pillarFlipTimer);
  pillarFrontSnapshot.value = lastPillarSnapshot;
  pillarFlipActive.value = true;
  pillarFlipAngle.value = 0;

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      pillarFlipAngle.value = direction * 180;
    });
  });

  pillarFlipTimer = setTimeout(() => {
    pillarFlipActive.value = false;
    pillarFlipAngle.value = 0;
    pillarFrontSnapshot.value = null;
    lastPillarSnapshot = buildPillarSnapshot();
  }, 700);
}

function triggerStaggerWave() {
  clearTimeout(staggerWaveTimer);
  const eligible = new Set<string>();
  for (const slot of visibleSlots.value) {
    if (
      slot.item.kind !== 'skeleton' &&
      isSlotImageReady(slot) &&
      !slotFlips.value[slot.renderKey] &&
      !waitingSlots.has(slot.renderKey)
    ) {
      eligible.add(slot.renderKey);
    }
  }
  staggerEligibleKeys.value = eligible;
  if (!eligible.size) {
    staggerWaveActive.value = false;
    return;
  }
  staggerWaveActive.value = true;
  staggerWaveTimer = setTimeout(() => {
    staggerWaveActive.value = false;
    staggerEligibleKeys.value = new Set();
  }, 1180);
}

function pickCover(items: readonly MusicSong[]) {
  for (let index = items.length - 1; index >= 0; index--) {
    if (items[index].coverUrl) return items[index].coverUrl;
  }
  return undefined;
}

function formatArtists(song: MusicSong) {
  return song.artists.map((artist) => artist.name).join(' / ') || song.album?.name || '本地音乐';
}

function songToCard(song: MusicSong, index: number, prefix = '曲目'): BentoCardData {
  return {
    id: `song:${song.ref}:${index}`,
    kind: 'song',
    badgePrefix: prefix,
    count: index + 1,
    title: song.title,
    subtitle: formatArtists(song),
    coverUrl: song.coverUrl,
    items: [song],
    tags: [],
    song,
    songIndex: index,
  };
}

function makeSkeletonCards(count = 14): BentoCardData[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `skeleton-${idx}`,
    kind: 'skeleton',
    badgePrefix: '',
    title: '',
    subtitle: '',
    items: [],
    tags: [],
  }));
}

function remoteCollectionToCard(col: MusicRemoteCollection): BentoCardData {
  const icon: MusicIconName | undefined =
    col.kind === 'favorites'
      ? 'heart'
      : col.kind === 'cloud'
        ? 'cloud'
        : col.kind === 'recent'
          ? 'history'
          : undefined;
  return {
    id: `remote:${col.sourceId}:${col.kind}:${col.id}`,
    kind: col.kind === 'playlist' ? 'playlist' : col.kind,
    badgePrefix: col.kind === 'album' ? '专辑' : col.kind === 'cloud' ? '云盘' : '歌单',
    badgeIcon: icon,
    count: col.trackCount ?? col.items?.length,
    title: col.title,
    subtitle:
      col.subtitle ||
      col.creator ||
      props.sources.find((source) => source.id === col.sourceId)?.displayName ||
      '',
    coverUrl: col.coverUrl || (col.items ? pickCover(col.items) : undefined),
    items: col.items ?? [],
    tags: col.tags ?? [],
    sourceId: col.sourceId,
    remoteCollection: col,
    remoteKind: col.kind,
  };
}

const isRemoteActive = computed(
  () => props.activeSource !== 'guyan' && props.activeSource !== 'local'
);

const filteredLocalSongs = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return props.local;
  return props.local.filter((song) =>
    [song.title, song.album?.name, ...song.artists.map((a) => a.name)].some((text) =>
      text?.toLowerCase().includes(q)
    )
  );
});

const playlistSongs = computed<MusicSong[]>(() => {
  const active = props.activePlaylist;
  if (!active) return [];
  const q = active.filter.trim().toLowerCase();
  const base = active.list.items.filter(
    (item) =>
      !q ||
      [item.title, item.album?.name, ...item.artists.map((a) => a.name)].some((part) =>
        part?.toLowerCase().includes(q)
      )
  );
  return active.sortReverse ? [...base].reverse() : base;
});

const rawCards = computed<BentoCardData[]>(() => {
  // Playlist detail songs share the exact same irregular Bento geometry.
  if (props.pillarMode === 'playlist') {
    if (props.activePlaylist?.loading && !playlistSongs.value.length) {
      return makeSkeletonCards();
    }
    if (!playlistSongs.value.length) {
      return [];
    }
    return playlistSongs.value.map((song, index) => {
      const displayNum = props.activePlaylist?.sortReverse
        ? playlistSongs.value.length - index
        : index + 1;
      return {
        ...songToCard(song, index, '#'),
        badgePrefix: song.availability === 'unavailable' ? '暂不可播放' : `#${displayNum}`,
        count: undefined,
      };
    });
  }

  if (props.pillarMode === 'search') {
    if (props.searchLoading && !props.searchResults.length) return makeSkeletonCards();
    return props.searchResults.map((song, index) => songToCard(song, index, '搜索'));
  }

  if (props.activeSource === 'local') {
    return filteredLocalSongs.value.map((song, index) => songToCard(song, index, '本地'));
  }

  if (isRemoteActive.value) {
    const remotePending =
      props.remoteSectionState.loading ||
      (!props.remoteSectionState.loaded &&
        !props.remoteSectionState.error &&
        !props.remoteSectionState.needsAuth);
    if (remotePending && !props.remoteSectionState.items.length) {
      return makeSkeletonCards();
    }
    const list = props.remoteSectionState.items.map(remoteCollectionToCard);
    const q = keyword.value.trim().toLowerCase();
    if (!q) return list;
    return list.filter((card) =>
      [card.title, card.subtitle, card.badgePrefix, ...card.tags].some((text) =>
        text.toLowerCase().includes(q)
      )
    );
  }

  const { favorites, playlists, recent } = props.collections;
  const favCard: BentoCardData = {
    id: 'favorites',
    kind: 'favorites',
    badgePrefix: '歌单',
    badgeIcon: 'heart',
    count: favorites.items.length,
    title: '我喜欢的音乐',
    subtitle: favorites.items.length ? formatArtists(favorites.items[0]) : 'GuYan 本地收藏',
    coverUrl: pickCover(favorites.items),
    items: favorites.items,
    tags: favorites.tags,
  };
  const recentCard: BentoCardData = {
    id: 'recent',
    kind: 'recent',
    badgePrefix: '歌单',
    badgeIcon: 'history',
    count: recent.length,
    title: '最近播放',
    subtitle: recent.length ? formatArtists(recent[0]) : 'GuYan 播放记录',
    coverUrl: pickCover(recent),
    items: recent,
    tags: ['最近'],
  };
  const customCards: BentoCardData[] = playlists.map((list) => ({
    id: list.id,
    kind: 'playlist',
    badgePrefix: '歌单',
    count: list.items.length,
    title: list.name,
    subtitle: list.description || list.tags.join(' · ') || 'GuYan 歌单',
    coverUrl: pickCover(list.items),
    items: list.items,
    tags: list.tags,
    editable: true,
    playlist: list,
  }));

  const combined =
    props.remoteSection === 'recommend'
      ? [recentCard, favCard, ...customCards]
      : [favCard, ...customCards, recentCard];

  const q = keyword.value.trim().toLowerCase();
  if (!q) return combined;
  return combined.filter((card) =>
    [card.title, card.subtitle, card.badgePrefix, ...card.tags].some((text) =>
      text.toLowerCase().includes(q)
    )
  );
});

const cellSize = computed(() =>
  viewportWidth.value <= 720
    ? 142
    : Math.round(Math.min(204, Math.max(156, viewportHeight.value * 0.22)))
);

// Always use irregular 6x6 Bento layout across all categories so playlist <-> song flips align perfectly.
const visibleSlots = computed(() =>
  computeVisibleWallSlots({
    items: rawCards.value,
    viewportWidth: viewportWidth.value,
    viewportHeight: viewportHeight.value,
    offsetX: bucketX.value,
    offsetY: bucketY.value,
    pillarWidth: PILLAR_WIDTH,
    gap: CARD_GAP,
    cellSize: cellSize.value,
    overscan: Math.round(cellSize.value * 1.9),
    uniformSquare: false,
    finiteWall: props.finiteWall,
    focusedExpansion: focusedSong.value
      ? {
          renderKey: focusedSong.value.renderKey,
          collapsePillar: lyricFocusMode.value,
        }
      : null,
  })
);

const listPreference = useLocalStorage<boolean | null>(
  () => `music.library.listOpen.v1.${props.activeSource}.${props.activePlaylist?.list.id ?? ''}`,
  null,
  { writeDefaults: false, flush: 'sync', serializer: StorageSerializers.boolean }
);
const playlistListOpen = computed({
  get: () => listPreference.value ?? props.activePlaylist?.openListByDefault ?? false,
  set: (open: boolean) => {
    listPreference.value = open;
  },
});
const isStageTilted = computed(
  () =>
    !lyricFocusMode.value &&
    ((props.pillarMode === 'playlist' && !playlistListOpen.value) ||
      (props.pillarMode === 'library' && props.activeSource === 'local'))
);

const isFocusedSongInQueue = computed(() =>
  Boolean(
    focusedSong.value && props.queue.items.some((item) => item.ref === focusedSong.value!.song.ref)
  )
);

function canComment(song: MusicSong) {
  return props.sources.some(
    (source) => source.id === song.sourceId && source.capabilities.includes('comments')
  );
}

const isFocusedSongLiked = computed(() =>
  Boolean(focusedSong.value && props.liked.has(focusedSong.value.song.ref))
);

watch(lyricFocusMode, (open) => {
  emit('lyric-focus-change', open);
});

watch(focusedSong, (entry) => {
  emit('focus-song-change', entry?.song ?? null);
});

watch(
  () => props.currentSong?.ref,
  (_, previous) => {
    const entry = focusedSong.value;
    const song = props.currentSong;
    if (!lyricFocusMode.value || !entry || !song) return;
    // A playlist poster follows the next track even after browsing a different
    // card. Check the whole playlist because a filter can hide the new song.
    if (entry.song.ref !== previous) {
      if (props.pillarMode !== 'playlist') return;
      if (!props.activePlaylist?.list.items.some((item) => item.ref === song.ref)) return;
    }
    if (locateCurrentSong(true)) return;

    // The queue may continue outside the current playlist or search results.
    // Keep the poster in place and restore its original card when collapsed.
    const { items, currentIndex } = props.queue;
    focusedSong.value = {
      ...entry,
      song,
      displayIndex: currentIndex + 1,
      listContext: { items, index: currentIndex },
      previewOnExit: entry.previewOnExit ?? entry,
    };
  }
);

const ambientCover = computed(() => {
  if (props.activePlaylist?.list.items.length) {
    return pickCover(props.activePlaylist.list.items);
  }
  return props.currentSong?.coverUrl || rawCards.value.find((card) => card.coverUrl)?.coverUrl;
});

const searchDrawerDismissed = ref(false);
watch([() => props.pillarMode, () => props.searchSourceId, () => props.searchQuery], () => {
  searchDrawerDismissed.value = false;
});

function submitSearch(offset = 0) {
  searchDrawerDismissed.value = false;
  emit('search', offset);
}

const hasSearchedOrResults = computed(
  () =>
    props.pillarMode === 'search' &&
    !searchDrawerDismissed.value &&
    (props.searchLoading ||
      props.searchResults.length > 0 ||
      Boolean(props.searchError) ||
      Boolean(props.searchQuery.trim()))
);

watch([hasSearchedOrResults, viewportWidth], ([open, width]) => {
  if (!open || !width) return;
  const { y } = getOffset();
  const drawerWidth = Math.min(410, Math.max(310, width * 0.32));
  centerTo(width < 650 ? 0 : -Math.round((drawerWidth + 4) / 2), y);
});

watch(isDragging, (dragging) => {
  if (dragging && staggerWaveActive.value) {
    clearTimeout(staggerWaveTimer);
    staggerWaveActive.value = false;
    staggerEligibleKeys.value = new Set();
  }
});

function fitWallPosition() {
  if (!props.finiteWall) return computeBounds();
  // A saved offset may come from a larger window or the infinite wall.
  const { x, y } = getOffset();
  centerTo(x, y, true);
}

watch(() => props.finiteWall, fitWallPosition, { flush: 'post' });

const currentViewKey = computed(
  () => `${props.pillarMode}|${props.activeSource}|${props.activePlaylist?.list.id ?? ''}`
);

function isSlotImageReady(slot: VirtualWallPlacement<BentoCardData>): boolean {
  void artworkCacheVersion.value;
  if (slot.item.kind === 'skeleton') return false;
  return isArtworkReady(slot.item.coverUrl, DEFAULT_CARD_ARTWORK_SIZE);
}

function clearSlotFlip(renderKey: string) {
  const existing = slotFlips.value[renderKey];
  if (!existing) return;
  if (existing.timer !== undefined) clearTimeout(existing.timer);
  const next = { ...slotFlips.value };
  delete next[renderKey];
  slotFlips.value = next;
}

function clearAllSlotFlips() {
  for (const state of Object.values(slotFlips.value)) {
    if (state.timer !== undefined) clearTimeout(state.timer);
  }
  if (Object.keys(slotFlips.value).length) {
    slotFlips.value = {};
  }
}

function getFlipTimingForSlot(
  slot: VirtualWallPlacement<BentoCardData>,
  originKey: string,
  originCenter: { x: number; y: number },
  batchIndex: number,
  isWaveReveal: boolean
) {
  if (originKey && slot.renderKey === originKey) {
    return { delay: 0, duration: 440 };
  }
  if (isWaveReveal) {
    return { delay: Math.min(8, batchIndex) * 42, duration: 560 };
  }
  const cx = slot.worldX + slot.width / 2;
  const cy = slot.worldY + slot.height / 2;
  const distPx = Math.hypot(cx - originCenter.x, cy - originCenter.y);
  const step = Math.min(6, distPx / Math.max(120, cellSize.value * 1.1));
  return {
    delay: Math.round(100 + step * 60),
    duration: 700,
  };
}

function queueSlotFlips(
  entries: Array<{
    renderKey: string;
    front: BentoCardData | null;
    direction: 1 | -1;
    delay: number;
    duration: number;
  }>
) {
  if (!entries.length) return;
  if (staggerEligibleKeys.value.size) {
    const pruned = new Set(staggerEligibleKeys.value);
    for (const entry of entries) pruned.delete(entry.renderKey);
    staggerEligibleKeys.value = pruned;
    if (!pruned.size) {
      clearTimeout(staggerWaveTimer);
      staggerWaveActive.value = false;
    }
  }
  const next = { ...slotFlips.value };
  const scheduled: Array<{ renderKey: string; id: number; delay: number; duration: number }> = [];

  for (const entry of entries) {
    const prev = next[entry.renderKey];
    if (prev?.timer !== undefined) clearTimeout(prev.timer);
    const id = nextFlipId++;
    next[entry.renderKey] = {
      id,
      front: entry.front,
      started: false,
      direction: entry.direction,
      delay: entry.delay,
      duration: entry.duration,
    };
    scheduled.push({
      renderKey: entry.renderKey,
      id,
      delay: entry.delay,
      duration: entry.duration,
    });
  }
  slotFlips.value = next;

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      let updated: Record<string, SlotFlipState> | null = null;
      for (const item of scheduled) {
        const current = slotFlips.value[item.renderKey];
        if (!current || current.id !== item.id) continue;
        if (!updated) updated = { ...slotFlips.value };
        const timer = setTimeout(
          () => {
            if (slotFlips.value[item.renderKey]?.id === item.id) {
              clearSlotFlip(item.renderKey);
            }
          },
          item.delay + item.duration + 60
        );
        updated[item.renderKey] = { ...current, started: true, timer };
      }
      if (updated) slotFlips.value = updated;
    });
  });
}

function startCardFlipTransition(originKey = '', direction: 1 | -1 = 1) {
  clearTimeout(pendingTransitionTimer);
  const frontMap: Record<string, BentoCardData> = {};
  let originCenter = { x: 0, y: 0 };
  for (const slot of visibleSlots.value) {
    if (slot.item.kind !== 'skeleton' && isSlotImageReady(slot)) {
      frontMap[slot.renderKey] = slot.item;
    }
    if (originKey && slot.renderKey === originKey) {
      originCenter = { x: slot.worldX + slot.width / 2, y: slot.worldY + slot.height / 2 };
    }
  }
  pendingTransition = {
    fromViewKey: currentViewKey.value,
    originKey,
    originCenter,
    direction,
    frontMap,
  };
  pendingTransitionTimer = setTimeout(() => {
    pendingTransition = null;
  }, 1200);
}

watch(
  [() => props.pillarMode, () => props.activeSource, () => props.activePlaylist?.list.id],
  ([newMode, newSource, newPlaylistId], [oldMode, oldSource, oldPlaylistId]) => {
    const modeChanged = newMode !== oldMode;
    const sourceChanged = newSource !== oldSource;
    const playlistChanged = newPlaylistId !== oldPlaylistId;
    if (!modeChanged && !sourceChanged && !playlistChanged) return;

    // Upgrading a remote-quick placeholder ID to its real collection ID must not re-flip the pillar or wipe pending reveals.
    const isQuickIdResolution =
      oldMode === 'playlist' &&
      newMode === 'playlist' &&
      newSource === oldSource &&
      Boolean(oldPlaylistId?.startsWith('remote-quick:'));
    if (isQuickIdResolution) return;
    cancelEnlargeFlip();
    lyricFocusMode.value = false;
    focusedSong.value = null;
    markShrinkingSlot('');
    clearAllSlotFlips();
    waitingSlots.clear();

    const returning = oldMode === 'playlist' && newMode === 'library';
    const enteringPlaylist = newMode === 'playlist' && oldMode !== 'playlist';

    if (enteringPlaylist || returning) {
      activeFlipOriginKey =
        pendingTransition?.originKey ?? (returning ? props.selectedRenderKey || '' : '');
      activeFlipOriginCenter = pendingTransition?.originCenter ?? { x: 0, y: 0 };
      activeFlipDirection = pendingTransition?.direction ?? (returning ? -1 : 1);
      startPillarFlip(returning ? -1 : 1);
    } else {
      clearTimeout(pendingTransitionTimer);
      pendingTransition = null;
      activeFlipOriginKey = '';
      activeFlipOriginCenter = { x: 0, y: 0 };
      activeFlipDirection = 1;
      startPillarFlip(1);
      triggerStaggerWave();
    }
    void nextTick(() => {
      if (!pillarFlipActive.value) lastPillarSnapshot = buildPillarSnapshot();
    });
  }
);

function distanceFromFlipOrigin(slot: VirtualWallPlacement<BentoCardData>): number {
  if (activeFlipOriginKey && slot.renderKey === activeFlipOriginKey) return -1;
  return Math.hypot(
    slot.worldX + slot.width / 2 - activeFlipOriginCenter.x,
    slot.worldY + slot.height / 2 - activeFlipOriginCenter.y
  );
}

function syncVisibleSlotImages() {
  let transition: PendingViewTransition | null = null;
  if (pendingTransition && pendingTransition.fromViewKey !== currentViewKey.value) {
    transition = pendingTransition;
    pendingTransition = null;
    clearTimeout(pendingTransitionTimer);
    activeFlipOriginKey = transition.originKey;
    activeFlipOriginCenter = transition.originCenter;
    activeFlipDirection = transition.direction;
  }

  const visibleKeys = new Set(visibleSlots.value.map((slot) => slot.renderKey));
  for (const key of waitingSlots.keys()) {
    if (!visibleKeys.has(key)) waitingSlots.delete(key);
  }

  const ordered = [...visibleSlots.value].sort(
    (a, b) => distanceFromFlipOrigin(a) - distanceFromFlipOrigin(b)
  );
  const focusedKey = focusedSong.value?.renderKey;
  const toFlipView: VirtualWallPlacement<BentoCardData>[] = [];
  const toFlipReveal: VirtualWallPlacement<BentoCardData>[] = [];
  const flipsToClear: string[] = [];

  for (const slot of ordered) {
    if (focusedKey && slot.renderKey === focusedKey) continue;
    if (slot.item.kind === 'skeleton') {
      waitingSlots.set(slot.renderKey, '__skeleton__');
      flipsToClear.push(slot.renderKey);
      continue;
    }
    if (!isSlotImageReady(slot)) {
      const src = optimizeArtworkUrl(slot.item.coverUrl, DEFAULT_CARD_ARTWORK_SIZE) || '';
      waitingSlots.set(slot.renderKey, src);
      flipsToClear.push(slot.renderKey);
      void preloadArtwork(slot.item.coverUrl, DEFAULT_CARD_ARTWORK_SIZE);
      continue;
    }
    if (transition) {
      waitingSlots.delete(slot.renderKey);
      toFlipView.push(slot);
    } else if (waitingSlots.has(slot.renderKey)) {
      waitingSlots.delete(slot.renderKey);
      toFlipReveal.push(slot);
    }
  }

  if (flipsToClear.length) {
    let next: Record<string, SlotFlipState> | null = null;
    for (const key of flipsToClear) {
      const existing = slotFlips.value[key];
      if (!existing) continue;
      if (existing.timer !== undefined) clearTimeout(existing.timer);
      if (!next) next = { ...slotFlips.value };
      delete next[key];
    }
    if (next) slotFlips.value = next;
  }

  const flipEntries: Array<{
    renderKey: string;
    front: BentoCardData | null;
    direction: 1 | -1;
    delay: number;
    duration: number;
  }> = [];

  toFlipView.forEach((slot, idx) => {
    const { delay, duration } = getFlipTimingForSlot(
      slot,
      activeFlipOriginKey,
      activeFlipOriginCenter,
      idx,
      false
    );
    flipEntries.push({
      renderKey: slot.renderKey,
      front: transition!.frontMap[slot.renderKey] ?? null,
      direction: activeFlipDirection,
      delay,
      duration,
    });
  });

  toFlipReveal.forEach((slot, idx) => {
    const { delay, duration } = getFlipTimingForSlot(
      slot,
      activeFlipOriginKey,
      activeFlipOriginCenter,
      idx,
      true
    );
    flipEntries.push({
      renderKey: slot.renderKey,
      front: null,
      direction: activeFlipDirection,
      delay,
      duration,
    });
  });

  if (flipEntries.length) {
    queueSlotFlips(flipEntries);
  }
}

watch([visibleSlots, artworkCacheVersion, currentViewKey], () => syncVisibleSlotImages(), {
  immediate: true,
});

watch(
  () => props.remoteSection,
  () => {
    if (props.pillarMode === 'library') {
      clearAllSlotFlips();
      waitingSlots.clear();
      triggerStaggerWave();
    }
  }
);

const pillarTrackStyle = computed(() => ({
  width: `${PILLAR_WIDTH}px`,
  marginLeft: `${-PILLAR_WIDTH / 2}px`,
}));

const pillarFlipperStyle = computed(() => ({
  transform: `rotateY(${pillarFlipAngle.value}deg)`,
}));

function getStaggerDelay(slot: VirtualWallPlacement<BentoCardData>, index: number) {
  const dist = Math.hypot(slot.worldX + slot.width / 2, slot.worldY + slot.height / 2);
  const radialOrder = Math.min(18, Math.round(dist / Math.max(120, cellSize.value * 0.72)));
  return Math.min(18, Math.max(radialOrder, index % 6)) * 36;
}

function slotStyle(slot: VirtualWallPlacement<BentoCardData>, index: number) {
  const base: Record<string, string> = {
    width: `${slot.width}px`,
    height: `${slot.height}px`,
    transform: `translate3d(${slot.worldX}px, ${slot.worldY}px, 0)`,
  };
  if (
    staggerWaveActive.value &&
    staggerEligibleKeys.value.has(slot.renderKey) &&
    !slotFlips.value[slot.renderKey]
  ) {
    base['--stagger-delay'] = `${getStaggerDelay(slot, index)}ms`;
  }
  return base;
}

function flipperStyle(flip: SlotFlipState) {
  return {
    transform: flip.started ? `rotateY(${flip.direction * 180}deg)` : 'rotateY(0deg)',
    transitionDelay: `${flip.delay}ms`,
    transitionDuration: `${flip.duration}ms`,
  };
}

function isCardSelected(slot: VirtualWallPlacement<BentoCardData>) {
  if (slot.item.kind === 'skeleton') return false;
  if (slot.item.song && slot.item.song.ref === props.currentSong?.ref) return true;
  if (props.selectedRenderKey) return slot.renderKey === props.selectedRenderKey;
  return Boolean(props.selectedCardId && slot.item.id === props.selectedCardId && slot.isPrimary);
}

function resolveSongListContext(card: BentoCardData): { items: MusicSong[]; index: number } {
  const song = card.song!;
  let pool: MusicSong[] = [];
  if (props.pillarMode === 'playlist') pool = playlistSongs.value;
  else if (props.pillarMode === 'search') pool = props.searchResults;
  else if (props.activeSource === 'local') pool = filteredLocalSongs.value;

  if (pool.length) {
    if (card.songIndex !== undefined && pool[card.songIndex]?.ref === song.ref) {
      return { items: pool, index: card.songIndex };
    }
    const found = pool.findIndex((item) => item.ref === song.ref);
    if (found >= 0) return { items: pool, index: found };
  }
  return { items: [song], index: 0 };
}

const focusedCardOffset = computed(() => {
  const entry = focusedSong.value;
  if (!entry) return;
  const bounds = resolveExpandedSlotBounds({
    renderKey: entry.renderKey,
    pillarWidth: PILLAR_WIDTH,
    gap: CARD_GAP,
    cellSize: cellSize.value,
    uniformSquare: false,
  });
  if (!bounds) return;
  const y = -Math.round(bounds.worldY + bounds.height / 2);
  const minX = Math.min(-PILLAR_WIDTH / 2, bounds.worldX);
  const maxX = Math.max(PILLAR_WIDTH / 2, bounds.worldX + bounds.width);
  const showPillar = !lyricFocusMode.value && maxX - minX <= viewportWidth.value - 48;
  const x = -Math.round(showPillar ? (minX + maxX) / 2 : bounds.worldX + bounds.width / 2);
  return { x, y };
});

function frameFocusedCard() {
  const target = focusedCardOffset.value;
  if (target) centerTo(target.x, target.y);
}

function playFocusedSong() {
  const entry = focusedSong.value;
  if (!entry) return;
  if (entry.listContext.items.length > 1) {
    emit('play-card', entry.listContext.items, entry.listContext.index);
  } else {
    emit('play-song', entry.song);
  }
  emit('toast', {
    title: `正在播放 · ${entry.song.title}`,
    subtitle: formatArtists(entry.song),
    coverUrl: entry.song.coverUrl,
    seed: entry.song.ref,
  });
}

function handleCardClick(slot: VirtualWallPlacement<BentoCardData>) {
  if (shouldIgnoreClick() || slot.item.kind === 'skeleton' || !isSlotImageReady(slot)) return;
  closeMenus();
  const card = slot.item;
  if (card.kind === 'song' && card.song) {
    if (
      card.song.availability === 'unavailable' &&
      props.activePlaylist?.quickSection === 'cloud'
    ) {
      emit('toast', { title: '平台暂未提供此云盘文件的播放权限', subtitle: card.title });
      return;
    }
    if (
      focusedSong.value &&
      focusedSong.value.renderKey === slot.renderKey &&
      !lyricFocusMode.value
    ) {
      closeFocusedSong(false);
      return;
    }
    if (focusedSong.value && focusedSong.value.renderKey === slot.renderKey) {
      return;
    }
    if (props.pillarMode === 'search') searchDrawerDismissed.value = true;
    const keepLyricMode = lyricFocusMode.value;
    const fromRect = {
      worldX: slot.worldX,
      worldY: slot.worldY,
      width: slot.width,
      height: slot.height,
    };
    if (focusedSong.value && focusedSong.value.renderKey !== slot.renderKey) {
      markShrinkingSlot(focusedSong.value.renderKey);
    }
    clearSlotFlip(slot.renderKey);
    const expandedBounds = resolveExpandedSlotBounds({
      renderKey: slot.renderKey,
      pillarWidth: PILLAR_WIDTH,
      gap: CARD_GAP,
      cellSize: cellSize.value,
      uniformSquare: false,
    });
    const side: 'left' | 'right' = expandedBounds?.side ?? (slot.worldX < 0 ? 'left' : 'right');
    focusedSong.value = {
      song: card.song,
      renderKey: slot.renderKey,
      displayIndex: (card.songIndex ?? 0) + 1,
      side,
      listContext: resolveSongListContext(card),
    };
    lyricFocusMode.value = keepLyricMode;
    startEnlargeFlip(slot.renderKey, fromRect);
    frameFocusedCard();
    return;
  }

  // Trigger seamless 180-degree card & pillar flip immediately without any loading overlay.
  startCardFlipTransition(slot.renderKey, 1);
  lastPillarSnapshot = buildPillarSnapshot();
  emit('open-card', { card, renderKey: slot.renderKey });
}

function handleBackFromPlaylist() {
  startCardFlipTransition(props.selectedRenderKey || '', -1);
  lastPillarSnapshot = buildPillarSnapshot();
  emit('back-from-playlist');
}

function selectNav(section: MusicSourceSection) {
  closeMenus();
  keyword.value = '';
  filtering.value = false;
  emit('update:remoteSection', section);
}

function openDailyPlaylist(collection: MusicRemoteCollection) {
  if (collection.sourceId !== props.activeSource || collection.kind !== 'playlist') return;
  startCardFlipTransition('', 1);
  lastPillarSnapshot = buildPillarSnapshot();
  emit('open-card', { card: remoteCollectionToCard(collection), renderKey: '' });
}

function handleOpenRemoteQuick(section: RemoteQuickSection) {
  startCardFlipTransition('', 1);
  lastPillarSnapshot = buildPillarSnapshot();
  emit('open-remote-quick', section);
}

function handleOpenLocalQuick(kind: 'favorites' | 'recent') {
  startCardFlipTransition('', 1);
  lastPillarSnapshot = buildPillarSnapshot();
  emit('open-local-quick', kind);
}

function selectSource(id: string) {
  closeMenus();
  keyword.value = '';
  lastPillarSnapshot = buildPillarSnapshot();
  emit('update:pillarMode', 'library');
  emit('update:activeSource', id);
}

function openPillarMode(mode: PillarMode) {
  closeMenus();
  lastPillarSnapshot = buildPillarSnapshot();
  emit('update:pillarMode', mode);
}

function playLocalList(index: number) {
  const target = filteredLocalSongs.value[index];
  if (!target) return;
  emit('play-card', filteredLocalSongs.value, index);
  emit('toast', {
    title: `正在播放 · ${target.title}`,
    subtitle: formatArtists(target),
    coverUrl: target.coverUrl,
    seed: target.ref,
  });
}

function playSearchResult(index: number) {
  const target = props.searchResults[index];
  if (!target) return;
  emit('play-card', props.searchResults, index);
  emit('toast', {
    title: `正在播放 · ${target.title}`,
    subtitle: formatArtists(target),
    coverUrl: target.coverUrl,
    seed: target.ref,
  });
}

function openCardContextMenu(event: MouseEvent, card: BentoCardData) {
  if (card.kind === 'skeleton') return;
  event.preventDefault();
  if (card.song?.availability === 'unavailable' && props.activePlaylist?.quickSection === 'cloud')
    return;
  moreOpen.value = false;
  const rect = viewport.value?.getBoundingClientRect();
  const relX = rect ? event.clientX - rect.left : event.clientX;
  const relY = rect ? event.clientY - rect.top : event.clientY;
  contextMenu.value = {
    x: Math.max(12, Math.min((rect?.width ?? window.innerWidth) - 180, relX)),
    y: Math.max(12, Math.min((rect?.height ?? window.innerHeight) - 190, relY)),
    card,
  };
}

function closeMenus() {
  moreOpen.value = false;
  contextMenu.value = null;
}

function handleGlobalPointerDown(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target : null;
  if (moreOpen.value || contextMenu.value) {
    if (!target?.closest('.pillar-popover, .card-context-menu, [data-menu-trigger]')) {
      closeMenus();
    }
  }
}

function handleCanvasClick(event: MouseEvent) {
  if (shouldIgnoreClick() || !focusedSong.value || lyricFocusMode.value) return;
  const target = event.target instanceof Element ? event.target : null;
  if (
    target?.closest(
      '.song-focus-card, .bento-card, .pillar-track, .pillar-popover, .card-context-menu, [data-menu-trigger], .lyric-back-btn, .corner-shortcuts, .capsule-player'
    )
  ) {
    return;
  }
  closeFocusedSong(false);
}

onMounted(() => {
  if (props.finiteWall) fitWallPosition();
  window.addEventListener('pointerdown', handleGlobalPointerDown);
  lastPillarSnapshot = buildPillarSnapshot();
  triggerStaggerWave();
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', handleGlobalPointerDown);
  if (lyricFocusMode.value) emit('lyric-focus-change', false);
  clearTimeout(pillarFlipTimer);
  clearTimeout(pendingTransitionTimer);
  clearAllSlotFlips();
  cancelEnlargeFlip();
  clearTimeout(staggerWaveTimer);
  clearTimeout(shrinkingTimer);
});
</script>

<template>
  <section
    ref="viewport"
    class="library-canvas"
    :class="{
      'is-dragging': isDragging,
      'is-settling': isSettling,
    }"
    aria-label="音乐库无限画布"
    @click="handleCanvasClick"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @wheel="onWheel"
  >
    <div class="canvas-stage" :class="{ 'canvas-stage--tilted': isStageTilted }">
      <div class="ambient-backdrop" aria-hidden="true">
        <div class="ambient-backdrop__tint" />
        <MusicArtwork
          v-if="ambientCover"
          :seed="activePlaylist?.list.id || 'ambient'"
          :url="ambientCover"
          :size="160"
        />
      </div>

      <div
        ref="worldRef"
        class="canvas-world"
        :class="{
          'canvas-world--lyric-focus': lyricFocusMode,
        }"
        aria-label="歌单与曲目卡片墙"
      >
        <div
          v-for="(slot, slotIdx) in visibleSlots"
          :key="slot.renderKey"
          class="bento-slot"
          :class="{
            'bento-slot--stagger':
              staggerWaveActive &&
              staggerEligibleKeys.has(slot.renderKey) &&
              !focusedSong &&
              !slotFlips[slot.renderKey] &&
              slot.item.kind !== 'skeleton' &&
              isSlotImageReady(slot),
            'bento-slot--flipping':
              Boolean(slotFlips[slot.renderKey]) &&
              !(focusedSong && slot.renderKey === focusedSong.renderKey) &&
              slot.item.kind !== 'skeleton' &&
              isSlotImageReady(slot),
            'bento-slot--focused': Boolean(focusedSong && slot.renderKey === focusedSong.renderKey),
            'bento-slot--enlarging-flip': enlargingFlipKey === slot.renderKey,
            'bento-slot--shrinking': shrinkingRenderKey === slot.renderKey,
            'bento-slot--filler': slot.renderKey.startsWith('fill:'),
          }"
          :style="slotStyle(slot, slotIdx)"
        >
          <!-- In-place expanded song card (preview front / 180-deg lyric poster back) -->
          <MusicSongFocusCard
            v-if="focusedSong && slot.renderKey === focusedSong.renderKey"
            :song="focusedSong.song"
            :mode="lyricFocusMode ? 'lyric' : 'preview'"
            :display-index="focusedSong.displayIndex"
            :current-song="currentSong"
            :playing="playing"
            :liked="isFocusedSongLiked"
            :in-queue="isFocusedSongInQueue"
            :can-comment="canComment(focusedSong.song)"
            @comments="emit('comments', focusedSong.song)"
            @play="playFocusedSong"
            @toggle-play="emit('toggle-play')"
            @enter-lyric="enterLyricFromPreview"
            @exit-lyric="exitLyricToPreview"
            @close="closeFocusedSong(false)"
            @toggle-like="emit('toggle-like', focusedSong.song)"
            @enqueue="emit('enqueue-song', focusedSong.song)"
            @add-to-playlist="emit('dialog', { mode: 'add', song: focusedSong.song })"
            @seek="emit('seek', $event)"
          />

          <!-- Keep card cleanly empty until its cover image finishes loading -->
          <div
            v-else-if="slot.item.kind === 'skeleton' || !isSlotImageReady(slot)"
            class="bento-card"
            :class="[
              `bento-card--${slot.span}`,
              slot.item.kind === 'skeleton' ? 'bento-card--skeleton' : 'bento-card--empty',
            ]"
            aria-hidden="true"
          />

          <!-- Per-slot dual-sided 180-degree card flip -->
          <div
            v-else-if="slotFlips[slot.renderKey]"
            class="bento-flipper"
            :style="flipperStyle(slotFlips[slot.renderKey])"
          >
            <div class="bento-face bento-face--front">
              <div
                v-if="
                  !slotFlips[slot.renderKey].front ||
                  slotFlips[slot.renderKey].front!.kind === 'skeleton'
                "
                class="bento-card bento-card--empty"
                aria-hidden="true"
              />
              <div v-else class="bento-card">
                <MusicArtwork
                  :seed="
                    slotFlips[slot.renderKey].front!.song?.ref ||
                    slotFlips[slot.renderKey].front!.id
                  "
                  :url="slotFlips[slot.renderKey].front!.coverUrl"
                  :eager="true"
                />
                <span class="card-shade" aria-hidden="true" />
                <span class="card-badge">
                  <MusicIcon
                    v-if="slotFlips[slot.renderKey].front!.badgeIcon"
                    class="card-badge-icon"
                    :name="slotFlips[slot.renderKey].front!.badgeIcon!"
                  />
                  <span
                    >{{ slotFlips[slot.renderKey].front!.badgePrefix
                    }}{{
                      slotFlips[slot.renderKey].front!.count !== undefined
                        ? ` · ${slotFlips[slot.renderKey].front!.count}`
                        : ''
                    }}</span
                  >
                </span>
                <span class="card-copy">
                  <strong>{{ slotFlips[slot.renderKey].front!.title }}</strong>
                  <small>{{ slotFlips[slot.renderKey].front!.subtitle }}</small>
                </span>
              </div>
            </div>
            <div class="bento-face bento-face--back">
              <article
                class="bento-card"
                :class="[
                  `bento-card--${slot.span}`,
                  { 'bento-card--selected': isCardSelected(slot) },
                ]"
                role="button"
                tabindex="0"
                @click="handleCardClick(slot)"
              >
                <MusicArtwork
                  :seed="slot.item.song?.ref || slot.item.id"
                  :url="slot.item.coverUrl"
                  :eager="true"
                />
                <span class="card-shade" aria-hidden="true" />
                <span class="card-badge">
                  <MusicIcon
                    v-if="slot.item.badgeIcon"
                    class="card-badge-icon"
                    :name="slot.item.badgeIcon"
                  />
                  <span
                    >{{ slot.item.badgePrefix
                    }}{{ slot.item.count !== undefined ? ` · ${slot.item.count}` : '' }}</span
                  >
                </span>
                <span class="card-copy">
                  <strong>{{ slot.item.title }}</strong>
                  <small>{{ slot.item.subtitle }}</small>
                </span>
              </article>
            </div>
          </div>

          <!-- Steady-state single card (whole card scales up on hover) -->
          <article
            v-else
            class="bento-card"
            :class="[`bento-card--${slot.span}`, { 'bento-card--selected': isCardSelected(slot) }]"
            role="button"
            tabindex="0"
            :aria-label="'打开 ' + slot.item.title"
            @click="handleCardClick(slot)"
            @contextmenu="openCardContextMenu($event, slot.item)"
            @keydown.enter.prevent="handleCardClick(slot)"
            @keydown.space.prevent="handleCardClick(slot)"
          >
            <MusicArtwork
              :seed="slot.item.song?.ref || slot.item.id"
              :url="slot.item.coverUrl"
              :eager="true"
            />
            <span class="card-shade" aria-hidden="true" />
            <span class="card-badge">
              <MusicIcon
                v-if="slot.item.badgeIcon"
                class="card-badge-icon"
                :name="slot.item.badgeIcon"
              />
              <span
                >{{ slot.item.badgePrefix
                }}{{ slot.item.count !== undefined ? ` · ${slot.item.count}` : '' }}</span
              >
            </span>
            <span class="card-copy">
              <strong>{{ slot.item.title }}</strong>
              <small>{{ slot.item.subtitle }}</small>
            </span>
          </article>
        </div>

        <!-- Empty state inside playlist detail -->
        <div
          v-if="pillarMode === 'playlist' && !visibleSlots.length && activePlaylist"
          class="empty-wall-card"
          data-no-drag
        >
          <template v-if="activePlaylist.needsAuth">
            <MusicIcon name="user" />
            <strong>需要登录账号</strong>
            <p>{{ activePlaylist.error || '请先登录当前音源账号后查看此歌单曲目。' }}</p>
            <UiButton size="sm" variant="primary" @click="emit('auth')">扫码登录</UiButton>
          </template>
          <template v-else-if="activePlaylist.error">
            <MusicIcon name="music" />
            <strong>加载失败</strong>
            <p>{{ activePlaylist.error }}</p>
            <UiButton size="sm" variant="secondary" @click="emit('refresh')">重试</UiButton>
          </template>
          <template v-else>
            <MusicIcon name="music" />
            <strong>{{ activePlaylist.filter ? '没有匹配的歌曲' : '歌单还没有歌曲' }}</strong>
            <div class="empty-wall-actions">
              <UiButton
                v-if="activePlaylist.filter"
                size="sm"
                variant="secondary"
                @click="emit('update:playlistFilter', '')"
              >
                清除过滤
              </UiButton>
              <template v-else-if="!activePlaylist.isRemote">
                <UiButton size="sm" variant="primary" @click="emit('files')">从本地添加</UiButton>
                <UiButton size="sm" variant="secondary" @click="openPillarMode('search')">
                  在线搜索
                </UiButton>
              </template>
            </div>
          </template>
        </div>
      </div>

      <!-- Hybrid-anchored central pillar: true 180-deg flip wrapper ONLY during transition -->
      <div
        ref="pillarTrackRef"
        class="pillar-track"
        :class="{ 'pillar-track--hidden': lyricFocusMode }"
        :style="pillarTrackStyle"
        :aria-hidden="lyricFocusMode || undefined"
      >
        <div v-if="pillarFlipActive" class="pillar-perspective">
          <div class="pillar-flipper" :style="pillarFlipperStyle">
            <div class="pillar-face pillar-face--front">
              <MusicPillarContent
                :mode="pillarFrontSnapshot?.mode ?? pillarMode"
                :active-source="pillarFrontSnapshot?.activeSource ?? activeSource"
                :collections="collections"
                :local="filteredLocalSongs"
                :queue="queue"
                :current-song="currentSong"
                :playing="playing"
                :sources="sources"
                :auth-state="authState"
                :remote-section-state="remoteSectionState"
                :remote-section="pillarFrontSnapshot?.remoteSection ?? remoteSection"
                :search-source-id="searchSourceId"
                :search-query="searchQuery"
                :search-results="searchResults"
                :search-loading="searchLoading"
                :finite-wall="finiteWall"
                :refreshing="refreshing"
                :filtering="filtering"
                :keyword="keyword"
                :active-playlist="activePlaylist"
                :snapshot-only="pillarFrontSnapshot"
              />
            </div>
            <div class="pillar-face pillar-face--back">
              <MusicPillarContent
                :mode="pillarMode"
                :active-source="activeSource"
                :collections="collections"
                :local="filteredLocalSongs"
                :queue="queue"
                :current-song="currentSong"
                :playing="playing"
                :sources="sources"
                :auth-state="authState"
                :remote-section-state="remoteSectionState"
                :remote-section="remoteSection"
                :search-source-id="searchSourceId"
                :search-query="searchQuery"
                :search-results="searchResults"
                :search-loading="searchLoading"
                :finite-wall="finiteWall"
                :refreshing="refreshing"
                :filtering="filtering"
                :keyword="keyword"
                :more-open="moreOpen"
                :active-playlist="activePlaylist"
              />
            </div>
          </div>
        </div>

        <MusicPillarContent
          v-else
          :mode="pillarMode"
          :active-source="activeSource"
          :collections="collections"
          :local="filteredLocalSongs"
          :playlist-songs="playlistSongs"
          :playlist-list-open="playlistListOpen"
          :queue="queue"
          :current-song="currentSong"
          :playing="playing"
          :sources="sources"
          :auth-state="authState"
          :remote-section-state="remoteSectionState"
          :remote-section="remoteSection"
          :search-source-id="searchSourceId"
          :search-query="searchQuery"
          :search-results="searchResults"
          :search-loading="searchLoading"
          :finite-wall="finiteWall"
          :refreshing="refreshing"
          :filtering="filtering"
          :keyword="keyword"
          :more-open="moreOpen"
          :active-playlist="activePlaylist"
          @select-source="selectSource"
          @select-nav="selectNav"
          @open-daily-playlist="openDailyPlaylist"
          @open-mode="openPillarMode"
          @open-remote-quick="handleOpenRemoteQuick"
          @history="emit('history', $event)"
          @open-local-quick="handleOpenLocalQuick"
          @back-from-playlist="handleBackFromPlaylist"
          @update:finite-wall="emit('update:finiteWall', $event)"
          @update:filtering="filtering = $event"
          @update:keyword="keyword = $event"
          @update:search-source-id="emit('update:searchSourceId', $event)"
          @update:search-query="emit('update:searchQuery', $event)"
          @update:playlist-filter="emit('update:playlistFilter', $event)"
          @toggle-playlist-sort="emit('toggle-playlist-sort')"
          @search="submitSearch"
          @show-search-results="searchDrawerDismissed = false"
          @show-queue="emit('show-queue')"
          @dialog="emit('dialog', $event)"
          @auth="emit('auth')"
          @files="emit('files')"
          @refresh="emit('refresh')"
          @open-theme-popover="emit('open-theme-popover', $event)"
          @regenerate-theme="emit('regenerate-theme')"
          @toggle-more="moreOpen = !moreOpen"
          @play-local-index="playLocalList"
          @play-search-index="playSearchResult"
          @toggle-playlist-list="playlistListOpen = !playlistListOpen"
          @play-playlist-index="emit('play-card', playlistSongs, $event)"
          @playlist-play-all="emit('playlist-play-all', playlistSongs)"
          @playlist-shuffle="emit('playlist-shuffle', playlistSongs)"
          @playlist-enqueue-all="emit('playlist-enqueue-all', playlistSongs)"
          @playlist-add-queue="emit('playlist-add-queue')"
          @open-plugins="emit('open-plugins')"
        />

        <!-- Popover menu for more actions -->
        <div v-if="moreOpen && !pillarFlipActive" class="pillar-popover" role="menu" @wheel.stop>
          <div
            class="popover-item"
            role="menuitem"
            tabindex="0"
            @click="
              closeMenus();
              emit('dialog', { mode: 'create' });
            "
          >
            <MusicIcon name="plus" /><span>新建本地歌单</span>
          </div>
          <div
            class="popover-item"
            role="menuitem"
            tabindex="0"
            @click="
              closeMenus();
              emit('files');
            "
          >
            <MusicIcon name="folder" /><span>导入本地音频</span>
          </div>
          <div
            class="popover-item"
            role="menuitem"
            tabindex="0"
            @click="
              closeMenus();
              emit('import');
            "
          >
            <MusicIcon name="addList" /><span>导入 M3U 歌单</span>
          </div>
          <div
            class="popover-item"
            role="menuitem"
            tabindex="0"
            @click="
              closeMenus();
              emit('dialog', { mode: 'move' });
            "
          >
            <MusicIcon name="sort" /><span>调整歌单顺序</span>
          </div>
          <div
            class="popover-item"
            role="menuitem"
            tabindex="0"
            @click="
              closeMenus();
              emit('show-queue');
            "
            @keydown.enter.prevent="
              closeMenus();
              emit('show-queue');
            "
          >
            <MusicIcon name="queue" /><span>播放队列 ({{ queue.items.length }})</span>
          </div>
          <div
            class="popover-item"
            role="menuitem"
            tabindex="0"
            @click="
              closeMenus();
              emit('dialog', { mode: 'notes' });
            "
          >
            <MusicIcon name="edit" /><span>听歌速记簿</span>
          </div>
        </div>

        <!-- Equal-height Search Results Drawer beside the Central Pillar -->
        <Transition name="search-drawer">
          <section
            v-if="hasSearchedOrResults"
            class="search-drawer"
            data-no-drag
            aria-label="搜索结果列表"
            @wheel.stop
          >
            <header class="search-drawer__header">
              <strong>搜索结果</strong>
              <span v-if="searchResults.length" class="header-count">
                {{ searchResults.length }} 首
              </span>
              <UiIconButton
                size="sm"
                aria-label="收起搜索结果"
                title="收起搜索结果"
                @click="searchDrawerDismissed = true"
              >
                <MusicIcon name="close" />
              </UiIconButton>
            </header>

            <div v-if="searchError" class="inline-notice" role="alert">
              <span>{{ searchError }}</span>
              <UiButton size="sm" variant="secondary" @click="emit('search', 0)">重试</UiButton>
            </div>

            <div v-else-if="searchLoading && !searchResults.length" class="inline-empty">
              <span class="mini-spinner" aria-hidden="true" />
              <span>正在搜索…</span>
            </div>

            <MusicTrackList
              v-else-if="searchResults.length"
              :key="searchResults[0]?.ref"
              :items="searchResults"
              :current-ref="currentSong?.ref"
              label="搜索结果曲目"
              @play="playSearchResult"
            >
              <template #actions="{ item }">
                <div class="drawer-track-actions">
                  <UiIconButton
                    v-if="canComment(item)"
                    size="sm"
                    title="歌曲评论"
                    aria-label="查看歌曲评论"
                    @click="emit('comments', item)"
                  >
                    <MusicIcon name="comment" />
                  </UiIconButton>
                  <UiIconButton
                    size="sm"
                    :title="liked.has(item.ref) ? '取消喜欢' : '喜欢'"
                    :aria-label="liked.has(item.ref) ? '取消喜欢' : '喜欢'"
                    @click="emit('toggle-like', item)"
                  >
                    <MusicIcon :name="liked.has(item.ref) ? 'liked' : 'heart'" />
                  </UiIconButton>
                  <UiIconButton
                    size="sm"
                    title="加入队列"
                    aria-label="加入队列"
                    @click="emit('enqueue-song', item)"
                  >
                    <MusicIcon name="plus" />
                  </UiIconButton>
                  <UiIconButton
                    size="sm"
                    title="添加到歌单"
                    aria-label="添加到歌单"
                    @click="emit('dialog', { mode: 'add', song: item })"
                  >
                    <MusicIcon name="addList" />
                  </UiIconButton>
                </div>
              </template>
              <div v-if="searchHasMore" class="drawer-more">
                <UiButton
                  size="sm"
                  variant="ghost"
                  :disabled="searchLoading"
                  @click="emit('search', searchResults.length)"
                >
                  {{ searchLoading ? '加载中…' : '加载更多' }}
                </UiButton>
              </div>
            </MusicTrackList>

            <div v-else class="inline-empty">
              <MusicIcon name="search" />
              <span>输入关键词并回车开始搜索</span>
            </div>
          </section>
        </Transition>
      </div>
    </div>

    <Transition name="lyric-back">
      <UiIconButton
        v-if="lyricFocusMode"
        class="lyric-back-btn"
        shape="circle"
        aria-label="返回歌单并展开控制柱"
        title="返回歌单"
        @click="exitLyricToPreview"
      >
        <MusicIcon name="back" />
      </UiIconButton>
    </Transition>

    <div
      v-if="contextMenu"
      class="card-context-menu"
      :style="{ left: contextMenu.x + 'px', top: contextMenu.y + 'px' }"
      role="menu"
      data-no-drag
      @wheel.stop
    >
      <div
        class="popover-item"
        role="menuitem"
        tabindex="0"
        @click="
          contextMenu.card.song
            ? emit('play-song', contextMenu.card.song)
            : emit('open-card', { card: contextMenu.card, renderKey: '' });
          closeMenus();
        "
      >
        <MusicIcon :name="contextMenu.card.song ? 'play' : 'arrowRight'" />
        <span>{{ contextMenu.card.song ? '播放曲目' : '打开歌单详情' }}</span>
      </div>
      <div
        v-if="!contextMenu.card.song && contextMenu.card.items.length"
        class="popover-item"
        role="menuitem"
        tabindex="0"
        @click="
          emit('play-card', contextMenu.card.items, 0);
          closeMenus();
        "
      >
        <MusicIcon name="play" /><span>立即播放全部</span>
      </div>
      <div
        v-if="
          contextMenu.card.song &&
          activePlaylist &&
          activePlaylist.editable &&
          !activePlaylist.isRemote
        "
        class="popover-item popover-item--danger"
        role="menuitem"
        tabindex="0"
        @click="
          emit('remove-playlist-song', contextMenu.card.song);
          closeMenus();
        "
      >
        <MusicIcon name="remove" /><span>从歌单移除</span>
      </div>
      <div
        v-if="contextMenu.card.editable && contextMenu.card.playlist"
        class="popover-item"
        role="menuitem"
        tabindex="0"
        @click="
          emit('dialog', { mode: 'edit', playlist: contextMenu.card.playlist });
          closeMenus();
        "
      >
        <MusicIcon name="edit" /><span>编辑歌单信息</span>
      </div>
      <div
        v-if="contextMenu.card.editable && contextMenu.card.playlist"
        class="popover-item popover-item--danger"
        role="menuitem"
        tabindex="0"
        @click="
          emit('dialog', { mode: 'delete', playlist: contextMenu.card.playlist });
          closeMenus();
        "
      >
        <MusicIcon name="remove" /><span>删除歌单</span>
      </div>
    </div>
  </section>
</template>

<style scoped lang="scss">
.library-canvas {
  --music-pillar-bg: var(
    --music-surface-panel,
    color-mix(in srgb, var(--theme-surface) 52%, transparent)
  );
  --music-pillar-border: var(--music-border, var(--theme-border));
  --music-pillar-highlight: var(--music-highlight, rgba(255, 255, 255, 0.09));
  --card-dim-filter: brightness(0.84) saturate(0.95);

  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  cursor: grab;
  touch-action: none;
  user-select: none;
  background: transparent;
}

:global(html.light .library-canvas) {
  --card-dim-filter: brightness(0.95) saturate(0.98);
}

.library-canvas.is-dragging {
  cursor: grabbing;
}

.library-canvas.is-dragging .canvas-world {
  pointer-events: none;
}

/* Soft ambient blurred glow underneath cards for authentic acrylic depth */
.ambient-backdrop {
  position: absolute;
  inset: -64px;
  pointer-events: none;
  opacity: 0.28;
  filter: blur(72px) saturate(145%);
  z-index: 0;
}

.ambient-backdrop__tint {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(
      62% 54% at 18% 18%,
      color-mix(in srgb, var(--music-ambient-a, var(--primary-color)) 38%, transparent),
      transparent 70%
    ),
    radial-gradient(
      58% 52% at 84% 76%,
      color-mix(in srgb, var(--music-ambient-b, var(--primary-color)) 30%, transparent),
      transparent 72%
    );
  transition: background 360ms ease;
}

:global(html.light .library-canvas .ambient-backdrop) {
  opacity: 0.3;
}

/* Flat steady-state stage so Chromium keeps backdrop-filter alive on acrylic panels. */
.canvas-stage {
  --pillar-tilt-pad: 0px;
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  transform-origin: center center;
  transform: perspective(1400px) rotateZ(0deg) rotateY(0deg) rotateX(0deg) scale(1);
  transition: transform 620ms cubic-bezier(0.22, 1, 0.36, 1);
}

.canvas-stage--tilted {
  --pillar-tilt-pad: 22px;
  transform: perspective(1400px) rotateZ(-2deg) rotateY(1.1deg) rotateX(0.45deg) scale(1.045);
}

.canvas-world {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 1;
  width: 0;
  height: 0;
  will-change: transform;
}

/* Outer positioning slot handles world coords; keep transitions armed so enlarge and shrink always animate. */
.bento-slot {
  position: absolute;
  top: 0;
  left: 0;
  box-sizing: border-box;
  contain: layout style;
  transition:
    transform 460ms cubic-bezier(0.22, 1, 0.36, 1),
    width 460ms cubic-bezier(0.22, 1, 0.36, 1),
    height 460ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 360ms ease;
}

.canvas-world--lyric-focus .bento-slot:not(.bento-slot--focused) {
  opacity: 0.58;
}

.bento-slot--focused {
  z-index: 12;
}

/* Disable layout transitions while WAAPI FLIP drives enlargement on the compositor. */
.bento-slot--enlarging-flip {
  transition: none;
  transform-origin: 0 0;
  will-change: transform;
}

.bento-slot--shrinking {
  z-index: 11;
}

.bento-slot--shrinking .bento-card:hover {
  transform: none;
}

.bento-slot--filler .bento-card {
  animation: bento-filler-fade 280ms ease 120ms both;
}

@keyframes bento-filler-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.bento-slot:hover,
.bento-slot:focus-within {
  z-index: 6;
}

.bento-slot--stagger .bento-card {
  animation: bento-card-stagger-in 500ms cubic-bezier(0.22, 1, 0.36, 1) var(--stagger-delay, 0ms)
    both;
}

@keyframes bento-card-stagger-in {
  from {
    opacity: 0;
    transform: scale(0.93) translateY(10px);
  }
  to {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

.bento-slot--flipping {
  perspective: 1100px;
}

.bento-flipper {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transition-property: transform;
  transition-timing-function: cubic-bezier(0.32, 0.08, 0.24, 1);
}

.bento-face {
  position: absolute;
  inset: 0;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}

.bento-face--back {
  transform: rotateY(180deg);
}

.bento-card {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: var(--ui-layout-card-radius, 0px);
  background: var(
    --music-surface-panel-muted,
    color-mix(in srgb, var(--theme-surface) 38%, transparent)
  );
  border: none;
  box-sizing: border-box;
  contain: layout paint style;
  isolation: isolate;
  cursor: pointer;
  color: #ffffff;
  transform-origin: center;
  transition:
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 220ms ease;
}

.bento-card--skeleton {
  cursor: default;
  border: none;
  background: var(
    --music-surface-base-muted,
    color-mix(in srgb, var(--theme-surface) 22%, transparent)
  );
}

.bento-card--empty {
  cursor: default;
  border: none;
  background: var(
    --music-surface-base-muted,
    color-mix(in srgb, var(--theme-surface) 22%, transparent)
  );
}

.bento-card > :deep(.artwork) {
  position: absolute;
  inset: 0;
  filter: var(--card-dim-filter);
  transition: filter 200ms ease;
}

.bento-card:not(.bento-card--skeleton):not(.bento-card--empty):hover,
.bento-card:not(.bento-card--skeleton):not(.bento-card--empty):focus-visible {
  transform: scale(1.04);
  box-shadow: 0 18px 40px color-mix(in srgb, var(--music-accent, #000) 20%, rgba(0, 0, 0, 0.4));
  outline: none;
}

.bento-card--selected {
  box-shadow:
    0 14px 34px color-mix(in srgb, var(--music-accent, #000) 34%, rgba(0, 0, 0, 0.34)),
    inset 0 0 0 2px color-mix(in srgb, var(--music-accent, var(--primary-color)) 76%, transparent);
}

.bento-card:not(.bento-card--skeleton):not(.bento-card--empty):hover > :deep(.artwork),
.bento-card:not(.bento-card--skeleton):not(.bento-card--empty):focus-visible > :deep(.artwork),
.bento-card--selected > :deep(.artwork) {
  filter: brightness(1.06) saturate(1.05);
}

.card-shade {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    var(--music-card-shade-top, rgba(8, 12, 18, 0.14)) 0%,
    var(--music-card-shade-mid, rgba(8, 12, 18, 0.04)) 45%,
    var(--music-card-shade-bottom, rgba(8, 12, 18, 0.82)) 100%
  );
}

.card-badge {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: calc(100% - 16px);
  padding: 2px 7px;
  border-radius: 0;
  background: var(--music-card-badge-bg, rgba(12, 16, 22, 0.68));
  color: var(--music-card-badge-ink, rgba(255, 255, 255, 0.92));
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.card-badge-icon {
  width: 11px;
  height: 11px;
  color: var(--music-accent, var(--primary-color));
  flex-shrink: 0;
}

.card-copy {
  position: absolute;
  right: 10px;
  bottom: 9px;
  left: 10px;
  z-index: 2;
  display: grid;
  gap: 2px;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.65);
}

.card-copy strong,
.card-copy small {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.card-copy strong {
  font-size: 14.5px;
  font-weight: 650;
  line-height: 1.3;
}

.bento-card--2x2 .card-copy strong {
  font-size: 17px;
}

.card-copy small {
  color: var(--music-card-copy-sub, rgba(255, 255, 255, 0.78));
  font-size: 11px;
}

.empty-wall-card {
  position: absolute;
  top: -120px;
  left: 180px;
  width: 280px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px 22px;
  text-align: center;
  border-radius: var(--ui-layout-card-radius, 0px);
  background: var(--music-pillar-bg);
  color: var(--music-ink, var(--ui-text-primary));
  box-shadow: var(--music-panel-shadow, var(--ui-panel-shadow));
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
}

.empty-wall-card svg {
  width: 30px;
  height: 30px;
  color: var(--ui-text-secondary);
}

.empty-wall-card strong {
  font-size: 15px;
}

.empty-wall-card p {
  margin: 0;
  font-size: 12.5px;
  color: var(--ui-text-secondary);
}

.empty-wall-actions {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}

/* Central pillar track stays flat so backdrop-filter works at rest. */
.pillar-track {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  z-index: 8;
  pointer-events: none;
  will-change: transform;
  transition: opacity 320ms ease;
}

.pillar-track--hidden {
  opacity: 0;
  pointer-events: none;
}

.pillar-track--hidden :deep(*) {
  pointer-events: none !important;
}

.lyric-back-btn {
  position: absolute;
  top: 20px;
  left: 20px;
  z-index: 24;
  --gt-icon-button-size: 38px;
  --gt-icon-button-background: var(--music-surface-elevated, var(--ui-surface-dialog));
  --gt-icon-button-border-color: var(--music-border, var(--ui-border-subtle));
  --gt-icon-button-color: var(--music-ink, var(--ui-text-primary));
  --ui-icon-button-hover-bg: var(--music-active-bg, var(--ui-icon-button-hover-bg));
  --ui-icon-button-hover-text: var(--music-accent-ink, var(--ui-text-primary));
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  box-shadow: var(--music-panel-shadow, var(--ui-panel-shadow));
}

.lyric-back-enter-active,
.lyric-back-leave-active {
  transition:
    opacity 260ms ease,
    transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.lyric-back-enter-from,
.lyric-back-leave-to {
  opacity: 0;
  transform: scale(0.88);
}

.pillar-perspective {
  width: 100%;
  height: 100%;
  perspective: 1400px;
}

.pillar-flipper {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transition: transform 640ms cubic-bezier(0.32, 0.08, 0.24, 1);
}

.pillar-face {
  position: absolute;
  inset: 0;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}

.pillar-face--back {
  transform: rotateY(180deg);
}

/* Equal-height Search Results Drawer beside central pillar */
.search-drawer {
  position: absolute;
  top: 0;
  bottom: 0;
  left: calc(100% + 4px);
  width: clamp(310px, 32cqw, 410px);
  height: 100%;
  padding: calc(20px + var(--pillar-tilt-pad, 0px)) 14px calc(80px + var(--pillar-tilt-pad, 0px));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
  pointer-events: auto;
  color: var(--music-ink, var(--ui-text-primary));
  background: var(--music-pillar-bg);
  border-inline: 1px solid var(--music-pillar-border);
  box-shadow:
    inset 1px 0 0 var(--music-pillar-highlight),
    var(--music-panel-shadow, var(--ui-panel-shadow));
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  transition:
    background-color 280ms ease,
    border-color 280ms ease,
    color 240ms ease;
}

@container (max-width: 649px) {
  .search-drawer {
    left: 0;
    top: 230px;
    width: 100%;
    height: auto;
    padding-top: 10px;
  }
}

.search-drawer__header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 4px 8px;
  border-bottom: 1px solid var(--music-pillar-border);
}

.search-drawer__header strong {
  margin-right: auto;
  font-size: 15px;
  font-weight: 650;
}

.header-count {
  font-size: 11.5px;
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.drawer-track-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 140ms ease;
}

:deep(.pillar-track-row:hover) .drawer-track-actions,
:deep(.pillar-track-row:focus-within) .drawer-track-actions {
  opacity: 1;
}

.drawer-more {
  display: flex;
  justify-content: center;
  padding: 10px 0;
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

.mini-spinner {
  width: 22px;
  height: 22px;
  border: 2px solid var(--music-pillar-border);
  border-top-color: var(--music-accent, var(--primary-color));
  border-radius: 50%;
  animation: music-spin 700ms linear infinite;
}

@keyframes music-spin {
  to {
    transform: rotate(360deg);
  }
}

.search-drawer-enter-active,
.search-drawer-leave-active {
  transition:
    opacity 220ms ease,
    transform 280ms cubic-bezier(0.22, 1, 0.36, 1);
  transform-origin: left center;
}

.search-drawer-enter-from,
.search-drawer-leave-to {
  opacity: 0;
  transform: translateX(-16px) scaleX(0.94);
}

.pillar-popover,
.card-context-menu {
  position: absolute;
  z-index: 15;
  min-width: 170px;
  padding: 6px;
  border-radius: 10px;
  background: var(--music-surface-elevated, var(--music-pillar-bg));
  border: 1px solid var(--music-pillar-border);
  box-shadow: var(--music-popover-shadow, var(--ui-panel-shadow));
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  color: var(--music-ink, var(--ui-text-primary));
  display: grid;
  gap: 2px;
  pointer-events: auto;
}

.pillar-popover {
  left: 60px;
  bottom: 18px;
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
  transition:
    background-color 140ms ease,
    color 140ms ease;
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

@media (prefers-reduced-motion: reduce) {
  .canvas-stage,
  .bento-slot,
  .pillar-track,
  .pillar-flipper,
  .bento-flipper,
  .bento-card,
  .bento-slot--stagger .bento-card,
  .bento-slot--filler .bento-card,
  .search-drawer-enter-active,
  .search-drawer-leave-active,
  .lyric-back-enter-active,
  .lyric-back-leave-active {
    transition: none;
    animation: none;
  }
}
</style>
