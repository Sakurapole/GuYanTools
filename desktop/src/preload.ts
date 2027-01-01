import { marketplaceManagementChannels } from './contracts/plugin_marketplace_management';
// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts
import { contextBridge, ipcRenderer } from 'electron';
import { aiWorkbenchApi } from './ai_workbench_preload';
import type {
  CreateHomeCategoryPayload,
  CreateHomeWidgetPayload,
  ImportHomeLayoutPayload,
  UpdateHomeCategoryPayload,
  UpdateHomeWidgetPayload,
  HomeLayoutMediaPayload,
} from '@/contracts/home_layout';
import {
  DEFAULT_APP_MOTION_PREFERENCE,
  type AppConfigApi,
  type AppMotionPreference,
} from '@/contracts/app_config';
import { applyAppMotionPreference } from './windows/app_motion';
import type { SyncApi, SyncEvent } from '@/contracts/sync';
import type { ShortcutsApi } from '@/contracts/shortcuts';
import type { QuickLaunchApi } from '@/contracts/quick_launch';
import type {
  WorkspaceWindowApi,
  WorkspaceDetachedWindowState,
} from '@/contracts/workspace_window';
import type { PluginHostApi, PluginPageDescriptor } from '@/contracts/plugin_host';
import type { HostOverlayApi, HostOverlayAction, HostOverlayState } from '@/contracts/host_overlay';
import type { DevInspectorApi, DevInspectorStatus } from '@/contracts/dev_inspector';
import type { NotificationApi, NotificationPayload } from '@/contracts/notification';
import type { SaveFileOptions, SelectFileOptions, ShellApi } from '@/contracts/shell';
import type { TabPreviewApi } from '@/contracts/tab_preview';
import type { HomeWallpaperApi } from '@/contracts/home_wallpaper';
import type { HomeProfileApi } from '@/contracts/home_profile';
import type { HomeWorkspaceApi } from '@/contracts/home_workspace';
import type { UpdateApi } from '@/contracts/updater';
import type {
  TodoApi,
  CreateTodoListPayload,
  UpdateTodoListPayload,
  CreateTodoPayload,
  UpdateTodoPayload,
  CreateTodoStepPayload,
  UpdateTodoStepPayload,
  CreateTodoReminderPayload,
} from '@/contracts/todo';
import type { KnowledgeApi } from '@/contracts/knowledge';
import type { MediaApi, CompressImageOptions, CompressVideoOptions } from '@/contracts/media';
import type { MusicHostApi } from '@/contracts/music';
import type { ScreenshotApi } from '@/contracts/screenshot';
import type {
  MultiDeviceClipboardApi,
  MultiDeviceClipboardEvent,
} from '@/contracts/multi_device_clipboard';
import type {
  TerminalApi,
  CreateTerminalSessionPayload,
  DetachedTerminalSessionKind,
  ResizeTerminalSessionPayload,
  TerminalEventEnvelope,
  TerminalProfileImageResult,
} from '@/contracts/terminal';
import type {
  AndroidToolsApi,
  AndroidDeviceEvent,
  AndroidSessionEvent,
  AndroidToolchainDownloadProgress,
  AndroidInputApi,
} from '@/contracts/android-tools';
import type {
  SshApi,
  ConnectSshInput,
  CreateSshProfileFolderInput,
  CreateSshProfileInput,
  CreatePortForwardInput,
  ResizeSshSessionInput,
  SshEventEnvelope,
  TrustHostInput,
  UpdateSshProfileFolderInput,
  UpdateSshProfileInput,
  UpdatePortForwardInput,
} from '@/contracts/ssh';
import type {
  ConnectFtpInput,
  CreateFtpSessionFolderInput,
  CreateFtpProfileInput,
  FtpApi,
  FtpEventEnvelope,
  FtpExternalEditorOptions,
  FtpRetryPolicy,
  FtpTransferOptions,
  UpsertFtpRestoreStateInput,
  UpdateFtpProfileInput,
  UpdateFtpSessionFolderInput,
} from '@/contracts/ftp';

contextBridge.exposeInMainWorld('ipcRenderer', {
  send: (channel: string, ...args: any[]) => {
    ipcRenderer.send(channel, ...args);
  },
  on: (channel: string, listener: (...args: any[]) => void) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, ...args: any[]) =>
      listener(...args);
    ipcRenderer.on(channel, wrappedListener);
    return () => ipcRenderer.removeListener(channel, wrappedListener);
  },
});

contextBridge.exposeInMainWorld('aiWorkbenchApi', aiWorkbenchApi);

contextBridge.exposeInMainWorld('homeLayoutApi', {
  getHomeLayout: () => ipcRenderer.invoke('home-layout:get'),
  getHomeCategoryLayout: (categoryId: string) =>
    ipcRenderer.invoke('home-layout:get-category', categoryId),
  createCategory: (input: CreateHomeCategoryPayload) =>
    ipcRenderer.invoke('home-layout:create-category', input),
  updateCategory: (categoryId: string, input: UpdateHomeCategoryPayload) =>
    ipcRenderer.invoke('home-layout:update-category', categoryId, input),
  deleteCategory: (categoryId: string) =>
    ipcRenderer.invoke('home-layout:delete-category', categoryId),
  createWidget: (input: CreateHomeWidgetPayload) =>
    ipcRenderer.invoke('home-layout:create-widget', input),
  updateWidget: (widgetId: string, input: UpdateHomeWidgetPayload) =>
    ipcRenderer.invoke('home-layout:update-widget', widgetId, input),
  deleteWidget: (widgetId: string) => ipcRenderer.invoke('home-layout:delete-widget', widgetId),
  importLegacyLayout: (input: ImportHomeLayoutPayload) =>
    ipcRenderer.invoke('home-layout:import-layout', input),
  saveMedia: (input: HomeLayoutMediaPayload) => ipcRenderer.invoke('home-layout:save-media', input),
});

const homeWallpaperApi: HomeWallpaperApi = {
  list: () => ipcRenderer.invoke('home-wallpaper:list'),
  thumbnail: (id) => ipcRenderer.invoke('home-wallpaper:thumbnail', id),
  start: (lease, source) => ipcRenderer.invoke('home-wallpaper:start', lease, source),
  stop: (lease) => ipcRenderer.invoke('home-wallpaper:stop', lease),
  onRefresh: (listener) => {
    const notify = (_event: Electron.IpcRendererEvent, lease: string) => listener(lease);
    ipcRenderer.on('home-wallpaper:refresh', notify);
    return () => ipcRenderer.removeListener('home-wallpaper:refresh', notify);
  },
};
contextBridge.exposeInMainWorld('homeWallpaperApi', homeWallpaperApi);

const homeProfileApi: HomeProfileApi = {
  listProfiles: () => ipcRenderer.invoke('home-profile:list'),
  getActiveProfileKey: () => ipcRenderer.invoke('home-profile:get-active'),
  setActiveProfile: (key: string) => ipcRenderer.invoke('home-profile:set-active', key),
  createProfile: (input: { name: string }) => ipcRenderer.invoke('home-profile:create', input),
  renameProfile: (key: string, name: string) =>
    ipcRenderer.invoke('home-profile:rename', key, name),
  deleteProfile: (key: string) => ipcRenderer.invoke('home-profile:delete', key),
};
contextBridge.exposeInMainWorld('homeProfileApi', homeProfileApi);

