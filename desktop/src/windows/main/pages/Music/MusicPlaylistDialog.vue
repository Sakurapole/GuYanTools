<script lang="ts" setup>
import { computed, ref, shallowRef, watch } from 'vue';
import type {
  MusicCollectionRequest,
  MusicCollections,
  MusicRemoteCollection,
  MusicSong,
  MusicSourceInfo,
  MusicSourceMutation,
} from '@/contracts/music';
import UiButton from '../../components/ui/UiButton.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import MusicIcon from './MusicIcon.vue';
import type { LibraryDialog } from './useMusicCollections';
import { musicError } from './useMusicPlayback';

const props = defineProps<{
  dialog: LibraryDialog;
  collections: MusicCollections;
  source?: MusicSourceInfo;
  save: (request: MusicCollectionRequest) => Promise<void>;
}>();
const emit = defineEmits<{
  close: [];
  create: [];
  login: [sourceId: string];
  'source-saved': [song: MusicSong, change: MusicSourceMutation, accountId: string];
  'favorite-state': [song: MusicSong, liked: boolean];
}>();
const { dialog } = props;
const existing = dialog.mode === 'edit' ? dialog.playlist : undefined;
const name = ref(existing?.name ?? (dialog.mode === 'create' ? dialog.title : '') ?? '');
const description = ref(existing?.description ?? '');
const tags = ref(existing?.tags.join('，') ?? '');
const notesKey = 'music.notes.v1';
const note = ref('');
const error = ref('');
if (dialog.mode === 'notes') {
  try {
    const saved = localStorage.getItem(notesKey);
    const previous = saved === null ? sessionStorage.getItem(notesKey) : null;
    note.value = saved ?? previous ?? '';
    if (previous !== null) {
      localStorage.setItem(notesKey, previous);
      sessionStorage.removeItem(notesKey);
    }
  } catch {
    error.value = '无法读取或迁移本地速记，请检查应用存储。';
  }
}
const saving = ref(false);
const title = {
  create: '新建歌单',
  edit: '编辑歌单',
  delete: '删除歌单',
  add: '添加到歌单',
  like: '喜欢这首歌',
  move: '调整歌单顺序',
  notes: '速记簿',
}[dialog.mode];
const sorted = computed(() =>
  dialog.mode === 'move'
    ? props.collections.playlists
    : [props.collections.favorites, ...props.collections.playlists]
);

const track = 'song' in dialog ? dialog.song : undefined;
const localLiked = computed(() =>
  props.collections.favorites.items.some((item) => item.ref === track?.ref)
);
const remoteTab = ref(false);
const targets = shallowRef<MusicRemoteCollection[]>([]);
const remoteLiked = ref<boolean>();
const loading = ref(false);
const needsAuth = ref(false);
const remoteError = ref('');
let accountId = '';
let requestVersion = 0;

async function loadTargets() {
  const source = props.source;
  const api = window.musicApi;
  if (!track || !api || !source || source.id !== track.sourceId) return;
  const version = ++requestVersion;
  loading.value = true;
  remoteError.value = '';
  needsAuth.value = false;
  targets.value = [];
  remoteLiked.value = undefined;
  try {
    if (source.capabilities.includes('auth')) {
      const account = await api.getSourceAuthState(source.id);
      if (version !== requestVersion) return;
      if (account.status === 'error') throw new Error(account.message || 'network');
      if (account.status !== 'signed-in') {
        needsAuth.value = true;
        return;
      }
      accountId = account.accountId || 'default';
    }
    if (dialog.mode === 'like') {
      const liked = await api.getSourceFavorite(source.id, track.sourceSongId);
      if (version !== requestVersion) return;
      remoteLiked.value = liked;
      emit('favorite-state', track, liked);
      return;
    }
    const lists = new Map<string, MusicRemoteCollection>();
    const seen = new Set<string>();
    let offset = 0;
    while (version === requestVersion) {
      const page = await api.listSourceCollections(source.id, 'playlists', { limit: 100, offset });
      if (version !== requestVersion) return;
      const before = seen.size;
      for (const item of page.items) {
        seen.add(item.id);
        if (item.sourceId === source.id && item.kind === 'playlist' && item.writable === true)
          lists.set(item.id, item);
      }
      const next = page.nextOffset ?? offset + page.items.length;
      if (!page.hasMore || seen.size === before || next <= offset) break;
      offset = next;
    }
    targets.value = [...lists.values()];
  } catch (cause) {
    if (version !== requestVersion) return;
    if (String(cause).includes('auth-required')) needsAuth.value = true;
    else remoteError.value = musicError(cause);
  } finally {
    if (version === requestVersion) loading.value = false;
  }
}

