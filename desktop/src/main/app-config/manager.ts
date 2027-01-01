import { WebContents } from 'electron';
import fs from 'fs-extra';
import path from 'path';
import { listWindowsFontFamilies } from './local_fonts';
import { dbManager } from '@/core/database';
import { APP_CONFIG_FILE } from '../constants/paths';
import type {
  AppAppearanceConfig,
  AppCardPlacement,
  AppConfig,
  AppConfigPatch,
  AppFeaturesConfig,
  AppKnowledgeFeatureConfig,
  AppKnowledgeQuickNoteWindowConfig,
  AppMusicConfig,
  AppPluginsConfig,
  AppSettingsFeatureConfig,
  AppSettingsTabId,
  AppSettingsTabPersonalizationConfig,
  AppShortcutsConfig,
  AppTheme,
  AppToolsConfig,
  LocalFontOption,
  MultiDeviceClipboardFeatureConfig,
} from '@/contracts/app_config';
import type { AndroidInputConfig, AndroidInputPlacement } from '@/contracts/android-tools';
import type { QuickLaunchFeatureConfig, QuickLaunchProviderId } from '@/contracts/quick_launch';
import type { BackgroundStyleConfig } from '@/contracts/background';
import type {
  LocalTerminalProfileConfig,
  TerminalBackgroundConfig,
  TerminalSshProfileGroupConfig,
} from '@/contracts/terminal';
import type { AppWebConfig, ChromeExtensionRecord, WebScriptRule } from '@/contracts/webview';
import {
  createDefaultAndroidInputConfig,
  createDefaultAppConfig,
  createDefaultKnowledgeQuickNoteWindowConfig,
  createDefaultSettingsTabPersonalization,
  getSystemDefaultFontOption,
  normalizeLiquidGlassBackground,
  normalizeSurfaceMode,
  CARD_SIZE_LIMITS,
  MAX_LAYOUT_CARD_RADIUS,
  SYSTEM_FONT_OPTION_VALUE,
} from '@/contracts/app_config';
import { normalizeAccelerator } from '@/shared/shortcuts';
import { normalizeMusicDspConfig } from '@/contracts/music_audio_effects';

const SHORTCUTS_SETTING_KEY = 'app.shortcuts';
const QUICK_LAUNCH_PROVIDER_IDS: QuickLaunchProviderId[] = [
  'internal-route',
  'terminal',
  'ssh',
  'ftp',
  'todo',
  'knowledge',
  'plugin',
  'app',
  'file',
];
const LEGACY_QUICK_LAUNCH_DEFAULT_PROVIDER_IDS: QuickLaunchProviderId[] = [
  'internal-route',
  'terminal',
  'ssh',
  'ftp',
  'todo',
  'knowledge',
  'plugin',
];
const SETTINGS_TAB_IDS: AppSettingsTabId[] = [
  'general',
  'file-transfer',
  'web-security',
  'plugins',
  'terminal',
  'multi-device-clipboard',
  'sync-center',
  'knowledge',
  'quick-launch',
  'shortcuts',
];

export type AppConfigChangeListener = (config: AppConfig, patch?: AppConfigPatch) => void;

function cloneConfig<T>(value: T): T {
  if (value === undefined) {
    return undefined as T;
  }

  // 使用 structuredClone 替代 JSON.parse(JSON.stringify())，
  // 避免 base64 等大字符串在 JSON round-trip 时产生中间字符串导致 V8 堆内存溢出
  return structuredClone(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeNumber(value: unknown, fallback?: number) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

// Keep data URLs small enough that one config IPC round-trip cannot monopolize
// the renderer. Larger media should be stored as a file/http URL instead.
const MAX_INLINE_MEDIA_BYTES = 4 * 1024 * 1024;

/** Prevent large data URLs from being copied through config IPC and freezing startup. */
function normalizeInlineMedia(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') {
    return fallback;
  }
  if (!value.startsWith('data:image/') && !value.startsWith('data:video/')) {
    return value;
  }

  const commaIndex = value.indexOf(',');
  if (commaIndex < 0) {
    return fallback;
  }

  // Valid base64 is normally whitespace-free. Using the raw length avoids
  // creating another copy of a multi-megabyte payload during normalization.
  const payloadLength = value.length - commaIndex - 1;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const estimatedBytes = Math.max(0, Math.floor((payloadLength * 3) / 4) - padding);
  return estimatedBytes > MAX_INLINE_MEDIA_BYTES ? fallback : value;
}

function normalizeBackgroundBaseStyle(
  value: unknown,
  fallback: BackgroundStyleConfig = {}
): BackgroundStyleConfig {
  if (!isRecord(value)) {
    return { ...fallback };
  }

  const style: BackgroundStyleConfig = {
    backgroundSize:
      typeof value.backgroundSize === 'string' ? value.backgroundSize : fallback.backgroundSize,
    backgroundPosition:
      typeof value.backgroundPosition === 'string'
        ? value.backgroundPosition
        : fallback.backgroundPosition,
    backgroundRepeat:
      typeof value.backgroundRepeat === 'string'
        ? value.backgroundRepeat
        : fallback.backgroundRepeat,
    opacity: normalizeNumber(value.opacity, fallback.opacity),
    blur: normalizeNumber(value.blur, fallback.blur),
    fitMode:
      value.fitMode === 'crop' || value.fitMode === 'style' ? value.fitMode : fallback.fitMode,
    textColor: typeof value.textColor === 'string' ? value.textColor.trim() : fallback.textColor,
  };

  return Object.fromEntries(
    Object.entries(style).filter(([, item]) => item !== undefined)
  ) as BackgroundStyleConfig;
}

/** Keep only the documented style fields and recursively size-limit themed media. */
function normalizeBackgroundStyle(
  value: unknown,
  fallback: BackgroundStyleConfig = {}
): BackgroundStyleConfig {
  const style = normalizeBackgroundBaseStyle(value, fallback);
  if (!isRecord(value) || !isRecord(value.themeVariants)) {
    return style;
  }

  const variants: NonNullable<BackgroundStyleConfig['themeVariants']> = {};
  for (const theme of ['light', 'dark'] as const) {
    const variant = value.themeVariants[theme];
    if (!isRecord(variant)) {
      continue;
    }

    variants[theme] = {
      type: variant.type === 'image' || variant.type === 'video' ? variant.type : 'color',
      color: typeof variant.color === 'string' ? variant.color : '',
      image: normalizeInlineMedia(variant.image),
      video: normalizeInlineMedia(variant.video),
      backgroundStyle: normalizeBackgroundBaseStyle(variant.backgroundStyle),
    };
  }

  if (Object.keys(variants).length > 0) {
    style.themeVariants = variants;
  }
  return style;
}

function normalizeTheme(value: unknown): AppTheme {
  return value === 'dark' ? 'dark' : 'light';
}

function normalizeLanguage(value: unknown): AppAppearanceConfig['language'] {
  return value === 'en' ? 'en' : 'zh';
}

function normalizeFontFamily(value: unknown): string {
  if (typeof value !== 'string') {
    return SYSTEM_FONT_OPTION_VALUE;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : SYSTEM_FONT_OPTION_VALUE;
}

function normalizeBaseFontSize(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 16;
  }

  return Math.min(24, Math.max(12, Math.round(numeric)));
}

function normalizeWindowOpacity(value: unknown, fallback = 1) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(1, Math.max(0.55, numeric));
}

