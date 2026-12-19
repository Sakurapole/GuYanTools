import type { PluginMarketplaceManagementApi } from './plugin_marketplace_management';
import type { PluginStateManagementApi } from './plugin_state_management';
import type { PluginRuntimeMetrics, PluginRuntimeMetricsApi } from './plugin_runtime_metrics';
import type {
  RemoteHostApi,
  PluginExtensionLocation,
  PluginExtensionItem,
  PluginExtensionContext,
  PluginExtensionContribution,
  PluginActivationPolicy,
  PluginCommandContext,
  PluginCommandContribution,
  PluginEventContribution,
  PluginMenuContribution,
  PluginSettingSchema,
  PluginWidgetContribution,
} from '@guyantools/plugin-sdk';
export type {
  PluginCommandContext,
  PluginCommandContribution,
  PluginEventContribution,
  PluginMenuContribution,
  PluginSettingSchema,
  PluginWidgetContribution,
} from '@guyantools/plugin-sdk';
import type {
  AndroidDevice,
  AndroidDeviceEvent,
  AndroidSession,
  AndroidSessionEvent,
} from './android-tools';

export type PluginTrustLevel = 'sandboxed' | 'trusted';
export type PluginRuntimeKind = 'ui' | 'worker' | 'hybrid' | 'host' | 'native-ui' | 'native-hybrid';
export type PluginWorkerRuntimeKind = 'browser' | 'utility' | 'pooled';
export type PluginLifecycleState =
  'discovered' | 'installed' | 'resolved' | 'enabled' | 'disabled' | 'errored' | 'incompatible';

export type PluginPermission =
  | 'workspace.read'
  | 'data.user.read'
  | 'data.project.read'
  | 'data.project.write'
  | 'data.settings.read'
  | 'data.settings.write'
  | 'storage.self'
  | 'navigation.open'
  | 'ui.contribute'
  | 'ui.native-window'
  | 'process.execute'
  | 'commands.execute'
  | 'system.dialog'
  | 'system.clipboard'
  | 'system.notifications'
  | 'system.shortcuts'
  | 'background.resident'
  | 'settings.self'
  | 'background.run'
  | 'network.fetch'
  | 'downloads.manage'
  | 'jobs.manage'
  | 'files.read'
  | 'files.write'
  | 'tools.ffmpeg'
  | 'media.playback'
  | 'media.preview'
  | 'media.transcode'
  | 'media.tag'
  | 'secrets.self'
  | 'observability.logs'
  | 'models.execute'
  | 'android.devices.read'
  | 'android.sessions.read'
  | 'android.sessions.control'
  | 'android.audio.playback'
  | 'android.otg.control'
  | 'android.fastboot.read'
  | 'android.fastboot.reboot';

export type PluginCapabilityDeclaration =
  import('@guyantools/plugin-sdk').PluginCapabilityDeclaration;
export type PluginCapabilityDependency =
  import('@guyantools/plugin-sdk').PluginCapabilityDependency;

export type PluginPageOpenMode = 'main' | 'window' | 'both';
export type PluginPageOpenPreference = 'inherit' | 'main' | 'window';
export interface PluginPageOpenTarget {
  mode: 'main' | 'window';
  routePath: string;
  windowId?: string;
}

export type PluginWindowContribution = import('@guyantools/plugin-sdk').PluginWindowContribution;

export interface PluginPageContribution {
  id: string;
  title: string;
  routePath?: string;
  icon?: string;
  description?: string;
  openMode?: PluginPageOpenMode;
}

export interface PluginShortcutContribution {
  id: string;
  accelerator: string;
  commandId: string;
}

export interface PluginBackgroundTaskContribution {
  id: string;
  title: string;
  schedule?: string;
  event?: string;
}

export type PluginKnowledgeEditorCapability = 'open' | 'edit' | 'save' | 'export' | 'derive';

export interface PluginKnowledgeEditorFormatContribution {
  id: string;
  displayName: string;
  extensions: string[];
  mimeTypes?: string[];
  signatures?: string[];
}