watch(
  [() => props.source?.id, remoteTab],
  (_, __, cleanup) => {
    error.value = '';
    if (remoteTab.value || dialog.mode === 'like') void loadTargets();
    cleanup(() => {
      requestVersion++;
    });
  },
  { immediate: true }
);

async function saveRemote(change: MusicSourceMutation) {
  const api = window.musicApi;
  if (!track || !api || props.source?.id !== track.sourceId || saving.value || loading.value)
    return;
  saving.value = true;
  error.value = '';
  try {
    if (props.source.capabilities.includes('auth')) {
      const current = await api.getSourceAuthState(track.sourceId);
      if (current.status !== 'signed-in' || (current.accountId || 'default') !== accountId) {
        await loadTargets();
        return;
      }
    }
    await api.mutateSourceCollection(track, change);
    emit('source-saved', track, change, accountId || 'default');
    emit('close');
  } catch (cause) {
    if (String(cause).includes('auth-required')) needsAuth.value = true;
    else error.value = musicError(cause);
  } finally {
    saving.value = false;
  }
}

function saveLocalLike() {
  if (!track) return;
  const id = props.collections.favorites.id;
  return commit(
    localLiked.value
      ? { action: 'remove', id, ref: track.ref }
      : { action: 'add', id, items: [track] }
  );
}

async function commit(request: MusicCollectionRequest) {
  if (saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    await props.save(request);
  } catch (cause) {
    error.value = musicError(cause);
  } finally {
    saving.value = false;
  }
}

function submit() {
  if (dialog.mode === 'notes') {
    try {
      localStorage.setItem(notesKey, note.value);
    } catch {
      error.value = '速记保存失败，请检查本地存储空间后重试。';
      return;
    }
    return emit('close');
  }
  if (dialog.mode === 'delete') return commit({ action: 'delete', id: dialog.playlist.id });
  if (dialog.mode !== 'edit' && dialog.mode !== 'create') return emit('close');
  const details = {
    name: name.value.trim(),
    description: description.value.trim(),
    tags: tags.value
      .split(/[,，、]/)
      .map((tag) => tag.trim())
      .filter(Boolean),
  };
  if (!details.name || details.name.length > 80) {
    error.value = '请填写 1 到 80 个字符的歌单名称。';
    return;
  }
  if (details.description.length > 500) {
    error.value = '简介最多 500 个字符。';
    return;
  }
  if (details.tags.length > 12 || details.tags.some((tag) => tag.length > 24)) {
    error.value = '最多添加 12 个标签，每个标签最长 24 个字符。';
    return;
  }
  if (dialog.mode === 'edit') return commit({ action: 'edit', id: dialog.playlist.id, details });
  if (dialog.mode === 'create') return commit({ action: 'create', details, items: dialog.items });
}
</script>