const pluginHostApi: PluginHostApi = {
  prepareDevelopmentDemo: () => ipcRenderer.invoke('plugin-host:prepare-development-demo'),
  getHostSummary: () => ipcRenderer.invoke('plugin-host:get-summary'),
  listPlugins: () => ipcRenderer.invoke('plugin-host:list-plugins'),
  listRuntimeLogDates: (pluginId) =>
    ipcRenderer.invoke('plugin-host:list-runtime-log-dates', pluginId),
  listRuntimeLogs: (query) => ipcRenderer.invoke('plugin-host:list-runtime-logs', query),
  workflows: {
    listDefinitions: () => ipcRenderer.invoke('plugin-host:workflow-list'),
    saveDefinition: (data) => ipcRenderer.invoke('plugin-host:workflow-save', data),
    deleteDefinition: (id) => ipcRenderer.invoke('plugin-host:workflow-delete', id),
    validate: (data) => ipcRenderer.invoke('plugin-host:workflow-validate', data),
    run: (id, inputs) => ipcRenderer.invoke('plugin-host:workflow-run', id, inputs),
    trial: (definition, inputs) =>
      ipcRenderer.invoke('plugin-host:workflow-trial', definition, inputs),
    cancel: (id) => ipcRenderer.invoke('plugin-host:workflow-cancel', id),
    listRuns: (id) => ipcRenderer.invoke('plugin-host:workflow-history', id),
    getRun: (id) => ipcRenderer.invoke('plugin-host:workflow-status', id),
  },
  getMarketplaceOverview: (input) =>
    ipcRenderer.invoke(marketplaceManagementChannels.getMarketplaceOverview, input),
  checkMarketplaceUpdates: (input) =>
    ipcRenderer.invoke(marketplaceManagementChannels.checkMarketplaceUpdates, input),
  configureMarketplaceSource: (input) =>
    ipcRenderer.invoke(marketplaceManagementChannels.configureMarketplaceSource, input),
  setMarketplacePolicy: (input) =>
    ipcRenderer.invoke(marketplaceManagementChannels.setMarketplacePolicy, input),
  installMarketplaceRelease: (input) =>
    ipcRenderer.invoke(marketplaceManagementChannels.installMarketplaceRelease, input),
  getMarketplaceScreenshot: (input) =>
    ipcRenderer.invoke(marketplaceManagementChannels.getMarketplaceScreenshot, input),
  submitMarketplaceFeedback: (input) =>
    ipcRenderer.invoke(marketplaceManagementChannels.submitMarketplaceFeedback, input),
  listExtensions: (location, context) =>
    ipcRenderer.invoke('plugin-host:list-extensions', location, context),
  executeExtension: (...args) => ipcRenderer.invoke('plugin-host:execute-extension', ...args),
  retryPluginRuntime: (id) => ipcRenderer.invoke('plugin-host:retry-runtime', id),
  stopPluginPlayback: (id) => ipcRenderer.invoke('plugin-host:stop-playback', id),
  listPluginRuntimeMetrics: () => ipcRenderer.invoke('plugin-host:runtime-metrics'),
  setPluginSuspended: (pluginId, suspended) =>
    ipcRenderer.invoke('plugin-host:runtime-suspension', pluginId, suspended),
  getPluginStateStats: (pluginId) => ipcRenderer.invoke('plugin-host:state-stats', pluginId),
  exportPluginState: (pluginId) => ipcRenderer.invoke('plugin-host:state-export', pluginId),
  importPluginState: (pluginId) => ipcRenderer.invoke('plugin-host:state-import', pluginId),
  resetPluginState: (pluginId, target) =>
    ipcRenderer.invoke('plugin-host:state-reset', pluginId, target),
  uninstallPluginWithState: (pluginId, retention) =>
    ipcRenderer.invoke('plugin-host:uninstall-with-state', pluginId, retention),
  onWidgetUpdated: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, target: Parameters<typeof listener>[0]) =>
      listener(target);
    ipcRenderer.on('plugin-host:widget-updated', handler);
    return () => ipcRenderer.removeListener('plugin-host:widget-updated', handler);
  },
  listPages: () => ipcRenderer.invoke('plugin-host:list-pages'),
  listContributions: () => ipcRenderer.invoke('plugin-host:list-contributions'),
  listSplashAnimations: () => ipcRenderer.invoke('plugin-host:list-splash-animations'),
  motionProject: (sessionId, nodeId, request) =>
    ipcRenderer.invoke('plugin-host:remote-ui:motion-project', sessionId, nodeId, request),
  browserDirectory: () => ipcRenderer.invoke('plugin-host:browser-directory'),
  browserAction: (bindingId: string, context: Record<string, unknown>) =>
    ipcRenderer.invoke('plugin-host:browser-action', bindingId, context),
  prepareBrowserHandoff: (pluginId: string, bindingId: string, ttlMs?: number) =>
    ipcRenderer.invoke('plugin-host:browser-handoff:prepare', pluginId, bindingId, ttlMs),
  transitionBrowserHandoff: (
    id: string,
    status: Exclude<import('@guyantools/plugin-sdk').BrowserHandoffStatus, 'prepared'>,
    result?: unknown
  ) => ipcRenderer.invoke('plugin-host:browser-handoff:transition', id, status, result),
  recoverBrowserHandoff: (id: string) =>
    ipcRenderer.invoke('plugin-host:browser-handoff:recover', id),
  browserIntegration: {
    descriptor: () => ipcRenderer.invoke('browser-integration:descriptor'),
    listPending: () => ipcRenderer.invoke('browser-integration:list-pending'),
    listPairings: () => ipcRenderer.invoke('browser-integration:list-pairings'),
    approve: (requestId: string, workspaceId: string, browserProfile: string) =>
      ipcRenderer.invoke('browser-integration:approve', requestId, workspaceId, browserProfile),
    revoke: (key: unknown) => ipcRenderer.invoke('browser-integration:revoke', key),
    listGrants: (key: unknown) => ipcRenderer.invoke('browser-integration:list-grants', key),
    setGrant: (key: unknown, grant: unknown) =>
      ipcRenderer.invoke('browser-integration:set-grant', key, grant),
    setDefaultHandler: (key: unknown, trigger: string, bindingId?: string) =>
      ipcRenderer.invoke('browser-integration:set-default-handler', key, trigger, bindingId),
  },
  listTrayContributions: () => ipcRenderer.invoke('plugin-host:list-tray-contributions'),
  listAuditEvents: (pluginId?: string) =>
    ipcRenderer.invoke('plugin-host:list-audit-events', pluginId),
  getPermissionCopy: () => ipcRenderer.invoke('plugin-host:get-permission-copy'),
  getPluginDebugInfo: (pluginId: string) =>
    ipcRenderer.invoke('plugin-host:get-plugin-debug-info', pluginId),
  getPluginSettings: (pluginId, scope) =>
    ipcRenderer.invoke('plugin-host:get-plugin-settings', pluginId, scope),
  setPluginSetting: (pluginId, key, value, scope) =>
    ipcRenderer.invoke('plugin-host:set-plugin-setting', pluginId, key, value, scope),
  resetPluginSetting: (pluginId, key, scope) =>
    ipcRenderer.invoke('plugin-host:reset-plugin-setting', pluginId, key, scope),
  onPluginSettingChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, pluginId: string) => listener(pluginId);
    ipcRenderer.on('plugin-host:settings-changed', handler);
    return () => ipcRenderer.removeListener('plugin-host:settings-changed', handler);
  },
  listPluginJobs: (pluginId) => ipcRenderer.invoke('plugin-host:list-jobs', pluginId),
  desktopControl: (request) => ipcRenderer.invoke('desktop:control', request),
  desktopPins: (action) => ipcRenderer.invoke('desktop:pins', action),
  onDesktopPinsChanged: (listener) => {
    const refresh = () => listener();
    ipcRenderer.on('desktop:pins-changed', refresh);
    return () => ipcRenderer.removeListener('desktop:pins-changed', refresh);
  },
  listNativeRuntimes: () => ipcRenderer.invoke('plugin-host:list-native-runtimes'),
  controlNativeWindow: (pluginId, action) =>
    ipcRenderer.invoke('plugin-host:control-native-window', pluginId, action),
  onNativeRuntimesChanged: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      summaries: Parameters<typeof listener>[0]
    ) => listener(summaries);
    ipcRenderer.on('plugin-host:native-runtimes-changed', handler);
    return () => ipcRenderer.removeListener('plugin-host:native-runtimes-changed', handler);
  },
  openNativeWindow: (pluginId) => ipcRenderer.invoke('plugin-host:open-native-window', pluginId),
  openPluginWindow: (pluginId, windowId) =>
    ipcRenderer.invoke('plugin-host:open-plugin-window', pluginId, windowId),
  resolvePluginPageTarget: (pluginId, pageId, preference) =>
    ipcRenderer.invoke('plugin-host:resolve-plugin-page-target', pluginId, pageId, preference),
  stopNativeRuntime: (pluginId) => ipcRenderer.invoke('plugin-host:stop-native-runtime', pluginId),
  executeMenuCommand: (pluginId, menuId, context) =>
    ipcRenderer.invoke('plugin-host:execute-menu', pluginId, menuId, context),
  mountRemotePage: (input) => ipcRenderer.invoke('plugin-host:remote-ui:page', input),
  mountRemoteWidget: (input) => ipcRenderer.invoke('plugin-host:remote-ui:mount', input),
  sendRemoteWidget: (message) => ipcRenderer.invoke('plugin-host:remote-ui:input', message),
  readRemoteWidgetAsset: (sessionId, asset) =>
    ipcRenderer.invoke('plugin-host:remote-ui:asset', sessionId, asset),
  runRemoteWidgetComponentAction: (sessionId, id, action) =>
    ipcRenderer.invoke('plugin-host:remote-ui:component-action', sessionId, id, action),
  onRemoteWidgetFrame: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, frame: Parameters<typeof callback>[0]) =>
      callback(frame);
    ipcRenderer.on('plugin-host:remote-ui:frame', handler);
    return () => ipcRenderer.removeListener('plugin-host:remote-ui:frame', handler);
  },
  mountWidget: (input) => ipcRenderer.invoke('plugin-host:mount-widget', input),
  updateWidgetBounds: (input) => ipcRenderer.invoke('plugin-host:widget-bounds', input),
  unmountWidget: (instanceId) => ipcRenderer.invoke('plugin-host:unmount-widget', instanceId),
  widgetVisibility: (...args) => ipcRenderer.invoke('plugin-host:widget-visibility', ...args),
  executeWidgetCommand: (pluginId, widgetId, instanceId, trigger, size, actionId) =>
    ipcRenderer.invoke(
      'plugin-host:execute-widget',
      pluginId,
      widgetId,
      instanceId,
      trigger,
      size,
      actionId
    ),
  executePluginCommand: (pluginId, commandId, payload) =>
    ipcRenderer.invoke('plugin-host:execute-command', pluginId, commandId, payload),
  executeTrayCommand: (pluginId, itemId, value) =>
    ipcRenderer.invoke('plugin-host:execute-tray-command', pluginId, itemId, value),
  installPluginFromPackage: (
    packageName: string,
    approvedPermissions?: import('@/contracts/plugin_host').PluginPermission[]
  ) => ipcRenderer.invoke('plugin-host:install-package', packageName, approvedPermissions),
  registerLocalPlugin: (
    inputPath: string,
    approvedPermissions?: import('@/contracts/plugin_host').PluginPermission[]
  ) => ipcRenderer.invoke('plugin-host:register-local', inputPath, approvedPermissions),
  checkLocalPluginUpdates: () => ipcRenderer.invoke('plugin-host:check-local-updates'),
  pickLocalPluginPath: () => ipcRenderer.invoke('plugin-host:pick-local-path'),
  pickPluginZip: () => ipcRenderer.invoke('plugin-host:pick-zip'),
  installFromZip: (inputPath) => ipcRenderer.invoke('plugin-host:install-zip', inputPath),
  approvePermissions: (
    pluginId: string,
    approvedPermissions: import('@/contracts/plugin_host').PluginPermission[]
  ) => ipcRenderer.invoke('plugin-host:approve-permissions', pluginId, approvedPermissions),
  enablePlugin: (pluginId: string) => ipcRenderer.invoke('plugin-host:enable', pluginId),
  disablePlugin: (pluginId: string) => ipcRenderer.invoke('plugin-host:disable', pluginId),
  mountPage: (pluginId, pageId, bounds, knowledgeEditor) =>
    ipcRenderer.invoke('plugin-host:mount-page', pluginId, pageId, bounds, knowledgeEditor),
  mountKnowledgeEditor: (input) => ipcRenderer.invoke('plugin-host:mount-knowledge-editor', input),
  issueKnowledgeEditorSessionToken: () =>
    ipcRenderer.invoke('plugin-host:issue-knowledge-editor-session-token'),
  updateKnowledgeEditorView: (mountId, bounds, visible) =>
    ipcRenderer.invoke('plugin-host:update-knowledge-editor-view', mountId, bounds, visible),
  unmountKnowledgeEditor: (mountId) =>
    ipcRenderer.invoke('plugin-host:unmount-knowledge-editor', mountId),
  getKnowledgeEditorDirty: (mountId) =>
    ipcRenderer.invoke('plugin-host:get-knowledge-editor-dirty', mountId),
  getKnowledgeEditorSessionState: (remoteSessionId) =>
    ipcRenderer.invoke('plugin-host:get-knowledge-editor-session-state', remoteSessionId),
  requestKnowledgeEditorClose: (remoteSessionId) =>
    ipcRenderer.invoke('plugin-host:request-knowledge-editor-close', remoteSessionId),
  forceCloseKnowledgeEditor: (remoteSessionId) =>
    ipcRenderer.invoke('plugin-host:force-close-knowledge-editor', remoteSessionId),
  onKnowledgeEditorDirty: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { mountId: string; dirty: boolean }
    ) => listener(payload.mountId, payload.dirty);
    ipcRenderer.on('plugin-host:knowledge-editor-dirty', handler);
    return () => ipcRenderer.removeListener('plugin-host:knowledge-editor-dirty', handler);
  },
  onStartupPages: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, pages: PluginPageDescriptor[]) =>
      listener(pages);
    ipcRenderer.once('plugin-host:startup-pages', handler);
    return () => ipcRenderer.removeListener('plugin-host:startup-pages', handler);
  },
  onContributionsChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('plugin-host:contributions-changed', handler);
    return () => ipcRenderer.removeListener('plugin-host:contributions-changed', handler);
  },
  updateMountedPageBounds: (bounds) => ipcRenderer.invoke('plugin-host:update-page-bounds', bounds),
  unmountPage: (pluginId?: string, pageId?: string) =>
    ipcRenderer.invoke('plugin-host:unmount-page', pluginId, pageId),
  openDevTools: (pluginId, pageId, point) =>
    ipcRenderer.invoke('plugin-host:open-devtools', pluginId, pageId, point),
  listMarketplaces: () => ipcRenderer.invoke('plugin-host:marketplaces:list'),
  refreshMarketplace: (input) => ipcRenderer.invoke('plugin-host:marketplaces:refresh', input),
  searchMarketplace: (query) => ipcRenderer.invoke('plugin-host:marketplaces:search', query),
  onWorkerRunPrompt: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      prompt: import('@/contracts/plugin_host').WorkerRunPrompt
    ) => listener(prompt);
    ipcRenderer.on('plugin-host:worker-run-prompt', handler);
    return () => ipcRenderer.removeListener('plugin-host:worker-run-prompt', handler);
  },
  answerWorkerRunPrompt: (requestId, choice) =>
    ipcRenderer.send('plugin-host:worker-run-answer', requestId, choice),
  onInstallProgress: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      progress: import('@/contracts/plugin_host').PluginInstallProgress
    ) => listener(progress);
    ipcRenderer.on('plugin-host:install-progress', handler);
    return () => ipcRenderer.removeListener('plugin-host:install-progress', handler);
  },
  installFromGit: (input) => ipcRenderer.invoke('plugin-host:install-git', input),
  installFromMarketplace: (marketplaceId, pluginId, approvedPermissions) =>
    ipcRenderer.invoke(
      'plugin-host:install-marketplace',
      marketplaceId,
      pluginId,
      approvedPermissions
    ),
  updatePlugin: (pluginId, approvedPermissions) =>
    ipcRenderer.invoke('plugin-host:update', pluginId, approvedPermissions),
  rollbackPlugin: (pluginId) => ipcRenderer.invoke('plugin-host:rollback', pluginId),
  uninstallPlugin: (pluginId) => ipcRenderer.invoke('plugin-host:uninstall', pluginId),
  listDevSessions: () => ipcRenderer.invoke('plugin-host:dev-sessions:list'),
  connectDevSession: (session) => ipcRenderer.invoke('plugin-host:dev-sessions:connect', session),
  connectDevSessionFromFile: (rootPath) =>
    ipcRenderer.invoke('plugin-host:dev-sessions:connect-file', rootPath),
  disconnectDevSession: (pluginId) =>
    ipcRenderer.invoke('plugin-host:dev-sessions:disconnect', pluginId),
};

