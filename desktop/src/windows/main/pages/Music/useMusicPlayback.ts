import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  type ComputedRef,
  type InjectionKey,
} from 'vue';
import type { MusicAudioQuality, MusicQueueRequest, MusicQueueSnapshot } from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';

export interface MusicPlaybackContext {
  position: ComputedRef<number>;
  duration: ComputedRef<number>;
  status: ComputedRef<PlaybackState['status'] | undefined>;
  seekable: ComputedRef<boolean>;
  toggle: () => void;
  seek: (seconds: number) => void;
}

export const MUSIC_PLAYBACK_KEY: InjectionKey<MusicPlaybackContext> = Symbol('music-playback');

const messages: Record<string, string> = {
  MUSIC_LIBRARY_SAVE_FAILED: '本地音乐库保存失败，请检查磁盘空间和目录写入权限。',
  MUSIC_PLAYLIST_TOO_LARGE: '每张歌单最多可添加 5000 首歌曲。',
  MUSIC_PLAYLIST_NOT_FOUND: '这张歌单已删除，请重新打开音乐库。',
  MUSIC_PLAYLIST_DETAILS_INVALID: '请检查歌单名称、简介和标签。',
  MUSIC_API_PRIVATE_DENIED: '请在设置的插件网络 IP 白名单中允许本机 API 地址。',
  NETWORK_PRIVATE_DENIED: '本机 API 被网络策略拦截，请允许音源插件访问 127.0.0.1。',
  PLUGIN_SERVICE_UNAVAILABLE: '音源本机 API 服务不可用，请重新启用音源插件。',
  PLUGIN_SERVICE_HEALTH_FAILED: '音源本机 API 健康检查失败，请重新启用音源插件。',
  PLUGIN_SERVICE_TIMEOUT: '音源本机 API 启动超时，请重新启用音源插件。',
  PLUGIN_SERVICE_INTEGRITY_FAILED: '音源本机 API 文件校验失败，请重新安装音源插件。',
  NETEASE_API_BASE_INVALID: '请检查音源插件中的 API 地址和本机访问开关。',
  MUSIC_SOURCE_NOT_FOUND: '音源已停用，请在插件管理中重新启用。',
  MUSIC_SOURCE_TIMEOUT: '音源响应超时，请稍后重试。',
  MUSIC_HEART_EMPTY: '平台暂时没有可续播的歌曲，请稍后重试。',
  MUSIC_SOURCE_HISTORY_UNSUPPORTED: '当前音源不支持查看此类记录，请更新插件。',
  MUSIC_HEART_NO_FAVORITES: '请先在当前平台喜欢几首可播放的歌曲，再开启心动模式。',
  MUSIC_SOURCE_COLLECTIONS_UNSUPPORTED: '当前音源未提供此栏目，请检查插件版本。',
  MUSIC_SOURCE_COLLECTION_DETAIL_UNSUPPORTED: '当前音源未提供此列表，请检查插件版本。',
  MUSIC_SOURCE_COMMENTS_UNSUPPORTED: '当前音源不支持此评论操作。',
  MUSIC_COMMENT_QUERY_INVALID: '评论分页参数无效，请刷新重试。',
  MUSIC_COMMENT_MUTATION_INVALID: '请检查评论内容，最多可输入 500 个字符。',
  MUSIC_SOURCE_MUTATIONS_UNSUPPORTED: '当前音源版本不支持修改歌单，请更新音源插件。',
  MUSIC_SOURCE_WRITE_FAILED: '音源未确认保存，请刷新平台歌单后再试。',
  MUSIC_SOURCE_RUNTIME_CLOSED: '音源已关闭，请重新启用插件。',
  MUSIC_AUDIO_UNAVAILABLE: '音源没有返回可用的播放地址。请稍后重试或检查歌曲权限。',
  PLAYBACK_SOURCE_DENIED: '无法读取音频。请检查文件、媒体库授权和音频格式。',
  MEDIA_SOURCE_EXPIRED: '播放授权已过期，请重新播放。',
  'invalid-response': '音源返回的数据格式异常，请检查服务地址。',
  'auth-required': '音源需要登录或重新授权。',
  'preview-only': '当前歌曲只能试听。',
  'subscription-required': '当前歌曲需要会员或购买授权。',
  'region-restricted': '当前歌曲受地区限制。',
  unavailable: '当前歌曲暂不可播放。',
  'not-playable': '当前音源无法播放这首歌。',
  'rate-limited': '请求过于频繁，请稍后重试。',
  MUSIC_SOURCE_QUERY_TOO_LONG: '搜索词过长，请缩短后重试。',
  network: '无法连接音源，请检查 API 服务和网络设置。',
};

export function musicError(cause: unknown) {
  const message = cause instanceof Error ? cause.message : String(cause);
  return (
    Object.entries(messages).find(([key]) => message.includes(key))?.[1] ?? '操作失败，请重试。'
  );
}

export function formatTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds || 0));
  return (
    String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0')
  );
}

export function playbackTime(state: PlaybackState | null, now = Date.now()) {
  if (!state) return 0;
  const elapsed =
    state.status === 'playing' ? (Math.max(0, now - state.sampledAt) / 1000) * state.rate : 0;
  return Math.min(state.position + elapsed, state.duration ?? Infinity);
}

