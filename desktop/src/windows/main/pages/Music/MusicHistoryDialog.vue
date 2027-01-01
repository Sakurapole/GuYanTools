<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type {
  MusicHistory,
  MusicHistoryView,
  MusicRemoteCollection,
  MusicSong,
  MusicSourceInfo,
} from '@/contracts/music';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import MusicArtwork from './MusicArtwork.vue';
import MusicIcon from './MusicIcon.vue';
import { musicError } from './useMusicPlayback';

const props = defineProps<{
  source: MusicSourceInfo;
  mode: 'listening' | 'recent';
  suspended: boolean;
}>();
const emit = defineEmits<{
  close: [];
  login: [sourceId: string];
  play: [items: MusicSong[], index: number];
  open: [collection: MusicRemoteCollection];
}>();
const labels: Record<MusicHistoryView, string> = {
  day: '今日',
  week: '本周',
  month: '本月',
  year: '年度',
  total: '累计',
  song: '歌曲',
  playlist: '歌单',
  album: '专辑',
  video: '视频',
  voice: '声音',
  dj: '播客',
  radio: '电台',
  mv: 'MV',
};
const periods: MusicHistoryView[] = ['day', 'week', 'month', 'year', 'total'];
const recent: MusicHistoryView[] = [
  'song',
  'playlist',
  'album',
  'video',
  'voice',
  'dj',
  'radio',
  'mv',
];
const listening = computed(() => props.mode === 'listening');
const tabs = computed(() =>
  (listening.value ? periods : recent).filter((key) =>
    props.source.capabilities.includes(`history.${key}`)
  )
);
const view = ref<MusicHistoryView>(tabs.value[0]);
const title = computed(() => (listening.value ? '听歌足迹' : '最近播放'));
const sourceName = computed(() => props.source.displayName);
const result = shallowRef<MusicHistory>();
const loading = ref(false);
const error = ref('');
const needsLogin = ref(false);
const songs = computed(
  () =>
    result.value?.rows.flatMap((row) =>
      row.song && row.song.availability !== 'unavailable' ? [row.song] : []
    ) ?? []
);
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
let version = 0;

function duration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  if (hours) return hours.toLocaleString() + ' 小时 ' + minutes + ' 分';
  return minutes ? minutes + ' 分 ' + (seconds % 60) + ' 秒' : seconds + ' 秒';
}

const stats = computed(() => {
  const data = result.value;
  if (!data || !listening.value) return [];
  const values: { label: string; value: string }[] = [];
  const time =
    data.durationText || (data.listenSeconds !== undefined ? duration(data.listenSeconds) : '');
  if (time) values.push({ label: '收听时长', value: time });
  if (data.listenCount !== undefined)
    values.push({ label: '播放次数', value: data.listenCount.toLocaleString() + ' 次' });
  if (data.listenDays !== undefined)
    values.push({ label: '听歌天数', value: data.listenDays.toLocaleString() + ' 天' });
  return values;
});

type Row = MusicHistory['rows'][number];
function subtitle(row: Row) {
  if (row.song) return row.song.artists.map((a) => a.name).join(' / ') || row.song.album?.name;
  return row.collection?.subtitle || row.collection?.creator || row.subtitle;
}
function openRow(row: Row) {
  if (row.collection) emit('open', row.collection);
  if (row.song) {
    const index = songs.value.indexOf(row.song);
    if (index >= 0) emit('play', songs.value, index);
  }
}
async function load() {
  const id = ++version;
  result.value = undefined;
  error.value = '';
  needsLogin.value = false;
  if (props.suspended || !view.value) return;
  loading.value = true;
  try {
    const page = await window.musicApi.getSourceHistory(props.source.id, view.value);
    if (id === version) result.value = page;
  } catch (cause) {
    if (id !== version) return;
    needsLogin.value = String(cause).includes('auth-required');
    error.value = musicError(cause);
  } finally {
    if (id === version) loading.value = false;
  }
}
watch([view, () => props.suspended, () => props.source.id], load, { immediate: true });
onBeforeUnmount(() => {
  version++;
});
</script>