const appConfigApi: AppConfigApi = {
  getConfig: () => ipcRenderer.invoke('app-config:get'),
  updateConfig: (patch) => ipcRenderer.invoke('app-config:update', patch),
  listLocalFonts: () => ipcRenderer.invoke('app-config:list-fonts'),
  listNetworkInterfaces: () => ipcRenderer.invoke('app-config:list-network-interfaces'),
  onDidChange: (listener) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      config: Awaited<ReturnType<AppConfigApi['getConfig']>>
    ) => listener(config);
    ipcRenderer.on('app-config:changed', wrappedListener);
    return () => ipcRenderer.removeListener('app-config:changed', wrappedListener);
  },
};

// Each first-party window has its own document, including the hidden and preloaded windows.
if (process.isMainFrame) {
  let motionPreference: AppMotionPreference = DEFAULT_APP_MOTION_PREFERENCE;
  let receivedConfigChange = false;
  const systemMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const applyMotion = () => applyAppMotionPreference(motionPreference, systemMotion.matches);

  ipcRenderer.on('app-config:motion-changed', (_event, preference: AppMotionPreference) => {
    receivedConfigChange = true;
    motionPreference = preference;
    applyMotion();
  });
  systemMotion.addEventListener('change', applyMotion);
  if (!document.documentElement) {
    const rootObserver = new MutationObserver(() => {
      if (!document.documentElement) return;
      rootObserver.disconnect();
      applyMotion();
    });
    rootObserver.observe(document, { childList: true });
  }
  applyMotion();
  void ipcRenderer
    .invoke('app-config:watch-motion')
    .then((preference: AppMotionPreference) => {
      if (receivedConfigChange) return;
      motionPreference = preference;
      applyMotion();
    })
    .catch((error: unknown) => {
      console.warn('[Motion] Unable to read the app motion preference:', error);
    });
}

contextBridge.exposeInMainWorld('pluginHostApi', pluginHostApi);

const musicApi: MusicHostApi = {
  listAudioDevices: () => ipcRenderer.invoke('music:audio:devices:list'),
  setAudioDevice: (id) => ipcRenderer.invoke('music:audio:device:set', id),
  getDspConfig: () => ipcRenderer.invoke('music:audio:dsp:get'),
  setDspConfig: (config) => ipcRenderer.invoke('music:audio:dsp:set', config),
  getAudioEngineStatus: () => ipcRenderer.invoke('music:audio:engine:get'),
  setAudioEngineMode: (mode) => ipcRenderer.invoke('music:audio:engine:set', mode),
  onAudioDevicesChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('music:audio:devices:changed', handler);
    return () => ipcRenderer.removeListener('music:audio:devices:changed', handler);
  },
  listSources: () => ipcRenderer.invoke('music:sources:list'),
  getSourceHistory: (id, view) => ipcRenderer.invoke('music:sources:history', id, view),
  listComments: (song, query) => ipcRenderer.invoke('music:sources:comments', song, query),
  mutateComment: (song, change) =>
    ipcRenderer.invoke('music:sources:comment-mutation', song, change),
  getSourceAuthState: (sourceId) => ipcRenderer.invoke('music:sources:auth-state', sourceId),
  loginSource: (sourceId, method) => ipcRenderer.invoke('music:sources:login', sourceId, method),
  logoutSource: (sourceId) => ipcRenderer.invoke('music:sources:logout', sourceId),
  onSourcesChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('music:sources:changed', handler);
    return () => ipcRenderer.removeListener('music:sources:changed', handler);
  },
  importFiles: () => ipcRenderer.invoke('music:library:import'),
  listLocalSongs: () => ipcRenderer.invoke('music:library:list'),
  getCollections: () => ipcRenderer.invoke('music:collections:get'),
  updateCollections: (request) => ipcRenderer.invoke('music:collections:update', request),
  queue: (request) => ipcRenderer.invoke('music:queue:update', request),
  onQueueChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, queue: Parameters<typeof listener>[0]) =>
      listener(queue);
    ipcRenderer.on('music:queue:changed', handler);
    return () => ipcRenderer.removeListener('music:queue:changed', handler);
  },
  search: (sourceId, query, page) =>
    ipcRenderer.invoke('music:sources:search', sourceId, query, page),
  listSourceCollections: (sourceId, section, page) =>
    ipcRenderer.invoke('music:sources:collections', sourceId, section, page),
  getSourceFavorite: (sourceId, songId) =>
    ipcRenderer.invoke('music:sources:favorite', sourceId, songId),
  mutateSourceCollection: (song, change) =>
    ipcRenderer.invoke('music:sources:mutate', song, change),
  getSourceCollectionDetail: (sourceId, collectionId, kind, page) =>
    ipcRenderer.invoke('music:sources:collection-detail', sourceId, collectionId, kind, page),
  getLyrics: (song) => ipcRenderer.invoke('music:sources:lyrics', song),
  readCoverDataUrl: (url) => ipcRenderer.invoke('music:cover:data-url', url),
  playSong: (song, quality) => ipcRenderer.invoke('music:playback:play-song', song, quality),
  command: (action) => ipcRenderer.invoke('music:playback:command', action),
  seek: (position) => ipcRenderer.invoke('music:playback:seek', position),
  setVolume: (volume) => ipcRenderer.invoke('music:playback:volume', volume),
  setMuted: (muted) => ipcRenderer.invoke('music:playback:muted', muted),
  setQuality: (quality) => ipcRenderer.invoke('music:playback:quality', quality),
  getPlaybackState: () => ipcRenderer.invoke('music:playback:state'),
  onPlaybackError: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, code: string) => listener(code);
    ipcRenderer.on('music:playback-error', handler);
    return () => ipcRenderer.removeListener('music:playback-error', handler);
  },
  onPlaybackState: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: Parameters<typeof listener>[0]) =>
      listener(state);
    ipcRenderer.on('music:playback-state', handler);
    return () => ipcRenderer.removeListener('music:playback-state', handler);
  },
  onAnalysis: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, frame: Parameters<typeof listener>[0]) =>
      listener(frame);
    ipcRenderer.on('music:analysis', handler);
    return () => ipcRenderer.removeListener('music:analysis', handler);
  },
};
contextBridge.exposeInMainWorld('musicApi', musicApi);
window.addEventListener('online', () => ipcRenderer.send('plugin-host:network-state', true));
window.addEventListener('offline', () => ipcRenderer.send('plugin-host:network-state', false));
contextBridge.exposeInMainWorld('appConfigApi', appConfigApi);

