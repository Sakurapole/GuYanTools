import { encodeSvgIcon } from '../../composables/iconUtils';
import type {
  DateWidgetConfig,
  FtpProfileGroupWidgetConfig,
  FtpProfileWidgetConfig,
  HomeWidgetSourceType,
  HomeWidgetType,
  PomodoroWidgetConfig,
  ConnectionLayoutWidgetConfig,
  TerminalProfileGroupWidgetConfig,
  TerminalProfileWidgetConfig,
  TodoWidgetConfig,
  WeatherWidgetConfig,
  WidgetConfig,
  WidgetSpan,
  WidgetSizePreset,
} from '../../types/grid';

export type WidgetSizeDefinition = {
  preset: WidgetSizePreset;
  label: string;
  description: string;
  colSpan: number;
  rowSpan: number;
};

export type HomeWidgetDefinition = {
  sourceType: HomeWidgetSourceType;
  widgetType: HomeWidgetType;
  title: string;
  description: string;
  defaultLabel: string;
  defaultIcon?: string;
  defaultColor: string;
  allowAction: boolean;
  allowCustomIcon: boolean;
  supportedSizes: WidgetSizeDefinition[];
  presetOnly?: boolean;
  /** Temporary content size on selection. Omit for renderers that cannot reflow. */
  focusSize?: WidgetSpan;
  focusButton?: boolean;
  createDefaultConfig: () => WidgetConfig | undefined;
};

const builtinSizes: WidgetSizeDefinition[] = [
  { preset: '2x2', label: '2 × 2', description: '紧凑卡片', colSpan: 2, rowSpan: 2 },
  { preset: '4x2', label: '4 × 2', description: '标准卡片', colSpan: 4, rowSpan: 2 },
  { preset: '4x3', label: '4 × 3', description: '信息完整卡片', colSpan: 4, rowSpan: 3 },
];