function normalizeCardRadius(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(MAX_LAYOUT_CARD_RADIUS, Math.round(value)))
    : null;
}

function normalizePageManagement(
  value: unknown,
  current?: AppConfig['pageManagement']
): AppConfig['pageManagement'] {
  const pages = { ...current?.pages };
  if (!isRecord(value) || !isRecord(value.pages)) return { pages };

  for (const [routePath, patch] of Object.entries(value.pages)) {
    if (!routePath.startsWith('/') || !isRecord(patch)) continue;
    const rawConfig = { ...pages[routePath], ...patch };
    const pageConfig: AppConfig['pageManagement']['pages'][string] = {};
    const icon = normalizeInlineMedia(rawConfig.icon).trim();
    if (icon) pageConfig.icon = icon;
    if (typeof rawConfig.keepAlive === 'boolean') pageConfig.keepAlive = rawConfig.keepAlive;
    const cardRadius = normalizeCardRadius(rawConfig.cardRadius);
    if (cardRadius != null) pageConfig.cardRadius = cardRadius;
    if (Object.keys(pageConfig).length > 0) pages[routePath] = pageConfig;
    else delete pages[routePath];
  }

  return { pages };
}

function normalizePluginItems(value: unknown): AppPluginsConfig['items'] {
  if (!isRecord(value)) {
    return {};
  }

  const nextItems: AppPluginsConfig['items'] = {};
  for (const [pluginId, pluginConfig] of Object.entries(value)) {
    nextItems[pluginId] = isRecord(pluginConfig) ? cloneConfig(pluginConfig) : {};
  }

  return nextItems;
}

function normalizeShortcutValue(value: unknown, fallback: string): string {
  if (typeof value !== 'string') {
    return fallback;
  }

  if (!value.trim()) {
    return '';
  }

  const normalized = normalizeAccelerator(value);
  return normalized || fallback;
}

function normalizeShortcuts(value: unknown): AppShortcutsConfig {
  const defaults = createDefaultAppConfig().shortcuts;
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  const internal = isRecord(value.internal) ? value.internal : {};
  const system = isRecord(value.system) ? value.system : {};

  return {
    internal: {
      terminalCopy: normalizeShortcutValue(internal.terminalCopy, defaults.internal.terminalCopy),
      terminalPaste: normalizeShortcutValue(
        internal.terminalPaste,
        defaults.internal.terminalPaste
      ),
      quickNoteSave: normalizeShortcutValue(
        internal.quickNoteSave,
        defaults.internal.quickNoteSave
      ),
      quickNoteNew: normalizeShortcutValue(internal.quickNoteNew, defaults.internal.quickNoteNew),
      quickNoteCollapse: normalizeShortcutValue(
        internal.quickNoteCollapse,
        defaults.internal.quickNoteCollapse
      ),
      quickNoteClose: normalizeShortcutValue(
        internal.quickNoteClose,
        defaults.internal.quickNoteClose
      ),
    },
    system: {
      toggleAppVisibility: normalizeShortcutValue(
        system.toggleAppVisibility,
        defaults.system.toggleAppVisibility
      ),
      toggleMultiDeviceClipboard: normalizeShortcutValue(
        system.toggleMultiDeviceClipboard,
        defaults.system.toggleMultiDeviceClipboard
      ),
      toggleQuickNote: normalizeShortcutValue(
        system.toggleQuickNote,
        defaults.system.toggleQuickNote
      ),
      captureClipboardToQuickNote: normalizeShortcutValue(
        system.captureClipboardToQuickNote,
        defaults.system.captureClipboardToQuickNote
      ),
      captureScreenshotRegion: normalizeShortcutValue(
        system.captureScreenshotRegion,
        defaults.system.captureScreenshotRegion
      ),
      captureScreenshotAnnotate: normalizeShortcutValue(
        system.captureScreenshotAnnotate,
        defaults.system.captureScreenshotAnnotate
      ),
      toggleQuickLaunch: normalizeShortcutValue(
        system.toggleQuickLaunch,
        defaults.system.toggleQuickLaunch
      ),
      musicPlayPause: normalizeShortcutValue(system.musicPlayPause, defaults.system.musicPlayPause),
      musicPrevious: normalizeShortcutValue(system.musicPrevious, defaults.system.musicPrevious),
      musicNext: normalizeShortcutValue(system.musicNext, defaults.system.musicNext),
      openDetachedTerminal: normalizeShortcutValue(
        system.openDetachedTerminal,
        defaults.system.openDetachedTerminal
      ),
      openDetachedFtp: normalizeShortcutValue(
        system.openDetachedFtp,
        defaults.system.openDetachedFtp
      ),
      openDetachedTodo: normalizeShortcutValue(
        system.openDetachedTodo,
        defaults.system.openDetachedTodo
      ),
      openDetachedKnowledge: normalizeShortcutValue(
        system.openDetachedKnowledge,
        defaults.system.openDetachedKnowledge
      ),
    },
  };
}

function normalizeFeatures(value: unknown): AppFeaturesConfig {
  const defaultConfig = createDefaultAppConfig().features;
  if (!isRecord(value)) {
    return cloneConfig(defaultConfig);
  }

  return {
    settings: normalizeSettingsFeature(value.settings),
    terminal: normalizeTerminalFeature(value.terminal),
    multiDeviceClipboard: normalizeMultiDeviceClipboardFeature(value.multiDeviceClipboard),
    knowledge: normalizeKnowledgeFeature(value.knowledge),
    quickLaunch: normalizeQuickLaunchFeature(value.quickLaunch),
  };
}

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return [
    ...new Set(value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)),
  ].slice(0, 50);
}