const shortcutsApi: ShortcutsApi = {
  inspectSystemShortcuts: () => ipcRenderer.invoke('shortcuts:inspect-system'),
  validateSystemShortcut: (input) => ipcRenderer.invoke('shortcuts:validate-system', input),
  retrySystemShortcut: (input) => ipcRenderer.invoke('shortcuts:retry-system', input),
};

contextBridge.exposeInMainWorld('shortcutsApi', shortcutsApi);

const syncApi: SyncApi = {
  getState: () => ipcRenderer.invoke('sync:get-state'),
  listProfiles: () => ipcRenderer.invoke('sync:list-profiles'),
  listConflicts: () => ipcRenderer.invoke('sync:list-conflicts'),
  listPendingItems: () => ipcRenderer.invoke('sync:list-pending-items'),
  getProviderConfig: () => ipcRenderer.invoke('sync:get-provider-config'),
  updateWebDavConfig: (payload) => ipcRenderer.invoke('sync:update-webdav-config', payload),
  updateSyncServerConfig: (payload) =>
    ipcRenderer.invoke('sync:update-sync-server-config', payload),
  loginSyncServer: (payload) => ipcRenderer.invoke('sync:login-sync-server', payload),
  logoutSyncServer: () => ipcRenderer.invoke('sync:logout-sync-server'),
  testConnection: () => ipcRenderer.invoke('sync:test-connection'),
  syncNow: () => ipcRenderer.invoke('sync:sync-now'),
  applyProfile: (profileId) => ipcRenderer.invoke('sync:apply-profile', profileId),
  setDefaultProfile: (profileId) => ipcRenderer.invoke('sync:set-default-profile', profileId),
  resolveConflict: (conflictId, resolution) =>
    ipcRenderer.invoke('sync:resolve-conflict', conflictId, resolution),
  onEvent: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, payload: SyncEvent) =>
      listener(payload);
    ipcRenderer.on('sync:event', wrappedListener);
    return () => ipcRenderer.removeListener('sync:event', wrappedListener);
  },
};
contextBridge.exposeInMainWorld('syncApi', syncApi);

const quickLaunchApi: QuickLaunchApi = {
  search: (input) => ipcRenderer.invoke('quick-launch:search', input),
  execute: (result, options) => ipcRenderer.invoke('quick-launch:execute', result, options),
  refreshIndex: (input) => ipcRenderer.invoke('quick-launch:refresh-index', input),
  startEverything: () => ipcRenderer.invoke('quick-launch:start-everything'),
  setGameMode: (enabled) => ipcRenderer.invoke('quick-launch:set-game-mode', enabled),
  getGameModeStatus: () => ipcRenderer.invoke('quick-launch:get-game-mode-status'),
  resizeWindow: (input) => ipcRenderer.invoke('quick-launch:resize-window', input),
  show: () => ipcRenderer.invoke('quick-launch:show'),
  close: () => ipcRenderer.invoke('quick-launch:close'),
  notifyReady: () => ipcRenderer.invoke('quick-launch:renderer-ready'),
  onSearchProgress: (listener) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      progress: Parameters<typeof listener>[0]
    ) => listener(progress);
    ipcRenderer.on('quick-launch:search-progress', wrappedListener);
    return () => ipcRenderer.removeListener('quick-launch:search-progress', wrappedListener);
  },
  onSearchResults: (listener) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      payload: Parameters<typeof listener>[0]
    ) => listener(payload);
    ipcRenderer.on('quick-launch:search-results', wrappedListener);
    return () => ipcRenderer.removeListener('quick-launch:search-results', wrappedListener);
  },
  onReveal: (listener) => {
    const wrappedListener = () => listener();
    ipcRenderer.on('quick-launch:reveal', wrappedListener);
    return () => ipcRenderer.removeListener('quick-launch:reveal', wrappedListener);
  },
  onHidden: (listener) => {
    const wrappedListener = () => listener();
    ipcRenderer.on('quick-launch:hidden', wrappedListener);
    return () => ipcRenderer.removeListener('quick-launch:hidden', wrappedListener);
  },
};

contextBridge.exposeInMainWorld('quickLaunchApi', quickLaunchApi);

const workspaceWindowApi: WorkspaceWindowApi = {
  openDetached: (key, options) =>
    ipcRenderer.invoke('workspace-window:open-detached', key, options),
  returnToMain: (key) => ipcRenderer.invoke('workspace-window:return-to-main', key),
  getState: () => ipcRenderer.invoke('workspace-window:get-state'),
  getContext: () => ipcRenderer.invoke('workspace-window:get-context'),
  getPageState: (key) => ipcRenderer.invoke('workspace-window:get-page-state', key),
  setPageState: (key, state) => ipcRenderer.invoke('workspace-window:set-page-state', key, state),
  onStateChanged: (listener) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      state: WorkspaceDetachedWindowState
    ) => listener(state);
    ipcRenderer.on('workspace-window:state-changed', wrappedListener);
    return () => ipcRenderer.removeListener('workspace-window:state-changed', wrappedListener);
  },
};

contextBridge.exposeInMainWorld('workspaceWindowApi', workspaceWindowApi);

const notificationApi: NotificationApi = {
  show: (payload: NotificationPayload) => ipcRenderer.invoke('notification:show', payload),
};
contextBridge.exposeInMainWorld('notificationApi', notificationApi);

const screenshotApi: ScreenshotApi = {
  startCapture: (input) => ipcRenderer.invoke('screenshot:start-capture', input),
  cancelCapture: () => ipcRenderer.invoke('screenshot:cancel-capture'),
  onCaptureResult: (listener) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      payload: Parameters<typeof listener>[0]
    ) => listener(payload);
    ipcRenderer.on('screenshot:capture-result', wrappedListener);
    return () => ipcRenderer.removeListener('screenshot:capture-result', wrappedListener);
  },
  onCaptureState: (listener) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      payload: Parameters<typeof listener>[0]
    ) => listener(payload);
    ipcRenderer.on('screenshot:capture-state', wrappedListener);
    return () => ipcRenderer.removeListener('screenshot:capture-state', wrappedListener);
  },
  saveToClipboard: (pngBase64) => ipcRenderer.invoke('screenshot:save-to-clipboard', pngBase64),
  saveToFile: (pngBase64, defaultName) =>
    ipcRenderer.invoke('screenshot:save-to-file', pngBase64, defaultName),
};
contextBridge.exposeInMainWorld('screenshotApi', screenshotApi);

const updateApi: UpdateApi = {
  getStatus: () => ipcRenderer.invoke('updater:get-status'),
  check: () => ipcRenderer.invoke('updater:check'),
  download: () => ipcRenderer.invoke('updater:download'),
  install: () => ipcRenderer.invoke('updater:install'),
  openReleasePage: () => ipcRenderer.invoke('updater:open-release-page'),
  onEvent: (listener) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      payload: Awaited<ReturnType<UpdateApi['getStatus']>>
    ) => listener(payload);
    ipcRenderer.on('updater:event', wrappedListener);
    return () => ipcRenderer.removeListener('updater:event', wrappedListener);
  },
};
contextBridge.exposeInMainWorld('updateApi', updateApi);

const shellApi: ShellApi = {
  openPath: (targetPath: string) => ipcRenderer.invoke('shell:open-path', targetPath),
  showItemInFolder: (targetPath: string) =>
    ipcRenderer.invoke('shell:show-item-in-folder', targetPath),
  openExternal: (url: string) => ipcRenderer.invoke('shell:open-external', url),
  listLocalRoots: () => ipcRenderer.invoke('shell:list-local-roots'),
  selectFile: (options?: SelectFileOptions) => ipcRenderer.invoke('shell:select-file', options),
  saveFile: (options?: SaveFileOptions) => ipcRenderer.invoke('shell:save-file', options),
  selectDirectory: (title?: string) => ipcRenderer.invoke('shell:select-directory', title),
  readTextFile: (path: string, maxBytes?: number) =>
    ipcRenderer.invoke('shell:read-text-file', path, maxBytes),
  writeTextFile: (path: string, content: string) =>
    ipcRenderer.invoke('shell:write-text-file', path, content),
  readClipboardText: () => ipcRenderer.invoke('shell:clipboard-read-text'),
  writeClipboardText: (text: string) => ipcRenderer.invoke('shell:clipboard-write-text', text),
  readClipboardPaths: () => ipcRenderer.invoke('shell:clipboard-read-paths'),
};
contextBridge.exposeInMainWorld('shellApi', shellApi);