export const HOME_WIDGET_DEFINITIONS: HomeWidgetDefinition[] = [
  {
    sourceType: 'plugin',
    widgetType: 'plugin',
    title: '插件卡片',
    description: '从已启用的插件中选择首页卡片。',
    defaultLabel: '插件卡片',
    defaultColor: 'linear-gradient(135deg, #155e75, #0f766e)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: [],
    createDefaultConfig: () => undefined,
  },
  {
    sourceType: 'builtin',
    widgetType: 'music',
    focusButton: true,
    focusSize: { colSpan: 6, rowSpan: 4 },
    title: '音乐',
    description: '控制当前播放，跟随歌曲查看同步歌词。点击封面打开音乐库。',
    defaultLabel: '音乐',
    defaultIcon: 'mdi:music-note',
    defaultColor: 'linear-gradient(135deg, #0f766e 0%, #7c3aed 100%)',
    allowAction: false,
    allowCustomIcon: false,
    presetOnly: true,
    supportedSizes: [
      { preset: '2x2', label: '2 × 2', description: '封面与播放控制', colSpan: 2, rowSpan: 2 },
      { preset: '4x2', label: '4 × 2', description: '单行歌词与进度', colSpan: 4, rowSpan: 2 },
      { preset: '4x3', label: '4 × 3', description: '多行歌词，悬停控制', colSpan: 4, rowSpan: 3 },
    ],
    createDefaultConfig: () => undefined,
  },
  {
    sourceType: 'builtin',
    widgetType: 'music_queue',
    focusSize: { colSpan: 5, rowSpan: 5 },
    title: '当前播放列表',
    description: '点击歌曲切换播放，移入卡片可在底部切换播放顺序。',
    defaultLabel: '当前播放列表',
    defaultIcon: 'iconify:mdi:playlist-music',
    defaultColor: 'linear-gradient(140deg, #213d4c, #182934)',
    allowAction: false,
    allowCustomIcon: false,
    presetOnly: true,
    supportedSizes: [
      { preset: '4x3', label: '4 × 3', description: '完整列表', colSpan: 4, rowSpan: 3 },
      { preset: '4x2', label: '4 × 2', description: '紧凑列表', colSpan: 4, rowSpan: 2 },
    ],
    createDefaultConfig: () => undefined,
  },
  {
    sourceType: 'builtin',
    widgetType: 'pomodoro',
    focusSize: { colSpan: 4, rowSpan: 3 },
    title: '番茄钟',
    description: '专注计时、休息轮换和完成统计。',
    defaultLabel: '番茄钟',
    defaultIcon: 'mdi:timer-outline',
    defaultColor: 'linear-gradient(135deg, #f97316 0%, #fb7185 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: builtinSizes,
    createDefaultConfig: (): PomodoroWidgetConfig => ({
      workMinutes: 25,
      shortBreakMinutes: 5,
      longBreakMinutes: 15,
      longBreakInterval: 4,
      autoStartNext: false,
      enableNotification: true,
      enableSound: false,
    }),
  },
  {
    sourceType: 'builtin',
    widgetType: 'date',
    focusSize: { colSpan: 5, rowSpan: 4 },
    title: '日期',
    description: '展示今日信息和月历视图。',
    defaultLabel: '日期',
    defaultIcon: 'mdi:calendar-month-outline',
    defaultColor: 'linear-gradient(135deg, #0f172a 0%, #2563eb 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: builtinSizes,
    createDefaultConfig: (): DateWidgetConfig => ({
      displayMode: 'today',
      weekStartsOn: 'monday',
      showWeekNumber: true,
    }),
  },
  {
    sourceType: 'builtin',
    widgetType: 'weather',
    focusSize: { colSpan: 5, rowSpan: 4 },
    title: '天气',
    description: '展示当前天气、小时趋势和未来预报。',
    defaultLabel: '天气',
    defaultIcon: 'mdi:weather-partly-cloudy',
    defaultColor: 'linear-gradient(135deg, #0891b2 0%, #38bdf8 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: builtinSizes,
    createDefaultConfig: (): WeatherWidgetConfig => ({
      city: '上海',
      unit: 'celsius',
      refreshMinutes: 30,
      showHourly: true,
      showDaily: true,
    }),
  },
  {
    sourceType: 'builtin',
    widgetType: 'todo',
    focusSize: { colSpan: 5, rowSpan: 5 },
    title: '待办清单',
    description: '展示待办任务列表，支持快速新增与完成操作。',
    defaultLabel: '待办清单',
    defaultIcon: 'mdi:check-circle-outline',
    defaultColor: 'linear-gradient(135deg, #1e3a5f 0%, #2d6a4f 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: builtinSizes,
    createDefaultConfig: (): TodoWidgetConfig => ({
      view: 'my-day',
      allowQuickAdd: true,
      showCompleted: false,
    }),
  },
  {
    sourceType: 'builtin',
    widgetType: 'ftp_profile_group',
    focusSize: { colSpan: 5, rowSpan: 4 },
    title: '传输分组',
    description: '展示某个分组下的传输配置，双击配置直接打开连接。',
    defaultLabel: '传输分组',
    defaultIcon: 'mdi:folder-network-outline',
    defaultColor: 'linear-gradient(135deg, #155e75 0%, #22c55e 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: [
      { preset: '4x2', label: '4 × 2', description: '分组列表', colSpan: 4, rowSpan: 2 },
      { preset: '4x3', label: '4 × 3', description: '更多配置', colSpan: 4, rowSpan: 3 },
    ],
    createDefaultConfig: (): FtpProfileGroupWidgetConfig => ({
      folderIds: [''],
    }),
  },
  {
    sourceType: 'builtin',
    widgetType: 'ftp_profile',
    focusSize: { colSpan: 4, rowSpan: 3 },
    title: '传输配置',
    description: '固定一个远程配置，双击组件即可打开连接。',
    defaultLabel: '传输配置',
    defaultIcon: 'mdi:server-network',
    defaultColor: 'linear-gradient(135deg, #1d4ed8 0%, #06b6d4 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: [
      { preset: '2x2', label: '2 × 2', description: '快速连接', colSpan: 2, rowSpan: 2 },
      { preset: '4x2', label: '4 × 2', description: '连接详情', colSpan: 4, rowSpan: 2 },
    ],
    createDefaultConfig: (): FtpProfileWidgetConfig => ({
      profileId: '',
    }),
  },
  {
    sourceType: 'builtin',
    widgetType: 'terminal_profile_group',
    focusSize: { colSpan: 5, rowSpan: 4 },
    title: '终端分组',
    description: '展示某个 SSH 分组下的终端配置，双击配置直接连接。',
    defaultLabel: '终端分组',
    defaultIcon: 'mdi:folder-key-network-outline',
    defaultColor: 'linear-gradient(135deg, #111827 0%, #0891b2 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: [
      { preset: '4x2', label: '4 × 2', description: '配置列表', colSpan: 4, rowSpan: 2 },
      { preset: '4x3', label: '4 × 3', description: '更多配置', colSpan: 4, rowSpan: 3 },
    ],
    createDefaultConfig: (): TerminalProfileGroupWidgetConfig => ({
      folderIds: [''],
    }),
  },
  {
    sourceType: 'builtin',
    widgetType: 'terminal_profile',
    focusSize: { colSpan: 4, rowSpan: 3 },
    title: '终端配置',
    description: '固定一个本地终端或 SSH 配置，双击即可打开。',
    defaultLabel: '终端配置',
    defaultIcon: 'mdi:console',
    defaultColor: 'linear-gradient(135deg, #0f172a 0%, #14b8a6 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: [
      { preset: '2x2', label: '2 × 2', description: '快速打开', colSpan: 2, rowSpan: 2 },
      { preset: '4x2', label: '4 × 2', description: '配置详情', colSpan: 4, rowSpan: 2 },
    ],
    createDefaultConfig: (): TerminalProfileWidgetConfig => ({
      profileKind: 'local',
      profileId: '',
    }),
  },
  {
    sourceType: 'builtin',
    widgetType: 'connection_layout',
    focusSize: { colSpan: 5, rowSpan: 4 },
    title: '连接布局',
    description: '固定一个终端或传输布局配置，快速打开多连接工作区。',
    defaultLabel: '连接布局',
    defaultIcon: 'mdi:view-dashboard-outline',
    defaultColor: 'linear-gradient(135deg, #0f172a 0%, #0d9488 55%, #f59e0b 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: [
      { preset: '2x2', label: '2 × 2', description: '快捷打开', colSpan: 2, rowSpan: 2 },
      { preset: '4x2', label: '4 × 2', description: '布局摘要', colSpan: 4, rowSpan: 2 },
      { preset: '4x3', label: '4 × 3', description: '连接清单', colSpan: 4, rowSpan: 3 },
    ],
    createDefaultConfig: (): ConnectionLayoutWidgetConfig => ({
      layoutId: '',
    }),
  },
  {
    sourceType: 'builtin',
    widgetType: 'webview_keepalive',
    focusSize: { colSpan: 5, rowSpan: 4 },
    title: '保活网页',
    description: '管理正在后台保留状态的 WebView 页面。',
    defaultLabel: '保活网页',
    defaultIcon: 'mdi:web-sync',
    defaultColor: 'linear-gradient(135deg, #0f766e 0%, #2563eb 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: [
      { preset: '4x2', label: '4 × 2', description: '运行列表', colSpan: 4, rowSpan: 2 },
      { preset: '4x3', label: '4 × 3', description: '更多网页', colSpan: 4, rowSpan: 3 },
    ],
    createDefaultConfig: () => undefined,
  },
  {
    sourceType: 'builtin',
    widgetType: 'running_plugins',
    focusSize: { colSpan: 6, rowSpan: 4 },
    title: '已运行插件',
    description: '查看当前运行中的插件及其资源占用。',
    defaultLabel: '已运行插件',
    defaultIcon: 'iconify:lucide:boxes',
    defaultColor: 'linear-gradient(135deg, #0f766e 0%, #2563eb 100%)',
    allowAction: false,
    allowCustomIcon: false,
    supportedSizes: [
      { preset: '4x2', label: '4 × 2', description: '运行摘要', colSpan: 4, rowSpan: 2 },
      { preset: '4x3', label: '4 × 3', description: '更多插件', colSpan: 4, rowSpan: 3 },
    ],
    createDefaultConfig: () => undefined,
  },
  {
    sourceType: 'shortcut',
    widgetType: 'shortcut',
    focusSize: { colSpan: 3, rowSpan: 2 },
    title: '快捷卡片',
    description: '双击卡片可打开应用、网页、内部功能或执行插件动作。',
    defaultLabel: '新组件',
    defaultIcon: encodeSvgIcon(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18"/></svg>'
    ),
    defaultColor: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
    allowAction: true,
    allowCustomIcon: true,
    supportedSizes: [],
    createDefaultConfig: () => undefined,
  },
];