<template>
  <UiDialog
    v-if="!suspended"
    :model-value="true"
    :width="584"
    max-width="calc(100vw - 32px)"
    :aria-label="title"
    @close="emit('close')"
  >
    <section class="history music-themed-dialog" data-no-drag>
      <header>
        <div class="emblem"><MusicIcon :name="listening ? 'wave' : 'history'" /></div>
        <div class="identity">
          <strong>{{ title }}</strong><span>{{ sourceName }}</span>
        </div>
        <UiIconButton size="sm" title="刷新" aria-label="刷新记录" :disabled="loading" @click="load"
          ><MusicIcon name="refresh"
        /></UiIconButton>
        <UiIconButton size="sm" title="关闭" aria-label="关闭记录" @click="emit('close')"
          ><MusicIcon name="close"
        /></UiIconButton>
      </header>
      <nav :aria-label="title + '分类'">
        <button
          v-for="tab in tabs"
          :key="tab"
          type="button"
          :aria-pressed="view === tab"
          @click="view = tab"
        >
          {{ labels[tab] }}
        </button>
      </nav>
      <UiScrollbar
        :key="view"
        class="history-scroll"
        :x="false"
        :size="5"
        track-color="transparent"
        thumb-color="var(--music-scroll-thumb)"
      >
        <div v-if="loading" class="empty" role="status">正在读取{{ title }}…</div>
        <div v-else-if="error" class="empty" role="alert">
          <span>{{ needsLogin ? '登录' + sourceName + '后查看' + title : error }}</span>
          <UiButton v-if="needsLogin" size="sm" variant="primary" @click="emit('login', source.id)"
            >扫码登录</UiButton
          >
          <UiButton v-else size="sm" variant="secondary" @click="load">重试</UiButton>
        </div>
        <div v-else-if="result" class="history-content">
          <div v-if="stats.length" class="metrics">
            <div v-for="stat in stats" :key="stat.label">
              <span>{{ stat.label }}</span><strong>{{ stat.value }}</strong>
            </div>
          </div>
          <div v-if="result.highlights?.length" class="insights">
            <span v-for="item in result.highlights" :key="item">{{ item }}</span>
          </div>
          <p v-if="result.partial" class="partial">平台只返回了部分数据。</p>
          <template v-if="result.rows.length">
            <div class="table-heading">
              <strong
                >{{ listening ? '收听排行' : labels[view] }} · {{ result.rows.length }}</strong
              >
              <UiButton
                v-if="songs.length"
                size="sm"
                variant="ghost"
                @click="emit('play', songs, 0)"
                >播放全部</UiButton
              >
              <span v-else-if="!result.rows.some((row) => row.collection)">仅展示播放记录</span>
            </div>
            <button
              v-for="(row, i) in result.rows"
              :key="i"
              class="history-row"
              type="button"
              :disabled="!row.collection && (!row.song || row.song.availability === 'unavailable')"
              @click="openRow(row)"
            >
              <span v-if="listening" class="number">{{ i + 1 }}</span>
              <MusicArtwork
                class="history-cover"
                :url="
                  row.song?.coverUrl ||
                  row.song?.album?.coverUrl ||
                  row.collection?.coverUrl ||
                  row.coverUrl
                "
                :seed="row.song?.ref || row.collection?.id || row.title || String(i)"
                :size="96"
              />
              <span class="copy">
                <strong>{{ row.song?.title || row.collection?.title || row.title }}</strong>
                <small>{{
                  row.song?.availability === 'unavailable' ? '暂不可播放' : subtitle(row)
                }}</small>
              </span>
              <span class="meta">
                <span v-if="row.playCount !== undefined"
                  >{{ row.playCount.toLocaleString() }} 次</span
                >
                <time v-if="row.playedAt">{{ dateFormat.format(row.playedAt) }}</time>
                <span v-else-if="row.listenSeconds !== undefined">{{
                  duration(row.listenSeconds)
                }}</span>
              </span>
              <MusicIcon v-if="row.collection" name="arrowRight" />
              <MusicIcon
                v-else-if="row.song && row.song.availability !== 'unavailable'"
                name="play"
              />
            </button>
          </template>
          <div v-else-if="!stats.length && !result.highlights?.length" class="empty">
            暂无{{ listening ? '收听数据' : '播放记录' }}
          </div>
        </div>
      </UiScrollbar>
    </section>
  </UiDialog>