const tabPreviewApi: TabPreviewApi = {
  captureWindow: (acrylicTheme) => ipcRenderer.invoke('tab-preview:capture-window', acrylicTheme),
};
contextBridge.exposeInMainWorld('tabPreviewApi', tabPreviewApi);

const todoApi: TodoApi = {
  getAllLists: () => ipcRenderer.invoke('todo:get-all-lists'),
  createList: (input: CreateTodoListPayload) => ipcRenderer.invoke('todo:create-list', input),
  updateList: (listId: string, input: UpdateTodoListPayload) =>
    ipcRenderer.invoke('todo:update-list', listId, input),
  deleteList: (listId: string) => ipcRenderer.invoke('todo:delete-list', listId),
  reorderLists: (ids: string[]) => ipcRenderer.invoke('todo:reorder-lists', ids),

  createTodo: (input: CreateTodoPayload) => ipcRenderer.invoke('todo:create-todo', input),
  updateTodo: (todoId: string, input: UpdateTodoPayload) =>
    ipcRenderer.invoke('todo:update-todo', todoId, input),
  deleteTodo: (todoId: string) => ipcRenderer.invoke('todo:delete-todo', todoId),
  completeTodo: (todoId: string) => ipcRenderer.invoke('todo:complete-todo', todoId),
  uncompleteTodo: (todoId: string) => ipcRenderer.invoke('todo:uncomplete-todo', todoId),
  getTodosByList: (listId: string, includeCompleted: boolean) =>
    ipcRenderer.invoke('todo:get-by-list', listId, includeCompleted),
  searchTodos: (query: string) => ipcRenderer.invoke('todo:search', query),
  moveTodo: (todoId: string, targetListId: string) =>
    ipcRenderer.invoke('todo:move', todoId, targetListId),

  getMyDayTodos: (date: string) => ipcRenderer.invoke('todo:get-my-day', date),
  getImportantTodos: () => ipcRenderer.invoke('todo:get-important'),
  getPlannedTodos: () => ipcRenderer.invoke('todo:get-planned'),
  getAllTodos: () => ipcRenderer.invoke('todo:get-all'),
  getCompletedTodos: () => ipcRenderer.invoke('todo:get-completed'),

  addToMyDay: (todoId: string, date: string) =>
    ipcRenderer.invoke('todo:add-to-my-day', todoId, date),
  removeFromMyDay: (todoId: string) => ipcRenderer.invoke('todo:remove-from-my-day', todoId),
  getYesterdayIncomplete: (today: string) =>
    ipcRenderer.invoke('todo:get-yesterday-incomplete', today),
  getMyDaySuggestions: (today: string) => ipcRenderer.invoke('todo:get-my-day-suggestions', today),

  createStep: (input: CreateTodoStepPayload) => ipcRenderer.invoke('todo:create-step', input),
  updateStep: (stepId: string, input: UpdateTodoStepPayload) =>
    ipcRenderer.invoke('todo:update-step', stepId, input),
  deleteStep: (stepId: string) => ipcRenderer.invoke('todo:delete-step', stepId),
  reorderSteps: (ids: string[]) => ipcRenderer.invoke('todo:reorder-steps', ids),

  createReminder: (input: CreateTodoReminderPayload) =>
    ipcRenderer.invoke('todo:create-reminder', input),
  deleteReminder: (reminderId: string) => ipcRenderer.invoke('todo:delete-reminder', reminderId),
  getRemindersByTodo: (todoId: string) => ipcRenderer.invoke('todo:get-reminders', todoId),

  getDismissedDate: () => ipcRenderer.invoke('todo:get-dismissed-date'),
  setDismissedDate: (date: string) => ipcRenderer.invoke('todo:set-dismissed-date', date),

  getBackgrounds: () => ipcRenderer.invoke('todo:get-backgrounds'),
  updateBackgrounds: (payload) => ipcRenderer.invoke('todo:update-backgrounds', payload),
};
contextBridge.exposeInMainWorld('todoApi', todoApi);

const knowledgeApi: KnowledgeApi = {
  listLibraries: () => ipcRenderer.invoke('knowledge:list-libraries'),
  createLibrary: (input) => ipcRenderer.invoke('knowledge:create-library', input),
  updateLibrary: (libraryId, input) =>
    ipcRenderer.invoke('knowledge:update-library', libraryId, input),
  deleteLibrary: (libraryId: string) => ipcRenderer.invoke('knowledge:delete-library', libraryId),
  listSpaces: (libraryId?: string) => ipcRenderer.invoke('knowledge:list-spaces', libraryId),
  createSpace: (input) => ipcRenderer.invoke('knowledge:create-space', input),
  updateSpace: (spaceId, input) => ipcRenderer.invoke('knowledge:update-space', spaceId, input),
  deleteSpace: (spaceId: string) => ipcRenderer.invoke('knowledge:delete-space', spaceId),
  listTree: (input) => ipcRenderer.invoke('knowledge:list-tree', input),
  createFolder: (input) => ipcRenderer.invoke('knowledge:create-folder', input),
  createPage: (input) => ipcRenderer.invoke('knowledge:create-page', input),
  getPage: (pageId: string) => ipcRenderer.invoke('knowledge:get-page', pageId),
  updatePage: (pageId, input) => ipcRenderer.invoke('knowledge:update-page', pageId, input),
  listQuickNotes: (input) => ipcRenderer.invoke('knowledge:list-quick-notes', input),
  createQuickNote: (input) => ipcRenderer.invoke('knowledge:create-quick-note', input),
  updateQuickNote: (noteId, input) =>
    ipcRenderer.invoke('knowledge:update-quick-note', noteId, input),
  archiveQuickNote: (noteId: string) => ipcRenderer.invoke('knowledge:archive-quick-note', noteId),
  convertQuickNoteToPage: (noteId, input) =>
    ipcRenderer.invoke('knowledge:convert-quick-note-to-page', noteId, input),
  linkQuickNoteTodo: (noteId: string, todoId: string) =>
    ipcRenderer.invoke('knowledge:link-quick-note-todo', noteId, todoId),
  saveAsset: (input) => ipcRenderer.invoke('knowledge:save-asset', input),
  getAsset: (assetId: string) => ipcRenderer.invoke('knowledge:get-asset', assetId),
  previewAsset: (assetId: string) => ipcRenderer.invoke('knowledge:preview-asset', assetId),
  openAsset: (assetId: string) => ipcRenderer.invoke('knowledge:open-asset', assetId),
  showAssetInFolder: (assetId: string) =>
    ipcRenderer.invoke('knowledge:show-asset-in-folder', assetId),
  importFiles: (input) => ipcRenderer.invoke('knowledge:import-files', input),
  clearPreviewCache: () => ipcRenderer.invoke('knowledge:clear-preview-cache'),
  search: (input) => ipcRenderer.invoke('knowledge:search', input),
  listTags: (input) => ipcRenderer.invoke('knowledge:list-tags', input),
  createTag: (input) => ipcRenderer.invoke('knowledge:create-tag', input),
  updateTag: (tagId, input) => ipcRenderer.invoke('knowledge:update-tag', tagId, input),
  bindTag: (input) => ipcRenderer.invoke('knowledge:bind-tag', input),
  unbindTag: (input) => ipcRenderer.invoke('knowledge:unbind-tag', input),
  listTagTargets: (input) => ipcRenderer.invoke('knowledge:list-tag-targets', input),
  listPageLinks: (pageId) => ipcRenderer.invoke('knowledge:list-page-links', pageId),
  listBacklinks: (pageId) => ipcRenderer.invoke('knowledge:list-backlinks', pageId),
  linkTodoSource: (input) => ipcRenderer.invoke('knowledge:link-todo-source', input),
  getGraph: (input) => ipcRenderer.invoke('knowledge:get-graph', input),
  listOrphanPages: (input) => ipcRenderer.invoke('knowledge:list-orphan-pages', input),
  moveNode: (nodeId, input) => ipcRenderer.invoke('knowledge:move-node', nodeId, input),
  updateNode: (nodeId, input) => ipcRenderer.invoke('knowledge:update-node', nodeId, input),
  archiveNode: (nodeId: string) => ipcRenderer.invoke('knowledge:archive-node', nodeId),
  toggleFavorite: (nodeId: string, favorite: boolean) =>
    ipcRenderer.invoke('knowledge:toggle-favorite', nodeId, favorite),
  deleteNode: (nodeId: string) => ipcRenderer.invoke('knowledge:delete-node', nodeId),
};
contextBridge.exposeInMainWorld('knowledgeApi', knowledgeApi);

contextBridge.exposeInMainWorld('quickNoteWindowApi', {
  show: (prefill) => ipcRenderer.invoke('quick-note:show-window', prefill),
  create: (prefill) => ipcRenderer.invoke('quick-note:create-window', prefill),
  close: () => ipcRenderer.invoke('quick-note:close-window'),
  dock: () => ipcRenderer.invoke('quick-note:dock-window'),
  collapse: () => ipcRenderer.invoke('quick-note:collapse-window'),
  expand: () => ipcRenderer.invoke('quick-note:expand-window'),
  preview: (expanded: boolean) => ipcRenderer.invoke('quick-note:preview-window', expanded),
  setAlwaysOnTop: (alwaysOnTop: boolean) =>
    ipcRenderer.invoke('quick-note:set-always-on-top', alwaysOnTop),
  getWindowMeta: () => ipcRenderer.invoke('quick-note:get-window-meta'),
  onPrefill: (
    listener: (payload: import('@/contracts/knowledge').QuickNotePrefillPayload) => void
  ) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      payload: import('@/contracts/knowledge').QuickNotePrefillPayload
    ) => listener(payload);
    ipcRenderer.on('quick-note:prefill', wrappedListener);
    return () => ipcRenderer.removeListener('quick-note:prefill', wrappedListener);
  },
  onCollapsedState: (listener: (collapsed: boolean, previewing: boolean) => void) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      collapsed: boolean,
      previewing: boolean
    ) => listener(collapsed, previewing);
    ipcRenderer.on('quick-note:collapsed-state', wrappedListener);
    return () => ipcRenderer.removeListener('quick-note:collapsed-state', wrappedListener);
  },
} satisfies import('@/contracts/knowledge').QuickNoteWindowApi);

