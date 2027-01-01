<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type {
  MusicComment,
  MusicCommentMutation,
  MusicCommentPage,
  MusicCommentQuery,
  MusicSong,
  MusicSourceInfo,
} from '@/contracts/music';
import UiButton from '../../components/ui/UiButton.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
import MusicArtwork from './MusicArtwork.vue';
import MusicIcon from './MusicIcon.vue';
import { musicError } from './useMusicPlayback';

const props = defineProps<{ song: MusicSong; source: MusicSourceInfo; suspended: boolean }>();
const emit = defineEmits<{ close: []; login: [sourceId: string] }>();
const api = window.musicApi;
const tabs = [
  { id: 'hot', name: '热门' },
  { id: 'latest', name: '最新' },
] as const;
const sort = ref<MusicCommentQuery['sort']>('hot');
const page = shallowRef<MusicCommentPage>();
const thread = shallowRef<MusicComment>();
const reply = shallowRef<{ id: string; author: string; parent: MusicComment }>();
const draft = ref('');
const loading = ref(false);
const writing = ref(false);
const error = ref('');
const message = ref('');
const authState = ref<'checking' | 'required' | 'ready'>('ready');
const account = ref('');
const scroll = ref<InstanceType<typeof UiScrollbar>>();
const input = ref<InstanceType<typeof UiTextarea>>();
const writable = computed(() => props.source.capabilities.includes('comments.write'));
const rateable = computed(() => props.source.capabilities.includes('comments.like'));
const threads = computed(() => props.source.capabilities.includes('comments.replies'));
const sourceName = computed(() => props.source.shortName || props.source.displayName);
const artist = computed(() => props.song.artists.map(({ name }) => name).join('、'));
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
let readVersion = 0;
let lifetime = 0;
let retryMore = false;

function showError(cause: unknown) {
  if (String(cause).includes('auth-required')) authState.value = 'required';
  error.value = String(cause).includes('MUSIC_SOURCE_WRITE_FAILED')
    ? '平台未确认本次操作，请刷新评论后再试。'
    : musicError(cause);
}

async function load(more = false) {
  const ticket = ++readVersion;
  const previous = more ? page.value : undefined;
  if (!previous) {
    page.value = undefined;
    void scroll.value?.scrollTo({ top: 0 });
  }
  loading.value = true;
  error.value = '';
  try {
    const result = await api.listComments(props.song, {
      sort: thread.value ? 'latest' : sort.value,
      limit: 20,
      offset: previous?.nextOffset ?? 0,
      ...(previous?.nextCursor && { cursor: previous.nextCursor }),
      ...(thread.value && { parentId: thread.value.id }),
    });
    if (ticket !== readVersion) return;
    const records = new Map(previous?.items.map((item) => [item.id, item]));
    const before = records.size;
    for (const item of result.items) records.set(item.id, item);
    page.value = {
      ...result,
      items: [...records.values()],
      hasMore: result.hasMore && records.size > before,
    };
  } catch (cause) {
    if (ticket === readVersion) {
      retryMore = more;
      showError(cause);
    }
  } finally {
    if (ticket === readVersion) loading.value = false;
  }
}

function browse(order: MusicCommentQuery['sort'], parent?: MusicComment) {
  if (writing.value) return;
  sort.value = order;
  thread.value = parent;
  message.value = '';
  void load();
}

function beginReply(item: MusicComment) {
  reply.value = { id: item.id, author: item.author, parent: thread.value ?? item };
  input.value?.focus();
}

async function write(change: MusicCommentMutation) {
  if (writing.value || loading.value || props.suspended || authState.value !== 'ready') return;
  const ticket = lifetime;
  writing.value = true;
  retryMore = false;
  error.value = message.value = '';
  try {
    await api.mutateComment(props.song, change);
    if (ticket !== lifetime) return;
    if (change.action === 'setLike' && page.value) {
      page.value = {
        ...page.value,
        items: page.value.items.map((item) =>
          item.id !== change.commentId
            ? item
            : {
                ...item,
                liked: change.liked,
                likeCount: Math.max(0, (item.likeCount ?? 0) + (change.liked ? 1 : -1)),
              }
        ),
      };
    } else if (change.action === 'publish') {
      draft.value = '';
      const target = reply.value;
      reply.value = undefined;
      if (!target) {
        sort.value = 'latest';
        thread.value = undefined;
      } else if (threads.value) {
        thread.value = target.parent;
      }
      message.value = target ? '回复已发送' : '评论已发送';
      await load();
    }
  } catch (cause) {
    if (ticket === lifetime) showError(cause);
  } finally {
    if (ticket === lifetime) writing.value = false;
  }
}