function normalizeCardPlacement(raw: unknown): AppCardPlacement | undefined {
  if (!isRecord(raw)) return;
  const placement: AppCardPlacement = {};
  if (isRecord(raw.position)) {
    const { x, y } = raw.position;
    if (
      typeof x === 'number' &&
      typeof y === 'number' &&
      Number.isSafeInteger(x) &&
      Number.isSafeInteger(y)
    ) {
      placement.position = { x, y };
    }
  }
  if (isRecord(raw.size)) {
    const { width, height } = raw.size;
    const { minWidth, minHeight, maxWidth, maxHeight } = CARD_SIZE_LIMITS;
    if (
      typeof width === 'number' &&
      Number.isInteger(width) &&
      width >= minWidth &&
      width <= maxWidth &&
      typeof height === 'number' &&
      Number.isInteger(height) &&
      height >= minHeight &&
      height <= maxHeight
    ) {
      placement.size = { width, height };
    }
  }
  return placement.position || placement.size ? placement : undefined;
}

function normalizeSettingsFeature(value: unknown): AppSettingsFeatureConfig {
  const defaults = createDefaultAppConfig().features.settings;
  const settings = isRecord(value) ? value : {};
  const rawTabs = isRecord(settings.tabs) ? settings.tabs : {};
  const rawPlacements = isRecord(settings.cardPlacements) ? settings.cardPlacements : {};
  const cardPlacements: AppSettingsFeatureConfig['cardPlacements'] = {};
  const tabs = {} as Record<AppSettingsTabId, AppSettingsTabPersonalizationConfig>;

  for (const tabId of SETTINGS_TAB_IDS) {
    tabs[tabId] = normalizeSettingsTabPersonalization(rawTabs[tabId], defaults.tabs[tabId]);
    const placement = normalizeCardPlacement(rawPlacements[tabId]);
    if (placement) cardPlacements[tabId] = placement;
  }

  const order = new Set<AppSettingsTabId>();
  if (Array.isArray(settings.cardOrder)) {
    for (const id of settings.cardOrder) {
      if (SETTINGS_TAB_IDS.includes(id)) order.add(id);
    }
  }
  for (const id of defaults.cardOrder) order.add(id);
  return {
    layout: settings.layout === 'tabs' ? 'tabs' : defaults.layout,
    cardOrder: [...order],
    cardPlacements,
    tabs,
  };
}

function normalizeSettingsTabPersonalization(
  value: unknown,
  fallback: AppSettingsTabPersonalizationConfig = createDefaultSettingsTabPersonalization()
): AppSettingsTabPersonalizationConfig {
  if (!isRecord(value)) {
    return cloneConfig(fallback);
  }

  const type = value.type === 'image' || value.type === 'video' ? value.type : 'color';
  return {
    type,
    color: typeof value.color === 'string' ? value.color : fallback.color,
    image: normalizeInlineMedia(value.image, fallback.image),
    video: normalizeInlineMedia(value.video, fallback.video),
    style: normalizeBackgroundStyle(value.style, fallback.style),
  };
}

function normalizeMultiDeviceClipboardFeature(value: unknown): MultiDeviceClipboardFeatureConfig {
  const defaults = createDefaultAppConfig().features.multiDeviceClipboard;
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  const rawMaxSyncBytes = Number(value.maxSyncBytes);
  const maxSyncBytes = Number.isFinite(rawMaxSyncBytes)
    ? Math.max(1, Math.min(1024 * 1024 * 1024, Math.round(rawMaxSyncBytes)))
    : defaults.maxSyncBytes;
  const rawHistoryLimit = Number(value.historyLimit);
  const historyLimit = Number.isFinite(rawHistoryLimit)
    ? Math.max(1, Math.min(5000, Math.round(rawHistoryLimit)))
    : defaults.historyLimit;
  const deviceName =
    typeof value.deviceName === 'string' ? value.deviceName.trim() : defaults.deviceName;

  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : defaults.enabled,
    deviceName,
    maxSyncBytes,
    historyLimit,
    networkInterfacePriority: Array.isArray(value.networkInterfacePriority)
      ? value.networkInterfacePriority
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim())
      : [...defaults.networkInterfacePriority],
  };
}

function normalizeQuickLaunchOpacity(value: unknown, fallback: number, min = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(min, Math.min(1, numeric)) : fallback;
}

function normalizeQuickLaunchColor(value: unknown, fallback: string) {
  if (typeof value !== 'string') {
    return fallback;
  }

  const trimmed = value.trim();
  return /^#[0-9a-f]{6}$/i.test(trimmed) ? trimmed : fallback;
}

function normalizeQuickLaunchFeature(value: unknown): QuickLaunchFeatureConfig {
  const defaults = createDefaultAppConfig().features.quickLaunch;
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  const rawLimit = Number(value.maxResults);
  const maxResults = Number.isFinite(rawLimit)
    ? Math.max(4, Math.min(50, Math.round(rawLimit)))
    : defaults.maxResults;
  const allowedProviders = new Set<QuickLaunchProviderId>(QUICK_LAUNCH_PROVIDER_IDS);
  const enabledProviders = normalizeStringList(value.enabledProviders).filter(
    (providerId): providerId is QuickLaunchProviderId =>
      allowedProviders.has(providerId as QuickLaunchProviderId)
  );
  const shouldAppendNewDefaults = LEGACY_QUICK_LAUNCH_DEFAULT_PROVIDER_IDS.every((providerId) =>
    enabledProviders.includes(providerId)
  );
  const migratedProviders = shouldAppendNewDefaults
    ? [...new Set<QuickLaunchProviderId>([...enabledProviders, 'app', 'file'])]
    : enabledProviders;
  const everythingEsPath =
    typeof value.everythingEsPath === 'string'
      ? value.everythingEsPath.trim()
      : defaults.everythingEsPath;
  const background = normalizeQuickLaunchBackground(value, defaults);

  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : defaults.enabled,
    maxResults,
    enabledProviders:
      migratedProviders.length > 0 ? migratedProviders : [...defaults.enabledProviders],
    hideOnBlur: typeof value.hideOnBlur === 'boolean' ? value.hideOnBlur : defaults.hideOnBlur,
    everythingEsPath,
    windowOpacity: normalizeQuickLaunchOpacity(value.windowOpacity, defaults.windowOpacity, 0.2),
    selectionColor: normalizeQuickLaunchColor(value.selectionColor, defaults.selectionColor),
    selectionOpacity: normalizeQuickLaunchOpacity(
      value.selectionOpacity,
      defaults.selectionOpacity
    ),
    resultTitleColor: normalizeQuickLaunchColor(value.resultTitleColor, defaults.resultTitleColor),
    resultSubtitleColor: normalizeQuickLaunchColor(
      value.resultSubtitleColor,
      defaults.resultSubtitleColor
    ),
    ...background,
  };
}

