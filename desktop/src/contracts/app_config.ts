import type { AppWebConfig } from './webview';
import type { TerminalFeatureConfig } from './terminal';
import type { BackgroundStyleConfig } from './background';
import type { QuickLaunchFeatureConfig, QuickLaunchProviderId } from './quick_launch';
import type { AndroidInputConfig } from './android-tools';
import {
  normalizeMusicDspConfig,
  type MusicAudioEngineMode,
  type MusicDspConfig,
} from './music_audio_effects';
import type { MusicAudioQuality } from './music';

export type AppTheme = 'light' | 'dark';
export type AppSurfaceMode = 'normal' | 'acrylic' | 'liquid-glass';
export type LiquidGlassImageFit = 'cover' | 'contain' | 'stretch';
export type LiquidGlassBackground =
  | { type: 'image'; url: string; fit: LiquidGlassImageFit; opacity: number }
  | { type: 'color'; color: string; opacity: number };

// Only a managed image reference or an RGB value can become a CSS layer.
// Older configurations and reset both select the built-in scene.
export function normalizeLiquidGlassBackground(value: unknown): LiquidGlassBackground | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const opacity =
    typeof input.opacity === 'number' && Number.isFinite(input.opacity)
      ? Math.max(0, Math.min(1, input.opacity))
      : 0.7;
  if (
    input.type === 'color' &&
    typeof input.color === 'string' &&
    /^#[0-9a-f]{6}$/i.test(input.color)
  ) {
    return { type: 'color', color: input.color, opacity };
  }
  if (
    input.type === 'image' &&
    typeof input.url === 'string' &&
    /^app:\/\/home-layout-assets\/[0-9a-f]{64}\.(?:jpg|png|webp)$/.test(input.url)
  ) {
    const fit = input.fit === 'contain' || input.fit === 'stretch' ? input.fit : 'cover';
    return { type: 'image', url: input.url, fit, opacity };
  }
  return null;
}

export const MAX_LAYOUT_CARD_RADIUS = 32;

export function normalizeSurfaceMode(value: unknown): AppSurfaceMode {
  return value === 'acrylic' || value === 'liquid-glass' ? value : 'normal';
}

export type AppMotionPreference = 'enabled' | 'reduced' | 'system';
export const DEFAULT_APP_MOTION_PREFERENCE: AppMotionPreference = 'enabled';
export type AppLanguage = 'zh' | 'en';
export type SplashAnimationSelectionMode = 'random' | 'specific';
export type AppSettingsLayout = 'cards' | 'tabs';
export const DEFAULT_SETTINGS_CARD_ORDER = [
  'general',
  'file-transfer',
  'shortcuts',
  'plugins',
  'terminal',
  'web-security',
  'multi-device-clipboard',
  'sync-center',
  'knowledge',
  'quick-launch',
] as const;
export type AppSettingsTabId = (typeof DEFAULT_SETTINGS_CARD_ORDER)[number];
export interface AppCardPlacement {
  position?: { x: number; y: number };
  size?: { width: number; height: number };
}
export type AppSettingsCardPlacement = AppCardPlacement;
export type AppSettingsCardPlacements = Partial<Record<AppSettingsTabId, AppSettingsCardPlacement>>;
export const CARD_SIZE_LIMITS = {
  minWidth: 180,
  minHeight: 88,
  maxWidth: 4096,
  maxHeight: 4096,
} as const;
export const SETTINGS_CARD_SIZE_LIMITS = CARD_SIZE_LIMITS;

export type AppPageId =
  | 'home'
  | 'desktop-widgets'
  | 'music'
  | 'ai-workbench'
  | 'android-tools'
  | 'terminal'
  | 'settings'
  | 'ftp'
  | 'plugins'
  | 'todo'
  | 'knowledge'
  | 'script-editor'
  | 'devtools'
  | 'ui-migration';

export const APP_CONFIG_VERSION = 1;
export const SYSTEM_FONT_OPTION_VALUE = 'system-default';
export const SYSTEM_FONT_STACK =
  "'Geist Variable', system-ui, -apple-system, 'Segoe UI', sans-serif";