function publish() {
  if (!draft.value.trim() || draft.value.length > 500) return;
  void write({
    action: 'publish',
    content: draft.value.trim(),
    ...(reply.value && { replyToId: reply.value.id }),
  });
}

function invalidate() {
  readVersion++;
  lifetime++;
}

watch(
  () => props.suspended,
  async (suspended) => {
    invalidate();
    if (suspended) return;
    const ticket = lifetime;
    authState.value = 'ready';
    retryMore = false;
    message.value = '';
    void load();
    if ((writable.value || rateable.value) && props.source.capabilities.includes('auth')) {
      authState.value = 'checking';
      try {
        const auth = await api.getSourceAuthState(props.source.id);
        if (ticket !== lifetime || authState.value !== 'checking') return;
        authState.value = auth.status === 'signed-in' ? 'ready' : 'required';
        account.value = auth.nickname || '';
      } catch (cause) {
        if (ticket !== lifetime) return;
        authState.value = 'required';
        showError(cause);
      }
    }
  },
  { immediate: true }
);
onBeforeUnmount(invalidate);
</script>

<template>
  <UiDialog
    v-if="!suspended"
    :model-value="true"
    :width="568"
    max-width="calc(100vw - 32px)"
    :persistent="writing"
    aria-label="歌曲评论"
    @close="emit('close')"
  >
    <template #header>
      <div class="comments-heading music-themed-dialog">
        <MusicArtwork
          class="cover"
          :seed="song.ref"
          :url="song.coverUrl || song.album?.coverUrl"
          :size="100"
          eager
        />
        <div class="identity">
          <strong :title="song.title">{{ song.title }}</strong>
          <span
            >{{ sourceName }}评论<template v-if="artist"> · {{ artist }}</template></span
          >
        </div>
        <UiIconButton
          size="sm"
          aria-label="关闭评论"
          title="关闭评论"
          :disabled="writing"
          @click="emit('close')"
        >
          <MusicIcon name="close" />
        </UiIconButton>
      </div>
    </template>
    <section class="comments music-themed-dialog" data-no-drag>
      <nav class="filters" aria-label="评论排序">
        <button v-if="thread" type="button" :disabled="writing" @click="browse(sort)">
          <MusicIcon name="back" />全部评论
        </button>
        <template v-else>
          <button
            v-for="tab in tabs"
            :key="tab.id"
            type="button"
            :aria-pressed="sort === tab.id"
            :disabled="writing"
            @click="sort !== tab.id && browse(tab.id)"
          >
            {{ tab.name }}
          </button>
        </template>
        <span v-if="page?.total !== undefined" class="count"
          >{{ page.total.toLocaleString() }} 条{{ thread ? '回复' : '评论' }}</span
        >
        <UiIconButton
          size="sm"
          title="刷新评论"
          aria-label="刷新评论"
          :disabled="writing || loading"
          @click="browse(sort, thread)"
        >
          <MusicIcon name="refresh" />
        </UiIconButton>
      </nav>
      <UiScrollbar ref="scroll" class="discussion" :x="false">
        <div class="feed" :aria-busy="loading">
          <div v-if="thread" class="parent">
            <strong>{{ thread.author }}</strong>
            <p>{{ thread.content }}</p>
            <button
              v-if="writable && authState === 'ready'"
              type="button"
              :disabled="writing"
              @click="beginReply(thread)"
            >
              回复
            </button>
          </div>
          <article v-for="item in page?.items" :key="item.id" class="comment">
            <div class="avatar" aria-hidden="true">
              {{ Array.from(item.author)[0] }}
              <img
                v-if="item.avatarUrl"
                :src="item.avatarUrl"
                alt=""
                loading="lazy"
                referrerpolicy="no-referrer"
                @error="($event.currentTarget as HTMLImageElement).hidden = true"
              />
            </div>
            <div class="body">
              <div class="byline">
                <strong>{{ item.author }}</strong>
                <time v-if="item.createdAt">{{ timeFormat.format(item.createdAt) }}</time>
              </div>
              <p>{{ item.content }}</p>
              <blockquote v-if="item.replyTo">
                {{ item.replyTo.author }}：{{ item.replyTo.content }}
              </blockquote>
              <div class="actions">
                <button
                  v-if="threads && !thread && item.replyCount"
                  type="button"
                  class="thread"
                  :disabled="writing"
                  @click="browse(sort, item)"
                >
                  查看 {{ item.replyCount }} 条回复 <MusicIcon name="arrowRight" />
                </button>
                <span v-else-if="item.replyCount">{{ item.replyCount }} 条回复</span>
                <button
                  v-if="writable && authState === 'ready'"
                  type="button"
                  :disabled="writing"
                  @click="beginReply(item)"
                >
                  回复
                </button>
                <button
                  v-if="rateable && authState === 'ready'"
                  type="button"
                  class="praise"
                  :aria-pressed="item.liked"
                  :aria-label="item.liked ? '取消点赞' : '点赞'"
                  :disabled="writing || loading"
                  @click="write({ action: 'setLike', commentId: item.id, liked: !item.liked })"
                >
                  <MusicIcon name="praise" />{{ item.likeCount || '赞' }}
                </button>
                <span v-else-if="item.likeCount !== undefined" class="praise"
                  ><MusicIcon name="praise" />{{ item.likeCount }}</span
                >
              </div>
            </div>
          </article>
          <div v-if="loading" class="empty" role="status">正在加载评论…</div>
          <div v-else-if="!page?.items.length && !error" class="empty">
            <MusicIcon name="comment" />
            {{ thread ? '暂无回复' : sort === 'hot' ? '暂无热门评论' : '暂无评论' }}
          </div>
          <button
            v-if="!loading && page?.hasMore && !error"
            class="more"
            type="button"
            :disabled="writing"
            @click="load(true)"
          >
            加载更多
          </button>
        </div>
      </UiScrollbar>
    </section>
    <template #footer>
      <div class="compose music-themed-dialog">
        <div v-if="error" class="feedback" role="alert">
          <span>{{ error }}</span>
          <UiButton
            v-if="authState !== 'required'"
            size="sm"
            variant="ghost"
            @click="load(retryMore)"
            >重新加载</UiButton
          >
        </div>
        <span v-if="message" class="feedback" role="status">{{ message }}</span>
        <span v-if="authState === 'checking'" class="readonly" role="status"
          >正在检查登录状态…</span
        >
        <div v-else-if="authState === 'required'" class="login">
          <span>登录{{ sourceName }}后参与讨论</span>
          <UiButton size="sm" variant="primary" @click="emit('login', source.id)">登录</UiButton>
        </div>
        <template v-else-if="writable">
          <div v-if="reply" class="reply-target">
            <span>回复 {{ reply.author }}</span>
            <UiIconButton
              size="sm"
              aria-label="取消回复"
              :disabled="writing"
              @click="reply = undefined"
              ><MusicIcon name="close"
            /></UiIconButton>
          </div>
          <UiTextarea
            ref="input"
            v-model="draft"
            resize="none"
            :rows="2"
            :disabled="writing"
            :placeholder="reply ? '写下回复…' : '分享你的听歌感受…'"
          />
          <div class="send">
            <span>{{ account || sourceName }}</span>
            <span>{{ draft.length }} / 500</span>
            <UiButton
              size="sm"
              variant="primary"
              :disabled="writing || loading || !draft.trim() || draft.length > 500"
              @click="publish"
            >
              {{ writing ? '提交中…' : reply ? '发布回复' : '发布评论' }}
            </UiButton>
          </div>
        </template>
        <span v-else-if="!rateable && !error" class="readonly"
          >{{ sourceName }}当前仅支持查看评论</span
        >
      </div>
    </template>
  </UiDialog>