export function useMusicPlayback() {
  const api = window.musicApi;
  const state = shallowRef<PlaybackState | null>(null);
  const queue = shallowRef<MusicQueueSnapshot>({
    items: [],
    version: 0,
    currentIndex: -1,
    loopMode: 'off',
  });
  const preview = ref(false);
  const preferredQuality = ref<MusicAudioQuality>('standard');
  const actualQuality = ref<MusicAudioQuality | undefined>(undefined);
  const qualitySwitching = ref(false);
  const error = ref('');
  const clockNow = ref(Date.now());
  const song = computed(() => queue.value.items[queue.value.currentIndex] ?? null);
  const duration = computed(() => state.value?.duration || (song.value?.durationMs ?? 0) / 1000);
  const position = computed(() => playbackTime(state.value, clockNow.value));
  let removeState: (() => void) | undefined;
  let removeQueue: (() => void) | undefined;
  let removeError: (() => void) | undefined;
  let seekTimer: ReturnType<typeof setTimeout> | undefined;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let generation = 0;
  let version = 0;

  function syncClockTimer() {
    const playing = state.value?.status === 'playing';
    if (playing && !tickTimer) {
      clockNow.value = Date.now();
      tickTimer = setInterval(() => {
        clockNow.value = Date.now();
      }, 250);
    } else if (!playing && tickTimer) {
      clearInterval(tickTimer);
      tickTimer = undefined;
      clockNow.value = Date.now();
    }
  }

  function acceptQueue(value: MusicQueueSnapshot) {
    if (value.version < queue.value.version) return;
    if (value.items[value.currentIndex]?.ref !== song.value?.ref) {
      clearTimeout(seekTimer);
      preview.value = false;
      actualQuality.value = undefined;
      state.value = null;
      syncClockTimer();
    }
    queue.value = value;
  }

  async function hydrate() {
    const ticket = ++generation;
    const snapshot = await api?.getPlaybackState();
    if (!snapshot || ticket !== generation) return;
    acceptQueue(snapshot.queue);
    preview.value = snapshot.preview;
    preferredQuality.value = snapshot.preferredQuality ?? 'standard';
    actualQuality.value = snapshot.actualQuality;
    const latest = state.value;
    if (
      !latest ||
      latest.playerId !== snapshot.state?.playerId ||
      latest.sequence <= snapshot.state.sequence
    ) {
      state.value = snapshot.state;
      syncClockTimer();
    }
  }

  function activate() {
    if (!api || removeState) return;
    removeError = api.onPlaybackError((code) => {
      error.value = musicError(code);
    });
    removeQueue = api.onQueueChange((value) => {
      generation++;
      acceptQueue(value);
    });
    removeState = api.onPlaybackState((value) => {
      const previous = state.value;
      if (previous?.playerId === value.playerId && previous.sequence >= value.sequence) return;
      state.value = value.status === 'disposed' ? null : value;
      syncClockTimer();
      if (value.error) error.value = musicError(value.error.code);
      if (
        value.status === 'ready' ||
        (value.status === 'playing' && previous?.status !== 'playing')
      )
        void hydrate().catch(() => {
          error.value = '无法同步播放状态。';
        });
    });
    void hydrate().catch((cause) => {
      error.value = musicError(cause);
    });
  }

  function deactivate() {
    generation++;
    clearTimeout(seekTimer);
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = undefined;
    }
    removeState?.();
    removeQueue?.();
    removeError?.();
    removeState = removeQueue = undefined;
  }

  async function operate(action: () => Promise<unknown> | undefined) {
    const ticket = ++version;
    error.value = '';
    try {
      await action();
    } catch (cause) {
      if (ticket === version) error.value = musicError(cause);
    }
  }

  const changeQueue = (request: MusicQueueRequest) => operate(() => api?.queue(request));
  function toggle() {
    if (!song.value) return;
    if (!state.value || state.value.status === 'error' || state.value.status === 'stopped')
      return changeQueue({ action: 'play', index: queue.value.currentIndex });
    return operate(() => api?.command(state.value?.status === 'playing' ? 'pause' : 'play'));
  }

  function seek(seconds: number) {
    if (!state.value?.seekable) return;
    const target = Math.max(0, Math.min(duration.value, seconds));
    clearTimeout(seekTimer);
    seekTimer = setTimeout(() => void operate(() => api?.seek(target)), 45);
  }

  async function setQuality(quality: MusicAudioQuality) {
    if (!api?.setQuality || qualitySwitching.value) return;
    const ticket = ++version;
    error.value = '';
    qualitySwitching.value = true;
    try {
      const snapshot = await api.setQuality(quality);
      if (ticket !== version) return;
      preferredQuality.value = snapshot.preferredQuality ?? quality;
      actualQuality.value = snapshot.actualQuality;
      preview.value = snapshot.preview;
      if (snapshot.state) {
        state.value = snapshot.state;
        syncClockTimer();
      }
    } catch (cause) {
      if (ticket === version) error.value = musicError(cause);
    } finally {
      qualitySwitching.value = false;
    }
  }

  onMounted(activate);
  onActivated(activate);
  onBeforeUnmount(deactivate);
  onDeactivated(deactivate);
  return {
    state,
    queue,
    error,
    song,
    preview,
    preferredQuality,
    actualQuality,
    qualitySwitching,
    duration,
    position,
    toggle,
    seek,
    setQuality,
    changeQueue,
    operate,
  };
}