export interface AppInternalFunctionDefinition {
  id: AppPageId;
  label: string;
  route: string;
  icon: string;
  description: string;
  devOnly?: boolean;
}

export const APP_INTERNAL_FUNCTIONS: AppInternalFunctionDefinition[] = [
  {
    id: 'home',
    label: '首页',
    route: '/home',
    icon: 'iconify:lucide:house',
    description: '工具组件、快捷入口和工作区。',
  },
  {
    id: 'ai-workbench',
    label: 'AI 工作台',
    route: '/ai-workbench',
    icon: 'iconify:lucide:messages-square',
    description: 'AI 对话、在线生图、参考图编辑与模型服务。',
  },
  {
    id: 'music',
    label: '音乐',
    route: '/music',
    icon: 'iconify:mdi:music-note',
    description: '搜索音源、播放音乐和查看歌词。',
  },
  {
    id: 'desktop-widgets',
    label: '桌面组件',
    route: '/desktop-widgets',
    icon: 'iconify:lucide:panels-top-left',
    description: '管理桌面图标、收纳盒、壁纸和扩展组件。',
  },
  {
    id: 'android-tools',
    label: 'Android 工具箱',
    route: '/android-tools',
    icon: 'iconify:lucide:smartphone',
    description: '有线连接 Android 设备，启动镜像、键鼠共享和音频回传。',
  },
  {
    id: 'terminal',
    label: '终端',
    route: '/terminal',
    icon: 'iconify:lucide:terminal',
    description: '本地终端、SSH 会话和端口转发。',
  },
  {
    id: 'settings',
    label: '设置',
    route: '/settings',
    icon: 'iconify:lucide:settings',
    description: '应用基础配置、插件、终端与快捷键。',
  },
  {
    id: 'ftp',
    label: '传输',
    route: '/ftp',
    icon: 'iconify:lucide:folder-sync',
    description: 'FTP/SFTP 文件浏览、同步与传输队列。',
  },
  {
    id: 'plugins',
    label: '插件',
    route: '/plugins',
    icon: 'iconify:lucide:puzzle',
    description: '插件安装、启停和运行状态。',
  },
  {
    id: 'todo',
    label: '待办',
    route: '/todo',
    icon: 'iconify:lucide:circle-check',
    description: '任务列表、详情和日程整理。',
  },
  {
    id: 'knowledge',
    label: '知识库',
    route: '/knowledge',
    icon: 'iconify:lucide:library',
    description: '本地资料、笔记、附件和检索入口。',
  },
  {
    id: 'script-editor',
    label: '脚本编辑器',
    route: '/script-editor',
    icon: 'iconify:lucide:file-code-2',
    description: '管理 WebView 注入脚本。',
  },
  {
    id: 'devtools',
    label: '调试',
    route: '/devtools',
    icon: 'iconify:lucide:bug',
    description: '开发环境调试工具。',
    devOnly: true,
  },
  {
    id: 'ui-migration',
    label: '组件对比',
    route: '/devtools/ui-migration',
    icon: 'iconify:lucide:component',
    description: 'Vue 兼容适配器与原生 Custom Element 的交互和外观对比。',
    devOnly: true,
  },
];

export interface AppAppearanceConfig {
  theme: AppTheme;
  surfaceMode: AppSurfaceMode;
  liquidGlassBackground: LiquidGlassBackground | null;
  motionPreference: AppMotionPreference;
  windowOpacity: number;
  /** A null radius follows each layout's default. Zero explicitly selects square corners. */
  cardRadius: number | null;
  language: AppLanguage;
  fontFamily: string;
  codeFontFamily: string;
  baseFontSize: number;
  splashAnimationMode: SplashAnimationSelectionMode;
  splashAnimationId: string;
}

export interface AppInternalShortcutsConfig {
  terminalCopy: string;
  terminalPaste: string;
  quickNoteSave: string;
  quickNoteNew: string;
  quickNoteCollapse: string;
  quickNoteClose: string;
}