</template>

<style lang="scss" scoped>
.history {
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - 52px);
  min-height: 0;
  color: var(--music-ink, var(--ui-text-primary));
  font-size: 13px;
}
header,
nav,
.table-heading,
.history-row,
.insights,
.metrics {
  display: flex;
  align-items: center;
  gap: 12px;
}
header {
  padding: 20px 20px 10px;
}
.emblem {
  width: 42px;
  height: 42px;
  display: grid;
  place-items: center;
  border-radius: 12px;
  background: var(--music-active-bg);
  color: var(--music-accent-ink, var(--primary-color));
}
.emblem svg {
  width: 23px;
  height: 23px;
}
.identity,
.copy {
  flex: 1;
  min-width: 0;
}
.identity strong {
  font-size: 17px;
}
.identity span,
.copy small,
.meta,
.metrics span,
.insights,
.number,
.partial,
.empty,
.table-heading > span {
  color: var(--ui-text-secondary);
  font-size: 12px;
}
.identity span,
.copy small,
.copy strong,
.identity strong {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.identity span,
.copy small {
  margin-top: 4px;
}
nav {
  margin: 0 20px;
  border-bottom: 1px solid var(--music-border, var(--ui-border-color));
  gap: 18px;
  flex-wrap: wrap;
  row-gap: 0;
}
button {
  background: none;
  cursor: pointer;
  font: inherit;
  text-align: left;
  border: 0;
  color: inherit;
  padding: 0;
}
button:disabled {
  cursor: default;
}
nav button {
  padding: 12px 2px;
  border-bottom: 2px solid transparent;
  color: var(--ui-text-secondary);
}
nav button[aria-pressed='true'] {
  border-color: currentColor;
  color: var(--music-accent-ink, var(--primary-color));
  font-weight: 600;
}
.history-scroll {
  height: clamp(190px, 55vh, 470px);
  min-height: 0;
}
.history-content {
  padding: 10px 14px 16px;
}
.metrics {
  padding: 16px;
  margin: 6px 6px 12px;
  border-radius: 12px;
  background: var(--music-active-bg);
  flex-wrap: wrap;
}
.metrics > div {
  flex: auto;
}
.metrics strong {
  display: block;
  font-size: 17px;
  margin-top: 5px;
}
.insights {
  flex-wrap: wrap;
  padding: 2px 8px 10px;
  gap: 6px 16px;
  overflow-wrap: anywhere;
}
.partial {
  margin: 6px 8px;
}
.table-heading {
  justify-content: space-between;
  padding: 4px 8px 6px;
  min-height: 30px;
}
.history-row {
  padding: 8px;
  width: 100%;
  border-radius: 8px;
}
.history-row:not(:disabled):hover {
  background: var(--music-hover-bg);
}
.number {
  width: 18px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.history-cover {
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 7px;
}
.meta {
  display: grid;
  gap: 4px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.history-row svg {
  width: 14px;
  opacity: 0.7;
}
.copy strong {
  font-weight: 550;
}
.empty {
  padding: 48px 18px;
  display: grid;
  justify-items: center;
  gap: 16px;
}
@media (max-width: 540px) {
  nav {
    gap: 0 10px;
  }
  .history-row {
    gap: 7px;
  }
  .meta {
    font-size: 11px;
    max-width: 80px;
  }
}
</style>