function normalizeQuickLaunchBackground(
  value: Record<string, unknown>,
  defaults: QuickLaunchFeatureConfig
): Pick<
  QuickLaunchFeatureConfig,
  'backgroundType' | 'backgroundColor' | 'backgroundImage' | 'backgroundVideo' | 'backgroundStyle'
> {
  const rawStyle = normalizeBackgroundStyle(
    value.backgroundStyle,
    defaults.backgroundStyle
  ) as QuickLaunchFeatureConfig['backgroundStyle'];
  rawStyle.opacity = normalizeQuickLaunchOpacity(
    rawStyle.opacity,
    defaults.backgroundStyle.opacity ?? 1
  );
  if (rawStyle.blur !== undefined) {
    const blur = Number(rawStyle.blur);
    rawStyle.blur = Number.isFinite(blur) ? Math.max(0, Math.min(40, blur)) : undefined;
  }

  return {
    backgroundType:
      value.backgroundType === 'image' || value.backgroundType === 'video'
        ? value.backgroundType
        : 'color',
    backgroundColor:
      typeof value.backgroundColor === 'string' ? value.backgroundColor : defaults.backgroundColor,
    backgroundImage: normalizeInlineMedia(value.backgroundImage, defaults.backgroundImage),
    backgroundVideo: normalizeInlineMedia(value.backgroundVideo, defaults.backgroundVideo),
    backgroundStyle: rawStyle,
  };
}

function normalizeKnowledgeFeature(value: unknown): AppKnowledgeFeatureConfig {
  const defaults = createDefaultAppConfig().features.knowledge;
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  const rawMaxImportFileSizeMb = Number(value.maxImportFileSizeMb);
  const maxImportFileSizeMb = Number.isFinite(rawMaxImportFileSizeMb)
    ? Math.max(1, Math.min(10240, Math.round(rawMaxImportFileSizeMb)))
    : defaults.maxImportFileSizeMb;
  const rawPreviewCacheTtlDays = Number(value.previewCacheTtlDays);
  const previewCacheTtlDays = Number.isFinite(rawPreviewCacheTtlDays)
    ? Math.max(0, Math.min(3650, Math.round(rawPreviewCacheTtlDays)))
    : defaults.previewCacheTtlDays;

  return {
    defaultLibraryId:
      typeof value.defaultLibraryId === 'string'
        ? value.defaultLibraryId.trim()
        : defaults.defaultLibraryId,
    assetStorageMode: value.assetStorageMode === 'custom' ? 'custom' : 'app-data',
    customAssetDirectory:
      typeof value.customAssetDirectory === 'string'
        ? value.customAssetDirectory.trim()
        : defaults.customAssetDirectory,
    libreOfficePath:
      typeof value.libreOfficePath === 'string'
        ? value.libreOfficePath.trim()
        : defaults.libreOfficePath,
    tldrawLicenseKey:
      typeof value.tldrawLicenseKey === 'string'
        ? value.tldrawLicenseKey.trim()
        : defaults.tldrawLicenseKey,
    indexingEnabled:
      typeof value.indexingEnabled === 'boolean' ? value.indexingEnabled : defaults.indexingEnabled,
    maxImportFileSizeMb,
    previewCacheTtlDays,
    quickNote: normalizeKnowledgeQuickNoteWindow(value.quickNote),
  };
}

function normalizeKnowledgeQuickNoteWindow(value: unknown): AppKnowledgeQuickNoteWindowConfig {
  const defaults = createDefaultKnowledgeQuickNoteWindowConfig();
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  const rawStyle = normalizeBackgroundStyle(
    value.backgroundStyle,
    defaults.backgroundStyle
  ) as Record<string, unknown>;
  const opacity = Number(rawStyle.opacity);
  rawStyle.opacity = Number.isFinite(opacity)
    ? Math.max(0, Math.min(1, opacity))
    : defaults.backgroundStyle.opacity;

  return {
    backgroundType:
      value.backgroundType === 'image' || value.backgroundType === 'video'
        ? value.backgroundType
        : 'color',
    backgroundColor:
      typeof value.backgroundColor === 'string' ? value.backgroundColor : defaults.backgroundColor,
    backgroundImage: normalizeInlineMedia(value.backgroundImage, defaults.backgroundImage),
    backgroundVideo: normalizeInlineMedia(value.backgroundVideo, defaults.backgroundVideo),
    backgroundStyle: rawStyle,
  };
}