export interface AppSystemShortcutsConfig {
  toggleAppVisibility: string;
  toggleMultiDeviceClipboard: string;
  toggleQuickNote: string;
  captureClipboardToQuickNote: string;
  captureScreenshotRegion: string;
  captureScreenshotAnnotate: string;
  toggleQuickLaunch: string;
  musicPlayPause: string;
  musicPrevious: string;
  musicNext: string;
  openDetachedTerminal: string;
  openDetachedFtp: string;
  openDetachedTodo: string;
  openDetachedKnowledge: string;
}

export interface AppShortcutsConfig {
  internal: AppInternalShortcutsConfig;
  system: AppSystemShortcutsConfig;
}

export interface AppFeaturesConfig {
  settings: AppSettingsFeatureConfig;
  terminal: TerminalFeatureConfig;
  multiDeviceClipboard: MultiDeviceClipboardFeatureConfig;
  knowledge: AppKnowledgeFeatureConfig;
  quickLaunch: QuickLaunchFeatureConfig;
}

export interface AppSettingsTabPersonalizationConfig {
  type: 'color' | 'image' | 'video';
  color: string;
  image: string;
  video: string;
  style: BackgroundStyleConfig;
}

export interface AppSettingsFeatureConfig {
  layout: AppSettingsLayout;
  cardOrder: AppSettingsTabId[];
  cardPlacements: AppSettingsCardPlacements;
  tabs: Record<AppSettingsTabId, AppSettingsTabPersonalizationConfig>;
}

export interface AppPageCustomization {
  icon: string;
  keepAlive: boolean;
  /** Omit or clear with null to inherit appearance.cardRadius. Zero is an explicit override. */
  cardRadius?: number | null;
}

export interface AppPageManagementConfig {
  pages: Record<string, Partial<AppPageCustomization>>;
}

export interface MultiDeviceClipboardFeatureConfig {
  enabled: boolean;
  deviceName: string;
  maxSyncBytes: number;
  historyLimit: number;
  networkInterfacePriority: string[];
}

export type AppKnowledgeAssetStorageMode = 'app-data' | 'custom';

export interface AppKnowledgeFeatureConfig {
  defaultLibraryId: string;
  assetStorageMode: AppKnowledgeAssetStorageMode;
  customAssetDirectory: string;
  libreOfficePath: string;
  tldrawLicenseKey: string;
  indexingEnabled: boolean;
  maxImportFileSizeMb: number;
  previewCacheTtlDays: number;
  quickNote: AppKnowledgeQuickNoteWindowConfig;
}

export interface AppKnowledgeQuickNoteWindowConfig {
  backgroundType: 'color' | 'image' | 'video';
  backgroundColor: string;
  backgroundImage: string;
  backgroundVideo: string;
  backgroundStyle: BackgroundStyleConfig;
}

export interface LocalNetworkInterfaceOption {
  key: string;
  name: string;
  address: string;
  family: 'IPv4' | 'IPv6';
  internal: boolean;
  mac?: string;
  cidr?: string;
}

export interface AppPluginsConfig {
  unloadAfterMinutes: number;
  items: Record<string, Record<string, unknown>>;
  networkWhitelist: string[];
  networkIpWhitelist: string[];
}

export interface AppToolsConfig {
  ffmpegPath: string;
  /** Optional directory containing platform-tools/ and scrcpy/. */
  androidToolchainPath: string;
}

export interface AppMusicConfig {
  audioEngine: MusicAudioEngineMode;
  preferredQuality: MusicAudioQuality;
  dsp: MusicDspConfig;
}

export interface AppConfig {
  version: number;
  appearance: AppAppearanceConfig;
  pageManagement: AppPageManagementConfig;
  features: AppFeaturesConfig;
  shortcuts: AppShortcutsConfig;
  plugins: AppPluginsConfig;
  tools: AppToolsConfig;
  androidInput: AndroidInputConfig;
  music: AppMusicConfig;
  web: AppWebConfig;
}

export interface LocalFontOption {
  label: string;
  value: string;
}