export interface PluginKnowledgeEditorContribution {
  id: string;
  title: string;
  description?: string;
  pageId: string;
  workerRequired: boolean;
  formats: PluginKnowledgeEditorFormatContribution[];
  capabilities: PluginKnowledgeEditorCapability[];
}

export interface PluginContributes {
  pages?: PluginPageContribution[];
  windows?: PluginWindowContribution[];
  widgets?: PluginWidgetContribution[];
  commands?: PluginCommandContribution[];
  events?: PluginEventContribution[];
  extensions?: PluginExtensionContribution[];
  aiTools?: import('@guyantools/plugin-sdk').PluginAiToolContribution[];
  quickLaunch?: import('@guyantools/plugin-sdk').PluginQuickLaunchContribution[];
  menus?: PluginMenuContribution[];
  shortcuts?: PluginShortcutContribution[];
  backgroundTasks?: PluginBackgroundTaskContribution[];
  knowledgeEditors?: PluginKnowledgeEditorContribution[];
}

export interface PluginModelRuntime {
  pythonVersion: string;
  entry: string;
  dependencies: {
    common: string[];
    cpu: string[];
    cuda: string[];
    indexUrls?: { cpu?: string; cuda?: string };
    profiles?: import('./plugin_model').ModelDependencyProfile[];
  };
}

export interface PluginNativeUiDeclaration {
  backend: 'slint' | 'wgpu' | 'gpui';
  protocolVersion: number;
  tokensVersion: string;
  entry: Record<string, string>;
  windows: Array<{
    id: string;
    role: 'desktop-widget' | 'overlay' | 'tool-window';
    alwaysOnTop?: boolean;
    frameless?: boolean;
    transparent?: boolean;
    clickThrough?: boolean;
    persistBounds?: boolean;
  }>;
}

export interface PluginManifest extends PluginActivationPolicy {
  schemaVersion: '1.0' | '1.1';
  id: string;
  name: string;
  version: string;
  displayName: string;
  description: string;
  pluginApiVersion: string;
  uiApiVersion?: string;
  hostVersionRange: string;
  trustLevel: PluginTrustLevel;
  runtime: PluginRuntimeKind;
  /**
   * How the worker entry is hosted.
   * - browser: sandboxed WebContentsView (legacy default)
   * - pooled: a host-approved, DOM-free execution module
   * - utility: internal host services only
   */
  workerRuntime?: PluginWorkerRuntimeKind;
  executionApiVersion?: 1;
  entry: {
    ui?: string;
    worker?: string;
  };
  ui?: {
    theme: 'guyantools';
    components: string;
    showDevToolsButton?: boolean;
  };
  permissions: PluginPermission[];
  capabilities: PluginCapabilityDeclaration[];
  contributes: PluginContributes;
  settings?: Record<string, PluginSettingSchema>;
  modelRuntime?: PluginModelRuntime;
  nativeUi?: PluginNativeUiDeclaration;
  bundledProcesses?: import('@guyantools/plugin-sdk').BundledProcesses;
  /** Capabilities this plugin expects other enabled plugins to provide. */
  dependencies?: PluginCapabilityDependency[];
}

export interface ResolvedPluginEntryPaths {
  ui?: string;
  worker?: string;
  native?: Record<string, string>;
}

export interface PluginInstallSource {
  /** Host-issued digest of the user-confirmed package. Never read from the manifest. */
  processApproval?: string;
  type: 'git' | 'marketplace' | 'local' | 'builtin' | 'npm';
  value?: string;
  url?: string;
  marketplaceId?: string;
  pluginId?: string;
  ref?: string;
  refType?: 'branch' | 'tag' | 'commit';
  resolvedCommit?: string;
}

export type PluginInstallPhase =
  | 'resolving-marketplace'
  | 'cloning'
  | 'validating'
  | 'activating'
  | 'registering'
  | 'completed'
  | 'failed';

/**
 * Installation milestones originate exclusively from the host lifecycle.
 * Plugins cannot write to this channel or provide their own progress values.
 */
export interface PluginInstallProgress {
  phase: PluginInstallPhase;
  progress: number;
  pluginId?: string;
  error?: string;
}