function normalizeTerminalFeature(value: unknown): AppFeaturesConfig['terminal'] {
  const defaults = createDefaultAppConfig().features.terminal;
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  const rendererMode =
    value.rendererMode === 'standard' || value.rendererMode === 'webgl'
      ? value.rendererMode
      : defaults.rendererMode;
  const layoutMode =
    value.layoutMode === 'split-horizontal' ||
    value.layoutMode === 'split-vertical' ||
    value.layoutMode === 'master-stack' ||
    value.layoutMode === 'dwindle' ||
    value.layoutMode === 'grid' ||
    value.layoutMode === 'tabbed'
      ? value.layoutMode
      : defaults.layoutMode;

  const defaultProfileId =
    typeof value.defaultProfileId === 'string' ? value.defaultProfileId : defaults.defaultProfileId;
  const defaultCwd = typeof value.defaultCwd === 'string' ? value.defaultCwd : defaults.defaultCwd;
  const enableBell = typeof value.enableBell === 'boolean' ? value.enableBell : defaults.enableBell;
  const enableSixel =
    typeof value.enableSixel === 'boolean' ? value.enableSixel : defaults.enableSixel;
  const detachToWindowByDefault =
    typeof value.detachToWindowByDefault === 'boolean'
      ? value.detachToWindowByDefault
      : defaults.detachToWindowByDefault;
  const sshReconnectMaxAttempts = Number.isFinite(Number(value.sshReconnectMaxAttempts))
    ? Math.max(1, Math.min(20, Math.round(Number(value.sshReconnectMaxAttempts))))
    : defaults.sshReconnectMaxAttempts;
  const colorSchemeId =
    typeof value.colorSchemeId === 'string' && value.colorSchemeId
      ? value.colorSchemeId
      : defaults.colorSchemeId;

  // Viewport background fields
  const viewportBgType =
    value.viewportBgType === 'color' ||
    value.viewportBgType === 'image' ||
    value.viewportBgType === 'video'
      ? value.viewportBgType
      : defaults.viewportBgType;
  const viewportBgColor =
    typeof value.viewportBgColor === 'string' ? value.viewportBgColor : defaults.viewportBgColor;
  const viewportBgImage = normalizeInlineMedia(value.viewportBgImage, defaults.viewportBgImage);
  const viewportBgVideo = normalizeInlineMedia(value.viewportBgVideo, defaults.viewportBgVideo);
  const viewportBgStyle = normalizeBackgroundStyle(value.viewportBgStyle, defaults.viewportBgStyle);

  const env = isRecord(value.env)
    ? Object.fromEntries(
        Object.entries(value.env).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      )
    : cloneConfig(defaults.env);
  const localProfiles = normalizeLocalTerminalProfiles(value.localProfiles);
  const systemProfileOverrides = normalizeSystemTerminalProfileOverrides(
    value.systemProfileOverrides
  );
  const sshProfileGroups = normalizeSshProfileGroups(value.sshProfileGroups);
  const sshProfileGroupMap = normalizeStringRecord(value.sshProfileGroupMap);
  // A pre-card installation already has a preferred classic layout.
  const viewMode =
    value.viewMode === 'classic' || value.viewMode === 'cards'
      ? value.viewMode
      : value.viewMode === undefined && value.layoutMode === layoutMode
        ? 'classic'
        : defaults.viewMode;
  const profileCardPlacements: Record<string, AppCardPlacement> = {};
  if (isRecord(value.profileCardPlacements)) {
    for (const [key, raw] of Object.entries(value.profileCardPlacements)) {
      if (!/^profile:(local|ssh):.+$/.test(key)) continue;
      const placement = normalizeCardPlacement(raw);
      if (placement) profileCardPlacements[key] = placement;
    }
  }

  return {
    defaultProfileId,
    defaultCwd,
    env,
    localProfiles,
    systemProfileOverrides,
    sshProfileGroups,
    sshProfileGroupMap,
    rendererMode,
    viewMode,
    profileCardPlacements,
    layoutMode,
    enableBell,
    enableSixel,
    detachToWindowByDefault,
    sshReconnectMaxAttempts,
    colorSchemeId,
    viewportBgType,
    viewportBgColor,
    viewportBgImage,
    viewportBgVideo,
    viewportBgStyle,
  };
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && entry[0].trim().length > 0
    )
  );
}

function normalizeSshProfileGroups(value: unknown): TerminalSshProfileGroupConfig[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const groups: TerminalSshProfileGroupConfig[] = [];
  const seenIds = new Set<string>();
  const now = Date.now();

  for (const item of value) {
    if (!isRecord(item)) {
      continue;
    }

    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    if (!id || !label || seenIds.has(id)) {
      continue;
    }

    seenIds.add(id);
    const parentId = typeof item.parentId === 'string' ? item.parentId.trim() : '';
    const sortOrder = Number.isFinite(Number(item.sortOrder))
      ? Math.max(0, Math.round(Number(item.sortOrder)))
      : groups.length;
    const createdAt = Number.isFinite(Number(item.createdAt))
      ? Math.max(0, Math.round(Number(item.createdAt)))
      : now + groups.length;
    groups.push({
      id,
      label,
      parentId: parentId || undefined,
      sortOrder,
      createdAt,
    });
  }

  const validIds = new Set(groups.map((group) => group.id));
  return groups
    .map((group) =>
      group.parentId && !validIds.has(group.parentId) ? { ...group, parentId: undefined } : group
    )
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder || a.createdAt - b.createdAt || a.label.localeCompare(b.label)
    );
}

function normalizeLocalTerminalProfiles(value: unknown): LocalTerminalProfileConfig[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const profiles: LocalTerminalProfileConfig[] = [];
  const seenIds = new Set<string>();

  for (const item of value) {
    if (!isRecord(item)) {
      continue;
    }

    const rawId = typeof item.id === 'string' ? item.id.trim() : '';
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    const command = typeof item.command === 'string' ? item.command.trim() : '';
    const id = rawId.startsWith('local:') ? rawId : `local:${rawId}`;
    if (!rawId || !label || !command || seenIds.has(id)) {
      continue;
    }

    seenIds.add(id);
    profiles.push({
      id,
      label,
      command,
      args: normalizeStringArray(item.args),
      cwd: typeof item.cwd === 'string' ? item.cwd.trim() : '',
      env: normalizeStringRecord(item.env),
      configFilePath: typeof item.configFilePath === 'string' ? item.configFilePath.trim() : '',
      background: normalizeTerminalBackground(
        item.appearance && isRecord(item.appearance)
          ? (item.appearance.background ?? item.background)
          : item.background
      ),
      icon: typeof item.icon === 'string' ? item.icon.trim() : '',
      admin: item.admin === true,
      appearance: normalizeTerminalProfileAppearance(
        item.appearance,
        normalizeTerminalBackground(item.background)
      ),
    });
  }

  return profiles;
}

function normalizeTerminalProfileAppearance(
  value: unknown,
  fallbackBackground: TerminalBackgroundConfig
) {
  const appearance = isRecord(value) ? value : {};
  const hasConfiguredBackground = Boolean(
    fallbackBackground.color || fallbackBackground.image || fallbackBackground.video
  );
  return {
    fontFamily: typeof appearance.fontFamily === 'string' ? appearance.fontFamily : '',
    fontSize: Number.isFinite(Number(appearance.fontSize))
      ? Math.max(8, Math.min(48, Number(appearance.fontSize)))
      : 14,
    fontWeight: Number.isFinite(Number(appearance.fontWeight))
      ? Math.max(100, Math.min(900, Math.round(Number(appearance.fontWeight) / 100) * 100))
      : 400,
    backgroundMode: (appearance.backgroundMode === 'profile' ||
    appearance.backgroundMode === 'global'
      ? appearance.backgroundMode
      : hasConfiguredBackground
        ? 'profile'
        : 'global') as 'global' | 'profile',
    background: normalizeTerminalBackground(appearance.background ?? fallbackBackground),
  };
}

