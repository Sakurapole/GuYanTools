import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useWidget } from '@guyantools/plugin-sdk/vue';
import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';

export type ValueEvent = CustomEvent<{ value: string }>;
export type ChoiceEvent = CustomEvent<{ value: string | number }>;
export type View = 'results' | 'tasks';
export type Target =
  | 'main'
  | 'tasks'
  | 'history'
  | 'favorites'
  | 'settings'
  | 'accounts'
  | 'torrent'
  | 'qr'
  | 'text'
  | 'telegram'
  | 'sniff'
  | 'quality'
  | 'folder';
export interface Item {
  id: string;
  title: string;
  source: string;
  kind: 'media' | 'pan' | 'tg' | 'sniff';
  state: string;
  live?: boolean;
  options?: { index: number; title: string }[];
  selected?: number;
  progress?: number;
  speed?: number;
  done?: number;
  total?: number;
}
interface Active {
  running: true;
  version: string;
  pan: 'ready' | 'starting' | 'failed';
  ffmpeg: boolean;
  directory: string;
  visible: boolean;
  results: number;
  tasks: number;
  pending: boolean;
  held: boolean;
  items: Item[];
}
type State = Active | { running: false };
const labels: Record<string, string> = {
  parsing: '正在解析',
  paused: '已暂停',
  ok: '可下载',
  list: '待选择',
  error: '解析失败',
  password: '需要提取码',
  login: '请先登录',
  opening: '正在读取',
  starting: '正在读取',
  queued: '排队中',
  running: '下载中',
  merging: '处理中',
  failed: '失败',
  done: '已完成',
  exists: '已存在',
  canceled: '已取消',
  stopped: '已停止',
};
export function status(item: Item) {
  if (item.kind === 'sniff') return item.state === 'failed' ? '查找失败' : '在完整窗口选择资源';
  if (item.live && item.state === 'running') return '录制中';
  return labels[item.state] ?? '查看详情';
}
export function size(bytes?: number) {
  if (!bytes || bytes < 0) return '0 B';
  const unit = Math.min(4, Math.floor(Math.log2(Math.max(bytes, 1)) / 10));
  return (bytes / 1024 ** unit).toFixed(unit ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit];
}
export function percent(item: Item) {
  if (['done', 'exists'].includes(item.state)) return 100;
  return Math.min(100, Math.max(0, Math.floor(100 * (item.progress ?? 0))));
}
function reason(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/PERMISSION|NETWORK_REQUIRED|权限|受限模式/.test(message))
    return '请在插件管理中选择完整运行，并批准原生执行、写入文件和允许所有网络连接。';
  if (/ENGINE_INVALID|HASH_MISMATCH|校验失败/.test(message))
    return '下载引擎校验失败，请重新安装完整插件。';
  // Do not reflect arbitrary IPC errors, raw links or file paths in the page.
  for (const hint of [
    '未识别到可用链接，请检查分享文本或在完整窗口查看提示',
    '请先处理完整窗口中的对话框',
    '所选目录不可写，请重新选择',
    '此格式已加入、已下载或需要进一步选择，请查看完整窗口',
    '可用格式已变化，请重新选择',
    '项目已变化，请刷新后重试',
    '网盘引擎未就绪，请打开完整窗口检查后重试',
    '下载引擎已关闭或没有响应，请重新打开',
    '任务状态已变化，请刷新后重试',
  ]) {
    if (message.includes(hint.split('，')[0])) return hint;
  }
  return '操作未完成，请刷新或打开完整窗口查看详情。';
}

export function useDownloads(api: PluginRuntimeApi, allowed: boolean) {
  const context = useWidget();
  const state = shallowRef<Active>();
  const view = ref<View>('results');
  const offset = ref(0);
  const text = ref('');
  const busy = ref(false);
  const notice = ref('');
  const failure = ref(false);
  const count = computed(() => state.value?.[view.value] ?? 0);
  const pages = computed(() => Math.max(1, Math.ceil(count.value / 8)));
  const tabs = computed(() => [
    { value: 'results', label: '解析结果 ' + (state.value?.results ?? 0) },
    { value: 'tasks', label: '下载任务 ' + (state.value?.tasks ?? 0) },
  ]);
  let off: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let closed = false;

  function report(message = '', failed = false) {
    notice.value = message;
    failure.value = failed;
  }

  function pause() {
    clearTimeout(timer);
    revision++;
  }

  async function refresh() {
    if (closed || !allowed || !context.visible || busy.value) return;
    pause();
    const issued = revision;
    try {
      const result = await api.nativeCore.invoke<State>('link.state', {
        view: view.value,
        offset: offset.value,
      });
      if (closed || issued !== revision) return;
      state.value = result.running ? result : undefined;
      if (!result.running) return;
      if (offset.value && offset.value >= count.value) {
        offset.value = (pages.value - 1) * 8;
        return void refresh();
      }
      timer = setTimeout(refresh, 1500);
    } catch (error) {
      if (!closed && issued === revision) report(reason(error), true);
    }
  }

  function navigate(next: View, start = 0) {
    if (busy.value) return;
    view.value = next;
    offset.value = Math.max(0, start);
    if (state.value) state.value = { ...state.value, items: [] };
    void refresh();
  }

  async function act(callback: () => Promise<unknown>, next?: View) {
    if (closed || !allowed || busy.value) return;
    busy.value = true;
    pause();
    report();
    try {
      await callback();
      if (next) {
        offset.value = 0;
        view.value = next;
      }
    } catch (error) {
      report(reason(error), true);
    } finally {
      busy.value = false;
      void refresh();
    }
  }

  function submit() {
    const input = text.value.trim();
    if (!input || text.value.length > 4000) return;
    return act(async () => {
      const result = await api.nativeCore.invoke<{ added: number; total: number }>('link.submit', {
        text: input,
      });
      if (text.value.trim() === input) text.value = '';
      report(result.added ? '已添加 ' + result.added + ' 项' : '链接已在解析列表中');
    }, 'results');
  }

  const open = (target: Target) => act(() => api.nativeCore.invoke('link.open', { target }));
  const restore = () => act(() => api.nativeCore.invoke('link.state', { start: true }), 'tasks');
  function directory() {
    return act(async () => {
      const grant = await api.files.pickDirectoryGrant('write');
      if (closed || !grant) return;
      await api.nativeCore.invoke('link.directory', { directoryGrantId: grant.id });
      report('已更改新任务的保存位置');
    });
  }

  function result(action: string, item?: Item, index?: number) {
    const choice = item?.options?.find((option) => option.index === (index ?? item?.selected));
    const request = { action, ...(item && { id: item.id }), ...choice };
    const download = action === 'download' || action === 'all';
    return act(() => api.nativeCore.invoke('link.result', request), download ? 'tasks' : undefined);
  }

  const task = (action: string, item?: Item) =>
    act(() => api.nativeCore.invoke('link.task', { action, ...(item && { id: item.id }) }));

  onMounted(() => {
    if (!allowed) return;
    off = api.nativeCore.onEvent(({ channel }) => {
      if (channel === 'link.changed' || channel === 'download.core.failed') void refresh();
    });
    void refresh();
  });
  watch(
    () => context.visible,
    (visible) => (visible ? void refresh() : pause())
  );
  onUnmounted(() => {
    closed = true;
    pause();
    off?.();
  });
  return {
    state,
    view,
    offset,
    text,
    busy,
    notice,
    failure,
    pages,
    tabs,
    navigate,
    report,
    refresh,
    submit,
    open,
    restore,
    directory,
    result,
    task,
  };
}