<template>
  <UiDialog
    :model-value="true"
    :width="440"
    :max-width="'calc(100vw - 40px)'"
    :aria-label="title"
    :persistent="saving"
    @close="emit('close')"
  >
    <template #header
      ><div class="dialog-title music-themed-dialog">{{ title }}</div></template
    >
    <div class="form music-themed-dialog">
      <template v-if="dialog.mode === 'edit' || dialog.mode === 'create'">
        <span v-if="dialog.mode === 'create' && dialog.notice">{{ dialog.notice }}</span>
        <label
          >名称<UiInput
            v-model="name"
            placeholder="歌单名称"
            @keydown.enter="!$event.isComposing && submit()"
        /></label>
        <label>简介<UiTextarea v-model="description" placeholder="添加简介" :rows="3" /></label>
        <label>标签<UiInput v-model="tags" placeholder="用逗号分隔" /></label>
      </template>
      <span v-else-if="dialog.mode === 'delete'"
        >确定删除「{{ dialog.playlist.name }}」？音频文件会保留。</span
      >
      <UiTextarea
        v-else-if="dialog.mode === 'notes'"
        v-model="note"
        :rows="8"
        placeholder="记下听歌的想法，点击保存后下次打开仍可查看。"
      />
      <template v-else>
        <strong v-if="track" class="track-title">{{ track.title }}</strong>
        <div v-if="dialog.mode === 'add' && source" class="targets">
          <UiButton
            :disabled="saving"
            :variant="remoteTab ? 'ghost' : 'primary'"
            @click="remoteTab = false"
            >本地歌单</UiButton
          >
          <UiButton
            :disabled="saving"
            :variant="remoteTab ? 'primary' : 'ghost'"
            @click="remoteTab = true"
            >{{ source.displayName }}</UiButton
          >
        </div>
        <UiButton v-if="dialog.mode === 'like'" block :disabled="saving" @click="saveLocalLike">
          本地 · {{ localLiked ? '取消喜欢' : '喜欢' }}
        </UiButton>
        <template v-if="source && (remoteTab || dialog.mode === 'like')">
          <span v-if="loading">正在读取{{ source.displayName }}…</span>
          <UiButton v-else-if="needsAuth" block @click="emit('login', source.id)"
            >登录{{ source.displayName }}</UiButton
          >
          <div v-else-if="remoteError" class="entry">
            <span role="alert">{{ remoteError }}</span>
            <UiButton size="sm" @click="loadTargets">重试</UiButton>
          </div>
          <UiButton
            v-else-if="dialog.mode === 'like'"
            block
            variant="primary"
            :disabled="saving || remoteLiked === undefined"
            @click="saveRemote({ action: 'setFavorite', liked: !remoteLiked })"
          >
            {{ source.displayName }} · {{ remoteLiked ? '取消喜欢' : '喜欢' }}
          </UiButton>
          <UiScrollbar v-else-if="targets.length" class="list" :x="false" :y="true">
            <div v-for="target in targets" :key="target.id" class="entry">
              <UiButton
                variant="ghost"
                block
                :disabled="saving"
                @click="saveRemote({ action: 'addToPlaylist', playlistId: target.id })"
              >
                {{ target.title
                }}{{ target.trackCount === undefined ? '' : ' · ' + target.trackCount + ' 首' }}
              </UiButton>
            </div>
          </UiScrollbar>
          <span v-else>这个账号还没有可添加歌曲的自建歌单。</span>
        </template>
        <UiScrollbar v-else-if="dialog.mode !== 'like'" class="list" :x="false" :y="true">
          <div v-for="(item, index) in sorted" :key="item.id" class="entry">
            <template v-if="dialog.mode === 'move'">
              <span>{{ item.name }}</span>
              <UiIconButton
                :disabled="saving || index === 0"
                title="上移"
                aria-label="上移"
                @click="commit({ action: 'move', id: item.id, direction: -1 })"
                ><MusicIcon name="up"
              /></UiIconButton>
              <UiIconButton
                :disabled="saving || index + 1 === sorted.length"
                title="下移"
                aria-label="下移"
                @click="commit({ action: 'move', id: item.id, direction: 1 })"
                ><MusicIcon name="down"
              /></UiIconButton>
            </template>
            <UiButton
              v-else-if="dialog.mode === 'add'"
              variant="ghost"
              block
              :disabled="saving || item.items.some((entry) => entry.ref === track?.ref)"
              @click="commit({ action: 'add', id: item.id, items: [dialog.song] })"
            >
              {{ item.name }} · {{ item.items.length }} 首
            </UiButton>
          </div>
        </UiScrollbar>
        <UiButton
          v-if="dialog.mode === 'add' && !remoteTab"
          :disabled="saving"
          @click="emit('create')"
          >新建本地歌单并添加</UiButton
        >
      </template>
      <span v-if="error" role="alert">{{ error }}</span>
    </div>
    <template #footer>
      <div class="actions">
        <UiButton size="sm" :disabled="saving" @click="emit('close')">{{
          dialog.mode === 'move' ? '完成' : '取消'
        }}</UiButton>
        <UiButton
          v-if="dialog.mode !== 'move' && !track"
          size="sm"
          :variant="dialog.mode === 'delete' ? 'danger' : 'primary'"
          :disabled="saving"
          @click="submit"
        >
          {{ dialog.mode === 'delete' ? '删除' : dialog.mode === 'create' ? '创建' : '保存' }}
        </UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.dialog-title {
  padding: 14px 20px;
  font-size: var(--ui-font-size-lg);
  font-weight: 650;
  color: var(--music-ink, var(--ui-text-primary));
}
.form,
label {
  display: grid;
  min-width: 0;
  gap: 8px;
  font-size: var(--ui-font-size-sm);
}
.form {
  padding: 18px 20px;
  gap: 14px;
  color: var(--music-ink, var(--ui-text-primary));
}
label {
  color: var(--music-ink-secondary, var(--ui-text-secondary));
}
.track-title {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.targets {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.actions,
.entry {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.actions {
  padding: 12px 20px;
}
.form :deep(gt-button),
.actions :deep(gt-button) {
  backdrop-filter: var(--music-control-acrylic-filter, blur(16px) saturate(1.5));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, blur(16px) saturate(1.5));
}
.form :deep(gt-input::part(base)),
.form :deep(gt-textarea::part(control)) {
  backdrop-filter: var(--music-control-acrylic-filter, blur(16px) saturate(1.5));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, blur(16px) saturate(1.5));
}
.entry > gt-button {
  width: 100%;
  min-width: 0;
}
.entry span {
  margin-right: auto;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.list {
  max-height: min(42vh, 360px);
  min-height: 42px;
}
[role='alert'] {
  color: var(--ui-state-error);
}
</style>