const widgetDefinitionMap = new Map(
  HOME_WIDGET_DEFINITIONS.map((definition) => [definition.widgetType, definition])
);

export function getHomeWidgetDefinition(widgetType: HomeWidgetType): HomeWidgetDefinition {
  return widgetDefinitionMap.get(widgetType) ?? widgetDefinitionMap.get('shortcut')!;
}

export function getWidgetFocusSize(
  item: WidgetSpan & { widgetType: HomeWidgetType }
): WidgetSpan | undefined {
  const size = getHomeWidgetDefinition(item.widgetType).focusSize;
  if (!size || (item.colSpan >= size.colSpan && item.rowSpan >= size.rowSpan)) return undefined;
  return {
    colSpan: Math.max(item.colSpan, size.colSpan),
    rowSpan: Math.max(item.rowSpan, size.rowSpan),
  };
}

export function getWidgetSizeDefinition(
  widgetType: HomeWidgetType,
  preset?: string | null
): WidgetSizeDefinition | undefined {
  const definition = getHomeWidgetDefinition(widgetType);
  return definition.supportedSizes.find((item) => item.preset === preset);
}

export function findWidgetSizePreset(
  widgetType: HomeWidgetType,
  colSpan: number,
  rowSpan: number
): WidgetSizePreset {
  const definition = getHomeWidgetDefinition(widgetType);
  const matched = definition.supportedSizes.find(
    (item) => item.colSpan === colSpan && item.rowSpan === rowSpan
  );
  return matched?.preset ?? 'custom';
}