function normalizeSystemTerminalProfileOverrides(value: unknown): LocalTerminalProfileConfig[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item): LocalTerminalProfileConfig[] => {
    if (!isRecord(item)) return [];
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    const command = typeof item.command === 'string' ? item.command.trim() : '';
    if (!id || id.startsWith('local:') || !label || !command || seen.has(id)) return [];
    seen.add(id);
    const background = normalizeTerminalBackground(
      isRecord(item.appearance) ? (item.appearance.background ?? item.background) : item.background
    );
    const appearance = isRecord(item.appearance) ? item.appearance : {};
    return [
      {
        id,
        label,
        command,
        args: normalizeStringArray(item.args),
        cwd: typeof item.cwd === 'string' ? item.cwd.trim() : '',
        env: normalizeStringRecord(item.env),
        configFilePath: typeof item.configFilePath === 'string' ? item.configFilePath.trim() : '',
        background,
        icon: typeof item.icon === 'string' ? item.icon.trim() : '',
        admin: item.admin === true,
        appearance: {
          fontFamily: typeof appearance.fontFamily === 'string' ? appearance.fontFamily : '',
          fontSize: Number.isFinite(Number(appearance.fontSize))
            ? Math.max(8, Math.min(48, Number(appearance.fontSize)))
            : 14,
          fontWeight: Number.isFinite(Number(appearance.fontWeight))
            ? Math.max(100, Math.min(900, Math.round(Number(appearance.fontWeight) / 100) * 100))
            : 400,
          backgroundMode:
            appearance.backgroundMode === 'profile' || appearance.backgroundMode === 'global'
              ? appearance.backgroundMode
              : background.color || background.image || background.video
                ? 'profile'
                : 'global',
          background: normalizeTerminalBackground(appearance.background ?? background),
        },
      },
    ];
  });
}
function normalizeTerminalBackground(value: unknown): TerminalBackgroundConfig {
  if (!isRecord(value)) {
    return {
      type: 'color',
      color: '',
      image: '',
      video: '',
      style: {},
    };
  }

  const type = value.type === 'image' || value.type === 'video' ? value.type : 'color';
  const style = normalizeBackgroundStyle(value.style);
  return {
    type,
    color: typeof value.color === 'string' ? value.color : '',
    image: normalizeInlineMedia(value.image),
    video: normalizeInlineMedia(value.video),
    style,
  };
}

function normalizeAppearance(value: unknown): AppAppearanceConfig {
  const defaults = createDefaultAppConfig().appearance;
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  return {
    theme: normalizeTheme(value.theme),
    surfaceMode: normalizeSurfaceMode(value.surfaceMode),
    liquidGlassBackground: normalizeLiquidGlassBackground(value.liquidGlassBackground),
    motionPreference:
      value.motionPreference === 'reduced' || value.motionPreference === 'system'
        ? value.motionPreference
        : defaults.motionPreference,
    windowOpacity: normalizeWindowOpacity(value.windowOpacity, defaults.windowOpacity),
    cardRadius: normalizeCardRadius(value.cardRadius),
    language: normalizeLanguage(value.language),
    fontFamily: normalizeFontFamily(value.fontFamily),
    codeFontFamily: normalizeFontFamily(value.codeFontFamily),
    baseFontSize: normalizeBaseFontSize(value.baseFontSize),
    splashAnimationMode: value.splashAnimationMode === 'specific' ? 'specific' : 'random',
    splashAnimationId:
      typeof value.splashAnimationId === 'string' &&
      /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(value.splashAnimationId.trim())
        ? value.splashAnimationId.trim().slice(0, 128)
        : defaults.splashAnimationId,
  };
}

function normalizePlugins(value: unknown): AppPluginsConfig {
  const defaults = createDefaultAppConfig().plugins;
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  const unloadAfterMinutes = Number.isFinite(Number(value.unloadAfterMinutes))
    ? Math.max(0, Math.round(Number(value.unloadAfterMinutes)))
    : defaults.unloadAfterMinutes;

  return {
    unloadAfterMinutes,
    items: normalizePluginItems(value.items),
    networkWhitelist: normalizeStringList(value.networkWhitelist),
    networkIpWhitelist: normalizeStringList(value.networkIpWhitelist),
  };
}

function normalizeTools(value: unknown): AppToolsConfig {
  const defaults = createDefaultAppConfig().tools;
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  return {
    ffmpegPath: typeof value.ffmpegPath === 'string' ? value.ffmpegPath : defaults.ffmpegPath,
    androidToolchainPath:
      typeof value.androidToolchainPath === 'string'
        ? value.androidToolchainPath
        : defaults.androidToolchainPath,
  };
}

export function normalizeAndroidInput(value: unknown): AndroidInputConfig {
  const defaults = createDefaultAndroidInputConfig();
  if (!isRecord(value)) return cloneConfig(defaults);

  const numberInRange = (key: keyof AndroidInputConfig, min: number, max: number) => {
    const candidate = Number(value[key]);
    return Number.isFinite(candidate)
      ? Math.min(max, Math.max(min, Math.round(candidate)))
      : (defaults[key] as number);
  };
  const placement: AndroidInputPlacement =
    value.placement === 'left' || value.placement === 'top' || value.placement === 'bottom'
      ? value.placement
      : 'right';
  const shortcut =
    typeof value.toggleShortcut === 'string' &&
    /^[A-Za-z][A-Za-z0-9+ ]{0,63}$/.test(value.toggleShortcut.trim())
      ? value.toggleShortcut.trim()
      : defaults.toggleShortcut;

  return {
    deviceSerial:
      typeof value.deviceSerial === 'string'
        ? value.deviceSerial.trim().slice(0, 256)
        : defaults.deviceSerial,
    placement,
    androidWidth: numberInRange('androidWidth', 320, 16384),
    androidHeight: numberInRange('androidHeight', 320, 16384),
    edgeDelayMs: numberInRange('edgeDelayMs', 0, 5000),
    edgeThresholdPx: numberInRange('edgeThresholdPx', 1, 100),
    toggleShortcut: shortcut,
    preserveWinKey:
      typeof value.preserveWinKey === 'boolean' ? value.preserveWinKey : defaults.preserveWinKey,
    preserveAltTab:
      typeof value.preserveAltTab === 'boolean' ? value.preserveAltTab : defaults.preserveAltTab,
    preserveVolumeKeys:
      typeof value.preserveVolumeKeys === 'boolean'
        ? value.preserveVolumeKeys
        : defaults.preserveVolumeKeys,
  };
}

function normalizeWebScriptRule(value: unknown): WebScriptRule | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id : '';
  const name = typeof value.name === 'string' ? value.name : '';
  const domainPattern = typeof value.domainPattern === 'string' ? value.domainPattern : '';
  const type =
    value.type === 'js' || value.type === 'css' || value.type === 'html' ? value.type : 'js';
  const content = typeof value.content === 'string' ? value.content : '';
  const enabled = typeof value.enabled === 'boolean' ? value.enabled : true;
  const builtin = typeof value.builtin === 'boolean' ? value.builtin : false;
  if (!id || !name || !domainPattern) return null;
  return { id, name, domainPattern, type, content, enabled, builtin };
}