export interface MarketplacePluginSummary {
  id: string;
  name: string;
  version: string;
  description?: string;
  repository: string;
  ref: string;
  refType: 'branch' | 'tag' | 'commit';
  resolvedCommit: string;
  manifestSha256?: string;
  hostVersionRange?: string;
  permissions?: PluginPermission[];
  capabilities?: PluginCapabilityDeclaration[];
  packageSha256?: string;
  signature?: {
    algorithm: 'ed25519';
    publicKey: string;
    signature: string;
    signedAt: string;
  };
}

export interface MarketplaceCatalog {
  schemaVersion: '1.0';
  marketplaceId: string;
  name: string;
  plugins: MarketplacePluginSummary[];
  generatedAt?: string;
  signature?: {
    algorithm: 'ed25519';
    publicKey: string;
    signature: string;
    signedAt: string;
  };
}

export interface MarketplaceCacheRecord {
  marketplaceId: string;
  url: string;
  ref: string;
  catalog: MarketplaceCatalog;
  catalogSha256: string;
  refreshedAt: string;
  fromCache?: boolean;
}

export interface PluginRuntimeContext {
  widget?: { widgetId: string; instanceId: string; colSpan: number; rowSpan: number };
  pluginId: string;
  pageId?: string;
  trustLevel: PluginTrustLevel;
  runtime: PluginRuntimeKind;
  permissions: PluginPermission[];
}

export interface PluginThemeDescriptor {
  mode: 'light' | 'dark';
  tokensVersion: string;
  tokenSnapshotId?: string;
}

export interface PluginDevSession {
  pluginId: string;
  rootPath: string;
  uiUrl: string;
  workerUrl?: string;
  host: '127.0.0.1';
  port: number;
  sessionToken: string;
  processId?: number;
  startedAt: string;
}

export interface InstalledPluginRecord {
  manifest: PluginManifest;
  enabled: boolean;
  status: PluginLifecycleState;
  installSource: PluginInstallSource;
  resolvedEntryPaths: ResolvedPluginEntryPaths;
  approvedPermissions: PluginPermission[];
  packageName?: string;
  localPath?: string;
  error?: string;
  consecutiveStartFailures?: number;
  signatureVerified?: boolean;
  signatureWarning?: string;
  installedAt: string;
  updatedAt: string;
  packageSha256?: string;
}

export interface PluginCapabilitySummary {
  workspace: string[];
  data: string[];
  storage: string[];
  navigation: string[];
  commands: string[];
  ui: string[];
  system: string[];
  observability: string[];
  network: string[];
  process: string[];
  downloads: string[];
  jobs: string[];
  files: string[];
  media: string[];
  models: string[];
  secrets: string[];
  android: string[];
}

export interface PluginPageDescriptor {
  pluginId: string;
  pageId: string;
  title: string;
  routePath: string;
  icon?: string;
  description?: string;
  trustLevel: PluginTrustLevel;
  showDevToolsButton?: boolean;
}

export interface PluginKnowledgeEditorDescriptor {
  pluginId: string;
  editorId: string;
  pageId: string;
  title: string;
  contribution: PluginKnowledgeEditorContribution;
}

/** Standalone tools can be opened by the user. Overlays require a host session. */
export function supportsStandaloneWindow(record: InstalledPluginRecord): boolean {
  const { manifest } = record;
  const windows = manifest.nativeUi?.windows;
  return (
    record.installSource.type === 'builtin' &&
    manifest.trustLevel === 'trusted' &&
    (manifest.runtime === 'native-ui' || manifest.runtime === 'native-hybrid') &&
    manifest.permissions.includes('ui.native-window') &&
    record.approvedPermissions.includes('ui.native-window') &&
    !!windows?.length &&
    windows.every(({ role }) => role === 'tool-window' || role === 'desktop-widget')
  );
}

/** A startup preference may only target a normal, user-facing plugin page. */
export function getPluginStartupPage(record: InstalledPluginRecord) {
  const { manifest } = record;
  if (
    (manifest.workerRuntime !== 'pooled' &&
      ((manifest.runtime !== 'ui' && manifest.runtime !== 'hybrid') || !manifest.entry.ui)) ||
    !manifest.permissions.includes('ui.contribute') ||
    !record.approvedPermissions.includes('ui.contribute')
  )
    return undefined;
  const pages = manifest.contributes.pages?.filter(
    (page) => !isEmbeddedOnlyPluginPage(record, page.id)
  );
  return pages?.find((page) => page.id === 'main') ?? pages?.[0];
}