const homeWorkspaceApi: HomeWorkspaceApi = {
  getBackground: () => ipcRenderer.invoke('home-workspace:get-background'),
  updateBackground: (payload: {
    header?: { color?: string; image?: string; video?: string; style?: Record<string, unknown> };
    sidebar?: { color?: string; image?: string; video?: string; style?: Record<string, unknown> };
  }) => ipcRenderer.invoke('home-workspace:update-background', payload),
};
contextBridge.exposeInMainWorld('homeWorkspaceApi', homeWorkspaceApi);

const mediaApi: MediaApi = {
  compressImage: (dataUrl: string, options: CompressImageOptions) =>
    ipcRenderer.invoke('media:compress-image', dataUrl, options),
  compressVideo: (filePath: string, options: CompressVideoOptions) =>
    ipcRenderer.invoke('media:compress-video', filePath, options),
  checkFfmpeg: () => ipcRenderer.invoke('media:check-ffmpeg'),
};
contextBridge.exposeInMainWorld('mediaApi', mediaApi);

const multiDeviceClipboardApi: MultiDeviceClipboardApi = {
  listItems: () => ipcRenderer.invoke('multi-device-clipboard:list-items'),
  applyItem: (itemId: string) => ipcRenderer.invoke('multi-device-clipboard:apply-item', itemId),
  copyItem: (itemId: string) => ipcRenderer.invoke('multi-device-clipboard:copy-item', itemId),
  showItemPreview: (itemId: string) =>
    ipcRenderer.invoke('multi-device-clipboard:show-item-preview', itemId),
  deleteItem: (itemId: string) => ipcRenderer.invoke('multi-device-clipboard:delete-item', itemId),
  clearHistory: () => ipcRenderer.invoke('multi-device-clipboard:clear-history'),
  listDevices: () => ipcRenderer.invoke('multi-device-clipboard:list-devices'),
  listDeviceStatuses: (onlineWindowSeconds: number) =>
    ipcRenderer.invoke('multi-device-clipboard:list-device-statuses', onlineWindowSeconds),
  scanDevices: (onlineWindowSeconds: number) =>
    ipcRenderer.invoke('multi-device-clipboard:scan-devices', onlineWindowSeconds),
  listDiscoveredDevices: () => ipcRenderer.invoke('multi-device-clipboard:list-discovered-devices'),
  listPairingRequests: () => ipcRenderer.invoke('multi-device-clipboard:list-pairing-requests'),
  startPairing: (deviceId: string) =>
    ipcRenderer.invoke('multi-device-clipboard:start-pairing', deviceId),
  startPairingByAddress: (endpoint: string) =>
    ipcRenderer.invoke('multi-device-clipboard:start-pairing-by-address', endpoint),
  approvePairing: (requestId: string) =>
    ipcRenderer.invoke('multi-device-clipboard:approve-pairing', requestId),
  rejectPairing: (requestId: string) =>
    ipcRenderer.invoke('multi-device-clipboard:reject-pairing', requestId),
  forgetDevice: (deviceId: string) =>
    ipcRenderer.invoke('multi-device-clipboard:forget-device', deviceId),
  showWindow: () => ipcRenderer.invoke('multi-device-clipboard:show-window'),
  closeWindow: () => ipcRenderer.invoke('multi-device-clipboard:close-window'),
  openDevTools: () => ipcRenderer.invoke('multi-device-clipboard:open-devtools'),
  onEvent: (listener: (event: MultiDeviceClipboardEvent) => void) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      payload: MultiDeviceClipboardEvent
    ) => listener(payload);
    ipcRenderer.on('multi-device-clipboard:event', wrappedListener);
    return () => ipcRenderer.removeListener('multi-device-clipboard:event', wrappedListener);
  },
};
contextBridge.exposeInMainWorld('multiDeviceClipboardApi', multiDeviceClipboardApi);

const webviewApi = {
  checkDomain: (domain: string) => ipcRenderer.invoke('webview:check-domain', domain),
  getInjectedScripts: (domain: string) =>
    ipcRenderer.invoke('webview:get-injected-scripts', domain),
  openNewWindow: (url: string) => ipcRenderer.invoke('webview:open-new-window', url),
  clearSession: () => ipcRenderer.invoke('webview:clear-session'),
  // Chrome ��չ����
  installExtension: (sourcePath: string) =>
    ipcRenderer.invoke('webview:install-extension', sourcePath),
  removeExtension: (id: string) => ipcRenderer.invoke('webview:remove-extension', id),
  toggleExtension: (id: string, enabled: boolean) =>
    ipcRenderer.invoke('webview:toggle-extension', id, enabled),
  getExtensions: () => ipcRenderer.invoke('webview:get-extensions'),
  openScriptEditor: (scriptId?: string, domain?: string) =>
    ipcRenderer.invoke('webview:open-script-editor', scriptId, domain),
};
contextBridge.exposeInMainWorld('webviewApi', webviewApi);

const terminalApi: TerminalApi = {
  listProfiles: () => ipcRenderer.invoke('terminal:list-profiles'),
  listSessions: () => ipcRenderer.invoke('terminal:list-sessions'),
  createSession: (payload: CreateTerminalSessionPayload) =>
    ipcRenderer.invoke('terminal:create-session', payload),
  getBuffer: (sessionId: string) => ipcRenderer.invoke('terminal:get-buffer', sessionId),
  clearBuffer: (sessionId: string) => ipcRenderer.invoke('terminal:clear-buffer', sessionId),
  write: (sessionId: string, data: string) => ipcRenderer.invoke('terminal:write', sessionId, data),
  resizeSession: (payload: ResizeTerminalSessionPayload) =>
    ipcRenderer.invoke('terminal:resize-session', payload),
  killSession: (sessionId: string) => ipcRenderer.invoke('terminal:kill-session', sessionId),
  attachSession: (sessionId: string, target: string) =>
    ipcRenderer.invoke('terminal:attach-session', sessionId, target),
  attachToMain: (sessionId: string) => ipcRenderer.invoke('terminal:attach-main', sessionId),
  detachToWindow: (sessionId: string, kind?: DetachedTerminalSessionKind, label?: string) =>
    ipcRenderer.invoke('terminal:detach-to-window', sessionId, kind ?? 'local', label ?? ''),
  returnDetachedToMain: (sessionId: string, target: string, kind?: DetachedTerminalSessionKind) =>
    ipcRenderer.invoke('terminal:return-detached-to-main', sessionId, target, kind ?? 'local'),
  readClipboardText: () => ipcRenderer.invoke('terminal:clipboard-read'),
  writeClipboardText: (text: string) => ipcRenderer.invoke('terminal:clipboard-write', text),
  selectProfileImage: (): Promise<TerminalProfileImageResult | null> =>
    ipcRenderer.invoke('terminal:select-profile-image'),
  onEvent: (listener: (event: TerminalEventEnvelope) => void) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, payload: TerminalEventEnvelope) =>
      listener(payload);
    ipcRenderer.on('terminal:event', wrappedListener);
    return () => ipcRenderer.removeListener('terminal:event', wrappedListener);
  },
};
contextBridge.exposeInMainWorld('terminalApi', terminalApi);

const androidApi: AndroidToolsApi = {
  getToolchainStatus: () => ipcRenderer.invoke('android:get-toolchain-status'),
  listDevices: () => ipcRenderer.invoke('android:list-devices'),
  pairWireless: (input) => ipcRenderer.invoke('android:pair-wireless', input),
  connectWireless: (address) => ipcRenderer.invoke('android:connect-wireless', address),
  disconnectWireless: (serial) => ipcRenderer.invoke('android:disconnect-wireless', serial),
  onDevicesChanged: (listener: (event: AndroidDeviceEvent) => void) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, payload: AndroidDeviceEvent) =>
      listener(payload);
    ipcRenderer.on('android:devices-changed', wrappedListener);
    return () => ipcRenderer.removeListener('android:devices-changed', wrappedListener);
  },
  listSessions: () => ipcRenderer.invoke('android:list-sessions'),
  startMirror: (input) => ipcRenderer.invoke('android:start-mirror', input),
  onMirrorStats: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, stats: Parameters<typeof listener>[0]) =>
      listener(stats);
    ipcRenderer.on('android:mirror-stats', wrapped);
    return () => ipcRenderer.removeListener('android:mirror-stats', wrapped);
  },
  startAudio: (input) => ipcRenderer.invoke('android:start-audio', input),
  startOtg: (input) => ipcRenderer.invoke('android:start-otg', input),
  stopSession: (sessionId) => ipcRenderer.invoke('android:stop-session', sessionId),
  getFastbootDevices: () => ipcRenderer.invoke('android:fastboot-list-devices'),
  fastbootGetVars: (deviceSerial, names) =>
    ipcRenderer.invoke('android:fastboot-get-vars', deviceSerial, names),
  fastbootReboot: (deviceSerial, target) =>
    ipcRenderer.invoke('android:fastboot-reboot', deviceSerial, target),
  onSessionEvent: (listener: (event: AndroidSessionEvent) => void) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, payload: AndroidSessionEvent) =>
      listener(payload);
    ipcRenderer.on('android:session-event', wrappedListener);
    return () => ipcRenderer.removeListener('android:session-event', wrappedListener);
  },
  getToolchainDownloadStatus: () => ipcRenderer.invoke('android:get-toolchain-download-status'),
  downloadToolchain: () => ipcRenderer.invoke('android:download-toolchain'),
  onToolchainDownloadProgress: (listener: (progress: AndroidToolchainDownloadProgress) => void) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      payload: AndroidToolchainDownloadProgress
    ) => listener(payload);
    ipcRenderer.on('android:toolchain-download-progress', wrappedListener);
    return () => ipcRenderer.removeListener('android:toolchain-download-progress', wrappedListener);
  },
  input: {
    getConfig: () => ipcRenderer.invoke('android:get-input-config'),
    updateConfig: (patch) => ipcRenderer.invoke('android:update-input-config', patch),
    start: () => ipcRenderer.invoke('android:start-input-sharing'),
    stop: (reason) => ipcRenderer.invoke('android:stop-input-sharing', reason),
    toggle: () => ipcRenderer.invoke('android:toggle-input-sharing'),
    getStatus: () => ipcRenderer.invoke('android:get-input-status'),
    onStatus: (listener) => {
      const wrappedListener = (
        _event: Electron.IpcRendererEvent,
        status: import('@/contracts/android-tools').AndroidInputStatus
      ) => listener(status);
      ipcRenderer.on('android:input-status', wrappedListener);
      return () => ipcRenderer.removeListener('android:input-status', wrappedListener);
    },
  } satisfies AndroidInputApi,
};
contextBridge.exposeInMainWorld('androidApi', androidApi);