function normalizeChromeExtension(value: unknown): ChromeExtensionRecord | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id : '';
  const name = typeof value.name === 'string' ? value.name : '';
  const version = typeof value.version === 'string' ? value.version : '0.0.0';
  const description = typeof value.description === 'string' ? value.description : '';
  const extPath = typeof value.path === 'string' ? value.path : '';
  const enabled = typeof value.enabled === 'boolean' ? value.enabled : true;
  const installedAt = typeof value.installedAt === 'number' ? value.installedAt : Date.now();
  if (!id || !extPath) return null;
  return { id, name, version, description, path: extPath, enabled, installedAt };
}

function normalizeWeb(value: unknown): AppWebConfig {
  const defaults = createDefaultAppConfig().web;
  if (!isRecord(value)) {
    return cloneConfig(defaults);
  }

  const security = isRecord(value.security)
    ? {
        whitelist: Array.isArray((value.security as any).whitelist)
          ? (value.security as any).whitelist.filter((s: unknown) => typeof s === 'string')
          : [],
        blacklist: Array.isArray((value.security as any).blacklist)
          ? (value.security as any).blacklist.filter((s: unknown) => typeof s === 'string')
          : [],
      }
    : cloneConfig(defaults.security);

  const scripts: WebScriptRule[] = [];
  if (Array.isArray(value.scripts)) {
    for (const item of value.scripts) {
      const rule = normalizeWebScriptRule(item);
      if (rule) scripts.push(rule);
    }
  }

  const keepAliveDomains: string[] = Array.isArray(value.keepAliveDomains)
    ? (value.keepAliveDomains as unknown[]).filter((s): s is string => typeof s === 'string')
    : [];

  const chromeExtensions: ChromeExtensionRecord[] = [];
  if (Array.isArray(value.chromeExtensions)) {
    for (const item of value.chromeExtensions) {
      const ext = normalizeChromeExtension(item);
      if (ext) chromeExtensions.push(ext);
    }
  }

  return { security, scripts, keepAliveDomains, chromeExtensions };
}

function normalizeMusicConfig(value: unknown): AppMusicConfig {
  const music = isRecord(value) ? value : {};
  const quality = music.preferredQuality;
  return {
    audioEngine: music.audioEngine === 'chromium' ? 'chromium' : 'native',
    preferredQuality:
      quality === 'high' || quality === 'lossless' || quality === 'hires' ? quality : 'standard',
    dsp: normalizeMusicDspConfig(music.dsp),
  };
}

function normalizeAppConfig(value: unknown): AppConfig {
  const defaults = createDefaultAppConfig();
  if (!isRecord(value)) {
    return defaults;
  }

  return {
    version: defaults.version,
    appearance: normalizeAppearance(value.appearance),
    pageManagement: normalizePageManagement(value.pageManagement),
    features: normalizeFeatures(value.features),
    shortcuts: normalizeShortcuts(value.shortcuts),
    plugins: normalizePlugins(value.plugins),
    tools: normalizeTools(value.tools),
    androidInput: normalizeAndroidInput(value.androidInput),
    music: normalizeMusicConfig(value.music),
    web: normalizeWeb(value.web),
  };
}

function mergeConfig(current: AppConfig, patch: AppConfigPatch): AppConfig {
  const next: AppConfig = {
    version: current.version,
    appearance: normalizeAppearance({
      ...current.appearance,
      ...(patch.appearance ?? {}),
    }),
    pageManagement: normalizePageManagement(patch.pageManagement, current.pageManagement),
    features: {
      settings: normalizeSettingsFeature({
        ...current.features.settings,
        ...(patch.features?.settings ?? {}),
        tabs: {
          ...current.features.settings.tabs,
          ...(patch.features?.settings?.tabs ?? {}),
        },
      }),
      terminal: normalizeTerminalFeature({
        ...current.features.terminal,
        ...(patch.features?.terminal ?? {}),
      }),
      multiDeviceClipboard: normalizeMultiDeviceClipboardFeature({
        ...current.features.multiDeviceClipboard,
        ...(patch.features?.multiDeviceClipboard ?? {}),
      }),
      knowledge: normalizeKnowledgeFeature({
        ...current.features.knowledge,
        ...(patch.features?.knowledge ?? {}),
        quickNote: {
          ...current.features.knowledge.quickNote,
          ...(patch.features?.knowledge?.quickNote ?? {}),
        },
      }),
      quickLaunch: normalizeQuickLaunchFeature({
        ...current.features.quickLaunch,
        ...(patch.features?.quickLaunch ?? {}),
      }),
    },
    shortcuts: normalizeShortcuts({
      ...current.shortcuts,
      internal: {
        ...current.shortcuts.internal,
        ...(patch.shortcuts?.internal ?? {}),
      },
      system: {
        ...current.shortcuts.system,
        ...(patch.shortcuts?.system ?? {}),
      },
    }),
    plugins: {
      unloadAfterMinutes: patch.plugins?.unloadAfterMinutes ?? current.plugins.unloadAfterMinutes,
      items: cloneConfig(current.plugins.items),
      networkWhitelist: patch.plugins?.networkWhitelist ?? [...current.plugins.networkWhitelist],
      networkIpWhitelist: patch.plugins?.networkIpWhitelist ?? [
        ...current.plugins.networkIpWhitelist,
      ],
    },
    tools: {
      ...current.tools,
      ...(patch.tools ?? {}),
    },
    androidInput: normalizeAndroidInput({
      ...current.androidInput,
      ...(patch.androidInput ?? {}),
    }),
    music: current.music,
    web: patch.web
      ? {
          security: {
            ...current.web.security,
            ...(patch.web.security ?? {}),
          },
          scripts: patch.web.scripts ?? cloneConfig(current.web.scripts),
          keepAliveDomains: patch.web.keepAliveDomains ?? cloneConfig(current.web.keepAliveDomains),
          chromeExtensions: patch.web.chromeExtensions ?? cloneConfig(current.web.chromeExtensions),
        }
      : cloneConfig(current.web),
  };

  if (patch.plugins?.items) {
    for (const [pluginId, pluginConfig] of Object.entries(patch.plugins.items)) {
      next.plugins.items[pluginId] = isRecord(pluginConfig) ? cloneConfig(pluginConfig) : {};
    }
  }

  return normalizeAppConfig(next);
}

export class AppConfigManager {
  private config: AppConfig = createDefaultAppConfig();
  private initialized = false;
  private diskWrite = Promise.resolve();
  private readonly listeners = new Set<AppConfigChangeListener>();