export function getPluginPageRoutePath(pluginId: string, pageId: string): string {
  return `/plugins/runtime/${encodeURIComponent(pluginId)}/${encodeURIComponent(pageId)}`;
}

export function isEmbeddedOnlyPluginPage(record: InstalledPluginRecord, pageId: string): boolean {
  if (record.installSource?.type !== 'builtin') return false;
  return (record.manifest.contributes.knowledgeEditors ?? []).some(
    (editor) => editor.pageId === pageId
  );
}

export interface PluginHostSummary {
  sharedRuntimeOnly?: boolean;
  safeMode?: boolean;
  apiVersion: string;
  pluginDirectory: string;
  registryFile: string;
  capabilities: PluginCapabilitySummary;
}

export interface PluginViewportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PluginPermissionCopy {
  permission: PluginPermission;
  title: string;
  description: string;
  tier: 'default' | 'elevated' | 'builtin';
}

export interface PluginContributionsSummary {
  pages: PluginPageDescriptor[];
  widgets: Array<{ pluginId: string; pluginName: string; contribution: PluginWidgetContribution }>;
  windows?: Array<{ pluginId: string; pluginName: string; contribution: PluginWindowContribution }>;
  commands: Array<{ pluginId: string; contribution: PluginCommandContribution }>;
  menus: Array<{ pluginId: string; contribution: PluginMenuContribution }>;
  shortcuts: Array<{ pluginId: string; contribution: PluginShortcutContribution }>;
  backgroundTasks: Array<{ pluginId: string; contribution: PluginBackgroundTaskContribution }>;
  knowledgeEditors?: PluginKnowledgeEditorDescriptor[];
}

export interface PluginAuditEvent {
  pluginId: string;
  runtime: PluginRuntimeKind;
  operation: string;
  result: 'allowed' | 'denied';
  at?: string;
}

export interface PluginWidgetViewInput {
  pluginId: string;
  widgetId: string;
  instanceId: string;
  colSpan: number;
  rowSpan: number;
  bounds: PluginViewportBounds;
  clipBounds?: PluginViewportBounds;
  visible?: boolean;
  dragging?: boolean;
  overlayOpen?: boolean;
}

export interface PluginHostRuntimeMetrics extends PluginRuntimeMetrics {
  /** Logical cards share their worker and never count as processes. */
  remoteSessionCount: number;
}