export interface AppConfigPatch {
  appearance?: Partial<AppAppearanceConfig>;
  pageManagement?: Partial<AppPageManagementConfig>;
  features?: {
    settings?: Partial<Omit<AppSettingsFeatureConfig, 'tabs'>> & {
      tabs?: Partial<Record<AppSettingsTabId, Partial<AppSettingsTabPersonalizationConfig>>>;
    };
    terminal?: Partial<TerminalFeatureConfig>;
    multiDeviceClipboard?: Partial<MultiDeviceClipboardFeatureConfig>;
    knowledge?: Partial<Omit<AppKnowledgeFeatureConfig, 'quickNote'>> & {
      quickNote?: Partial<AppKnowledgeQuickNoteWindowConfig>;
    };
    quickLaunch?: Partial<Omit<QuickLaunchFeatureConfig, 'enabledProviders'>> & {
      enabledProviders?: QuickLaunchProviderId[];
    };
  };
  shortcuts?: {
    internal?: Partial<AppInternalShortcutsConfig>;
    system?: Partial<AppSystemShortcutsConfig>;
  };
  plugins?: {
    unloadAfterMinutes?: number;
    items?: Record<string, Record<string, unknown>>;
    networkWhitelist?: string[];
    networkIpWhitelist?: string[];
  };
  tools?: Partial<AppToolsConfig>;
  androidInput?: Partial<AndroidInputConfig>;
  web?: Partial<Omit<AppWebConfig, 'security'>> & {
    security?: Partial<AppWebConfig['security']>;
  };
}

export interface AppConfigApi {
  getConfig: () => Promise<AppConfig>;
  updateConfig: (patch: AppConfigPatch) => Promise<AppConfig>;
  listLocalFonts: () => Promise<LocalFontOption[]>;
  listNetworkInterfaces: () => Promise<LocalNetworkInterfaceOption[]>;
  onDidChange: (listener: (config: AppConfig) => void) => () => void;
}