function toPositiveInteger(value: unknown, fallback: number) {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function toBoolean(value: unknown, fallback: boolean) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value === 'true') return true;
    if (value === 'false') return false;
  }
  return fallback;
}

export function normalizeWidgetConfig(
  widgetType: HomeWidgetType,
  value: WidgetConfig | undefined
): WidgetConfig | undefined {
  if (widgetType === 'pomodoro') {
    const raw = (value ?? {}) as Partial<PomodoroWidgetConfig>;
    return {
      workMinutes: toPositiveInteger(raw.workMinutes, 25),
      shortBreakMinutes: toPositiveInteger(raw.shortBreakMinutes, 5),
      longBreakMinutes: toPositiveInteger(raw.longBreakMinutes, 15),
      longBreakInterval: toPositiveInteger(raw.longBreakInterval, 4),
      autoStartNext: toBoolean(raw.autoStartNext, false),
      enableNotification: toBoolean(raw.enableNotification, true),
      enableSound: toBoolean(raw.enableSound, false),
    } satisfies PomodoroWidgetConfig;
  }

  if (widgetType === 'date') {
    const raw = (value ?? {}) as Partial<DateWidgetConfig>;
    return {
      displayMode: raw.displayMode === 'calendar' ? 'calendar' : 'today',
      weekStartsOn: raw.weekStartsOn === 'sunday' ? 'sunday' : 'monday',
      showWeekNumber: toBoolean(raw.showWeekNumber, true),
    } satisfies DateWidgetConfig;
  }

  if (widgetType === 'weather') {
    const raw = (value ?? {}) as Partial<WeatherWidgetConfig>;
    return {
      city: typeof raw.city === 'string' && raw.city.trim() ? raw.city.trim() : '上海',
      unit: raw.unit === 'fahrenheit' ? 'fahrenheit' : 'celsius',
      refreshMinutes: toPositiveInteger(raw.refreshMinutes, 30),
      showHourly: toBoolean(raw.showHourly, true),
      showDaily: toBoolean(raw.showDaily, true),
    } satisfies WeatherWidgetConfig;
  }

  if (widgetType === 'todo') {
    const raw = (value ?? {}) as Partial<TodoWidgetConfig>;
    const validViews = ['my-day', 'important', 'planned', 'all', 'completed'];
    const view = typeof raw.view === 'string' && raw.view.trim() ? raw.view.trim() : 'my-day';
    return {
      view: validViews.includes(view) || view.startsWith('list-') ? view : 'my-day',
      allowQuickAdd: toBoolean(raw.allowQuickAdd, true),
      showCompleted: toBoolean(raw.showCompleted, false),
    } satisfies TodoWidgetConfig;
  }

  if (widgetType === 'ftp_profile_group') {
    const raw = (value ?? {}) as Partial<FtpProfileGroupWidgetConfig> & { folderId?: string };
    return {
      folderIds: normalizeFolderIds(raw.folderIds, raw.folderId),
    } satisfies FtpProfileGroupWidgetConfig;
  }

  if (widgetType === 'ftp_profile') {
    const raw = (value ?? {}) as Partial<FtpProfileWidgetConfig>;
    return {
      profileId: typeof raw.profileId === 'string' ? raw.profileId : '',
    } satisfies FtpProfileWidgetConfig;
  }

  if (widgetType === 'terminal_profile_group') {
    const raw = (value ?? {}) as Partial<TerminalProfileGroupWidgetConfig> & { folderId?: string };
    return {
      folderIds: normalizeFolderIds(raw.folderIds, raw.folderId),
    } satisfies TerminalProfileGroupWidgetConfig;
  }

  if (widgetType === 'terminal_profile') {
    const raw = (value ?? {}) as Partial<TerminalProfileWidgetConfig>;
    return {
      profileKind: raw.profileKind === 'ssh' ? 'ssh' : 'local',
      profileId: typeof raw.profileId === 'string' ? raw.profileId : '',
    } satisfies TerminalProfileWidgetConfig;
  }

  if (widgetType === 'connection_layout') {
    const raw = (value ?? {}) as Partial<ConnectionLayoutWidgetConfig>;
    return {
      layoutId: typeof raw.layoutId === 'string' ? raw.layoutId : '',
    } satisfies ConnectionLayoutWidgetConfig;
  }

  return value;
}

function normalizeFolderIds(folderIds: unknown, legacyFolderId: unknown): string[] {
  const values = Array.isArray(folderIds)
    ? folderIds.filter((folderId): folderId is string => typeof folderId === 'string')
    : [typeof legacyFolderId === 'string' ? legacyFolderId : ''];
  return [...new Set(values)];
}