export interface PluginHostApi
  extends
    PluginStateManagementApi,
    PluginRuntimeMetricsApi,
    PluginMarketplaceManagementApi,
    RemoteHostApi {
  mountRemotePage(input: {
    pluginId: string;
    pageId: string;
    width: number;
    height: number;
  }): Promise<string>;
  stopPluginPlayback(pluginId: string): Promise<void>;
  listPluginRuntimeMetrics: () => Promise<PluginHostRuntimeMetrics[]>;
  onWidgetUpdated: (
    listener: (target: { pluginId: string; widgetId: string; instanceId: string }) => void
  ) => () => void;
  mountWidget: (input: PluginWidgetViewInput) => Promise<void>;
  updateWidgetBounds: (input: PluginWidgetViewInput) => Promise<void>;
  unmountWidget: (instanceId: string) => Promise<void>;
  widgetVisibility: (
    pluginId: string,
    widgetId: string,
    instanceId: string,
    visible: boolean
  ) => Promise<void>;
  prepareDevelopmentDemo: () => Promise<InstalledPluginRecord>;
  getHostSummary: () => Promise<PluginHostSummary>;
  aiTools: import('./plugin_ai_tools').PluginAiToolsApi;
  workflows: import('./plugin_workflow').PluginWorkflowApi;
  listExtensions: (
    location: PluginExtensionLocation,
    context?: PluginExtensionContext
  ) => Promise<PluginExtensionItem[]>;
  executeExtension: (
    pluginId: string,
    id: string,
    location: PluginExtensionLocation,
    context?: PluginExtensionContext
  ) => Promise<void>;
  listPlugins: () => Promise<InstalledPluginRecord[]>;
  listPages: () => Promise<PluginPageDescriptor[]>;
  listContributions: () => Promise<PluginContributionsSummary>;
  listPluginJobs: (pluginId: string) => Promise<import('./plugin_media').JobRecord[]>;
  listNativeRuntimes: () => Promise<import('./native_runtime').NativeRuntimeHandleSummary[]>;
  controlNativeWindow: (
    pluginId: string,
    action: import('./native_runtime').NativeWindowAction
  ) => Promise<void>;
  onNativeRuntimesChanged: (
    listener: (runtimes: import('./native_runtime').NativeRuntimeHandleSummary[]) => void
  ) => () => void;
  openNativeWindow: (pluginId: string) => Promise<void>;
  openPluginWindow: (pluginId: string, windowId: string) => Promise<void>;
  resolvePluginPageTarget: (
    pluginId: string,
    pageId: string,
    preference?: PluginPageOpenPreference
  ) => Promise<PluginPageOpenTarget>;
  stopNativeRuntime: (pluginId: string) => Promise<void>;
  executeMenuCommand: (
    pluginId: string,
    menuId: string,
    context: PluginCommandContext
  ) => Promise<{ accepted: boolean; result?: unknown }>;
  executeWidgetCommand: (
    pluginId: string,
    widgetId: string,
    instanceId: string,
    trigger: 'load' | 'action',
    size: import('@guyantools/plugin-sdk').PluginWidgetSize,
    actionId?: string
  ) => Promise<{ accepted: boolean; result?: unknown }>;
  executePluginCommand: (
    pluginId: string,
    commandId: string,
    payload?: unknown
  ) => Promise<{ accepted: boolean; result?: unknown }>;
  listAuditEvents: (pluginId?: string) => Promise<PluginAuditEvent[]>;
  getPermissionCopy: () => Promise<PluginPermissionCopy[]>;
  getPluginDebugInfo: (pluginId: string) => Promise<{
    record: InstalledPluginRecord;
    audit: PluginAuditEvent[];
    contributions: PluginContributionsSummary;
    capabilities: Array<{
      pluginId: string;
      id: string;
      qualifiedId: string;
      kind: string;
      operations: string[];
    }>;
    consecutiveStartFailures: number;
  }>;
  getPluginSettings: (
    pluginId: string,
    scope?: import('@guyantools/plugin-sdk').PluginSettingScope
  ) => Promise<Record<string, unknown>>;
  resetPluginSetting: (
    pluginId: string,
    key: string,
    scope?: import('@guyantools/plugin-sdk').PluginSettingScope
  ) => Promise<void>;
  onPluginSettingChanged: (listener: (pluginId: string) => void) => () => void;
  setPluginSetting: (
    pluginId: string,
    key: string,
    value: unknown,
    scope?: import('@guyantools/plugin-sdk').PluginSettingScope
  ) => Promise<void>;
  installPluginFromPackage: (
    packageName: string,
    approvedPermissions?: PluginPermission[]
  ) => Promise<InstalledPluginRecord>;
  registerLocalPlugin: (
    inputPath: string,
    approvedPermissions?: PluginPermission[]
  ) => Promise<InstalledPluginRecord>;
  pickLocalPluginPath: () => Promise<string | null>;
  approvePermissions: (
    pluginId: string,
    approvedPermissions: PluginPermission[]
  ) => Promise<InstalledPluginRecord>;
  enablePlugin: (pluginId: string) => Promise<InstalledPluginRecord>;
  disablePlugin: (pluginId: string) => Promise<InstalledPluginRecord>;
  mountPage: (
    pluginId: string,
    pageId: string,
    bounds: PluginViewportBounds,
    knowledgeEditor?: {
      pageId: string;
      assetId: string;
      editorId: string;
      formatId: string;
    }
  ) => Promise<void>;
  mountKnowledgeEditor: (input: PluginKnowledgeEditorViewInput) => Promise<{ mountId: string }>;
  updateKnowledgeEditorView: (
    mountId: string,
    bounds: PluginViewportBounds,
    visible: boolean
  ) => Promise<void>;
  unmountKnowledgeEditor: (mountId: string) => Promise<void>;
  getKnowledgeEditorDirty: (mountId: string) => Promise<boolean>;
  onKnowledgeEditorDirty: (listener: (mountId: string, dirty: boolean) => void) => () => void;
  onStartupPages: (listener: (pages: PluginPageDescriptor[]) => void) => () => void;
  onContributionsChanged: (listener: () => void) => () => void;
  updateMountedPageBounds: (bounds: PluginViewportBounds) => Promise<void>;
  unmountPage: (pluginId?: string, pageId?: string) => Promise<void>;
  openDevTools: (pluginId: string, pageId: string) => Promise<void>;
  listMarketplaces: () => Promise<MarketplaceCacheRecord[]>;
  refreshMarketplace: (input: {
    id: string;
    url: string;
    ref: string;
  }) => Promise<MarketplaceCacheRecord>;
  searchMarketplace: (query: string) => Promise<MarketplacePluginSummary[]>;
  onInstallProgress: (listener: (progress: PluginInstallProgress) => void) => () => void;
  installFromGit: (input: {
    url: string;
    ref: string;
    refType: 'branch' | 'tag' | 'commit';
    expected?: Pick<MarketplacePluginSummary, 'id' | 'version' | 'resolvedCommit'>;
    approvedPermissions?: PluginPermission[];
  }) => Promise<InstalledPluginRecord>;
  installFromMarketplace: (
    marketplaceId: string,
    pluginId: string,
    approvedPermissions: PluginPermission[]
  ) => Promise<InstalledPluginRecord>;
  updatePlugin: (
    pluginId: string,
    approvedPermissions?: PluginPermission[]
  ) => Promise<InstalledPluginRecord>;
  rollbackPlugin: (pluginId: string) => Promise<InstalledPluginRecord>;
  uninstallPlugin: (pluginId: string) => Promise<void>;
  listDevSessions: () => Promise<PluginDevSession[]>;
  connectDevSession: (session: PluginDevSession) => Promise<PluginDevSession>;
  connectDevSessionFromFile: (rootPath: string) => Promise<PluginDevSession>;
  disconnectDevSession: (pluginId: string) => Promise<void>;
}