</template>

<style lang="scss" scoped>
.comments-heading,
.filters,
.actions,
.byline,
.send,
.login,
.reply-target,
.feedback {
  display: flex;
  align-items: center;
  gap: 12px;
}
.comments-heading,
.comments,
.compose {
  color: var(--music-ink, var(--ui-text-primary));
  font-size: var(--ui-font-size-sm);
  min-width: 0;
}
.comments-heading {
  padding: 17px 20px;
}
.cover {
  width: 46px;
  height: 46px;
  flex: none;
  border-radius: var(--ui-radius-sm);
}
.identity,
.body {
  flex: 1;
  min-width: 0;
}
.identity > *,
.byline strong,
.reply-target span,
.send span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.identity strong,
.identity span {
  display: block;
}
.identity strong {
  font-size: 16px;
  line-height: 1.5;
}
.identity span {
  margin-top: 2px;
  color: var(--ui-text-secondary);
}
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  background: none;
  color: inherit;
  border: 0;
  font: inherit;
  padding: 4px 0;
  cursor: pointer;
}
button:hover,
button[aria-pressed='true'],
.thread,
.more,
.reply-target {
  color: var(--music-accent-ink, var(--primary-color));
}
button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
button:disabled {
  cursor: default;
  opacity: 0.55;
}
/* The footer grows when a reply target or an error is shown. */
:global([data-gt-overlay='dialog'] [part='body']:has(> .comments.music-themed-dialog)) {
  display: flex;
  flex-direction: column;
}
.comments {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.filters {
  flex: none;
  margin: 0 20px;
  gap: 20px;
  min-height: 43px;
  color: var(--ui-text-secondary);
  border-bottom: 1px solid var(--music-border, var(--ui-border-color));
}
.filters > button {
  height: 43px;
  font-weight: 600;
  border-bottom: 2px solid transparent;
}
.filters > button[aria-pressed='true'] {
  border-bottom-color: currentColor;
}
.count,
.send,
.readonly,
.byline time,
.actions,
.login {
  color: var(--ui-text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.filters > :last-child,
.praise {
  margin-left: auto;
}
.discussion {
  display: block;
  min-height: 0;
  height: clamp(108px, 48vh, 434px);
}
.feed {
  padding: 0 21px 12px;
}
.comment {
  display: flex;
  gap: 12px;
  padding: 16px 0 10px;
}
.comment + .comment {
  border-top: 1px solid var(--music-border, var(--ui-border-color));
}
.avatar {
  display: grid;
  place-items: center;
  position: relative;
  flex: 0 0 34px;
  height: 34px;
  background: var(--music-active-bg, var(--ui-surface-muted));
  font-weight: 600;
  color: var(--music-accent-ink, var(--primary-color));
  border-radius: 50%;
}
.avatar img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: inherit;
}
.byline {
  justify-content: space-between;
}
.byline time {
  flex: none;
}
.body p,
.parent p,
blockquote {
  margin: 5px 0 7px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.65;
}
.body p {
  font-size: 14px;
}
blockquote,
.parent {
  color: var(--ui-text-secondary);
  padding: 6px 12px;
  border-left: 2px solid var(--music-border-accent-soft, var(--ui-border-color));
  background: var(--music-hover-bg);
}
.parent {
  margin-top: 14px;
  overflow-wrap: anywhere;
}
.actions {
  min-height: 24px;
  gap: 15px;
}
.actions svg {
  width: 15px;
  height: 15px;
}
.praise {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.more {
  width: 100%;
  padding: 12px 0;
}
.empty {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 46px 0;
  color: var(--ui-text-muted);
}
.empty svg {
  width: 30px;
  height: 30px;
}
.compose {
  padding: 12px 20px;
  display: grid;
  gap: 8px;
}
.send span:first-child,
.login span,
.reply-target span,
.feedback span {
  flex: 1;
  min-width: 0;
}
.feedback {
  overflow-wrap: anywhere;
}
</style>