export function createDefaultAppConfig(): AppConfig {
  return {
    version: APP_CONFIG_VERSION,
    appearance: {
      theme: 'light',
      surfaceMode: 'normal',
      liquidGlassBackground: null,
      motionPreference: DEFAULT_APP_MOTION_PREFERENCE,
      windowOpacity: 1,
      cardRadius: null,
      language: 'zh',
      fontFamily: SYSTEM_FONT_OPTION_VALUE,
      codeFontFamily: SYSTEM_FONT_OPTION_VALUE,
      baseFontSize: 16,
      splashAnimationMode: 'random',
      splashAnimationId: 'builtin.voxel',
    },
    pageManagement: {
      pages: {},
    },
    features: {
      settings: {
        layout: 'cards',
        cardOrder: [...DEFAULT_SETTINGS_CARD_ORDER],
        cardPlacements: {},
        tabs: {
          general: createDefaultSettingsTabPersonalization(),
          'file-transfer': createDefaultSettingsTabPersonalization(),
          'web-security': createDefaultSettingsTabPersonalization(),
          plugins: createDefaultSettingsTabPersonalization(),
          terminal: createDefaultSettingsTabPersonalization(),
          'multi-device-clipboard': createDefaultSettingsTabPersonalization(),
          'sync-center': createDefaultSettingsTabPersonalization(),
          knowledge: createDefaultSettingsTabPersonalization(),
          'quick-launch': createDefaultSettingsTabPersonalization(),
          shortcuts: createDefaultSettingsTabPersonalization(),
        },
      },
      terminal: {
        defaultProfileId: '',
        defaultCwd: '',
        env: {},
        localProfiles: [],
        systemProfileOverrides: [],
        sshProfileGroups: [],
        sshProfileGroupMap: {},
        rendererMode: 'auto',
        viewMode: 'cards',
        profileCardPlacements: {},
        layoutMode: 'tabbed',
        enableBell: false,
        enableSixel: true,
        detachToWindowByDefault: false,
        sshReconnectMaxAttempts: 3,
        colorSchemeId: 'dark-default',
        viewportBgType: 'color',
        viewportBgColor: '',
        viewportBgImage: '',
        viewportBgVideo: '',
        viewportBgStyle: {},
      },
      multiDeviceClipboard: {
        enabled: true,
        deviceName: '',
        maxSyncBytes: 100 * 1024 * 1024,
        historyLimit: 200,
        networkInterfacePriority: [],
      },
      knowledge: {
        defaultLibraryId: '',
        assetStorageMode: 'app-data',
        customAssetDirectory: '',
        libreOfficePath: '',
        tldrawLicenseKey: '',
        indexingEnabled: true,
        maxImportFileSizeMb: 200,
        previewCacheTtlDays: 30,
        quickNote: createDefaultKnowledgeQuickNoteWindowConfig(),
      },
      quickLaunch: {
        enabled: true,
        maxResults: 12,
        enabledProviders: [
          'internal-route',
          'terminal',
          'ssh',
          'ftp',
          'todo',
          'knowledge',
          'plugin',
          'app',
          'file',
        ],
        hideOnBlur: true,
        everythingEsPath: '',
        backgroundType: 'color',
        backgroundColor: '',
        backgroundImage: '',
        backgroundVideo: '',
        backgroundStyle: {
          opacity: 1,
        },
        windowOpacity: 0.96,
        selectionColor: '#3b82f6',
        selectionOpacity: 0.14,
        resultTitleColor: '#17202b',
        resultSubtitleColor: '#667385',
      },
    },
    shortcuts: {
      internal: {
        terminalCopy: 'CommandOrControl+Shift+C',
        terminalPaste: 'CommandOrControl+Shift+V',
        quickNoteSave: 'CommandOrControl+S',
        quickNoteNew: 'CommandOrControl+N',
        quickNoteCollapse: 'CommandOrControl+M',
        quickNoteClose: 'Escape',
      },
      system: {
        toggleAppVisibility: 'CommandOrControl+Alt+G',
        toggleMultiDeviceClipboard: 'Alt+V',
        toggleQuickNote: 'CommandOrControl+Alt+N',
        captureClipboardToQuickNote: 'CommandOrControl+Alt+Shift+N',
        captureScreenshotRegion: 'CommandOrControl+Alt+Shift+S',
        captureScreenshotAnnotate: 'CommandOrControl+Alt+Shift+A',
        toggleQuickLaunch: 'Alt+Space',
        musicPlayPause: 'CommandOrControl+Alt+P',
        musicPrevious: 'CommandOrControl+Alt+Left',
        musicNext: 'CommandOrControl+Alt+Right',
        openDetachedTerminal: 'CommandOrControl+Shift+T',
        openDetachedFtp: '',
        openDetachedTodo: '',
        openDetachedKnowledge: '',
      },
    },
    plugins: {
      unloadAfterMinutes: 0,
      items: {},
      networkWhitelist: [],
      networkIpWhitelist: [],
    },
    tools: {
      ffmpegPath: '',
      androidToolchainPath: '',
    },
    androidInput: createDefaultAndroidInputConfig(),
    music: {
      audioEngine: 'native',
      preferredQuality: 'standard',
      dsp: normalizeMusicDspConfig(),
    },
    web: {
      security: {
        whitelist: [],
        blacklist: [],
      },
      scripts: [],
      keepAliveDomains: [],
      chromeExtensions: [],
    },
  };
}

export function createDefaultAndroidInputConfig(): AndroidInputConfig {
  return {
    deviceSerial: '',
    placement: 'right',
    androidWidth: 1080,
    androidHeight: 1920,
    edgeDelayMs: 120,
    edgeThresholdPx: 12,
    toggleShortcut: 'Ctrl+Alt+A',
    preserveWinKey: true,
    preserveAltTab: true,
    preserveVolumeKeys: false,
  };
}

export function createDefaultKnowledgeQuickNoteWindowConfig(): AppKnowledgeQuickNoteWindowConfig {
  return {
    backgroundType: 'color',
    backgroundColor: '',
    backgroundImage: '',
    backgroundVideo: '',
    backgroundStyle: {
      opacity: 1,
    },
  };
}

export function createDefaultSettingsTabPersonalization(): AppSettingsTabPersonalizationConfig {
  return {
    type: 'color',
    color: '',
    image: '',
    video: '',
    style: {},
  };
}

export function getSystemDefaultFontOption(): LocalFontOption {
  return {
    label: '系统默认',
    value: SYSTEM_FONT_OPTION_VALUE,
  };
}