  async initialize() {
    if (this.initialized) {
      return;
    }

    await fs.ensureDir(path.dirname(APP_CONFIG_FILE));
    const diskConfig = await this.readConfigFromDisk();
    const { shortcuts, shouldPersist } = await this.readShortcutConfigFromDb();
    this.config = normalizeAppConfig({
      ...diskConfig,
      shortcuts,
    });
    if (shouldPersist) {
      await this.writeShortcutConfigToDb(this.config.shortcuts);
    }
    this.initialized = true;
  }

  getCachedConfig(): AppConfig {
    return cloneConfig(this.config);
  }

  getMusicConfig(): AppMusicConfig {
    return cloneConfig(this.config.music);
  }

  async updateMusicConfig(patch: Partial<AppMusicConfig>): Promise<AppMusicConfig> {
    if (!this.initialized) await this.initialize();
    this.config = { ...this.config, music: normalizeMusicConfig({ ...this.config.music, ...patch }) };
    await this.persist();
    return this.getMusicConfig();
  }

  async getConfig(): Promise<AppConfig> {
    if (!this.initialized) {
      await this.initialize();
    }

    return this.getCachedConfig();
  }

  async updateConfig(patch: AppConfigPatch): Promise<AppConfig> {
    if (!this.initialized) {
      await this.initialize();
    }

    this.config = mergeConfig(this.config, patch);
    await this.persist(patch);
    this.emitChange(patch);
    return this.getCachedConfig();
  }

  subscribe(listener: AppConfigChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async listLocalFonts(webContents?: WebContents): Promise<LocalFontOption[]> {
    const fallback = [getSystemDefaultFontOption()];
    if (!webContents || webContents.isDestroyed()) {
      const families = await listWindowsFontFamilies();
      return [...fallback, ...families.map((family) => ({ label: family, value: family }))];
    }

    try {
      const payload = await webContents.executeJavaScript(
        `
        (async () => {
          if (typeof window.queryLocalFonts !== 'function') {
            return [];
          }

          try {
            const fonts = await window.queryLocalFonts();
            const familyNames = Array.from(new Set(
              fonts
                .map((font) => typeof font.family === 'string' ? font.family.trim() : '')
                .filter(Boolean)
            )).sort((a, b) => a.localeCompare(b));

            return familyNames.map((family) => ({
              label: family,
              value: family,
            }));
          } catch {
            return [];
          }
        })();
      `,
        true
      );

      if (!Array.isArray(payload) || payload.length === 0) {
        const families = await listWindowsFontFamilies();
        return [...fallback, ...families.map((family) => ({ label: family, value: family }))];
      }

      return [getSystemDefaultFontOption(), ...payload];
    } catch {
      const families = await listWindowsFontFamilies();
      return [...fallback, ...families.map((family) => ({ label: family, value: family }))];
    }
  }

  private async readConfigFromDisk(): Promise<AppConfig> {
    if (!(await fs.pathExists(APP_CONFIG_FILE))) {
      const defaults = createDefaultAppConfig();
      await fs.writeJSON(APP_CONFIG_FILE, this.serializeConfigForDisk(defaults), { spaces: 2 });
      return defaults;
    }

    let payload: unknown;
    try {
      payload = await fs.readJSON(APP_CONFIG_FILE);
    } catch (error) {
      const backupPath = `${APP_CONFIG_FILE}.broken-${Date.now()}.json`;
      try {
        await fs.copy(APP_CONFIG_FILE, backupPath, { overwrite: true });
      } catch {
        // ignore backup errors and continue restoring defaults
      }

      const defaults = createDefaultAppConfig();
      await fs.writeJSON(APP_CONFIG_FILE, this.serializeConfigForDisk(defaults), { spaces: 2 });
      console.error('Failed to parse app config. Restored defaults.', error);
      return defaults;
    }

    let normalized: AppConfig;
    try {
      normalized = normalizeAppConfig(payload);
    } catch (error) {
      console.error(
        'Failed to normalize app config. Keeping parsed settings file untouched.',
        error
      );
      throw error;
    }

    try {
      await fs.writeJSON(APP_CONFIG_FILE, this.serializeConfigForDisk(normalized), { spaces: 2 });
    } catch (error) {
      console.error(
        'Failed to write normalized app config. Keeping parsed settings in memory.',
        error
      );
    }

    return normalized;
  }

  private async persist(patch?: AppConfigPatch) {
    const payload = this.serializeConfigForDisk(this.config);
    const diskWrite = this.diskWrite.then(() => fs.writeJSON(APP_CONFIG_FILE, payload, { spaces: 2 }));
    this.diskWrite = diskWrite.catch((): void => undefined);
    const tasks: Array<Promise<unknown>> = [diskWrite];

    if (patch?.shortcuts) {
      tasks.push(this.writeShortcutConfigToDb(this.config.shortcuts));
    }

    await Promise.all(tasks);
  }

  private serializeConfigForDisk(config: AppConfig) {
    // 浅拷贝并移除 shortcuts（shortcuts 持久化到数据库），
    // 避免对整个配置做深拷贝（可能包含大 base64 背景图数据）
    const payload = { ...config } as AppConfig & { shortcuts?: AppShortcutsConfig };
    delete payload.shortcuts;
    return payload;
  }

  private async readShortcutConfigFromDb(): Promise<{
    shortcuts: AppShortcutsConfig;
    shouldPersist: boolean;
  }> {
    const defaults = createDefaultAppConfig().shortcuts;
    if (!dbManager.isInitialized()) {
      return { shortcuts: cloneConfig(defaults), shouldPersist: false };
    }

    try {
      const payload = await dbManager.getDatabase().getSettingValue(SHORTCUTS_SETTING_KEY);
      return {
        shortcuts: normalizeShortcuts(JSON.parse(payload)),
        shouldPersist: false,
      };
    } catch {
      return {
        shortcuts: cloneConfig(defaults),
        shouldPersist: true,
      };
    }
  }

  private async writeShortcutConfigToDb(shortcuts: AppShortcutsConfig) {
    if (!dbManager.isInitialized()) {
      return;
    }

    await dbManager
      .getDatabase()
      .upsertSetting(
        SHORTCUTS_SETTING_KEY,
        JSON.stringify(shortcuts),
        'Application shortcut settings'
      );
  }

  private emitChange(patch?: AppConfigPatch) {
    const snapshot = this.getCachedConfig();
    for (const listener of this.listeners) {
      try {
        listener(snapshot, patch);
      } catch (error) {
        console.error('AppConfig listener failed:', error);
      }
    }
  }
}

export const appConfigManager = new AppConfigManager();