export interface PluginKnowledgeEditorViewInput {
  pluginId: string;
  pageId: string;
  editorId: string;
  formatId: string;
  knowledgePageId: string;
  assetId: string;
  bounds: PluginViewportBounds;
}

export interface PluginRuntimeStorageApi {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<void>;
}

export interface PluginRuntimeApi {
  process: import('@guyantools/plugin-sdk').PluginProcessApi;
  i18n: import('@guyantools/plugin-sdk').PluginRuntimeApi['i18n'];
  widgets: import('@guyantools/plugin-sdk').PluginRuntimeApi['widgets'];
  getContext: () => Promise<PluginRuntimeContext>;
  lifecycle: { ready: () => Promise<void> };
  models: import('./plugin_model').ModelRuntimeApi;
  workspace: {
    getCurrent: () => Promise<{ workspaceKey: string; name: string }>;
  };
  data: import('@guyantools/plugin-sdk').PluginRuntimeApi['data'];
  storage: import('@guyantools/plugin-sdk').PluginRuntimeApi['storage'];
  events: import('@guyantools/plugin-sdk').PluginRuntimeApi['events'];
  settings: import('@guyantools/plugin-sdk').PluginRuntimeApi['settings'];
  navigation: {
    openRoute: (route: string) => Promise<void>;
  };
  ui: {
    getPages: () => Promise<PluginPageDescriptor[]>;
    getTheme: () => Promise<PluginThemeDescriptor>;
    onThemeChanged: (listener: (theme: PluginThemeDescriptor) => void) => () => void;
  };
  system: {
    getCapabilities: () => Promise<PluginCapabilitySummary['system']>;
    requestClipboardText: () => Promise<string | null>;
    showNotification: (payload: import('./notification').NotificationPayload) => Promise<void>;
    openExternal: (url: string) => Promise<void>;
  };
  logger: {
    info: (message: string, meta?: unknown) => Promise<void>;
    error: (message: string, meta?: unknown) => Promise<void>;
  };
  network: {
    fetch: (
      input: import('./plugin_media').NetworkRequest
    ) => Promise<import('./plugin_media').NetworkResponse>;
  };
  files: {
    watch: (grantId: string) => Promise<void>;
    unwatch: (grantId: string) => Promise<void>;
    createDataGrant: (
      accessMode?: import('./plugin_media').FileGrant['accessMode']
    ) => Promise<import('./plugin_media').FileGrant>;
    pickDirectoryGrant: (
      accessMode?: import('./plugin_media').FileGrant['accessMode']
    ) => Promise<import('./plugin_media').FileGrant | null>;
    revoke: (grantId: string) => Promise<void>;
    read: (grantId: string, targetPath: string) => Promise<string>;
    write: (grantId: string, targetPath: string, bytesBase64: string) => Promise<void>;
  };
  downloads: {
    direct: (input: {
      url: string;
      grantId: string;
      fileName: string;
      headers?: Record<string, string>;
    }) => Promise<string>;
  };
  jobs: {
    create: (
      kind: string,
      input: unknown,
      parentJobId?: string
    ) => Promise<import('./plugin_media').JobRecord>;
    list: () => Promise<import('./plugin_media').JobRecord[]>;
    get: (id: string) => Promise<import('./plugin_media').JobRecord>;
    update: (id: string, input: unknown) => Promise<import('./plugin_media').JobRecord>;
    cancel: (id: string) => Promise<import('./plugin_media').JobRecord>;
    retry: (sourceId: string) => Promise<import('./plugin_media').JobRecord>;
    onEvent: (listener: (job: import('./plugin_media').JobRecord) => void) => () => void;
  };
  capabilities: import('@guyantools/plugin-sdk').PluginRuntimeApi['capabilities'];
  media: import('@guyantools/plugin-sdk').MediaPlaybackApi & {
    probe: (grantId: string, targetPath: string) => Promise<import('./plugin_media').MediaProbe>;
    transcode: (input: {
      inputGrantId: string;
      inputPath: string;
      outputGrantId: string;
      outputPath: string;
      options?: {
        audioCodec?: string;
        videoCodec?: string;
        format?: string;
        additionalInputPaths?: string[];
      };
    }) => Promise<string>;
    preview: (
      url: string,
      mimeType?: string,
      headers?: Record<string, string>,
      credential?: import('./plugin_media').PluginCredentialReference
    ) => Promise<import('./plugin_media').PreviewGrant>;
    writeTags: (
      grantId: string,
      targetPath: string,
      tags: import('./plugin_media').MediaTags
    ) => Promise<string>;
  };
  android: {
    devices: {
      list: () => Promise<AndroidDevice[]>;
      onChanged: (listener: (event: AndroidDeviceEvent) => void) => () => void;
    };
    sessions: {
      list: () => Promise<AndroidSession[]>;
      startMirror: (input: {
        deviceSerial: string;
        keyboard?: 'uhid' | 'sdk';
        mouse?: 'uhid' | 'sdk';
      }) => Promise<AndroidSession>;
      startAudio: (input: {
        deviceSerial: string;
        duplicateOnDevice?: boolean;
      }) => Promise<AndroidSession>;
      startOtg: (input: {
        deviceSerial: string;
        keyboard?: boolean;
        mouse?: boolean;
      }) => Promise<AndroidSession>;
      stop: (sessionId: string) => Promise<void>;
      onEvent: (listener: (event: AndroidSessionEvent) => void) => () => void;
    };
    fastboot: {
      list: () => Promise<AndroidDevice[]>;
      getVars: (deviceSerial: string, names: string[]) => Promise<Record<string, string>>;
      reboot: (deviceSerial: string, target?: 'system' | 'bootloader') => Promise<void>;
    };
  };
  secrets: {
    get: (key: string) => Promise<string | null>;
    set: (key: string, value: string) => Promise<void>;
    delete: (key: string) => Promise<void>;
  };
}