// ���� SSH API ������������������������������������������������������������������������������������������������������

const sshApi: SshApi = {
  // Profile CRUD
  listProfiles: () => ipcRenderer.invoke('ssh:list-profiles'),
  listFolders: () => ipcRenderer.invoke('ssh:list-folders'),
  createFolder: (input: CreateSshProfileFolderInput) =>
    ipcRenderer.invoke('ssh:create-folder', input),
  updateFolder: (input: UpdateSshProfileFolderInput) =>
    ipcRenderer.invoke('ssh:update-folder', input),
  deleteFolder: (id: string) => ipcRenderer.invoke('ssh:delete-folder', id),
  createProfile: (input: CreateSshProfileInput) => ipcRenderer.invoke('ssh:create-profile', input),
  updateProfile: (input: UpdateSshProfileInput) => ipcRenderer.invoke('ssh:update-profile', input),
  deleteProfile: (id: string) => ipcRenderer.invoke('ssh:delete-profile', id),

  // Connection management
  listSessions: () => ipcRenderer.invoke('ssh:list-sessions'),
  connect: (input: ConnectSshInput) => ipcRenderer.invoke('ssh:connect', input),
  disconnect: (sessionId: string) => ipcRenderer.invoke('ssh:disconnect', sessionId),
  detachToWindow: (sessionId: string, label?: string) =>
    ipcRenderer.invoke('terminal:detach-to-window', sessionId, 'ssh', label ?? ''),
  getBuffer: (sessionId: string) => ipcRenderer.invoke('ssh:get-buffer', sessionId),
  getBufferSnapshot: (sessionId: string) =>
    ipcRenderer.invoke('ssh:get-buffer-snapshot', sessionId),
  clearBuffer: (sessionId: string) => ipcRenderer.invoke('ssh:clear-buffer', sessionId),
  setOutputPaused: (sessionId: string, paused: boolean) =>
    ipcRenderer.invoke('ssh:set-output-paused', sessionId, paused),

  // I/O
  write: (sessionId: string, data: string) => ipcRenderer.invoke('ssh:write', sessionId, data),
  resizeSession: (input: ResizeSshSessionInput) => ipcRenderer.invoke('ssh:resize-session', input),

  // Known hosts
  listKnownHosts: () => ipcRenderer.invoke('ssh:list-known-hosts'),
  verifyHostFingerprint: (host, port, algorithm, fingerprint) =>
    ipcRenderer.invoke('ssh:verify-host-fingerprint', host, port, algorithm, fingerprint),
  trustHost: (input: TrustHostInput) => ipcRenderer.invoke('ssh:trust-host', input),
  deleteKnownHost: (id: string) => ipcRenderer.invoke('ssh:delete-known-host', id),

  // SSH Agent
  listAgentIdentities: () => ipcRenderer.invoke('ssh:list-agent-identities'),
  listManagedKeys: () => ipcRenderer.invoke('ssh:list-managed-keys'),
  generateManagedKey: (input) => ipcRenderer.invoke('ssh:generate-managed-key', input),
  importManagedKey: (input) => ipcRenderer.invoke('ssh:import-managed-key', input),
  exportManagedKey: (id: string) => ipcRenderer.invoke('ssh:export-managed-key', id),
  deleteManagedKey: (id: string) => ipcRenderer.invoke('ssh:delete-managed-key', id),

  // Port forwarding
  listPortForwards: (profileId: string) => ipcRenderer.invoke('ssh:list-port-forwards', profileId),
  createPortForward: (input: CreatePortForwardInput) =>
    ipcRenderer.invoke('ssh:create-port-forward', input),
  updatePortForward: (input: UpdatePortForwardInput) =>
    ipcRenderer.invoke('ssh:update-port-forward', input),
  deletePortForward: (id: string) => ipcRenderer.invoke('ssh:delete-port-forward', id),
  startPortForward: (sessionId: string, forwardId: string) =>
    ipcRenderer.invoke('ssh:start-port-forward', sessionId, forwardId),
  stopPortForward: (sessionId: string, forwardId: string) =>
    ipcRenderer.invoke('ssh:stop-port-forward', sessionId, forwardId),
  listForwardStatus: (sessionId: string) =>
    ipcRenderer.invoke('ssh:list-forward-status', sessionId),
  getPortOccupant: (host: string, port: number) =>
    ipcRenderer.invoke('ssh:get-port-occupant', host, port),
  killPortOccupant: (pid: number) => ipcRenderer.invoke('ssh:kill-port-occupant', pid),

  // Traffic statistics
  getForwardTraffic: (sessionId: string) =>
    ipcRenderer.invoke('ssh:get-forward-traffic', sessionId),

  // Port forward import/export
  exportPortForwards: (profileId: string) =>
    ipcRenderer.invoke('ssh:export-port-forwards', profileId),
  importPortForwards: (profileId: string, jsonData: string) =>
    ipcRenderer.invoke('ssh:import-port-forwards', profileId, jsonData),

  // Event subscription
  onEvent: (listener: (event: SshEventEnvelope) => void) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, payload: SshEventEnvelope) =>
      listener(payload);
    ipcRenderer.on('ssh:event', wrappedListener);
    return () => ipcRenderer.removeListener('ssh:event', wrappedListener);
  },
};
contextBridge.exposeInMainWorld('sshApi', sshApi);

