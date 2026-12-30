export const statusLabels = {
  Waiting: '排队中',
  Connecting: '连接中',
  Downloading: '下载中',
  Verifying: '校验中',
  Retrying: '等待重试',
  Pausing: '正在停止',
  Paused: '已暂停',
  Done: '已完成',
  Failed: '失败',
  Canceled: '已取消',
} as const;

export type Status = keyof typeof statusLabels;

export interface SegmentProgress {
  received: number;
  total: number;
}

export interface TaskProgress {
  id: string;
  status: Status;
  received: number;
  total: number | null;
  segments?: SegmentProgress[];
  speed: number;
  connections: number;
  resumable: boolean;
  attempt: number;
  error: string;
}

export interface Task extends TaskProgress {
  name: string;
  url: string;
  directory: string;
  sha256: string | null;
}

export interface Schedule {
  enabled: boolean;
  start_minute: number;
  end_minute: number;
}

export interface Settings {
  directory: string;
  parallel: number;
  connections: number;
  limit_kib: number;
  retries: number;
  timeout_seconds: number;
  start_on_add: boolean;
  schedule: Schedule;
}

export interface QueueState {
  tasks: Task[];
  settings: Settings;
  held: boolean;
  schedule_open: boolean;
  sequence: number;
}

export type TaskAction = 'start' | 'pause' | 'cancel' | 'prioritize' | 'remove';

export const running = (status: Status) =>
  ['Connecting', 'Downloading', 'Verifying', 'Retrying', 'Pausing'].includes(status);

export function canAct(task: Task, action: TaskAction) {
  switch (action) {
    case 'start':
      return task.status === 'Paused' || task.status === 'Failed' || task.status === 'Canceled';
    case 'pause':
      return task.status === 'Waiting' || (running(task.status) && task.status !== 'Pausing');
    case 'cancel':
      return task.status !== 'Done' && task.status !== 'Canceled' && task.status !== 'Pausing';
    case 'prioritize':
      return task.status === 'Waiting';
    case 'remove':
      return true;
  }
}

const categories = [
  { value: 'video', label: '视频', types: /^(mp4|m4v|mkv|mov|avi|wmv|webm|flv|ts|mpeg)$/i },
  { value: 'audio', label: '音频', types: /^(mp3|wav|flac|m4a|aac|ogg|opus|wma|alac)$/i },
  { value: 'document', label: '文档', types: /^(pdf|txt|docx?|pptx?|xlsx?|epub|csv|md)$/i },
  { value: 'archive', label: '压缩包', types: /^(zip|rar|7z|tar|gz|bz2|xz|zst|tgz)$/i },
  { value: 'program', label: '程序', types: /^(exe|msi|msix|apk|dmg|pkg|deb|rpm|appimage|iso)$/i },
  { value: 'image', label: '图片', types: /^(png|jpe?g|gif|webp|svg|bmp|tiff?|heic|avif)$/i },
];

export const categoryOptions = [
  { value: 'all', label: '全部类型' },
  ...categories.map(({ value, label }) => ({ value, label })),
  { value: 'other', label: '其他' },
];

export function categoryOf(name: string) {
  const extension = name.match(/\.([^.]+)$/)?.[1] ?? '';
  return categories.find(({ types }) => types.test(extension))?.value ?? 'other';
}

export function transferPercent(task: Task) {
  if (task.status === 'Done') return 100;
  return task.total ? Math.min(100, (100 * task.received) / task.total) : 0;
}

const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
export function bytes(value: number) {
  const index =
    value > 0 ? Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1) : 0;
  return (
    (value / 1024 ** index).toFixed(index && value / 1024 ** index < 100 ? 1 : 0) +
    ' ' +
    units[index]
  );
}

export function eta(task: Task) {
  if (!task.speed || !task.total || task.received >= task.total) return '';
  const seconds = Math.ceil((task.total - task.received) / task.speed);
  const hours = Math.floor(seconds / 3600);
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (hours) parts.unshift(hours);
  return parts.map((value) => String(value).padStart(2, '0')).join(':');
}

export function clockTime(minute: number) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return pad(Math.floor(minute / 60)) + ':' + pad(minute % 60);
}

export function clockMinutes(time: string) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export function errorText(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('RESTRICTED_WORKER'))
    return '请在插件管理中以完整模式安装并批准并发下载器的运行权限。';
  if (message.includes('NATIVE_CORE_PERMISSION_DENIED'))
    return '请在插件管理中批准「运行原生核心」权限。';
  if (message.includes('NATIVE_CORE_ARTIFACT_UNAVAILABLE'))
    return '当前系统没有可用的下载核心制品。';
  if (message.includes('NATIVE_CORE_HASH_MISMATCH'))
    return '下载核心制品校验失败，请重新安装插件。';
  if (message.includes('PLUGIN_FILE_GRANT')) return '目录授权已失效，请重新选择保存目录。';
  return message;
}

export type ValueEvent<T = string> = CustomEvent<{ value: T }>;
export type CheckedEvent = CustomEvent<{ checked: boolean }>;