const ftpApi: FtpApi = {
  listProfiles: () => ipcRenderer.invoke('ftp:list-profiles'),
  listFolders: () => ipcRenderer.invoke('ftp:list-folders'),
  createFolder: (input: CreateFtpSessionFolderInput) =>
    ipcRenderer.invoke('ftp:create-folder', input),
  updateFolder: (input: UpdateFtpSessionFolderInput) =>
    ipcRenderer.invoke('ftp:update-folder', input),
  deleteFolder: (id: string) => ipcRenderer.invoke('ftp:delete-folder', id),
  createProfile: (input: CreateFtpProfileInput) => ipcRenderer.invoke('ftp:create-profile', input),
  updateProfile: (input: UpdateFtpProfileInput) => ipcRenderer.invoke('ftp:update-profile', input),
  deleteProfile: (id: string) => ipcRenderer.invoke('ftp:delete-profile', id),

  listSessions: () => ipcRenderer.invoke('ftp:list-sessions'),
  listRestoreStates: () => ipcRenderer.invoke('ftp:list-restore-states'),
  upsertRestoreState: (input: UpsertFtpRestoreStateInput) =>
    ipcRenderer.invoke('ftp:upsert-restore-state', input),
  deleteRestoreState: (sessionId: string) =>
    ipcRenderer.invoke('ftp:delete-restore-state', sessionId),
  connect: (input: ConnectFtpInput) => ipcRenderer.invoke('ftp:connect', input),
  cancelAuthChallenge: (authSessionId: string) =>
    ipcRenderer.invoke('ftp:cancel-auth-challenge', authSessionId),
  disconnect: (sessionId: string) => ipcRenderer.invoke('ftp:disconnect', sessionId),

  listRemoteDirectory: (sessionId: string, path: string) =>
    ipcRenderer.invoke('ftp:list-remote-directory', sessionId, path),
  computeRemoteFileSha256: (sessionId: string, path: string) =>
    ipcRenderer.invoke('ftp:compute-remote-file-sha256', sessionId, path),
  loadRemoteImagePreview: (sessionId: string, path: string, maxBytes?: number) =>
    ipcRenderer.invoke('ftp:load-remote-image-preview', sessionId, path, maxBytes),
  loadRemoteTextFile: (sessionId: string, path: string, maxBytes?: number) =>
    ipcRenderer.invoke('ftp:load-remote-text-file', sessionId, path, maxBytes),
  saveRemoteTextFile: (sessionId: string, path: string, content: string) =>
    ipcRenderer.invoke('ftp:save-remote-text-file', sessionId, path, content),
  exportRemotePathToLocal: (sessionId: string, remotePath: string, localPath: string) =>
    ipcRenderer.invoke('ftp:export-remote-path-to-local', sessionId, remotePath, localPath),
  openExternalEditorDraft: (sessionId: string, path: string, options?: FtpExternalEditorOptions) =>
    ipcRenderer.invoke('ftp:open-external-editor-draft', sessionId, path, options),
  createRemoteDir: (sessionId: string, path: string) =>
    ipcRenderer.invoke('ftp:create-remote-dir', sessionId, path),
  renameRemotePath: (sessionId: string, oldPath: string, newPath: string) =>
    ipcRenderer.invoke('ftp:rename-remote-path', sessionId, oldPath, newPath),
  deleteRemotePath: (sessionId: string, path: string) =>
    ipcRenderer.invoke('ftp:delete-remote-path', sessionId, path),
  chmodRemotePath: (sessionId: string, path: string, mode: string) =>
    ipcRenderer.invoke('ftp:chmod-remote-path', sessionId, path, mode),

  listLocalDirectory: (path: string) => ipcRenderer.invoke('ftp:list-local-directory', path),
  computeLocalFileSha256: (path: string) =>
    ipcRenderer.invoke('ftp:compute-local-file-sha256', path),
  loadLocalImagePreview: (path: string, maxBytes?: number) =>
    ipcRenderer.invoke('ftp:load-local-image-preview', path, maxBytes),
  createLocalDir: (path: string) => ipcRenderer.invoke('ftp:create-local-dir', path),
  renameLocalPath: (oldPath: string, newPath: string) =>
    ipcRenderer.invoke('ftp:rename-local-path', oldPath, newPath),
  deleteLocalPath: (path: string) => ipcRenderer.invoke('ftp:delete-local-path', path),
  copyLocalPath: (sourcePath: string, targetPath: string) =>
    ipcRenderer.invoke('ftp:copy-local-path', sourcePath, targetPath),
  getDefaultLocalPath: () => ipcRenderer.invoke('ftp:get-default-local-path'),

  uploadFile: (
    sessionId: string,
    localPath: string,
    remotePath: string,
    options?: FtpTransferOptions
  ) => ipcRenderer.invoke('ftp:upload-file', sessionId, localPath, remotePath, options),
  downloadFile: (
    sessionId: string,
    remotePath: string,
    localPath: string,
    options?: FtpTransferOptions
  ) => ipcRenderer.invoke('ftp:download-file', sessionId, remotePath, localPath, options),
  fxpTransfer: (
    sourceSessionId: string,
    sourcePath: string,
    targetSessionId: string,
    targetPath: string
  ) =>
    ipcRenderer.invoke(
      'ftp:fxp-transfer',
      sourceSessionId,
      sourcePath,
      targetSessionId,
      targetPath
    ),
  listTransferTasks: () => ipcRenderer.invoke('ftp:list-transfer-tasks'),
  getRetryPolicy: () => ipcRenderer.invoke('ftp:get-retry-policy'),
  updateRetryPolicy: (input: FtpRetryPolicy) =>
    ipcRenderer.invoke('ftp:update-retry-policy', input),
  deleteTransferTask: (taskId: string) => ipcRenderer.invoke('ftp:delete-transfer-task', taskId),
  updateTaskPriority: (taskId: string, priority: string) =>
    ipcRenderer.invoke('ftp:update-task-priority', taskId, priority),
  pauseTask: (taskId: string) => ipcRenderer.invoke('ftp:pause-task', taskId),
  resumeTask: (taskId: string) => ipcRenderer.invoke('ftp:resume-task', taskId),
  retryTask: (taskId: string) => ipcRenderer.invoke('ftp:retry-task', taskId),
  pauseAllTasks: () => ipcRenderer.invoke('ftp:pause-all-tasks'),
  resumeAllTasks: () => ipcRenderer.invoke('ftp:resume-all-tasks'),
  listScheduledTasks: () => ipcRenderer.invoke('ftp:list-scheduled-tasks'),
  upsertScheduledTask: (input) => ipcRenderer.invoke('ftp:upsert-scheduled-task', input),
  deleteScheduledTask: (taskId: string) => ipcRenderer.invoke('ftp:delete-scheduled-task', taskId),
  runScheduledTaskNow: (taskId: string) => ipcRenderer.invoke('ftp:run-scheduled-task-now', taskId),
  listFilterPresets: () => ipcRenderer.invoke('ftp:list-filter-presets'),
  upsertFilterPreset: (input) => ipcRenderer.invoke('ftp:upsert-filter-preset', input),
  deleteFilterPreset: (presetId: string) =>
    ipcRenderer.invoke('ftp:delete-filter-preset', presetId),
  getWindowsContextMenuStatus: () => ipcRenderer.invoke('ftp:get-windows-context-menu-status'),
  installWindowsContextMenu: () => ipcRenderer.invoke('ftp:install-windows-context-menu'),
  uninstallWindowsContextMenu: () => ipcRenderer.invoke('ftp:uninstall-windows-context-menu'),
  getPendingExternalPaths: () => ipcRenderer.invoke('ftp:get-pending-external-paths'),
  clearPendingExternalPaths: (paths?: string[]) =>
    ipcRenderer.invoke('ftp:clear-pending-external-paths', paths),
  prepareRemoteDragExport: (sessionId: string, remotePaths: string[]) =>
    ipcRenderer.invoke('ftp:prepare-remote-drag-export', sessionId, remotePaths),
  startPreparedDrag: (localPaths: string[]) => {
    ipcRenderer.send('ftp:start-prepared-drag', localPaths);
  },

  onEvent: (listener: (event: FtpEventEnvelope) => void) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, payload: FtpEventEnvelope) =>
      listener(payload);
    ipcRenderer.on('ftp:event', wrappedListener);
    return () => ipcRenderer.removeListener('ftp:event', wrappedListener);
  },
};
contextBridge.exposeInMainWorld('ftpApi', ftpApi);

import type { TrayApi } from '@/contracts/tray';
import type { ProcessManagerApi } from '@/contracts/process_manager';
import type {
  SplashAnimationCatalogPayload,
  SplashApi,
  SplashStartupProgressPayload,
} from '@/contracts/splash';

const splashApi: SplashApi = {
  getProgress: () => ipcRenderer.invoke('splash:get-progress'),
  onProgress: (listener: (payload: SplashStartupProgressPayload) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: SplashStartupProgressPayload) =>
      listener(payload);
    ipcRenderer.on('splash:progress', wrapped);
    return () => ipcRenderer.removeListener('splash:progress', wrapped);
  },
  enterApp: () => ipcRenderer.send('splash:enter-app'),
  onStartExit: (listener: () => void) => {
    const wrapped = () => listener();
    ipcRenderer.on('splash:start-exit', wrapped);
    return () => ipcRenderer.removeListener('splash:start-exit', wrapped);
  },
  notifyExitFinished: () => ipcRenderer.send('splash:exit-finished'),
  reportMainRendererProgress: (percent: number) =>
    ipcRenderer.send('splash:main-renderer-progress', percent),
  notifyMainRendererReady: () => ipcRenderer.send('splash:main-renderer-ready'),
  getAnimationCatalog: () => ipcRenderer.invoke('splash:get-animation-catalog'),
  onAnimationCatalog: (listener: (payload: SplashAnimationCatalogPayload) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: SplashAnimationCatalogPayload) =>
      listener(payload);
    ipcRenderer.on('splash:animation-catalog', wrapped);
    return () => ipcRenderer.removeListener('splash:animation-catalog', wrapped);
  },
};
contextBridge.exposeInMainWorld('splashApi', splashApi);

const trayApi: TrayApi = {
  resize: (width, height) => ipcRenderer.send('tray-menu:resize', width, height),
  quit: () => ipcRenderer.send('tray:quit'),
  showWindow: () => ipcRenderer.send('tray:show-window'),
  onContextMenu: (listener: (x: number, y: number) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, x: number, y: number) => listener(x, y);
    ipcRenderer.on('tray:context-menu', wrapped);
    return () => ipcRenderer.removeListener('tray:context-menu', wrapped);
  },
};
contextBridge.exposeInMainWorld('trayApi', trayApi);

const processManagerApi: ProcessManagerApi = {
  getTaskManagerSnapshot: () => ipcRenderer.invoke('process-manager:snapshot'),
  getProcessList: () => ipcRenderer.invoke('process-manager:list'),
  getGpuInfo: () => ipcRenderer.invoke('process-manager:gpu-info'),
  killProcess: (pid: number) => ipcRenderer.invoke('process-manager:kill', pid),
};
contextBridge.exposeInMainWorld('processManagerApi', processManagerApi);

const hostOverlayApi: HostOverlayApi = {
  present: (state) => ipcRenderer.invoke('host-overlay:present', state),
  publish: (state) => ipcRenderer.invoke('host-overlay:publish', state),
  ready: () => ipcRenderer.invoke('host-overlay:ready'),
  finish: () => ipcRenderer.invoke('host-overlay:finish'),
  dispatch: (action) => ipcRenderer.invoke('host-overlay:dispatch', action),
  onState: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, state: HostOverlayState | null) =>
      listener(state);
    ipcRenderer.on('host-overlay:state', wrapped);
    return () => ipcRenderer.removeListener('host-overlay:state', wrapped);
  },
  onAction: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, action: HostOverlayAction) =>
      listener(action);
    ipcRenderer.on('host-overlay:action', wrapped);
    return () => ipcRenderer.removeListener('host-overlay:action', wrapped);
  },
};
contextBridge.exposeInMainWorld('hostOverlayApi', hostOverlayApi);

const devInspectorApi: DevInspectorApi = {
  getStatus: () => ipcRenderer.invoke('dev-inspector:get-status'),
  openMainInspector: () => ipcRenderer.invoke('dev-inspector:open-main'),
  onStatusChanged: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, status: DevInspectorStatus) =>
      listener(status);
    ipcRenderer.on('dev-inspector:status-changed', wrapped);
    return () => ipcRenderer.removeListener('dev-inspector:status-changed', wrapped);
  },
};
contextBridge.exposeInMainWorld('devInspectorApi', devInspectorApi);
