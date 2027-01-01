import {
  getPluginPageRoutePath,
  getPluginStartupPage,
  hiddenMainWindowItems,
  runtimeStartupEnabled,
  supportsRuntimeStartup,
  supportsStandaloneWindow,
} from '@/contracts/plugin_host';
import type { PluginStateRetention } from '@/contracts/plugin_state_management';
import { refreshExtensionWindows } from './extension_windows';
import { PluginWindowManager } from './plugin_window_manager';
import { isBuiltinDesktop, type DesktopVisibilityEvent } from '@/contracts/desktop_widgets';
import {
  BUILTIN_NATIVE_FEATURES,
  isBuiltinNativeFeature,
  isBuiltinNativeId,
  type BuiltinNativeId,
} from '@/contracts/builtin_native';
import { invokePanel, panelRequest } from './desktop_control';
import { DesktopWindows } from './desktop_windows';
import { DesktopNativeWindows } from './desktop_native_windows';
import { DesktopCards } from './desktop_cards';
import { createWorkflowRuntime } from './workflow_runtime';
import { MarketplaceManagementService } from './marketplace_management';
import { PluginStartupPolicy } from './safe_mode';
import { PluginExtensionRegistry } from './extension_registry';
import {
  shouldActivateOnStartup,
  matchesActivationEvent,
  type PluginActivationEvent,
  type PluginSettingScope,
  type PluginDesktopChange,
  type PluginDesktopRequest,
  type PluginWidgetSize,
  type PluginCommandContext,
  type PluginCapabilityRequest,
  type PluginTrayValue,
  type BrowserHandoffRecord,
} from '@guyantools/plugin-sdk';
import { resolveTrayInvocation, trayCommandState } from './tray_commands';
import { PluginActivationManager } from './activation_manager';
import { samplePluginRuntimeMetrics } from './runtime_metrics';
import { ChildProcessSampler } from '@/main/process-manager/child_metrics';
import { PluginBackupService } from './services/plugin_backup';
import { RemoteWidgetSessions } from './remote_widget_sessions';
import { PluginWidgetRuntime } from './widget_runtime';
import { PluginContextManager } from './context_manager';
import { PluginRuntimeExtensions } from './runtime_extensions';
import { PluginApiError } from './plugin_api_error';
import path from 'path';
import { isDeepStrictEqual } from 'node:util';
import fs from 'fs-extra';
import { app, BrowserWindow, clipboard, dialog, powerMonitor, webContents } from 'electron';
import { PlaybackService } from './services/playback_service';
import { PlaybackOutputFactory } from './services/playback_output_factory';
import {
  normalizeMusicDspConfig,
  type MusicDspConfig,
  type MusicAudioEngineMode,
} from '@/contracts/music_audio_effects';
import { MUSIC_HOST_ID } from '../music/music_playback_controller';
import { MusicSourceRuntime } from '../music/music_source_runtime';
import { MusicSession } from '../music/music_session';
import { MusicCoverFetcher } from '../music/music_cover_fetch';
import type { RouteWorker } from './pool/broker';
import { prepareWorker } from './execution/admission';
import { askWorkerMode, confirmWorker } from './execution/worker_consent';
import { getPluginResourceRoot } from './runtime_security';
import { accessMotionProject } from './splash_projects';
import { PLUGIN_INSTALL_DIR } from '../constants/paths';
import type { PluginRuntimeLogQuery } from '@/contracts/plugin_runtime_logs';
import PluginManager from '../../core/plugin_core/plugin_manager';
import { appConfigManager } from '../app-config/manager';
import type {
  InstalledPluginRecord,
  PluginManifest,
  PluginDevSession,
  PluginWidgetViewInput,
  PluginHostSummary,
  PluginInstallProgress,
  PluginPermission,
  PluginPageDescriptor,
  PluginDevToolsPoint,
  PluginViewportBounds,
  PluginKnowledgeEditorViewInput,
  PluginContributionsSummary,
  PluginAuditEvent,
  PluginPermissionCopy,
  PluginPageOpenPreference,
  PluginPageOpenTarget,
  LocalPluginUpdateInfo,
  PluginSplashAnimationDescriptor,
  PluginSplashAnimationSourceDescriptor,
} from '@/contracts/plugin_host';
import { HostServiceRegistry } from './host_services';
import { resolvePluginProcessRecord, type PluginProcessRecord } from './services/process_service';
import { PluginContributionAssembler } from './contribution_assembler';
import { PluginLifecycleManager } from './lifecycle_manager';
import type { GitPluginInstallInput } from './lifecycle_manager';
import { PluginManifestResolver } from './manifest_resolver';
import { PluginPermissionManager } from './permission_manager';
import { PluginRegistry } from './plugin_registry';
import { PluginRuntimeRouter } from './runtime_router';
import type { HostOverlayAction, HostOverlayState } from '@/contracts/host_overlay';
import { createKnowledgeEditorSession } from '../knowledge/editor_host';
import { knowledgeEditorSessions } from './knowledge_editor_sessions';
import { UtilityWorkerHost } from './utility_worker_host';
import { MarketplaceResolver } from './marketplace_resolver';
import { dbManager } from '../../core/database';
import { JobService } from './services/job_service';
import { resolvePluginPreloadPath } from './preload_path';
import { PluginDevSessionManager, validateDevSession } from './dev_session';
import { readDevSessionFile, watchNativeDevSession } from './dev_session_file';
import { LocalPluginDevChannel } from './dev_channel';
import { toNativePluginThemeDescriptor, toPluginThemeDescriptor } from './theme_bridge';
import { PLUGIN_PERMISSION_META, getDefaultApprovedSuggestions } from './permission_matrix';
import { PluginAuditStore } from './audit_store';
import { PluginCrashPolicy } from './crash_policy';
import { assertPluginDependencies, orderPluginActivations } from './dependency_resolver';
import { PluginBackgroundTaskScheduler } from './background_task_scheduler';
import { isLegacyBuiltinModelSource, ModelRuntimeService } from './services/model_runtime_service';
import type { JobRecord, PlaybackRequest } from '@/contracts/plugin_media';
import type {
  MusicLyrics,
  MusicPage,
  MusicPageRequest,
  MusicSourceAuthState,
  MusicSong,
} from '@/contracts/music';
import { normalizeMusicSourceSong } from '../music/music_source_registry';
import { NATIVE_CORE_NETWORK_ACCESS_CHANNEL } from '@/contracts/native_runtime';
import type {
  NativeRuntimeHandleSummary,
  NativeRuntimeManifest,
  NativeRuntimeMessage,
  NativeWindowAction,
} from '@/contracts/native_runtime';
import { NativeRuntimeManager, type NativeRuntimeHandle } from '@/main/native-runtime/manager';
import { NativeCoreService } from './native_core_service';
import { spawnNativeRuntimeProcess } from '@/main/native-runtime/supervisor';
import {
  NATIVE_SCREENSHOT_CHANNELS,
  NATIVE_SCREENSHOT_PLUGIN_ID,
  type NativeScreenshotCaptureInput,
  type NativeScreenshotRecordInput,
  type NativeRecordingEvent,
  type NativeScreenshotOutputInput,
  type NativeScreenshotOcrProvider,
  type NativeScreenshotSessionRequest,
} from '@/contracts/native_screenshot';
import { NativeServices } from './native_services';
import {
  BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID,
  builtinNativeRoot,
  resolveNativePluginExecutable,
} from './native_plugin_security';
import { NativeScreenshotHost } from '@/main/screenshot/native_host';
import { broadcastScreenshotResult, broadcastScreenshotState } from '@/main/screenshot/events';
import { BrowserDirectoryService } from '../browser-integration/directory';
import { dispatchBrowserAction } from '../browser-integration/dispatch';
import { BrowserHandoffStore } from '../browser-integration/handoff';
import { getBrowserIntegrationService } from '../browser-integration/service';

const REGISTRY_FILE = path.join(PLUGIN_INSTALL_DIR, 'guyantools-plugin-registry.json');
const PLUGIN_INSTALL_CANCELLED_MESSAGE = '已取消插件安装';
export { BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID };

function isPluginInstallCancelled(error: unknown): boolean {
  return error instanceof Error && error.message === PLUGIN_INSTALL_CANCELLED_MESSAGE;
}

export function isBundledModelPluginRecord(
  record: InstalledPluginRecord | undefined,
  bundledRoot: string
): boolean {
  return Boolean(
    record?.manifest.id === 'guyantools.image-enhancement' &&
    isLegacyBuiltinModelSource(record, bundledRoot)
  );
}

export class PluginHost {
  private readonly browserDirectory = new BrowserDirectoryService();
  readonly browserHandoffs = new BrowserHandoffStore();
  private readonly pluginManager = new PluginManager({ baseDir: PLUGIN_INSTALL_DIR });
  private readonly startup = new PluginStartupPolicy();
  private readonly registry = new PluginRegistry(REGISTRY_FILE);
  private readonly hostServices = new HostServiceRegistry(
    path.join(PLUGIN_INSTALL_DIR, 'data'),
    (pluginId) => this.resolvePluginProcessRecord(pluginId),
    () => appConfigManager.getCachedConfig().plugins.networkWhitelist,
    () => appConfigManager.getCachedConfig().plugins.networkIpWhitelist,
    (pluginId) => this.hasUnrestrictedNetworkAccess(pluginId),
    (pluginId) => pluginId === MUSIC_HOST_ID && !this.registry.get(pluginId)
  );
  readonly backups = new PluginBackupService(
    this.hostServices.storage,
    (id) => this.registry.get(id)?.manifest,
    (id, retention) => this.uninstallPlugin(id, retention)
  );
  private readonly activation = new PluginActivationManager({
    authorize: (id) => {
      const record = this.registry.get(id);
      return this.starting.has(id) || (record?.enabled && record.status === 'enabled');
    },
    start: async (id, event, signal) => {
      const record = this.registry.get(id);
      if (!record) throw new PluginApiError('PLUGIN_NOT_FOUND', 'Plugin unavailable');
      const resolved = await this.lifecycleManager.restoreWorkerEntry(record);
      signal.throwIfAborted();
      if (event === 'onStartup' || event.startsWith('onEvent:'))
        await this.runtimeRouter.startWorker(resolved, signal, 'background');
      // The page's 15s first-frame deadline includes both pool waiting and worker startup.
      else if (event.startsWith('onPage:'))
        await this.runtimeRouter.startWorker(resolved, signal, 'foreground', 5_000);
      else await this.runtimeRouter.startWorker(resolved, signal);
    },
    stop: async (id) => {
      this.remoteWidgets.freezePlugin(id);
      await this.runtimeRouter.suspendWorker(id);
    },
    hasActivePlayback: (id) => this.playback.hasActivePlayback(id),
    hasRunningJobs: async (id) =>
      (await this.getJobService().list(id)).some(
        (job) => job.status === 'running' || job.status === 'queued'
      ),
    hasActivePages: (id) => this.runtimeRouter.hasActivePages(id),
    isResidentApproved: (id) =>
      this.registry.get(id)?.approvedPermissions.includes('background.resident') === true,
  });
  private readonly contexts = new PluginContextManager(this.hostServices.files);
  private readonly musicSources = new MusicSourceRuntime(
    (runtimeId) => this.getRuntimeContext(runtimeId),
    (runtimeId, channel, value) => this.runtimeRouter.sendToRuntime(runtimeId, channel, value)
  );
  private readonly starting = new Set<string>();
  private unsubscribeConfig?: () => void;
  private unsubscribeProviders?: () => void;
  private workflowRuntime?: ReturnType<typeof createWorkflowRuntime>;
  get workflows() {
    if (this.startup.safeMode || !this.extensions.currentWorkspace) {
      throw new PluginApiError('PLUGIN_DISABLED', 'Workflows are not available');
    }
    return (this.workflowRuntime ??= createWorkflowRuntime({
      directory: path.join(PLUGIN_INSTALL_DIR, 'workflows'),
      workspace: this.extensions.currentWorkspace,
      services: this.hostServices,
      record: (id) => this.registry.get(id),
      invokeCapability: (request) =>
        this.invokePluginCapability(
          request.pluginId,
          {
            providerPluginId: request.pluginId,
            capabilityId: request.capabilityId!,
            operation: request.operation!,
            payload: request.payload,
          },
          request.signal,
          request.runId
        ),
    }));
  }
  private readonly extensions: PluginRuntimeExtensions = new PluginRuntimeExtensions({
    services: this.hostServices,
    confirmClipboard: async (name) =>
      (
        await dialog.showMessageBox({
          type: 'question',
          message: '允许将当前剪贴板文本发送给「' + name + '」？',
          detail: '仅发送这一次。请确认文本中没有敏感信息。',
          buttons: ['取消', '发送文本'],
          defaultId: 0,
          cancelId: 0,
        })
      ).response === 1,
    readClipboard: async () => clipboard.readText(),
    writeClipboard: (text) => clipboard.writeText(text),
    browserRequestShare: async (pluginId, input) => {
      const request = input as { fields?: unknown };
      if (
        !Array.isArray(request?.fields) ||
        !request.fields.length ||
        request.fields.some((field) => field !== 'pageUrl' && field !== 'pageTitle')
      )
        throw new PluginApiError('INVALID_INPUT', 'BROWSER_SHARE_FIELDS_INVALID');
      const pairing = getBrowserIntegrationService()
        .store.list()
        .find((item) => !item.revokedAt && item.workspaceId === this.extensions.currentWorkspace);
      if (!pairing) throw new PluginApiError('TOOL_UNAVAILABLE', 'BROWSER_PAIRING_REQUIRED');
      return getBrowserIntegrationService().createShare(
        pluginId,
        pairing,
        request.fields as string[]
      ).promise;
    },
    browserHandoffTransition: async (_pluginId, id, status, result) =>
      this.browserHandoffs.transition(id, status as any, result),
    browserHandoffGet: (_pluginId, id) => this.browserHandoffs.get(id),
    runtimeActive: (id, pluginId): boolean => this.getRuntimeContext(id)?.pluginId === pluginId,
    locale: () => appConfigManager.getCachedConfig().appearance.language,
    refresh: (target) => this.mainWindow?.webContents.send('plugin-host:widget-updated', target),
    desktop: (pluginId, request): Promise<unknown> => this.desktopCards.request(pluginId, request),
    refreshDesktop: (pluginId, widgetId, instanceId): Promise<void> =>
      this.desktopCards.refresh(pluginId, widgetId, instanceId),
    record: (pluginId) => {
      const record = this.registry.get(pluginId);
      if (record && this.starting.has(pluginId)) return { ...record, enabled: true };
      return record;
    },
    send: (runtimeId, event) => {
      const context = this.getRuntimeContext(runtimeId);
      if (!context) return;
      if (runtimeId < 0)
        this.utilityWorkers.broadcast(context.pluginId, 'plugin-runtime:events:delivery', event);
      else this.runtimeRouter.sendToRuntime(runtimeId, 'plugin-runtime:events:delivery', event);
    },
    onPublished: (event) => {
      if (!this.initialized || this.startup.safeMode || event.name === 'app.exiting') return;
      void this.workflows
        .handleEvent(event)
        .catch(() => console.warn('Workflow event dispatch failed', event.name));
    },
    workspaceChanged: () => {
      void this.workflowRuntime?.dispose().catch(() => console.warn('Workflow shutdown failed'));
      this.workflowRuntime = undefined;
      this.desktopWindows.closeAll();
      this.remoteWidgets.closeAll('workspace');
      this.desktopCards.clear();
      queueMicrotask(() => void this.desktopCards.sync());
      this.desktopWindows.restore();
      this.playback.stopAll();
      this.hostServices.autoHotkey.stopAll();
      this.runtimeRouter.invalidateWorkspace();
      this.widgets.closeAll();
      this.widgetSizes.clear();
    },
    settingChanged: (pluginId) =>
      this.mainWindow?.webContents.send('plugin-host:settings-changed', pluginId),
    log: (owner, event) =>
      this.hostServices.observability.error(owner, 'Event dispatch failed: ' + event),
  });
  private readonly utilityWorkers = new UtilityWorkerHost(
    this.hostServices,
    () => this.getJobService(),
    undefined,
    this.extensions
  );
  private readonly activeNativePlugins = new Set<string>();
  private readonly startupNativeRuntimes = new WeakSet<NativeRuntimeHandle>();
  private startupDispatched = false;
  private readonly nativeLaunches = new Map<string, Promise<NativeRuntimeHandle>>();
  private readonly nativeServices: NativeServices = new NativeServices(
    this.hostServices,
    () => this.getJobService(),
    (pluginId, generation, channel, payload) => {
      const runtime = this.nativeRuntimes.get(pluginId);
      if (runtime?.generation === generation)
        runtime.send({ version: 1, type: 'event', channel, payload });
    }
  );
  private readonly nativeCoreService = new NativeCoreService({
    logForPlugin: (pluginId) => this.hostServices.logs?.sink?.(pluginId, 'native-core'),
    onEvent: (pluginId, channel, payload, sequence) => {
      this.runtimeRouter.broadcastNativeCoreEvent(pluginId, channel, payload, sequence);
    },
    onUnexpectedExit: (pluginId) => {
      this.runtimeRouter.broadcastNativeCoreEvent(pluginId, 'download.core.failed', {
        code: 'NATIVE_CORE_EXITED',
        message: 'Native core exited unexpectedly',
      });
    },
    onRequest: async (pluginId, channel, payload) => {
      if (channel === 'runtime.host.storage.get') {
        const key = (payload as { key?: unknown } | undefined)?.key;
        if (typeof key !== 'string') throw new Error('NATIVE_CORE_STORAGE_KEY_INVALID');
        return this.getPluginStorageValue(pluginId, key);
      }
      if (channel === 'runtime.host.storage.set') {
        const input = payload as { key?: unknown; value?: unknown } | undefined;
        if (typeof input?.key !== 'string') throw new Error('NATIVE_CORE_STORAGE_KEY_INVALID');
        await this.setPluginStorageValue(pluginId, input.key, input.value ?? null);
        return true;
      }
      if (
        channel === NATIVE_CORE_NETWORK_ACCESS_CHANNEL ||
        channel === 'runtime.host.network.resolve-synthetic'
      ) {
        const record = this.registry.get(pluginId);
        if (
          !record?.manifest.permissions.includes('native.execute') ||
          !record.approvedPermissions.includes('native.execute')
        )
          throw new Error('NATIVE_CORE_PERMISSION_DENIED');
        if (channel === NATIVE_CORE_NETWORK_ACCESS_CHANNEL)
          return this.hasUnrestrictedNetworkAccess(pluginId);
        const hostname = (payload as { hostname?: unknown } | undefined)?.hostname;
        return this.hostServices.network.resolveSyntheticTunHostname(hostname);
      }
      throw new Error('NATIVE_CORE_CHANNEL_UNSUPPORTED');
    },
  });
  private readonly nativeRuntimes: NativeRuntimeManager = new NativeRuntimeManager({
    onRemoved: (id) => {
      this.nativeServices.disposePlugin(id);
      this.desktopNativeWindows.forget(id);
      if (id === BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID) {
        this.desktopNativeWindows.setBlank(false);
        this.desktopCards.clear();
        this.desktopWindows.closeAll();
      }
      if (id === NATIVE_SCREENSHOT_PLUGIN_ID) {
        this.nativeScreenshotPrewarmPromise = null;
        this.nativeScreenshotHost.dispose();
      }
    },
    onChanged: () => this.notifyNativeRuntimesChanged(),
    createProcess: async (context) => {
      if (!context.rootPath) throw new Error('NATIVE_RUNTIME_ROOT_UNAVAILABLE');
      const log = this.hostServices.logs?.sink?.(context.pluginId, 'native');
      return spawnNativeRuntimeProcess({ ...context, rootPath: context.rootPath, log });
    },
    onUnexpectedExit: (pluginId) => {
      void this.handleUnexpectedWorkerExit(pluginId);
    },
    onEvent: (pluginId, message) => this.handleNativeRuntimeEvent(pluginId, message),
    onRequest: async (pluginId, message) => {
      const record =
        pluginId === NATIVE_SCREENSHOT_PLUGIN_ID
          ? this.screenshotPlugin()
          : this.registry.get(pluginId);
      const generation = this.nativeRuntimes.get(pluginId)?.generation;
      if (
        !record ||
        generation === undefined ||
        !message.id?.startsWith(`${generation}:`) ||
        !this.activeNativePlugins.has(pluginId)
      ) {
        throw new Error('NATIVE_RUNTIME_PERMISSION_DENIED');
      }
      await resolveNativePluginExecutable(record, this.devSessions.get(pluginId));
      if (
        this.nativeRuntimes.get(pluginId)?.generation !== generation ||
        !this.activeNativePlugins.has(pluginId)
      )
        throw new Error('NATIVE_RUNTIME_PERMISSION_DENIED');
      if (
        pluginId === NATIVE_SCREENSHOT_PLUGIN_ID &&
        message.channel?.startsWith('runtime.screenshot.')
      ) {
        return this.handleNativeScreenshotRequest(message.channel, message.payload);
      }
      switch (message.channel) {
        case 'runtime.desktop.instances':
          return this.desktopCards.request(pluginId, message.payload as PluginDesktopRequest);
        case 'runtime.host.get-theme':
          return toNativePluginThemeDescriptor(appConfigManager.getCachedConfig().appearance);
        case 'runtime.host.get-context':
          return {
            pluginId,
            runtime: record.manifest.runtime,
            backend: record.manifest.nativeUi?.backend,
            permissions: record.approvedPermissions,
          };
        default:
          return this.nativeServices.request(
            record,
            generation,
            message.channel ?? '',
            message.payload
          );
      }
    },
  });
  private readonly nativeScreenshotHost = new NativeScreenshotHost(async (generation) => {
    const id = NATIVE_SCREENSHOT_PLUGIN_ID;
    if (this.nativeRuntimes.get(id)?.generation === generation) {
      await this.nativeRuntimes.stop(id, 'screenshot-window-unresponsive');
    }
  });
  private nativeScreenshotPrewarmPromise: Promise<NativeRuntimeHandle> | null = null;
  private nativeGeneration = 0;
  private readonly manifestResolver = new PluginManifestResolver();
  private readonly permissionManager = new PluginPermissionManager();
  private readonly contributionAssembler = new PluginContributionAssembler();
  private readonly devSessions = new PluginDevSessionManager();
  private readonly nativeWatchers = new Map<string, () => void>();
  private readonly devChanges = new Map<string, Promise<void>>();
  private readonly auditStore = new PluginAuditStore();
  private readonly crashPolicy = new PluginCrashPolicy();
  private readonly backgroundTasks = new PluginBackgroundTaskScheduler(
    (pluginId, commandId) =>
      this.hostServices.commandRouter.execute(pluginId, commandId, undefined, {
        source: 'background',
      }),
    (pluginId, commandId, error) =>
      this.hostServices.observability.error(pluginId, `Background task failed: ${commandId}`, error)
  );
  private jobService: JobService | null = null;
  private readonly modelRuntime = new ModelRuntimeService(
    path.join(PLUGIN_INSTALL_DIR, 'model-runtime'),
    (pluginId) => this.registry.get(pluginId),
    () => this.getJobService(),
    async (kind) => {
      const result = await dialog.showOpenDialog({
        title:
          kind === 'input' ? '选择输入图片' : kind === 'weights' ? '选择模型权重' : '选择输出目录',
        properties: kind === 'output' ? ['openDirectory', 'createDirectory'] : ['openFile'],
        ...(kind === 'input'
          ? { filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }] }
          : {}),
        ...(kind === 'weights' ? { filters: [{ name: 'PyTorch 权重', extensions: ['pth'] }] } : {}),
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    async () => {
      const result = await dialog.showOpenDialog({
        title: '导入已有 .venv / Conda / uv 环境（只读）',
        properties: ['openDirectory'],
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    (pluginId, level, message) => this.hostServices.logs.append(pluginId, 'model', level, message)
  );
  private readonly lifecycleManager = new PluginLifecycleManager(
    this.registry,
    this.manifestResolver,
    this.permissionManager,
    this.pluginManager,
    PLUGIN_INSTALL_DIR,
    undefined,
    undefined,
    () =>
      (process.env.GUYANTOOLS_PLUGIN_SIGNATURE_POLICY as 'enforce' | 'warn' | 'off' | undefined) ??
      'warn',
    async (previous, nextManifest) => {
      await this.hostServices.storage?.removePluginState?.(nextManifest.id, {
        preserveRetained: !previous,
      });
    },
    async (id, source) => {
      this.assertNativeFeatureMutable(id, '替换');
      if (source?.type === 'marketplace' && this.devSessions.get(id))
        await this.disconnectDevSession(id);
      await this.cleanupPluginRuntime(id);
    },
    (manifest, source, worker) =>
      confirmWorker(manifest, source, worker, (prompt) => askWorkerMode(this.mainWindow, prompt))
  );
  private readonly runtimeRouter = new PluginRuntimeRouter(
    this.hostServices,
    resolvePluginPreloadPath(path.join(__dirname, '..', '..', '.vite', 'build')),
    () => appConfigManager.getCachedConfig().plugins.unloadAfterMinutes,
    this.devSessions,
    (pluginId) => {
      void this.handleUnexpectedWorkerExit(pluginId);
    },
    this.utilityWorkers,
    undefined,
    (runtimeId) => {
      this.playback.disposeRuntime(runtimeId);
      this.hostServices.loopback.stopRuntime(runtimeId);
      this.hostServices.autoHotkey.stopRuntime(runtimeId);
      this.remoteWidgets.clearRuntime(runtimeId);
      this.extensions.clearRuntime(runtimeId);
      this.musicSources.clearRuntime(runtimeId);
      knowledgeEditorSessions.revokeRuntime(runtimeId);
    },
    (pluginId) => {
      this.remoteWidgets.clearPlugin(pluginId);
      this.musicSources.clearPlugin(pluginId);
    }
  );
  private readonly pluginWindows = new PluginWindowManager(async (entry) => {
    this.remoteWidgets.clearRuntime(entry.webContentsId);
    await this.runtimeRouter.unmountUiPage(entry.browserWindowId, entry.pluginId);
  });
  private readonly mediaLeases = new Map<number, AbortController>();
  private syncPlaybackLease(runtimeId: number, active: boolean) {
    const previous = this.mediaLeases.get(runtimeId);
    if (!active) {
      previous?.abort();
      this.mediaLeases.delete(runtimeId);
      return;
    }
    const owner = this.getRuntimeContext(runtimeId);
    if (!owner || previous) return;
    const controller = new AbortController();
    this.mediaLeases.set(runtimeId, controller);
    // The playback guard covers the interval before the async lease is granted.
    void this.activation
      .acquireLease(owner.pluginId, 'manual', {
        kind: 'media',
        owner: owner.pluginId,
        signal: controller.signal,
      })
      .catch(() => {
        if (this.mediaLeases.get(runtimeId) !== controller) return;
        this.mediaLeases.delete(runtimeId);
        this.playback.disposeRuntime(runtimeId);
      });
  }
  private readonly playbackOutput = new PlaybackOutputFactory({
    getConfig: () => appConfigManager.getMusicConfig(),
    beforeSwitch: () => this.playback.pauseOutputs(),
    onSmtcAction: (action) => {
      void this.music.onSmtcAction(action).catch((error: unknown) => {
        this.mainWindow?.webContents.send(
          'music:playback-error',
          error instanceof Error ? error.message : 'MUSIC_PLAYBACK_FAILED'
        );
      });
    },
    onDeviceChange: () => this.mainWindow?.webContents.send('music:audio:devices:changed'),
  });
  private musicAudioUpdate = Promise.resolve();
  private musicStreamEngine?: MusicAudioEngineMode;
  private readonly playback = new PlaybackService({
    files: this.hostServices.files,
    media: this.hostServices.media,
    network: this.hostServices.network,
    output: this.playbackOutput,
    send: (id, channel, state) => {
      if (id !== 0) this.runtimeRouter.sendToRuntime(id, channel, state);
      else if (this.music.onPlayback(state)) {
        const engine = this.playback.getRuntimeOutputEngine(id);
        if (this.musicStreamEngine !== engine) {
          this.musicStreamEngine = engine;
          this.mainWindow?.webContents.send('music:audio:devices:changed');
        }
        this.mainWindow?.webContents.send('music:playback-state', state);
      }
    },
    analysis: (id, frame) => {
      if (id === 0) this.mainWindow?.webContents.send('music:analysis', frame);
    },
    lease: (id, active) => this.syncPlaybackLease(id, active),
  });
  readonly music = new MusicSession(
    this.musicSources.registry,
    this.playback,
    this.hostServices.media,
    this.hostServices.files,
    (queue) => this.mainWindow?.webContents.send('music:queue:changed', queue),
    () => this.mainWindow?.webContents.send('music:sources:changed'),
    (code) => this.mainWindow?.webContents.send('music:playback-error', code),
    {
      output: this.playbackOutput,
      getDspConfig: () => this.getMusicDspConfig(),
      onPendingState: (state) => this.mainWindow?.webContents.send('music:playback-state', state),
      getPreferredQuality: () => appConfigManager.getMusicConfig().preferredQuality,
      setPreferredQuality: async (preferredQuality) => {
        await appConfigManager.updateMusicConfig({ preferredQuality });
      },
    }
  );
  private readonly unsubscribePlayback: (() => void)[] = [];
  private readonly resume = () => this.activation.resume();
  private readonly pressure = () => {
    this.remoteWidgets.memoryPressure();
    void this.runtimeRouter
      .memoryPressure()
      .catch(() => console.warn('Plugin memory reclamation failed'));
  };
  constructor() {
    this.runtimeRouter.configureExecutions({
      record: (id) => {
        const record = this.registry.get(id);
        if (
          record &&
          this.startup.allowed(record) &&
          (this.starting.has(id) || (record.enabled && record.status === 'enabled'))
        )
          return record;
      },
      workspaceKey: () => this.extensions.currentWorkspace,
      memoryPressure: this.pressure,
      onLost: (id) => this.activation.markStopped(id),
      onInterrupted: (runtimeId) => this.remoteWidgets.interruptRuntime(runtimeId),
      suspendIdle: (id, current) => this.activation.suspend(id, current),
      onRecovered: (id) => {
        this.activation.markRecovered(id);
        this.remoteWidgets.recoverPlugin(id);
      },
      mayMigrate: (id) => {
        const state = this.activation.snapshot(id);
        return (
          !!state?.idle &&
          !state.leases &&
          !this.hostServices.quota.hasActiveJob(id) &&
          !this.registry.get(id)?.manifest.keepAlive &&
          !this.playback.hasActivePlayback(id) &&
          !this.runtimeRouter.hasActivePages(id)
        );
      },
    });
  }
  setWorkerDispatch(handler: RouteWorker) {
    this.runtimeRouter.setWorkerDispatch(handler);
  }
  pooledEndpoints() {
    return this.runtimeRouter.pooledEndpoints();
  }
  handlePlayback(runtimeId: number, request: PlaybackRequest) {
    const owner = this.getRuntimeContext(runtimeId);
    const record = owner && this.registry.get(owner.pluginId);
    const workspaceId = this.extensions.currentWorkspace;
    if (!owner || !record || !workspaceId)
      throw new PluginApiError('STALE_CONTEXT', 'STALE_CONTEXT');
    return this.playback.handle(
      {
        runtimeId,
        workspaceId,
        pluginId: owner.pluginId,
        pluginRoot: getPluginResourceRoot(record, 'worker'),
        assertPermission: (permission) => {
          const current = this.registry.get(owner.pluginId);
          if (
            this.getRuntimeContext(runtimeId) !== owner ||
            this.extensions.currentWorkspace !== workspaceId ||
            !current ||
            !this.startup.allowed(current) ||
            (!this.starting.has(owner.pluginId) &&
              (!current.enabled || current.status !== 'enabled')) ||
            !owner.permissions.includes(permission) ||
            !current.approvedPermissions.includes(permission)
          )
            throw new PluginApiError('PERMISSION_DENIED', 'PLAYBACK_REVOKED');
        },
      },
      request
    );
  }
  private readonly desktopNativeWindows = new DesktopNativeWindows((runtime) =>
    this.isDesktopComponentWindow(runtime)
  );
  private isDesktopComponentWindow(runtime: NativeRuntimeHandle) {
    const id = runtime.pluginId;
    const record = this.registry.get(id);
    if (
      !record?.manifest.nativeUi?.windows.length ||
      this.nativeRuntimes.get(id) !== runtime ||
      !this.activeNativePlugins.has(id) ||
      this.suspendedCards.has(id) ||
      this.startup.safeMode ||
      !this.startup.allowed(record)
    )
      return false;
    // Native Runtime v1 addresses a whole process. Do not hide an unrelated
    // tool window, an overlay or a card provider that has no visible window.
    const widgets = this.contributionAssembler.listDesktopWidgets([record]);
    return record.manifest.nativeUi.windows.every(
      (w) =>
        w.role === 'desktop-widget' &&
        widgets.some(({ contribution: c }) => c.render === 'native' && c.windowId === w.id)
    );
  }
  readonly desktopWindows = new DesktopWindows({
    instanceChanged: (pluginId, change) => this.desktopChanged(pluginId, change),
    owner: (pluginId, widgetId) => {
      const record = this.registry.get(pluginId);
      if (
        !record ||
        this.suspendedCards.has(pluginId) ||
        this.startup.safeMode ||
        !this.startup.allowed(record)
      )
        return;
      const widget = this.contributionAssembler
        .listDesktopWidgets([record])
        .find(
          (row) =>
            row.contribution.id === widgetId &&
            ['remote', 'declarative'].includes(row.contribution.render)
        )?.contribution;
      return widget ? { widget, installedAt: record.installedAt } : undefined;
    },
    engine: () => {
      const id = BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID;
      const record = this.registry.get(id);
      if (
        !record ||
        !isBuiltinDesktop(record) ||
        !this.activeNativePlugins.has(id) ||
        this.startup.safeMode
      )
        return;
      const handle = this.nativeRuntimes.get(id);
      return handle && ['ready', 'visible', 'hidden'].includes(handle.summary().state)
        ? handle
        : undefined;
    },
    workspace: () => this.extensions.currentWorkspace,
    appearance: () => {
      const { theme, surfaceMode } = appConfigManager.getCachedConfig().appearance;
      return { theme, surfaceMode };
    },
    nativeBounds: async () => {
      const engine = this.nativeRuntimes.get(BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID);
      if (!engine) return [];
      const panel = (await invokePanel(engine, {
        op: 'read',
      })) as import('@/contracts/desktop_widgets').DesktopSnapshot;
      return panel.cards
        .filter(
          (row) =>
            row.card.visible &&
            row.bounds &&
            (row.card.kind !== 'plugin' || row.extension?.available)
        )
        .map((row) => row.bounds);
    },
    read: () =>
      appConfigManager.getCachedConfig().plugins.items[BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID]
        ?.desktopPins,
    save: async (desktopPins) => {
      const id = BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID;
      const saved = appConfigManager.getCachedConfig().plugins.items[id];
      await appConfigManager.updateConfig({
        plugins: { items: { [id]: { ...saved, desktopPins } } },
      });
    },
    closeHost: (id) => this.remoteWidgets.clearRuntime(id),
    changed: () => {
      const target = this.mainWindow?.webContents;
      if (target && !target.isDestroyed()) target.send('desktop:pins-changed');
    },
    execute: async (pin, command, trigger, size) => {
      const owner = this.requireCommandOwner(pin.pluginId);
      if (
        !owner.approvedPermissions.includes('ui.contribute') ||
        !owner.approvedPermissions.includes('commands.execute')
      )
        throw new Error('DESKTOP_WIDGET_UNAVAILABLE');
      const payload = { widgetId: pin.widgetId, instanceId: pin.instanceId, trigger, ...size };
      const result = await this.hostServices.commandRouter.execute(pin.pluginId, command, payload, {
        source: 'widget',
      });
      return result.result;
    },
  });

  private readonly cardIdle = new Map<string, NodeJS.Timeout>();
  private readonly cardCommands = new Map<string, number>();
  private readonly suspendedCards = new Set<string>();
  private desktopChanged(pluginId: string, data: PluginDesktopChange) {
    this.extensions.events.publish('desktop.instance', data, {
      pluginId,
      workspaceKey: this.extensions.currentWorkspace,
    });
    const runtime = this.nativeRuntimes.get(pluginId);
    if (
      runtime &&
      this.activeNativePlugins.has(pluginId) &&
      ['visible', 'hidden', 'ready'].includes(runtime.summary().state)
    ) {
      try {
        runtime.send({
          version: 1,
          type: 'event',
          channel: 'runtime.desktop.changed',
          payload: data,
        });
      } catch {
        // The provider may have exited between its last response and this notification.
      }
    }
  }
  private readonly desktopCards: DesktopCards = new DesktopCards({
    web: this.desktopWindows,
    workspace: () => this.extensions.currentWorkspace || 'default',
    engine: () => {
      const id = BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID;
      const record = this.registry.get(id);
      const engine = this.nativeRuntimes.get(id);
      if (
        !record ||
        !isBuiltinDesktop(record) ||
        !this.activeNativePlugins.has(id) ||
        this.startup.safeMode ||
        !engine ||
        !['visible', 'ready', 'hidden'].includes(engine.summary().state)
      )
        return;
      return engine;
    },
    providers: () =>
      this.listPlugins().flatMap((record) => {
        if (this.suspendedCards.has(record.manifest.id) || !this.startup.allowed(record)) return [];
        return this.contributionAssembler.listDesktopWidgets([record]).map((item) => ({
          ...item,
          installedAt: record.installedAt,
        }));
      }),
    authorized: (id, manage) => {
      const record = this.registry.get(id);
      return (
        !!record?.enabled &&
        record.status === 'enabled' &&
        record.installSource.type !== 'builtin' &&
        !!record.manifest.contributes.desktopWidgets?.length &&
        !this.suspendedCards.has(id) &&
        !this.startup.safeMode &&
        this.startup.allowed(record) &&
        record.approvedPermissions.includes('ui.contribute') &&
        record.manifest.permissions.includes('ui.contribute') &&
        (!manage ||
          (record.approvedPermissions.includes('desktop.instances.manage') &&
            record.manifest.permissions.includes('desktop.instances.manage')))
      );
    },
    changed: (pluginId, change) => this.desktopChanged(pluginId, change),
    execute: async (owner, command, payload, signal) => {
      const id = owner.pluginId;
      const record = this.requireCommandOwner(id);
      if (
        record.installedAt !== owner.installedAt ||
        !record.approvedPermissions.includes('ui.contribute') ||
        !record.approvedPermissions.includes('commands.execute')
      )
        throw new Error('DESKTOP_WIDGET_UNAVAILABLE');
      const cardOnly = record.manifest.nativeUi?.windows.every((w) =>
        record.manifest.contributes.desktopWidgets?.some(
          (c) => c.render === 'card' && c.windowId === w.id
        )
      );
      if (cardOnly) {
        clearTimeout(this.cardIdle.get(id));
        this.cardCommands.set(id, (this.cardCommands.get(id) ?? 0) + 1);
      }
      try {
        const result = await this.hostServices.commandRouter.execute(id, command, payload, {
          source: 'widget',
          signal,
        });
        return result.result;
      } finally {
        // A pure data provider has no window to keep alive between actions.
        const active = this.nativeRuntimes.get(id);
        if (cardOnly) {
          const remaining = (this.cardCommands.get(id) ?? 1) - 1;
          if (remaining) this.cardCommands.set(id, remaining);
          else this.cardCommands.delete(id);
        }
        if (cardOnly && !this.cardCommands.has(id) && active && !this.suspendedCards.has(id)) {
          clearTimeout(this.cardIdle.get(id));
          const timer = setTimeout(() => {
            this.cardIdle.delete(id);
            if (this.nativeRuntimes.get(id) === active)
              void this.nativeRuntimes.stop(id, 'desktop-card-idle').catch(() => {});
          }, 5000);
          timer.unref();
          this.cardIdle.set(id, timer);
        }
      }
    },
  });

  readonly remoteWidgets = new RemoteWidgetSessions({
    motionSource: (record, pageId) =>
      this.contributionAssembler
        .listSplashAnimationSources([record])
        .find((animation) => animation.editable && animation.editorPageId === pageId),
    motionAccess: accessMotionProject,
    desktopOwner: (host, input) => this.desktopWindows.owns(host, input),
    host: () => this.mainWindow?.webContents,
    hosts: () => this.pluginWindows.getWebContents(),
    worker: (id) => this.runtimeRouter.getRemoteWorker(id),
    record: (id) => {
      const record = this.registry.get(id);
      return record && this.startup.allowed(record) ? record : undefined;
    },
    workspaceKey: () => this.extensions.currentWorkspace,
    workspace: this.hostServices.workspace,
    activation: this.activation,
    quota: this.hostServices.quota,
    audit: this.auditStore,
    openLink: (url) => this.hostServices.system.openExternal(url),
    pickFiles: (pluginId, hostId, options, authorize) =>
      this.hostServices.pickRemoteFiles(pluginId, hostId, options, authorize),
    onPageSessionCreated: async (info) => {
      const metadata = info.knowledgeEditor;
      if (!metadata) return;
      const record = this.registry.get(info.pluginId);
      const contribution = record?.manifest.contributes.knowledgeEditors?.find(
        (item) => item.id === metadata.editorId
      );
      const format = contribution?.formats.find((item) => item.id === metadata.formatId);
      if (
        !record ||
        !contribution ||
        contribution.pageId !== info.pageId ||
        !format ||
        (format.capabilities !== undefined && !format.capabilities.includes('open'))
      )
        throw new PluginApiError('INVALID_INPUT', 'KNOWLEDGE_EDITOR_CONTRIBUTION_INVALID');
      if (
        contribution.capabilities.includes('save') &&
        (!record.approvedPermissions.includes('files.read') ||
          !record.approvedPermissions.includes('files.write'))
      )
        throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_PERMISSION_REQUIRED');
      const session = await createKnowledgeEditorSession({
        pluginId: info.pluginId,
        editorId: metadata.editorId,
        formatId: metadata.formatId,
        format,
        pageId: metadata.knowledgePageId,
        assetId: metadata.assetId,
        readOnly: !contribution.capabilities.includes('save'),
        capabilities: contribution.capabilities,
      });
      knowledgeEditorSessions.bindPooled(
        metadata.editorSessionToken,
        info.workerRuntimeId,
        info.remoteSessionId,
        session.context,
        session.handlers
      );
    },
    onClosed: (remoteSessionId, _reason, knowledgeEditor) => {
      if (knowledgeEditor?.editorSessionToken)
        knowledgeEditorSessions.revokeToken(knowledgeEditor.editorSessionToken);
      else knowledgeEditorSessions.revokeRemoteSession(remoteSessionId);
    },
    appearance: () => {
      const { theme, surfaceMode, language } = appConfigManager.getCachedConfig().appearance;
      return { theme, surfaceMode, locale: language };
    },
  });
  readonly extensionRegistry = new PluginExtensionRegistry({
    listPlugins: () => this.listPlugins(),
    getWorkspaceKey: () => this.extensions.currentWorkspace,
    showMainWindowItem: (id, itemId) => {
      const record = this.registry.get(id);
      if (
        !record ||
        hiddenMainWindowItems(appConfigManager.getCachedConfig().plugins.items[id]).includes(itemId)
      )
        return false;
      if (
        record.manifest.nativeUi &&
        (!this.activeNativePlugins.has(id) ||
          !record.approvedPermissions.includes('ui.native-window'))
      )
        return false;
      return (
        id !== NATIVE_SCREENSHOT_PLUGIN_ID ||
        record.manifest.nativeUi?.windows.some((window) => window.role === 'overlay') === true
      );
    },
    invoke: async (id, commandId, source, payload) => {
      const response = await this.hostServices.commandRouter.execute(id, commandId, payload, {
        source,
      });
      return response.result;
    },
  });
  private readonly widgetSizes = new Map<
    string,
    PluginWidgetSize & { pluginId: string; widgetId: string; instanceId: string }
  >();
  private readonly widgets = new PluginWidgetRuntime({
    logForPlugin: (pluginId) => this.hostServices.logs.sink(pluginId, 'widget'),
    preloadPath: resolvePluginPreloadPath(path.join(__dirname, '..', '..', '.vite', 'build')),
    getPlugin: (pluginId) => this.listPlugins().find((record) => record.manifest.id === pluginId),
    requireWidgetOwner: (workspace, pluginId, instanceId, widgetId) =>
      this.hostServices.workspace.requireWidgetOwner(workspace, pluginId, instanceId, widgetId),
    registerContext: (id, context) => {
      const { widgetId, instanceId } = context;
      const size = this.widgetSizes.get(instanceId);
      if (!size) throw new PluginApiError('PLUGIN_DISABLED', 'Widget unmounted');
      if (size.widgetId !== widgetId || size.pluginId !== context.pluginId)
        throw new PluginApiError('OWNER_MISMATCH', 'Widget changed');
      this.runtimeRouter.registerWidgetRuntime(id, { ...context, widget: size });
    },
    unregisterContext: (id) => this.runtimeRouter.unregisterWidgetRuntime(id),
    onVisibilityChange: ({ pluginId, widgetId, instanceId, workspaceKey }, visible) =>
      this.extensions.events.publish(
        visible ? 'widget.visible' : 'widget.hidden',
        { widgetId, instanceId },
        { pluginId, workspaceKey }
      ),
  });
  private readonly devChannel = new LocalPluginDevChannel(async (session) => {
    await this.connectDevSession(session);
  });
  private readonly marketplaceResolver = new MarketplaceResolver();
  private mainWindow: BrowserWindow | null = null;
  private initialized = false;
  private registryReady?: Promise<void>;
  private readonly contributionListeners = new Set<() => void>();

  onContributionsChanged(listener: () => void) {
    this.contributionListeners.add(listener);
    return () => this.contributionListeners.delete(listener);
  }

  readonly marketplace = new MarketplaceManagementService({
    resolver: this.marketplaceResolver,
    installed: () => this.listPlugins(),
    refresh: (input) => this.refreshMarketplace(input),
    network: this.hostServices.network,
    install: (marketplaceId, entry, approvedPermissions) =>
      this.installFromGit({
        url: entry.repository,
        ref: entry.ref,
        refType: entry.refType,
        expected: entry,
        marketplaceId,
        approvedPermissions,
      }),
    enable: (id) => this.enablePlugin(id),
  });

  private notifyContributionsChanged() {
    void this.desktopCards.sync();
    this.desktopWindows.revalidate();
    this.remoteWidgets.revalidate();
    for (const listener of this.contributionListeners) listener();
    this.mainWindow?.webContents.send('plugin-host:contributions-changed');
    refreshExtensionWindows();
  }

  async dispose() {
    this.lifecycleManager.cancelDownloads();
    this.hostServices.autoHotkey.stopAll();
    for (const close of this.nativeWatchers.values()) close();
    this.nativeWatchers.clear();
    this.startupDispatched = true;
    this.desktopCards.dispose();
    for (const timer of this.cardIdle.values()) clearTimeout(timer);
    this.cardIdle.clear();
    this.desktopNativeWindows.clear();
    this.desktopWindows.dispose();
    this.nativeLaunches.clear();
    await this.music.dispose();
    await this.nativeScreenshotHost.shutdownRecording();
    await this.nativeRuntimes.stopAll('app-quit');
    this.devSessions.disconnectAll();
    this.activeNativePlugins.clear();
    this.nativeServices.dispose();
    await this.nativeCoreService.stopAll();
    for (const unsubscribe of this.unsubscribePlayback.splice(0)) unsubscribe();
    this.playback.dispose();
    this.musicSources.dispose();
    this.remoteWidgets.dispose();
    this.unsubscribeConfig?.();
    this.unsubscribeProviders?.();
    await this.workflowRuntime?.dispose();
    this.widgets.dispose();
    this.widgetSizes.clear();
    this.contexts.dispose();
    this.backgroundTasks.dispose();
    await this.extensions.dispose();
    await this.pluginWindows.dispose();
    await this.activation.dispose();
    for (const record of this.registry.list())
      await this.modelRuntime.disposePlugin(record.manifest.id);
    await this.runtimeRouter.stopAll();
    this.hostServices.process?.stopAll?.();
    this.hostServices.loopback.stopPlugin();
    await this.hostServices.ftp.dispose();
    this.nativeScreenshotHost.dispose();
    await this.devChannel.stop();
    await this.hostServices.logs.close();
  }

  // Read the installed manifests once. Startup pages are independent of worker activation.
  private loadRegistry() {
    this.registryReady ??= this.registry.initialize().catch((error) => {
      this.registryReady = undefined;
      throw error;
    });
    return this.registryReady;
  }

  async prepareSplashAnimationSources(): Promise<PluginSplashAnimationSourceDescriptor[]> {
    try {
      await this.loadRegistry();
      const eligible = this.listPlugins().filter((record) => {
        if (
          !record.enabled ||
          record.status !== 'enabled' ||
          !record.manifest.contributes?.splashAnimations?.length
        )
          return false;
        try {
          this.permissionManager.validateManifest(record.manifest);
          this.permissionManager.validateCompatibility(record.manifest);
          this.permissionManager.validateApprovedPermissions(
            record.manifest,
            record.approvedPermissions
          );
          return true;
        } catch (error) {
          console.warn('[splash] Skipping invalid plugin', record.manifest.id, error);
          return false;
        }
      });
      return this.contributionAssembler.listSplashAnimationSources(eligible);
    } catch (error) {
      console.warn('[splash] Could not read startup animations', error);
      return [];
    }
  }

  async initialize() {
    if (this.initialized) {
      return;
    }

    await this.music.initialize(path.join(app.getPath('userData'), 'music'));
    await this.loadRegistry();
    this.hostServices.logs.start();
    await this.removeLegacyBundledPlugins();
    await this.registerBuiltinDesktopWidgets().catch((error) => {
      console.error('[desktop-widgets] 内置桌面引擎不可用，保留原布局', error);
    });
    await this.registerBuiltinNative(NATIVE_SCREENSHOT_PLUGIN_ID).catch((error) => {
      console.error('[screenshot] 内置截图不可用', error);
    });
    await this.registerBuiltinModelPlugin();
    await this.registerBuiltinKnowledgePlugins();
    if (!app.isPackaged && !this.startup.safeMode) await this.connectAvailableDevelopmentSessions();
    await this.discardLegacyHomePluginWidgets();
    this.jobService = this.getJobService();
    for (const record of this.registry.list()) {
      await this.jobService.recoverRunning(record.manifest.id);
    }
    if (typeof (dbManager.getDatabase() as any).listPluginMarketplaces === 'function') {
      const cached = await (dbManager.getDatabase() as any).listPluginMarketplaces();
      const validCached = cached.flatMap((record: any) => {
        try {
          return [
            {
              marketplaceId: record.id,
              url: record.url,
              ref: record.refName ?? record.ref_name,
              catalog: JSON.parse(record.catalogJson ?? record.catalog_json),
              catalogSha256: record.catalogSha256 ?? record.catalog_sha256,
              refreshedAt: record.refreshedAt ?? record.refreshed_at,
              fromCache: true,
            },
          ];
        } catch {
          return [];
        }
      });
      this.marketplaceResolver.hydrate(validCached);
    }
    await this.extensions.initialize();
    const revoke = (owner: string, id: string) => this.playback.revokeGrant(owner, id);
    this.unsubscribePlayback.push(
      this.hostServices.files.subscribePlaybackRevocation(revoke),
      this.hostServices.media.subscribePlaybackRevocation(revoke)
    );
    powerMonitor.on('resume', this.resume);
    this.unsubscribePlayback.push(() => powerMonitor.off('resume', this.resume));
    this.unsubscribeProviders = this.hostServices.capabilities.onAvailabilityChanged((event) => {
      for (const { pluginId, runtimeId } of this.runtimeRouter.listRuntimeInventory()) {
        const caller = this.registry.get(pluginId);
        if (!caller?.enabled || !caller.approvedPermissions.includes('commands.execute')) continue;
        if (
          event.pluginId !== pluginId &&
          !caller.manifest.dependencies?.some(
            (dep) =>
              (!dep.providerPluginId || dep.providerPluginId === event.pluginId) &&
              (dep.capability === event.qualifiedId ||
                event.qualifiedId === event.pluginId + '.' + dep.capability)
          )
        )
          continue;
        if (runtimeId < 0)
          this.utilityWorkers.broadcast(pluginId, 'plugin-runtime:capabilities:changed', event);
        else
          this.runtimeRouter.sendToRuntime(runtimeId, 'plugin-runtime:capabilities:changed', event);
      }
    });
    await this.restoreEnabledPlugins();
    this.initialized = true;
    this.extensions.events.publish('app.started');
    if (!this.startup.safeMode) {
      await this.devChannel.start();
      void this.marketplace
        .runStartupChecks()
        .catch(() => console.warn('Plugin update check failed'));
    }
    let language = appConfigManager.getCachedConfig().appearance.language;
    let previousTheme = appConfigManager.getCachedConfig().appearance.theme;
    this.unsubscribeConfig = appConfigManager.subscribe((config, patch) => {
      if (!patch || patch.appearance) {
        this.pluginWindows.applyAppearance(config.appearance);
        this.desktopWindows.theme();
      }
      if (!patch || patch.plugins?.items) this.notifyContributionsChanged();
      if (language !== config.appearance.language) {
        language = config.appearance.language;
        for (const { runtimeId, pluginId } of this.runtimeRouter.listRuntimeInventory()) {
          if (runtimeId < 0)
            this.utilityWorkers.broadcast(pluginId, 'plugin-runtime:i18n:changed', language);
          else this.runtimeRouter.sendToRuntime(runtimeId, 'plugin-runtime:i18n:changed', language);
        }
      }
      const theme = toPluginThemeDescriptor(config.appearance.theme);
      if (previousTheme !== theme.mode)
        this.extensions.events.publish('theme.changed', { mode: theme.mode });
      previousTheme = theme.mode;
      this.runtimeRouter.broadcastTheme(theme);
      this.nativeRuntimes.broadcast(
        'theme.changed',
        toNativePluginThemeDescriptor(config.appearance)
      );
    });
  }

  private async removeLegacyBundledPlugins() {
    for (const record of this.registry.list()) {
      if (isBuiltinNativeFeature(record)) continue;
      if (record.installSource.type !== 'builtin') continue;
      if (!record.manifest.nativeUi && !record.manifest.contributes.desktopWidgets?.length)
        continue;
      // Removing a retired registration must never delete a user's data directory.
      await this.registry.remove(record.manifest.id);
    }
  }

  private async registerBuiltinNative(id: BuiltinNativeId) {
    if (process.platform !== 'win32') return false;
    const { directory } = BUILTIN_NATIVE_FEATURES[id];
    const root = builtinNativeRoot(id);
    const errorPrefix =
      id === NATIVE_SCREENSHOT_PLUGIN_ID ? 'BUILTIN_SCREENSHOT' : 'BUILTIN_DESKTOP_WIDGETS';
    if (!(await fs.pathExists(path.join(root, 'guyantools.plugin.json')))) {
      if (app.isPackaged) throw new Error(errorPrefix + '_MISSING');
      return false;
    }
    const { manifest, resolvedEntryPaths } = await this.manifestResolver.resolveFromDirectory(root, {
      allowTrustedNative: true,
    });
    if (
      manifest.id !== id ||
      manifest.runtime !== 'native-ui' ||
      manifest.trustLevel !== 'trusted' ||
      manifest.nativeUi?.entry.win32 !== 'bin/' + directory + '.exe' ||
      (id === NATIVE_SCREENSHOT_PLUGIN_ID &&
        !manifest.nativeUi.windows.some((window) => window.role === 'overlay'))
    )
      throw new Error(errorPrefix + '_MANIFEST_INVALID');

    const previous = this.registry.get(id);
    if (previous && previous.installSource.type !== 'builtin') {
      // Only migrate the former local workspace entry. Never adopt its executable.
      const previousRoot = previous.localPath ?? previous.installSource.value;
      const roots = [root];
      if (!app.isPackaged)
        roots.push(path.join(app.getAppPath(), '..', 'native_apps', 'apps', directory));
      if (
        previous.installSource.type !== 'local' ||
        !previousRoot ||
        !roots.some((dir) => !path.relative(dir, previousRoot))
      )
        throw new Error(errorPrefix + '_ID_CONFLICT');
    }

    // Replacing only registration metadata preserves the desktop layout, OCR
    // settings and pinned save directories. Retain grants the user has narrowed.
    const now = new Date().toISOString();
    const enabled = previous?.enabled ?? true;
    let approvedPermissions = manifest.permissions;
    if (previous && (previous.installSource.type === 'builtin' || id === NATIVE_SCREENSHOT_PLUGIN_ID)) {
      // The retired screenshot catalog predates the command and main-window grants.
      const legacyScreenshot =
        id === NATIVE_SCREENSHOT_PLUGIN_ID &&
        !previous.manifest.permissions.includes('ui.main-window');
      approvedPermissions = manifest.permissions.filter(
        (permission) =>
          previous.approvedPermissions.includes(permission) ||
          (legacyScreenshot && !previous.manifest.permissions.includes(permission))
      );
    }
    await this.registry.upsert({
      manifest,
      resolvedEntryPaths,
      installSource: { type: 'builtin', value: root },
      enabled,
      status: enabled ? 'enabled' : 'disabled',
      approvedPermissions,
      installedAt: previous?.installedAt ?? now,
      updatedAt: now,
    });
    return true;
  }

  private async registerBuiltinDesktopWidgets() {
    if (!(await this.registerBuiltinNative(BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID))) return;
    const current = appConfigManager.getCachedConfig().plugins.items[BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID];
    if (
      !current ||
      (current.runOnStartup === undefined && current.openWindowOnStartup === undefined)
    ) {
      await appConfigManager.updateConfig({
        plugins: {
          items: {
            [BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID]: { ...current, runOnStartup: true },
          },
        },
      });
    }
  }

  private async resetBuiltinStateIfContractChanged(
    previous: InstalledPluginRecord | undefined,
    next: PluginManifest
  ) {
    if (
      previous &&
      previous.manifest.version === next.version &&
      previous.manifest.workerRuntime === next.workerRuntime
    )
      return;
    await this.hostServices.storage.removePluginState(next.id, { preserveRetained: !previous });
  }

  private async clearLegacyBuiltinModelState() {
    const legacy = this.registry.get('guyantools.real-cugan');
    if (!legacy) return;
    await this.hostServices.storage.removePluginState(legacy.manifest.id);
    await this.registry.remove(legacy.manifest.id);
  }

  private async discardLegacyHomePluginWidgets() {
    const db = dbManager.getDatabase() as any;
    if (
      typeof db.listHomeWorkspaces !== 'function' ||
      typeof db.getHomeLayoutMetadata !== 'function' ||
      typeof db.deleteHomeWidget !== 'function'
    )
      return;
    const current = new Set(this.registry.list().map((record) => record.manifest.id));
    const isCurrent = (pluginId: string) => {
      const record = this.registry.get(pluginId);
      if (!record) return false;
      const { manifest } = record;
      if (manifest.runtime === 'native-ui') return true;
      return (
        manifest.runtime === 'worker' &&
        manifest.workerRuntime === 'pooled' &&
        manifest.executionApiVersion === 1 &&
        !!manifest.entry.worker &&
        Object.keys(manifest.entry).every((key) => key === 'worker') &&
        !manifest.contributes?.knowledgeEditors?.length
      );
    };
    for (const workspace of await db.listHomeWorkspaces()) {
      const layout = await db.getHomeLayoutMetadata(workspace.key);
      for (const category of layout?.categories ?? []) {
        for (const widget of category.widgets ?? []) {
          if (widget.sourceType !== 'plugin') continue;
          let config = widget.widgetConfig;
          if (typeof config === 'string') {
            try {
              config = JSON.parse(config);
            } catch {
              config = undefined;
            }
          }
          const pluginId = config?.pluginId;
          if (typeof pluginId !== 'string' || !current.has(pluginId) || !isCurrent(pluginId))
            await db.deleteHomeWidget(widget.id);
        }
      }
    }
  }
  private async connectAvailableDevelopmentSessions() {
    for (const record of this.registry.list()) {
      if (record.manifest.nativeUi && (record.installSource.type !== 'local' || !record.enabled))
        continue;
      const root = record.localPath ?? record.installSource.value;
      if (!root || !path.isAbsolute(root)) continue;
      try {
        if (await fs.pathExists(path.join(root, '.guyantools', 'plugin.dev.json')))
          await this.connectDevSessionFromFile(root);
      } catch (error) {
        console.warn('[plugin-host] ignoring invalid local plugin dev session', error);
      }
    }
  }

  private async registerBuiltinModelPlugin() {
    const root = this.getBuiltinModelRoot();
    let resolved: Awaited<ReturnType<PluginManifestResolver['resolveFromDirectory']>>;
    try {
      resolved = await this.manifestResolver.resolveFromDirectory(root);
    } catch (error) {
      if (this.isMissingDevelopmentBuiltin(error)) {
        console.warn(
          '[plugin-host] development model plugin is not built; run its dev session to load it'
        );
        return;
      }
      throw error;
    }
    const { manifest, resolvedEntryPaths } = resolved;
    // The legacy real-cugan identity is retired. Its state and registry record are
    // discarded; no enabled flag, permissions, or other state crosses the ID boundary.
    await this.clearLegacyBuiltinModelState();
    const previous = this.registry.get(manifest.id);
    await this.resetBuiltinStateIfContractChanged(previous, manifest);
    const previousPointsToBuiltinRoot = isLegacyBuiltinModelSource(previous, root);
    if (previous && previous.installSource.type !== 'builtin' && !previousPointsToBuiltinRoot)
      throw new Error(`MODEL_BUILTIN_ID_CONFLICT: ${manifest.id}`);
    const now = new Date().toISOString();
    await this.registry.upsert({
      manifest,
      resolvedEntryPaths,
      installSource: { type: 'builtin', value: root },
      enabled: previous?.enabled ?? false,
      status: previous?.status ?? 'resolved',
      approvedPermissions:
        previous?.approvedPermissions.filter((permission) =>
          manifest.permissions.includes(permission)
        ) ?? [],
      installedAt: previous?.installedAt ?? now,
      updatedAt: now,
    });
  }

  private async registerBuiltinKnowledgePlugins() {
    const names = ['knowledge-excalidraw', 'knowledge-drawio', 'knowledge-text'];
    for (const name of names) {
      const root = this.getBuiltinKnowledgeRoot(name);
      if (!(await fs.pathExists(path.join(root, 'guyantools.plugin.json')))) continue;
      let resolved: Awaited<ReturnType<PluginManifestResolver['resolveFromDirectory']>>;
      try {
        resolved = await this.manifestResolver.resolveFromDirectory(root);
      } catch (error) {
        if (this.isMissingDevelopmentBuiltin(error)) {
          console.warn('[plugin-host] development knowledge plugin is not built: ' + name);
          continue;
        }
        throw error;
      }
      const manifest = resolved.manifest;
      const previous = this.registry.get(manifest.id);
      await this.resetBuiltinStateIfContractChanged(previous, manifest);
      if (previous && previous.installSource.type !== 'builtin')
        throw new Error('BUILTIN_PLUGIN_ID_CONFLICT: ' + manifest.id);
      const now = new Date().toISOString();
      await this.registry.upsert({
        manifest,
        resolvedEntryPaths: resolved.resolvedEntryPaths,
        installSource: { type: 'builtin', value: root },
        enabled: previous?.enabled ?? true,
        status: previous?.enabled ? 'enabled' : previous ? previous.status : 'enabled',
        approvedPermissions: manifest.permissions,
        installedAt: previous?.installedAt ?? now,
        updatedAt: now,
      });
    }
  }

  private getPluginDevelopmentDemoRoot() {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'plugin-development-demo')
      : path.join(app.getAppPath(), 'resources', 'plugin-development-demo');
  }

  private async isDevelopmentDemo(record: InstalledPluginRecord, root: string) {
    const { type, value } = record.installSource;
    if (type !== 'local' || !value || !path.isAbsolute(value)) return false;
    if (!path.relative(root, value)) return true;
    // On Windows the workspace can be opened through a junction or its physical path.
    try {
      const directory = await this.manifestResolver.resolveDirectory(value);
      return !path.relative(await fs.realpath(root), await fs.realpath(directory));
    } catch {
      return false;
    }
  }

  private async refreshDevelopmentDemo(record: InstalledPluginRecord) {
    const root = path.resolve(this.getPluginDevelopmentDemoRoot());
    if (!(await this.isDevelopmentDemo(record, root))) return record;
    // The bundled demo can be rebuilt with new commands without changing its version.
    const { manifest, resolvedEntryPaths } = await this.manifestResolver.resolveFromDirectory(root);
    if (manifest.id !== record.manifest.id || manifest.trustLevel !== 'sandboxed') {
      throw new Error('PLUGIN_DEVELOPMENT_DEMO_MANIFEST_INVALID');
    }
    this.permissionManager.validateManifest(manifest);
    this.permissionManager.validateCompatibility(manifest);
    if (
      isDeepStrictEqual(record.manifest, manifest) &&
      isDeepStrictEqual(record.resolvedEntryPaths, resolvedEntryPaths)
    )
      return record;
    return this.registry.upsert({
      ...record,
      manifest,
      resolvedEntryPaths,
      approvedPermissions: record.approvedPermissions.filter((p) =>
        manifest.permissions.includes(p)
      ),
    });
  }

  async prepareDevelopmentDemo() {
    const root = path.resolve(this.getPluginDevelopmentDemoRoot());
    const existing = this.registry.get('guyantools.hello-plugin');
    if (existing) {
      if (!(await this.isDevelopmentDemo(existing, root)))
        throw new Error('PLUGIN_DEVELOPMENT_DEMO_ID_CONFLICT');
      return existing;
    }

    const { manifest } = await this.manifestResolver.resolveFromDirectory(root);
    if (manifest.id !== 'guyantools.hello-plugin' || manifest.trustLevel !== 'sandboxed') {
      throw new Error('PLUGIN_DEVELOPMENT_DEMO_MANIFEST_INVALID');
    }
    return this.lifecycleManager.registerLocalPlugin(root, { approvedPermissions: [] });
  }

  private getBuiltinModelRoot() {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'model-plugins', 'image-enhancement')
      : path.join(app.getAppPath(), 'resources', 'model-plugins', 'image-enhancement');
  }

  private getBuiltinKnowledgeRoot(name: string) {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'knowledge-plugins', name)
      : path.join(app.getAppPath(), '..', 'examples', name);
  }

  private isMissingDevelopmentBuiltin(error: unknown) {
    return (
      !app.isPackaged && error instanceof Error && error.message.startsWith('PLUGIN_ENTRY_MISSING:')
    );
  }

  getJobService() {
    if (!this.jobService) {
      this.jobService = new JobService(dbManager.getDatabase() as any, this.hostServices.quota);
    }
    return this.jobService;
  }

  /** 将 JobService 事件桥接到对应插件 webContents；需在数据库就绪后调用。 */
  private attachJobEventBridge(pluginId: string) {
    const jobService = this.getJobService();
    jobService.offPlugin(pluginId);
    jobService.onEvent(pluginId, (job) => this.broadcastJobEvent(pluginId, job));
  }

  private resetPluginRuntimeRegistrations(pluginId: string) {
    this.hostServices.resetPluginQuota(pluginId);
  }

  private hasUnrestrictedNetworkAccess(pluginId: string): boolean {
    const record = this.registry.get(pluginId);
    return (
      record?.manifest.permissions.includes('network.unrestricted') === true &&
      record.approvedPermissions.includes('network.unrestricted')
    );
  }

  private resolvePluginProcessRecord(pluginId: string): PluginProcessRecord | undefined {
    const record = this.registry.get(pluginId);
    if (!record) return undefined;
    let root: string | undefined;
    if (record.installSource.type === 'local') {
      root = record.localPath ?? record.installSource.value;
      if (
        root &&
        ['guyantools.plugin.json', 'plugin.json'].includes(path.basename(root).toLowerCase())
      )
        root = path.dirname(root);
    } else if (record.installSource.type === 'npm') {
      const packageName = record.packageName ?? record.installSource.value;
      if (packageName) root = path.join(PLUGIN_INSTALL_DIR, 'node_modules', packageName);
    } else if (record.installSource.type === 'marketplace' || record.installSource.type === 'git') {
      root = path.join(PLUGIN_INSTALL_DIR, 'current', pluginId);
    } else if (record.installSource.type === 'zip') {
      root = record.localPath;
    } else {
      root = record.localPath ?? record.installSource.value;
    }
    return resolvePluginProcessRecord(record, root);
  }

  private async cleanupPluginRuntime(pluginId: string) {
    this.hostServices.autoHotkey.stopPlugin(pluginId);
    clearTimeout(this.cardIdle.get(pluginId));
    this.cardIdle.delete(pluginId);
    if (this.registry.get(pluginId)?.manifest.contributes.desktopWidgets?.length) {
      this.suspendedCards.add(pluginId);
      void this.desktopCards.sync();
    }
    // Keep the installed identity and permission checks alive for final
    // storage writes until the native process has drained.
    this.desktopWindows.closePlugin(pluginId);
    this.nativeLaunches.delete(pluginId);
    if (pluginId === NATIVE_SCREENSHOT_PLUGIN_ID) await this.nativeScreenshotHost.shutdownRecording();
    await this.nativeRuntimes.stop(pluginId, 'plugin-cleanup');
    this.clearNativeDevSession(pluginId);
    this.activeNativePlugins.delete(pluginId);
    this.nativeServices.disposePlugin(pluginId);
    this.playback.disposePlugin(pluginId);
    this.musicSources.clearPlugin(pluginId);
    this.remoteWidgets.clearPlugin(pluginId);
    this.widgets.clearPlugin(pluginId);
    for (const [id, widget] of this.widgetSizes)
      if (widget.pluginId === pluginId) this.widgetSizes.delete(id);
    this.contexts.clearPlugin(pluginId);
    this.extensions.clearPlugin(pluginId);
    knowledgeEditorSessions.revokePlugin(pluginId);
    this.backgroundTasks.unregister(pluginId);
    await this.activation.unregister(pluginId);
    await this.modelRuntime.disposePlugin(pluginId);
    this.hostServices.process?.stopPlugin?.(pluginId);
    this.hostServices.loopback.stopPlugin(pluginId);
    await this.hostServices.ftp?.disposePlugin?.(pluginId);
    await this.hostServices.android.stopSessionsForOwner(pluginId);
    await this.runtimeRouter.stopWorker(pluginId).catch((): void => undefined);
    await this.pluginWindows.closePlugin(pluginId);
    await this.nativeCoreService.stopPlugin(pluginId);
    if (this.mainWindow) {
      await this.runtimeRouter.unmountUiPage(this.mainWindow, pluginId);
      await this.runtimeRouter.unmountKnowledgeEditorsForPlugin(this.mainWindow, pluginId);
    }
    this.resetPluginRuntimeRegistrations(pluginId);
    this.jobService?.offPlugin(pluginId);
  }

  async invokeNativeCore(pluginId: string, method: string, payload?: unknown) {
    const record = this.registry.get(pluginId);
    if (!record) throw new PluginApiError('PLUGIN_NOT_FOUND', 'PLUGIN_NOT_FOUND');
    let resolvedPayload = payload;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const input = payload as Record<string, unknown>;
      if ('directory_path' in input)
        throw new PluginApiError('INVALID_INPUT', 'NATIVE_CORE_DIRECTORY_GRANT_REQUIRED');
      if ('directoryGrantId' in input && input.directoryGrantId !== undefined) {
        if (typeof input.directoryGrantId !== 'string')
          throw new PluginApiError('INVALID_INPUT', 'NATIVE_CORE_DIRECTORY_GRANT_INVALID');
        if (!record.approvedPermissions.includes('files.write'))
          throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_FILE_ACCESS_DENIED');
        const directoryPath = this.hostServices.files.resolve(
          pluginId,
          input.directoryGrantId,
          '.',
          'write'
        );
        const { directoryGrantId: _grantId, ...rest } = input;
        resolvedPayload = { ...rest, directory_path: directoryPath };
      }
    }
    return this.nativeCoreService.invoke(record, method, resolvedPayload);
  }

  private async handleUnexpectedWorkerExit(pluginId: string) {
    const record = this.registry.get(pluginId);
    await this.cleanupPluginRuntime(pluginId);
    if (pluginId === NATIVE_SCREENSHOT_PLUGIN_ID) {
      broadcastScreenshotState({ state: 'failed', message: '截图插件运行时异常退出' });
    }
    if (record?.enabled && record.status === 'enabled') {
      const failure = this.crashPolicy.recordStartFailure(
        pluginId,
        new Error('PLUGIN_RUNTIME_EXITED')
      );
      await this.registry.updateStatus(pluginId, 'errored', false, failure.message);
      this.notifyContributionsChanged();
      await this.registry.updateStartFailures(
        pluginId,
        failure.consecutiveFailures,
        failure.message
      );
    }
  }

  private async handleNativeScreenshotRequest(channel: string | undefined, payload: unknown) {
    switch (channel) {
      case NATIVE_SCREENSHOT_CHANNELS.capture:
        return this.nativeScreenshotHost.capture(payload as NativeScreenshotCaptureInput);
      case NATIVE_SCREENSHOT_CHANNELS.record: {
        return this.nativeScreenshotHost.record(payload as NativeScreenshotRecordInput, {
          get theme() {
            return appConfigManager.getCachedConfig().appearance.theme;
          },
          get surfaceMode() {
            return appConfigManager.getCachedConfig().appearance.surfaceMode;
          },
          canSave: () => {
            try {
              const { approvedPermissions } = this.screenshotPlugin();
              return (
                approvedPermissions.includes('files.write') &&
                approvedPermissions.includes('system.dialog')
              );
            } catch {
              return false;
            }
          },
        });
      }
      case NATIVE_SCREENSHOT_CHANNELS.recordEvent: {
        const runtime = this.nativeRuntimes.get(NATIVE_SCREENSHOT_PLUGIN_ID);
        if (!runtime) throw new Error('SCREEN_RECORDING_INVALID');
        return this.nativeScreenshotHost.recordingEvent(payload as NativeRecordingEvent, runtime);
      }
      case NATIVE_SCREENSHOT_CHANNELS.output: {
        const input = payload as NativeScreenshotOutputInput;
        const record = this.screenshotPlugin();
        const permissions: Record<NativeScreenshotOutputInput['kind'], string[]> = {
          clipboard: ['system.clipboard'],
          file: ['files.write'],
          pin: ['ui.native-window'],
          knowledge: ['data.project.write'],
        };
        if (
          !record ||
          !Object.hasOwn(permissions, input.kind) ||
          permissions[input.kind].some(
            (permission) =>
              !record.approvedPermissions.includes(
                permission as import('@/contracts/plugin_host').PluginPermission
              )
          )
        )
          throw new Error('NATIVE_SCREENSHOT_OUTPUT_PERMISSION_DENIED');
        return this.nativeScreenshotHost.output(input);
      }
      case NATIVE_SCREENSHOT_CHANNELS.cancel: {
        const { sessionId, error } = payload as { sessionId: string; error?: string };
        this.nativeScreenshotHost.finish(
          sessionId,
          error ? 'failed' : 'cancelled',
          error || '截图已取消'
        );
        return { accepted: true };
      }
      case NATIVE_SCREENSHOT_CHANNELS.complete: {
        const input = payload as Pick<
          NativeScreenshotOutputInput,
          'sessionId' | 'assetId' | 'annotations'
        >;
        const result = await this.nativeScreenshotHost.materializeResult(
          input.sessionId,
          input.assetId,
          input.annotations ?? []
        );
        broadcastScreenshotResult(result);
        await this.nativeScreenshotHost.dismiss(input.sessionId);
        return { accepted: true, sessionId: input.sessionId };
      }
      case NATIVE_SCREENSHOT_CHANNELS.pinEvent:
        return this.nativeScreenshotHost.handlePinEvent(
          payload as { pinId: number; action: string; [key: string]: unknown }
        );
      default:
        throw new Error(`NATIVE_RUNTIME_CHANNEL_UNSUPPORTED: ${channel ?? 'unknown'}`);
    }
  }

  private handleNativeRuntimeEvent(pluginId: string, message: NativeRuntimeMessage) {
    if (pluginId === BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID) {
      const record = this.registry.get(pluginId);
      const runtime = this.nativeRuntimes.get(pluginId);
      if (
        !runtime ||
        !record ||
        !isBuiltinDesktop(record) ||
        !this.activeNativePlugins.has(pluginId)
      )
        return;
      if (message.channel === 'runtime.desktop.cards') {
        this.desktopCards.receive(
          runtime.generation,
          message.payload as Parameters<DesktopCards['receive']>[1]
        );
      } else if (message.channel === 'runtime.desktop.visibility') {
        const input = message.payload as Partial<DesktopVisibilityEvent> | undefined;
        if (typeof input?.showing === 'boolean') {
          this.desktopWindows.setShowing(input.showing);
          const blank = !input.showing && input.blankDesktop === true;
          this.desktopNativeWindows.setBlank(blank, blank ? this.nativeRuntimes.list() : []);
        }
      }
      return;
    }
    if (
      pluginId === NATIVE_SCREENSHOT_PLUGIN_ID &&
      message.channel === NATIVE_SCREENSHOT_CHANNELS.state
    ) {
      this.nativeScreenshotHost.onState(
        message.payload as Parameters<NativeScreenshotHost['onState']>[0]
      );
    }
  }

  private screenshotPlugin() {
    const record = this.registry.get(NATIVE_SCREENSHOT_PLUGIN_ID);
    if (
      !record?.enabled ||
      record.status !== 'enabled' ||
      !this.startup.allowed(record) ||
      !this.activeNativePlugins.has(record.manifest.id) ||
      !record.approvedPermissions.includes('ui.native-window') ||
      !record.manifest.nativeUi?.windows.some((window) => window.role === 'overlay')
    )
      throw new Error('NATIVE_SCREENSHOT_PLUGIN_UNAVAILABLE');
    this.permissionManager.validateManifest(record.manifest);
    this.permissionManager.validateCompatibility(record.manifest);
    this.permissionManager.validateApprovedPermissions(record.manifest, record.approvedPermissions);
    return record;
  }

  async prewarmNativeScreenshot() {
    if (!this.activeNativePlugins.has(NATIVE_SCREENSHOT_PLUGIN_ID)) return;
    await this.prepareScreenshotWindow(this.screenshotPlugin());
  }

  private async prepareScreenshotWindow(
    record: InstalledPluginRecord
  ): Promise<NativeRuntimeHandle> {
    if (this.nativeScreenshotPrewarmPromise) return this.nativeScreenshotPrewarmPromise;
    const id = NATIVE_SCREENSHOT_PLUGIN_ID;
    const current = this.nativeRuntimes.get(id);
    if (current && ['visible', 'hidden'].includes(current.summary().state)) return current;
    const task = this.ensureNativeRuntime(record).then(async (runtime) => {
      // A transport handshake alone does not mean the Slint event loop is running.
      const ack = (await runtime.invoke(NATIVE_SCREENSHOT_CHANNELS.prepare, {})) as {
        accepted?: boolean;
      };
      if (!ack?.accepted || this.nativeRuntimes.get(id) !== runtime)
        throw new Error('SCREENSHOT_PREWARM_FAILED');
      runtime.setVisible(false);
      return runtime;
    });
    this.nativeScreenshotPrewarmPromise = task;
    try {
      return await task;
    } catch (error) {
      if (this.nativeScreenshotPrewarmPromise === task) {
        await this.nativeRuntimes.stop(id, 'screenshot-prewarm-failed');
      }
      throw error;
    } finally {
      if (this.nativeScreenshotPrewarmPromise === task) this.nativeScreenshotPrewarmPromise = null;
    }
  }

  async startNativeScreenshot(request: NativeScreenshotSessionRequest) {
    const record = this.screenshotPlugin();
    const runtime = this.nativeRuntimes.get(NATIVE_SCREENSHOT_PLUGIN_ID);
    const settings = await this.getPluginSettings(NATIVE_SCREENSHOT_PLUGIN_ID);
    const configuredProvider = settings.ocrProvider;
    const ocrProvider: NativeScreenshotOcrProvider =
      configuredProvider === 'windows-media-ocr' || configuredProvider === 'paddleocr-onnx'
        ? configuredProvider
        : 'auto';
    return this.nativeScreenshotHost.start(
      request,
      () => this.prepareScreenshotWindow(record),
      runtime?.summary().state === 'hidden',
      {
        desktopDirectory: app.getPath('desktop'),
        allowFolderPicker: record.approvedPermissions.includes('system.dialog'),
        allowFixedDirectories: record.approvedPermissions.includes('storage.self'),
      },
      ocrProvider
    );
  }

  async stopNativeScreenshot() {
    await this.nativeScreenshotHost.dismiss();
  }

  private async activateRuntime(installed: InstalledPluginRecord) {
    const pluginId = installed.manifest.id;
    this.starting.add(pluginId);
    try {
      await this.startPluginRuntime(installed);
      this.extensions.events.registerPlugin(pluginId);
    } finally {
      this.starting.delete(pluginId);
    }
  }

  private async startPluginRuntime(installed: InstalledPluginRecord) {
    this.startup.assertAllowed(installed);
    const record = await this.lifecycleManager.restoreWorkerEntry(installed);
    const pluginId = record.manifest.id;
    this.suspendedCards.delete(pluginId);
    assertPluginDependencies(record, this.hostServices.capabilities);
    if (record.manifest.nativeUi) {
      await resolveNativePluginExecutable(record);
      this.activeNativePlugins.add(pluginId);
    }
    this.hostServices.capabilities.register(pluginId, record.manifest.capabilities ?? []);
    const managed = record.manifest.runtime === 'hybrid' || record.manifest.runtime === 'worker';
    if (managed) {
      if (this.activation.snapshot(pluginId)) await this.activation.unregister(pluginId);
      this.activation.register(pluginId, record.manifest);
    }
    for (const command of record.manifest.contributes.commands ?? []) {
      this.hostServices.commandRouter.register(pluginId, command, async (payload, execution) => {
        const event: PluginActivationEvent =
          execution.source === 'event'
            ? (('onEvent:' + (payload as { name: string }).name) as PluginActivationEvent)
            : execution.source === 'widget' && payload
              ? (('onWidgetVisible:' +
                  (payload as { widgetId: string }).widgetId) as PluginActivationEvent)
              : (('onCommand:' + command.id) as PluginActivationEvent);
        const wake = matchesActivationEvent(record.manifest, event)
          ? event
          : (('onCommand:' + command.id) as PluginActivationEvent);
        const release = managed
          ? await this.activation.acquire(pluginId, wake, {
              kind: execution.source === 'event' ? 'background' : 'command',
              owner: command.id,
              signal: execution.signal,
            })
          : undefined;
        try {
          execution.signal.throwIfAborted();
          if (
            pluginId === NATIVE_SCREENSHOT_PLUGIN_ID &&
            command.id === pluginId + '.capture' &&
            execution.source === 'main-window'
          ) {
            await this.startNativeScreenshot({ mode: 'region' });
            return;
          }
          if (
            record.manifest.nativeUi &&
            !this.runtimeRouter.hasWorkerCommand(pluginId, command.id)
          ) {
            return await this.invokeNativeCommand(pluginId, command.id, payload);
          }
          return await this.runtimeRouter.invokeCommand(pluginId, command.id, payload, execution);
        } finally {
          release?.();
        }
      });
    }
    this.attachJobEventBridge(pluginId);
    if (managed && shouldActivateOnStartup(record.manifest)) {
      await this.activation.wake(pluginId, 'onStartup');
    }
    if (
      record.installSource.workerConsent?.mode !== 'restricted' &&
      record.approvedPermissions.includes('background.run') &&
      record.approvedPermissions.includes('commands.execute')
    ) {
      this.backgroundTasks.register(
        pluginId,
        record.manifest.contributes,
        record.approvedPermissions
      );
    }
  }

  // Called once after the main renderer is ready. Changing a preference must not
  // close a user's window, or turn a later enable into a second app startup.
  async runStartupPlugins() {
    if (this.startupDispatched || this.startup.safeMode) return;
    this.startupDispatched = true;
    const { items } = appConfigManager.getCachedConfig().plugins;
    await Promise.all(
      this.listPlugins().map(async (record) => {
        const { id } = record.manifest;
        if (
          !record.enabled ||
          record.status !== 'enabled' ||
          !supportsRuntimeStartup(record) ||
          !runtimeStartupEnabled(items[id]) ||
          this.nativeRuntimes.get(id) ||
          this.nativeLaunches.has(id)
        )
          return;
        try {
          // The plugin restores its desktop surface. Never send show/focus or a toggle command.
          const handle = await this.ensureNativeRuntime(record);
          if (this.nativeRuntimes.get(id) !== handle) return;
          this.startupNativeRuntimes.add(handle);
          this.notifyNativeRuntimesChanged();
        } catch (error) {
          this.hostServices.observability?.error?.(id, 'Plugin startup failed', error);
        }
      })
    );
  }

  async openNativeWindow(pluginId: string) {
    const record = this.registry.get(pluginId);
    this.startup.assertAllowed(record);
    if (!record?.enabled || record.status !== 'enabled')
      throw new PluginApiError('PLUGIN_DISABLED', 'Plugin inactive');
    if (pluginId === NATIVE_SCREENSHOT_PLUGIN_ID || !supportsStandaloneWindow(record))
      throw new PluginApiError('PERMISSION_DENIED', 'Standalone window unavailable');
    const handle = await this.ensureNativeRuntime(record);
    if (supportsRuntimeStartup(record) || this.isDesktopComponentWindow(handle)) {
      this.desktopNativeWindows.forget(pluginId);
      await handle.invoke('runtime.window.action', { action: 'show' });
      handle.setVisible(true);
    }
  }

  private async restoreEnabledPlugins() {
    const demo = this.registry.get('guyantools.hello-plugin');
    if (demo && this.startup.allowed(demo)) {
      try {
        await this.refreshDevelopmentDemo(demo);
      } catch (error) {
        await this.registry.updateStatus(demo.manifest.id, 'errored', false, String(error));
      }
    }
    const enabled = this.listPlugins().filter(
      (record) => record.enabled && record.status === 'enabled'
    );
    let ordered = enabled;
    try {
      ordered = orderPluginActivations(enabled);
    } catch (error) {
      this.hostServices.observability.error('Plugin activation order failed', error);
    }
    const pending = new Map(ordered.map((record) => [record.manifest.id, record]));
    let progressed = true;
    while (pending.size > 0 && progressed) {
      progressed = false;
      for (const [pluginId, record] of pending) {
        try {
          assertPluginDependencies(record, this.hostServices.capabilities);
        } catch {
          continue;
        }
        pending.delete(pluginId);
        progressed = true;
        try {
          this.permissionManager.validateManifest(record.manifest);
          this.permissionManager.validateCompatibility(record.manifest);
          this.permissionManager.validateApprovedPermissions(
            record.manifest,
            record.approvedPermissions
          );
          await this.activateRuntime(record);
          // Enabling restores contributions. Opening a window requires a separate user preference.
          if (
            !this.startup.safeMode &&
            supportsStandaloneWindow(record) &&
            !supportsRuntimeStartup(record) &&
            appConfigManager.getCachedConfig().plugins.items[pluginId]?.openWindowOnStartup === true
          ) {
            await this.openNativeWindow(pluginId);
          }
          this.crashPolicy.recordStartSuccess(pluginId);
          await this.registry.updateStartFailures(pluginId, 0);
        } catch (error) {
          await this.cleanupPluginRuntime(pluginId);
          await this.registry.updateStatus(pluginId, 'errored', false, String(error));
        }
      }
    }
    for (const [pluginId] of pending) {
      await this.registry.updateStatus(
        pluginId,
        'errored',
        false,
        'PLUGIN_DEPENDENCY_MISSING_OR_CYCLE'
      );
    }
    this.notifyContributionsChanged();
  }

  getAuditStore() {
    return this.auditStore;
  }

  getCapabilityRouter() {
    return this.hostServices.capabilities;
  }

  discoverProviders(
    pluginId: string,
    query?: import('@guyantools/plugin-sdk').PluginCapabilityQuery
  ) {
    return this.hostServices.capabilities.discover(this.requireCommandOwner(pluginId), query);
  }

  setDefaultProvider(pluginId: string, capabilityId: string, providerPluginId?: string) {
    const matches = this.discoverProviders(pluginId, { capabilityId, providerPluginId });
    if (providerPluginId && !matches.length)
      throw new PluginApiError('PERMISSION_DENIED', 'Undeclared capability provider');
    this.hostServices.capabilities.setDefaultProvider(pluginId, capabilityId, providerPluginId);
  }

  async invokePluginCapability(
    requesterPluginId: string,
    input: PluginCapabilityRequest,
    signal?: AbortSignal,
    traceId?: string
  ) {
    const owner = this.requireCommandOwner(requesterPluginId);
    return this.hostServices.capabilities.invokeFor(owner, input, {
      signal,
      traceId,
      getPlugin: (id) => this.registry.get(id),
      files: this.hostServices.files,
      acquire: async (provider, request) => {
        if (!this.activation.snapshot(provider)) return () => {};
        const event: PluginActivationEvent = ('onCommand:' +
          request.operation) as PluginActivationEvent;
        const policy = this.settingsRecord(provider).manifest;
        return this.activation.acquire(
          provider,
          matchesActivationEvent(policy, event) ? event : 'manual',
          { kind: 'capability', owner: requesterPluginId }
        );
      },
      trace: (event) =>
        this.auditStore.record({
          pluginId: requesterPluginId,
          runtime: 'host',
          operation:
            'capability.' +
            event.phase +
            '.' +
            event.qualifiedId +
            '.' +
            event.operation +
            '.' +
            event.traceId,
          result: event.phase === 'error' ? 'denied' : 'allowed',
        }),
    });
  }

  getCommandRouter() {
    return this.hostServices.commandRouter;
  }

  async executePluginCommand(
    pluginId: string,
    commandId: string,
    payload?: unknown,
    query?: { signal: AbortSignal; timeoutMs: number }
  ) {
    this.requireCommandOwner(pluginId);
    if (query)
      return this.hostServices.commandRouter.execute(pluginId, commandId, payload, {
        source: 'quick-launch',
        signal: query.signal,
        timeoutMs: query.timeoutMs,
      });
    return this.hostServices.commands.executeHost(pluginId, commandId, payload);
  }

  async executeTrayCommand(pluginId: string, itemId: string, value?: PluginTrayValue) {
    const record = this.requireCommandOwner(pluginId);
    const [entry] = this.contributionAssembler.listTray([record]);
    if (!entry) throw new PluginApiError('PERMISSION_DENIED', 'Tray contribution unavailable');
    const invocation = resolveTrayInvocation(entry.contribution.items, itemId, value);
    if (!invocation) throw new PluginApiError('INVALID_INPUT', 'Unknown tray command');
    const { result } = await this.hostServices.commandRouter.execute(
      pluginId,
      invocation.commandId,
      invocation.payload,
      { source: 'tray' }
    );
    const current = this.requireCommandOwner(pluginId);
    if (current.manifest !== record.manifest || !current.approvedPermissions.includes('ui.tray'))
      throw new PluginApiError('PERMISSION_DENIED', 'Tray contribution changed');
    return trayCommandState(invocation, result);
  }

  private requireCommandOwner(pluginId: string) {
    const record = this.registry.get(pluginId);
    this.startup.assertAllowed(record);
    if (!record?.enabled || record.status !== 'enabled')
      throw new PluginApiError('PLUGIN_DISABLED', 'Plugin inactive');
    if (!record.approvedPermissions.includes('commands.execute'))
      throw new PluginApiError('PERMISSION_DENIED', 'Command access denied');
    return record;
  }

  async executeMenuCommand(pluginId: string, menuId: string, context: PluginCommandContext) {
    const record = this.requireCommandOwner(pluginId);
    const menu = record.manifest.contributes.menus?.find((item) => item.id === menuId);
    if (!menu) throw new PluginApiError('INVALID_INPUT', 'Unknown plugin menu');
    const recheck = async () => {
      const { workspaceKey } = await this.hostServices.workspace.getCurrentWorkspace();
      const current = this.requireCommandOwner(pluginId);
      if (
        current.manifest !== record.manifest ||
        !current.approvedPermissions.includes('ui.contribute')
      ) {
        throw new PluginApiError('PERMISSION_DENIED', 'Plugin contribution changed');
      }
      if (context.widget?.pluginId)
        await this.hostServices.workspace.requireWidgetOwner(
          workspaceKey,
          context.widget.pluginId,
          context.widget.instanceId,
          context.widget.widgetId
        );
      return { workspaceKey, permissions: current.approvedPermissions };
    };
    return this.contexts.execute(
      {
        pluginId,
        menu,
        context,
        recheck,
        confirmText: async () =>
          (
            await dialog.showMessageBox({
              type: 'question',
              buttons: ['取消', '发送选中文本'],
              defaultId: 0,
              cancelId: 0,
              message: '将选中的文本发送给「' + record.manifest.displayName + '」？',
              detail: menu.title,
            })
          ).response === 1,
        pickFile: async () => {
          const result = await dialog.showOpenDialog({
            title: '确认向「' + record.manifest.displayName + '」发送所选文件',
            properties: ['openFile'],
          });
          return result.canceled ? null : (result.filePaths[0] ?? null);
        },
      },
      (payload) =>
        this.hostServices.commandRouter.execute(pluginId, menu.commandId, payload, {
          source: menu.target === 'app' ? 'menu' : 'context',
        })
    );
  }

  private async wakeView(record: InstalledPluginRecord, event: PluginActivationEvent) {
    const id = record.manifest.id;
    if (this.activation.snapshot(id) && matchesActivationEvent(record.manifest, event)) {
      await this.activation.wake(id, event);
    }
  }

  async retryPluginRuntime(pluginId: string) {
    if (typeof pluginId !== 'string' || !this.runtimeRouter.resetQuarantine(pluginId))
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RETRY_UNAVAILABLE');
    await this.activation.wake(pluginId, 'manual');
  }
  stopPluginPlayback(id: string) {
    if (typeof id !== 'string' || !this.registry.get(id))
      throw new PluginApiError('INVALID_INPUT', 'Unknown plugin');
    this.playback.stopPlugin(id);
  }
  private readonly childSampler = new ChildProcessSampler();

  private pluginChildren() {
    return [
      ...this.hostServices.process.listProcesses(),
      ...this.hostServices.autoHotkey.listProcesses(),
      ...this.hostServices.media.listProcesses(),
      ...this.modelRuntime.listProcesses(),
    ];
  }

  pluginProcessLabels() {
    const labels = new Map<number, string>();
    for (const slot of this.runtimeRouter.poolDiagnostics()?.slots ?? []) {
      if (slot.pid)
        labels.set(slot.pid, '共享插件宿主 · ' + slot.id + ' · ' + slot.active + ' 个上下文');
    }
    const playback = this.playback.outputProcessId;
    if (playback) labels.set(playback, '共享媒体播放');
    const reader = this.nativeServices.mediaReaderPid;
    if (reader) labels.set(reader, '共享系统媒体监听');
    const displayName = (id: string) => this.registry.get(id)?.manifest.displayName ?? id;
    for (const runtime of this.nativeRuntimes.list()) {
      const pid = runtime.summary().pid;
      if (pid) labels.set(pid, '原生插件 · ' + displayName(runtime.pluginId));
    }
    for (const { pid, pluginId } of this.pluginChildren())
      labels.set(pid, '插件子进程 · ' + displayName(pluginId));
    return labels;
  }

  isTaskManager(senderId: number) {
    return !!this.mainWindow && this.runtimeRouter.isTaskManager(this.mainWindow, senderId);
  }

  listPluginRuntimeMetrics() {
    return this.samplePluginResources().rows;
  }

  samplePluginResources(appMetrics?: Electron.ProcessMetric[]) {
    const nativeRuntimes = this.listNativeRuntimes();
    const children = this.pluginChildren();
    const mediaReaderPid = this.nativeServices.mediaReaderPid;
    const externalUsage = this.childSampler.sample([
      ...nativeRuntimes.flatMap(({ pid }) => (pid ? [pid] : [])),
      ...children.map(({ pid }) => pid),
      ...(mediaReaderPid ? [mediaReaderPid] : []),
    ]);
    const rows = samplePluginRuntimeMetrics({
      records: this.listPlugins(),
      nativeRuntimes,
      children,
      appMetrics,
      externalUsage,
      mediaReaderPid,
      getRuntimeContext: (id) => this.getRuntimeContext(id),
      getActivation: (id) => this.activation.snapshot(id),
      getRemoteSessionCount: (id) => this.remoteWidgets.count(id),
      getRemoteSessions: (id) => this.remoteWidgets.metrics(id),
      additionalProcesses: this.runtimeRouter.listRuntimeInventory(),
      poolStats: this.runtimeRouter.poolDiagnostics(),
      playbackPid: this.playback.outputProcessId,
      hasActivePlayback: (id: string) => this.playback.hasActivePlayback(id),
    });
    return { rows, externalUsage };
  }

  async setPluginSuspended(pluginId: string, suspended: boolean) {
    if (typeof suspended !== 'boolean' || !this.registry.get(pluginId)?.enabled)
      throw new PluginApiError('INVALID_INPUT', 'Plugin inactive');
    if (!suspended) return this.activation.wake(pluginId, 'manual');
    if (!(await this.activation.suspend(pluginId)))
      throw new PluginApiError('TOOL_UNAVAILABLE', '插件仍有活动页面、任务或常驻授权');
  }

  async mountWidget(window: BrowserWindow, input: PluginWidgetViewInput) {
    this.runtimeRouter.assertLegacyTransport();
    const { workspaceKey } = await this.hostServices.workspace.getCurrentWorkspace();
    await this.hostServices.workspace.requireWidgetOwner(
      workspaceKey,
      input.pluginId,
      input.instanceId,
      input.widgetId
    );
    await this.wakeView(
      this.settingsRecord(input.pluginId),
      ('onWidgetVisible:' + input.widgetId) as PluginActivationEvent
    );
    const size = {
      pluginId: input.pluginId,
      widgetId: input.widgetId,
      instanceId: input.instanceId,
      colSpan: input.colSpan,
      rowSpan: input.rowSpan,
    };
    this.widgetSizes.set(input.instanceId, size);
    try {
      await this.widgets.mount(window, { ...input, workspaceKey });
    } catch (error) {
      if (this.widgetSizes.get(input.instanceId) === size)
        this.widgetSizes.delete(input.instanceId);
      throw error;
    }
  }

  updateWidgetBounds(window: BrowserWindow, input: PluginWidgetViewInput) {
    this.widgets.update(window, { ...input, workspaceKey: this.extensions.currentWorkspace });
    // The registered runtime keeps this object alive across in-place grid changes.
    const size = this.widgetSizes.get(input.instanceId);
    if (size && size.pluginId === input.pluginId && size.widgetId === input.widgetId) {
      size.colSpan = input.colSpan;
      size.rowSpan = input.rowSpan;
    }
  }

  unmountWidget(window: BrowserWindow, instanceId: string) {
    this.widgets.close(window, instanceId);
    this.widgetSizes.delete(instanceId);
  }

  async widgetVisibility(
    window: BrowserWindow,
    pluginId: string,
    widgetId: string,
    instanceId: string,
    visible: boolean
  ) {
    if (this.widgetSizes.has(instanceId))
      return this.widgets.setVisible(window, instanceId, visible);
    const workspaceKey = this.extensions.currentWorkspace;
    await this.hostServices.workspace.requireWidgetOwner(
      workspaceKey,
      pluginId,
      instanceId,
      widgetId
    );
    this.extensions.events.publish(
      visible ? 'widget.visible' : 'widget.hidden',
      { widgetId, instanceId },
      { pluginId, workspaceKey }
    );
  }

  async executeWidgetCommand(
    pluginId: string,
    widgetId: string,
    instanceId: string,
    trigger: 'load' | 'action',
    size: PluginWidgetSize,
    actionId?: string
  ) {
    const { workspaceKey } = await this.hostServices.workspace.getCurrentWorkspace();
    await this.hostServices.workspace.requireWidgetOwner(
      workspaceKey,
      pluginId,
      instanceId,
      widgetId
    );
    const record = this.requireCommandOwner(pluginId);
    const card = record.manifest.contributes.widgets?.find(
      (item) => item.id === widgetId && (item.target ?? 'home') === 'home'
    );
    const action =
      actionId === undefined
        ? card?.actionId
        : card?.actions?.find((item) => item.id === actionId)?.commandId;
    const command =
      trigger === 'load' ? card?.dataCommandId : trigger === 'action' ? action : undefined;
    if (!command || !record.approvedPermissions.includes('ui.contribute'))
      throw new PluginApiError('PERMISSION_DENIED', 'Widget action unavailable');
    if (![size?.colSpan, size?.rowSpan].every((n) => Number.isInteger(n) && n >= 1 && n <= 12))
      throw new PluginApiError('INVALID_INPUT', 'Invalid widget size');
    return this.hostServices.commandRouter.execute(
      pluginId,
      command,
      {
        widgetId,
        instanceId,
        trigger,
        colSpan: size.colSpan,
        rowSpan: size.rowSpan,
      },
      { source: 'widget' }
    );
  }

  runtimeExtension(runtimeId: number, channel: string, args: unknown[]) {
    const context = this.getRuntimeContext(runtimeId);
    if (!context) throw new PluginApiError('PLUGIN_NOT_FOUND', 'Unknown plugin runtime');
    return this.extensions.dispatch(runtimeId, context, channel, args);
  }

  registerMusicSourceRuntime(
    runtimeId: number,
    descriptor: import('@guyantools/plugin-sdk').MusicSourceDescriptor
  ) {
    return this.musicSources.register(runtimeId, descriptor);
  }

  unregisterMusicSourceRuntime(runtimeId: number, sourceId: string) {
    return this.musicSources.unregister(runtimeId, sourceId);
  }

  changedMusicSourceRuntime(runtimeId: number, sourceId: string) {
    const result = this.musicSources.changed(runtimeId, sourceId);
    this.mainWindow?.webContents.send('music:sources:changed');
    return result;
  }

  resolveMusicSourceResult(
    runtimeId: number,
    requestId: string,
    result: { ok?: boolean; result?: unknown; error?: unknown }
  ) {
    return this.musicSources.resolve(runtimeId, requestId, result);
  }

  invokeMusicSource(sourceId: string, operation: string, args: unknown[] = []) {
    return this.musicSources.invoke(sourceId, operation, args);
  }

  listMusicSources() {
    return this.musicSources.list();
  }

  async importMusicFiles(parent: BrowserWindow) {
    const selection = await dialog.showOpenDialog(parent, {
      title: '导入本地音乐',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '音频文件', extensions: this.music.fileTypes }],
    });
    if (selection.canceled) return [];
    const songs = this.music.importFiles(selection.filePaths);
    await this.music.saveLibrary();
    return songs;
  }

  playMusicSong(song: MusicSong, quality?: import('@/contracts/music').MusicAudioQuality) {
    return this.music.playSong(song, quality);
  }

  setMusicQuality(quality: import('@/contracts/music').MusicAudioQuality) {
    return this.music.setQuality(quality);
  }

  commandMusicPlayback(action: 'play' | 'pause' | 'stop' | 'dispose' | 'getState') {
    return this.music.command(action);
  }

  seekMusicPlayback(position: number) {
    return this.music.seek(position);
  }

  setMusicVolume(volume: number) {
    return this.music.setVolume(volume);
  }

  setMusicMuted(muted: boolean) {
    return this.music.setMuted(muted);
  }

  getMusicPlaybackState() {
    return this.music.snapshot();
  }

  listMusicAudioDevices() {
    return this.playbackOutput.listOutputDevices();
  }

  getMusicDspConfig() {
    return appConfigManager.getMusicConfig().dsp;
  }

  private updateMusicAudio<T>(update: () => Promise<T>) {
    const result = this.musicAudioUpdate.then(update);
    this.musicAudioUpdate = result.then(
      (): void => undefined,
      (): void => undefined
    );
    return result;
  }

  setMusicAudioDevice(deviceId: string | null) {
    return this.updateMusicAudio(async () => {
      this.playbackOutput.setOutputDevice(deviceId);
      const dsp = { ...this.getMusicDspConfig(), outputDeviceId: deviceId };
      return (await appConfigManager.updateMusicConfig({ dsp })).dsp;
    });
  }

  setMusicDspConfig(input: MusicDspConfig) {
    return this.updateMusicAudio(async () => {
      const previous = this.getMusicDspConfig();
      const dsp = normalizeMusicDspConfig(input);
      if (
        dsp.outputDeviceId &&
        dsp.outputDeviceId !== previous.outputDeviceId &&
        !this.playbackOutput.listOutputDevices().some((device) => device.id === dsp.outputDeviceId)
      )
        throw new Error('MUSIC_AUDIO_DEVICE_UNAVAILABLE');
      this.playbackOutput.setDspConfig(dsp);
      const { dsp: saved } = await appConfigManager.updateMusicConfig({ dsp });
      this.music.onDspChanged(previous, saved);
      return saved;
    });
  }

  getMusicAudioEngineStatus() {
    const status = this.playbackOutput.getStatus();
    if (status.active === 'native' && this.musicStreamEngine === 'chromium')
      return { ...status, active: 'chromium' as const, fallbackReason: 'native-busy' as const };
    return status;
  }

  setMusicAudioEngineMode(audioEngine: MusicAudioEngineMode) {
    return this.updateMusicAudio(async () => {
      const status = this.playbackOutput.setEngineMode(audioEngine);
      await appConfigManager.updateMusicConfig({ audioEngine });
      return status;
    });
  }

  async searchMusicSource(
    sourceId: string,
    query: string,
    page: MusicPageRequest
  ): Promise<MusicPage<MusicSong>> {
    return this.music.service.search(sourceId, query, page);
  }

  async listMusicSourceCollections(
    sourceId: string,
    section: import('@/contracts/music').MusicSourceSection,
    page: MusicPageRequest
  ): Promise<MusicPage<import('@/contracts/music').MusicRemoteCollection>> {
    return this.music.service.listCollections(sourceId, section, page);
  }

  getMusicSourceFavorite(sourceId: string, songId: string) {
    return this.music.service.getFavoriteState(sourceId, songId);
  }

  mutateMusicSourceCollection(
    song: MusicSong,
    change: import('@/contracts/music').MusicSourceMutation
  ) {
    return this.music.service.mutateCollection(song, change);
  }

  async getMusicSourceCollectionDetail(
    sourceId: string,
    collectionId: string,
    kind: import('@/contracts/music').MusicSourceCollectionKind,
    page: MusicPageRequest
  ): Promise<import('@/contracts/music').MusicRemoteCollectionDetail | null> {
    return this.music.service.getCollectionDetail(sourceId, collectionId, kind, page);
  }

  private musicCoverFetcher?: MusicCoverFetcher;

  async getMusicLyrics(song: MusicSong): Promise<MusicLyrics | null> {
    return this.music.service.getLyrics(normalizeMusicSourceSong(song));
  }

  async readMusicCoverDataUrl(url: string): Promise<string | null> {
    if (!this.musicCoverFetcher) {
      this.musicCoverFetcher = new MusicCoverFetcher(this.hostServices.network);
    }
    return this.musicCoverFetcher.readDataUrl(url);
  }

  async getMusicSourceAuthState(sourceId: string): Promise<MusicSourceAuthState> {
    const source = this.musicSources.registry.get(sourceId);
    if (!source?.getAuthState) throw new Error('MUSIC_SOURCE_AUTH_UNSUPPORTED');
    return source.getAuthState();
  }

  async loginMusicSource(sourceId: string, method = 'qr'): Promise<MusicSourceAuthState> {
    const source = this.musicSources.registry.get(sourceId);
    if (!source?.login) throw new Error('MUSIC_SOURCE_AUTH_UNSUPPORTED');
    return source.login(method);
  }

  async logoutMusicSource(sourceId: string): Promise<void> {
    const source = this.musicSources.registry.get(sourceId);
    if (!source?.logout) throw new Error('MUSIC_SOURCE_AUTH_UNSUPPORTED');
    this.music.endHeart(sourceId);
    await source.logout();
  }

  reportCommandProgress(runtimeId: number, requestId: string, update: unknown) {
    this.runtimeRouter.reportCommandProgress(runtimeId, requestId, update);
  }

  registerPluginCommandRuntime(runtimeId: number, commandId: string) {
    const context = this.runtimeRouter.getRuntimeContext(runtimeId);
    const record = context && this.registry.get(context.pluginId);
    if (!record?.manifest.contributes.commands?.some((command) => command.id === commandId)) {
      const error = new PluginApiError(
        'INVALID_INPUT',
        `PLUGIN_COMMAND_NOT_DECLARED: ${commandId}`
      );
      this.runtimeRouter.rejectWorkerStartup(runtimeId, error);
      throw error;
    }
    this.runtimeRouter.registerCommandRuntime(runtimeId, commandId);
  }

  registerPluginCapabilityRuntime(runtimeId: number, capabilityId: string) {
    const context = this.runtimeRouter.getRuntimeContext(runtimeId);
    const record = context && this.registry.get(context.pluginId);
    if (!record?.manifest.capabilities.some((capability) => capability.id === capabilityId)) {
      throw new Error(`PLUGIN_CAPABILITY_NOT_DECLARED: ${capabilityId}`);
    }
    this.runtimeRouter.registerCapabilityRuntime(runtimeId, capabilityId);
    this.hostServices.capabilities.registerInvokeHandler(context.pluginId, capabilityId, (input) =>
      this.runtimeRouter.invokeCapability(
        context.pluginId,
        capabilityId,
        input.operation,
        input.payload
      )
    );
  }

  resolvePluginCapabilityResult(
    runtimeId: number,
    result: Parameters<PluginRuntimeRouter['resolveCommandResult']>[1]
  ) {
    this.runtimeRouter.resolveCommandResult(runtimeId, result);
  }

  markPluginWorkerReady(runtimeId: number) {
    this.runtimeRouter.markWorkerReady(runtimeId);
  }

  resolvePluginCommandResult(
    runtimeId: number,
    result: Parameters<PluginRuntimeRouter['resolveCommandResult']>[1]
  ) {
    this.runtimeRouter.resolveCommandResult(runtimeId, result);
  }

  getQuotaService() {
    return this.hostServices.quota;
  }

  bindMainWindow(mainWindow: BrowserWindow) {
    if (this.mainWindow !== mainWindow) this.remoteWidgets.closeAll('window');
    this.mainWindow = mainWindow;
    const hostId = mainWindow.webContents?.id;
    mainWindow.webContents?.once?.('destroyed', () => {
      if (this.mainWindow === mainWindow) this.mainWindow = null;
      this.remoteWidgets.clearRuntime(hostId);
    });
    mainWindow.webContents?.on?.('render-process-gone', () =>
      this.remoteWidgets.clearRuntime(hostId)
    );
    this.hostServices.bindMainWindow(mainWindow);
    mainWindow.webContents?.on?.('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) {
        this.remoteWidgets.clearRuntime(hostId);
        this.widgets.closeAll(mainWindow);
        this.widgetSizes.clear();
      }
    });
    mainWindow.on?.('focus', () => this.extensions.events.publish('app.foreground'));
    mainWindow.on?.('blur', () => this.extensions.events.publish('app.background'));
    void this.runtimeRouter.warmHostOverlay(mainWindow);
    if (typeof (mainWindow as unknown as { once?: unknown }).once === 'function') {
      mainWindow.once('closed', () => {
        if (this.mainWindow === mainWindow) this.mainWindow = null;
        this.runtimeRouter.disposeHostOverlayForWindow(mainWindow);
        void this.runtimeRouter.unmountKnowledgeEditorsForWindow(mainWindow);
        void this.devChannel.stop();
      });
    }
  }

  getRuntimeContext(webContentsId: number) {
    return this.runtimeRouter.getRuntimeContext(webContentsId);
  }

  private queueDevChange<T>(id: string, apply: () => Promise<T>) {
    const task = (this.devChanges.get(id) ?? Promise.resolve()).then(apply);
    const finished = task
      .then(
        () => {},
        () => {}
      )
      .finally(() => {
        if (this.devChanges.get(id) === finished) this.devChanges.delete(id);
      });
    this.devChanges.set(id, finished);
    return task;
  }

  async connectDevSession(session: PluginDevSession) {
    validateDevSession(session);
    if (this.startup.safeMode) throw new Error('PLUGIN_SAFE_MODE');
    if (!session.nativeEntry) {
      if (this.registry.get(session.pluginId)?.manifest.nativeUi)
        throw new Error('NATIVE_DEV_ENTRY_REQUIRED');
      return this.runtimeRouter.connectDevSession(session);
    }
    return this.queueDevChange(session.pluginId, () => this.applyNativeDevSession(session));
  }

  private async applyNativeDevSession(session: PluginDevSession) {
    const id = session.pluginId;
    const record = this.registry.get(id);
    if (
      !record?.manifest.nativeUi ||
      record.installSource.type !== 'local' ||
      record.manifest.runtime !== 'native-ui'
    )
      throw new Error('NATIVE_DEV_SOURCE_MISMATCH');
    this.startup.assertAllowed(record);
    await resolveNativePluginExecutable(record, session);
    const { manifest } = await this.manifestResolver.resolveFromDirectory(session.rootPath, {
      allowTrustedNative: true,
    });
    if (!isDeepStrictEqual(manifest, record.manifest))
      throw new Error('NATIVE_DEV_MANIFEST_CHANGED: 请重新注册并确认插件权限');
    if (this.registry.get(id) !== record) throw new Error('NATIVE_DEV_INSTALLATION_CHANGED');
    const previous = this.devSessions.get(id);
    if (
      previous?.sessionToken === session.sessionToken &&
      previous.nativeEntry === session.nativeEntry &&
      previous.startedAt === session.startedAt
    )
      return previous;
    const running = this.nativeRuntimes.get(id);
    const restart = !!running || this.nativeLaunches.has(id);
    const onStartup = running && this.startupNativeRuntimes.has(running);
    const visibility = running?.summary().state;
    const connected = await this.runtimeRouter.connectDevSession(session);
    if (!restart) return connected;
    try {
      this.nativeLaunches.delete(id);
      await this.nativeRuntimes.stop(id, 'native-dev-session-reload');
      if (
        !this.activeNativePlugins.has(id) ||
        !record.enabled ||
        this.registry.get(id) !== record ||
        this.devSessions.get(id)?.nativeEntry !== session.nativeEntry
      )
        throw new Error('NATIVE_RUNTIME_STOPPED');
      const handle = await this.ensureNativeRuntime(record);
      if (onStartup) this.startupNativeRuntimes.add(handle);
      if (id === NATIVE_SCREENSHOT_PLUGIN_ID) await this.prepareScreenshotWindow(record);
      else if (visibility === 'visible' || visibility === 'hidden') {
        await handle.invoke('runtime.window.action', {
          action: visibility === 'hidden' ? 'hide' : 'show',
        });
        handle.setVisible(visibility === 'visible');
      }
      this.notifyNativeRuntimesChanged();
      return connected;
    } catch (error) {
      if (
        this.activeNativePlugins.has(id) &&
        this.devSessions.get(id)?.nativeEntry === session.nativeEntry
      ) {
        await this.nativeRuntimes.stop(id, 'native-dev-session-failed');
        if (previous) this.devSessions.connect(previous);
        else this.devSessions.disconnect(id);
        await this.ensureNativeRuntime(record).catch((): void => undefined);
      }
      throw error;
    }
  }

  async connectDevSessionFromFile(rootPath: string) {
    const session = await readDevSessionFile(rootPath);
    if (!session.nativeEntry) return this.connectDevSession(session);
    const id = session.pluginId;
    const connected = await this.connectDevSession(session);
    const close = watchNativeDevSession(
      session,
      (next) =>
        this.queueDevChange(id, async () => {
          if (this.nativeWatchers.get(id) === close) await this.applyNativeDevSession(next);
        }),
      async () => {
        if (this.nativeWatchers.get(id) === close) await this.disconnectDevSession(id);
      }
    );
    this.nativeWatchers.get(id)?.();
    this.nativeWatchers.set(id, close);
    return connected;
  }

  private clearNativeDevSession(pluginId: string) {
    this.nativeWatchers.get(pluginId)?.();
    this.nativeWatchers.delete(pluginId);
    if (this.devSessions.get(pluginId)?.nativeEntry) this.devSessions.disconnect(pluginId);
  }

  async disconnectDevSession(pluginId: string) {
    await this.queueDevChange(pluginId, async () => {
      if (this.devSessions.get(pluginId)?.nativeEntry) {
        this.clearNativeDevSession(pluginId);
        await this.stopNativeRuntime(pluginId);
        this.notifyNativeRuntimesChanged();
      } else this.runtimeRouter.disconnectDevSession(pluginId);
    });
  }
  listDevSessions() {
    return this.runtimeRouter.listDevSessions();
  }

  getHostSummary(): PluginHostSummary {
    return {
      apiVersion: '1.0.0',
      safeMode: this.startup.safeMode,
      sharedRuntimeOnly: true,
      pluginDirectory: PLUGIN_INSTALL_DIR,
      registryFile: REGISTRY_FILE,
      capabilities: this.hostServices.getCapabilitySummary(),
    };
  }

  listPlugins(): InstalledPluginRecord[] {
    return this.startup.visible(this.registry.list());
  }

  listRuntimeLogDates(pluginId: string) {
    return this.hostServices.logs.dates(pluginId);
  }

  listRuntimeLogs(query: PluginRuntimeLogQuery) {
    return this.hostServices.logs.list(query);
  }

  listPages(): PluginPageDescriptor[] {
    return this.contributionAssembler.listPages(this.listPlugins());
  }

  listPluginWindows() {
    return this.contributionAssembler.listWindows(this.listPlugins());
  }

  listStartupPages(): PluginPageDescriptor[] {
    if (this.startup.safeMode) return [];
    const { items } = appConfigManager.getCachedConfig().plugins;
    return this.listPages().filter(({ pluginId, pageId }) => {
      if (items[pluginId]?.openWindowOnStartup !== true) return false;
      const record = this.registry.get(pluginId);
      return record && getPluginStartupPage(record)?.id === pageId;
    });
  }

  listContributions(): PluginContributionsSummary {
    return this.contributionAssembler.listAll(this.listPlugins());
  }

  listSplashAnimations(): PluginSplashAnimationDescriptor[] {
    return this.contributionAssembler.listSplashAnimations(this.listPlugins());
  }

  listSplashAnimationSources(): PluginSplashAnimationSourceDescriptor[] {
    return this.contributionAssembler.listSplashAnimationSources(this.listPlugins());
  }

  listBrowserDirectory() {
    return this.browserDirectory.getDirectory(this.listPlugins());
  }
  executeBrowserAction(bindingId: string, context: Record<string, unknown>) {
    const action = this.browserDirectory
      .getDirectory(this.listPlugins())
      .actions.find((entry) => entry.bindingId === bindingId);
    if (!action) throw new PluginApiError('PLUGIN_NOT_FOUND', 'BROWSER_ACTION_NOT_FOUND');
    return dispatchBrowserAction(this.hostServices.commandRouter, action, context);
  }

  notifyBrowserHandoff(record: BrowserHandoffRecord) {
    for (const runtime of this.runtimeRouter.listRuntimeInventory(record.pluginId)) {
      if (runtime.runtimeId < 0)
        this.utilityWorkers.broadcast(record.pluginId, 'plugin-runtime:browser:handoff', record);
      else
        this.runtimeRouter.sendToRuntime(
          runtime.runtimeId,
          'plugin-runtime:browser:handoff',
          record
        );
    }
  }

  async getCurrentWorkspace() {
    return this.hostServices.workspace.getCurrentWorkspace();
  }

  listTrayContributions(): NonNullable<PluginContributionsSummary['tray']> {
    return this.contributionAssembler.listTray(this.listPlugins());
  }

  listAuditEvents(pluginId?: string): PluginAuditEvent[] {
    return this.auditStore.listRecent(pluginId);
  }

  getPermissionCopy(): PluginPermissionCopy[] {
    return PLUGIN_PERMISSION_META.map((meta) => ({
      permission: meta.permission,
      title: meta.title,
      description: meta.description,
      tier: meta.tier,
    }));
  }

  getDefaultApprovedPermissions(declared: PluginPermission[]): PluginPermission[] {
    return getDefaultApprovedSuggestions(declared);
  }

  async listPluginJobs(pluginId: string) {
    return (dbManager.getDatabase() as any).listPluginJobs(pluginId);
  }

  private async publishContributionChange<T>(operation: Promise<T>) {
    const result = await operation;
    this.notifyContributionsChanged();
    return result;
  }

  async installPluginFromPackage(packageName: string, approvedPermissions?: PluginPermission[]) {
    return this.publishContributionChange(
      this.lifecycleManager.installFromPackage(packageName, {
        approvedPermissions: approvedPermissions ?? [],
      })
    );
  }

  async registerLocalPlugin(inputPath: string, approvedPermissions?: PluginPermission[]) {
    const record = await this.publishContributionChange(
      this.lifecycleManager.registerLocalPlugin(inputPath, {
        approvedPermissions: approvedPermissions ?? [],
      })
    );
    // The bundled model can be selected through the local-plugin picker during
    // development. Keep its execution trust equivalent to the startup builtin
    // registration, while leaving arbitrary local model plugins untrusted.
    const bundledRoot = this.getBuiltinModelRoot();
    if (isBundledModelPluginRecord(record, bundledRoot)) {
      return this.registry.upsert({
        ...record,
        installSource: { type: 'builtin', value: bundledRoot },
        localPath: undefined,
      });
    }
    return record;
  }

  async approvePermissions(pluginId: string, approvedPermissions: PluginPermission[]) {
    const previous = this.registry.get(pluginId);
    const next = await this.lifecycleManager.approvePermissions(pluginId, approvedPermissions);
    // A running preload retains its original permission snapshot. Replace it before notifying views.
    if (
      previous?.enabled &&
      this.startup.allowed(previous) &&
      (previous.approvedPermissions.length !== next.approvedPermissions.length ||
        previous.approvedPermissions.some((p) => !next.approvedPermissions.includes(p)))
    ) {
      await this.cleanupPluginRuntime(pluginId);
      return this.enablePlugin(pluginId);
    }
    this.notifyContributionsChanged();
    return next;
  }

  async installFromGit(input: GitPluginInstallInput) {
    try {
      return await this.publishContributionChange(
        this.lifecycleManager.installFromGit(
          {
            ...input,
            approvedPermissions: input.approvedPermissions ?? [],
          },
          (progress) => this.publishInstallProgress(progress)
        )
      );
    } catch (error) {
      if (!isPluginInstallCancelled(error))
        this.publishInstallProgress({
          phase: 'failed',
          progress: 1,
          error: error instanceof Error ? error.message : 'Plugin installation failed',
        });
      throw error;
    }
  }

  async installFromZip(inputPath: string) {
    try {
      return await this.publishContributionChange(
        this.lifecycleManager.installFromZip(inputPath, (progress) =>
          this.publishInstallProgress(progress)
        )
      );
    } catch (error) {
      if (!isPluginInstallCancelled(error))
        this.publishInstallProgress({
          phase: 'failed',
          progress: 1,
          error: error instanceof Error ? error.message : 'Plugin installation failed',
        });
      throw error;
    }
  }

  async installFromMarketplace(
    marketplaceId: string,
    pluginId: string,
    approvedPermissions: PluginPermission[]
  ) {
    this.publishInstallProgress({ phase: 'resolving-marketplace', progress: 0.05, pluginId });
    const entry = await this.marketplace.resolveRelease(marketplaceId, pluginId);
    if (!entry) {
      const error = new Error(`PLUGIN_MARKETPLACE_ENTRY_NOT_FOUND: ${marketplaceId}/${pluginId}`);
      this.publishInstallProgress({ phase: 'failed', progress: 1, pluginId, error: error.message });
      throw error;
    }
    return this.installFromGit({
      url: entry.repository,
      ref: entry.ref,
      refType: entry.refType,
      expected: entry,
      marketplaceId,
      approvedPermissions,
    });
  }

  private publishInstallProgress(progress: PluginInstallProgress) {
    this.mainWindow?.webContents.send('plugin-host:install-progress', progress);
  }

  async updatePlugin(pluginId: string, approvedPermissions?: PluginPermission[]) {
    const current = this.registry.get(pluginId);
    if (!current) throw new Error(`Plugin ${pluginId} is not registered`);
    if (current.installSource.type === 'local') {
      try {
        const updated = await this.publishContributionChange(
          this.lifecycleManager.updateLocal(pluginId, approvedPermissions)
        );
        return current.enabled ? this.enablePlugin(pluginId) : updated;
      } catch (error) {
        if (!isPluginInstallCancelled(error))
          this.publishInstallProgress({
            phase: 'failed',
            progress: 1,
            pluginId,
            error: error instanceof Error ? error.message : 'Plugin update failed',
          });
        throw error;
      }
    }
    if (current.installSource.type === 'marketplace') {
      const marketplaceId = current.installSource.marketplaceId;
      if (!marketplaceId) throw new Error(`Plugin ${pluginId} has no marketplace source`);
      return this.installFromMarketplace(
        marketplaceId,
        pluginId,
        approvedPermissions ?? current.approvedPermissions
      );
    }
    try {
      return await this.publishContributionChange(
        this.lifecycleManager.update(
          pluginId,
          (progress) => this.publishInstallProgress(progress),
          approvedPermissions
        )
      );
    } catch (error) {
      if (!isPluginInstallCancelled(error))
        this.publishInstallProgress({
          phase: 'failed',
          progress: 1,
          pluginId,
          error: error instanceof Error ? error.message : 'Plugin update failed',
        });
      throw error;
    }
  }

  async checkLocalPluginUpdates(): Promise<LocalPluginUpdateInfo[]> {
    return Promise.all(
      this.registry
        .list()
        .filter((record) => record.installSource.type === 'local')
        .map(async (record): Promise<LocalPluginUpdateInfo> => {
          const sourcePath = record.localPath ?? record.installSource.value ?? '';
          try {
            const inspected = await this.lifecycleManager.inspectLocalPlugin(record);
            return {
              pluginId: record.manifest.id,
              sourcePath: inspected.sourcePath,
              currentVersion: record.manifest.version,
              availableVersion: inspected.manifest.version,
              changed: inspected.changed,
              changeType: !inspected.changed
                ? 'none'
                : inspected.manifest.version !== record.manifest.version
                  ? 'version'
                  : 'content',
            };
          } catch (error) {
            return {
              pluginId: record.manifest.id,
              sourcePath,
              currentVersion: record.manifest.version,
              changed: false,
              changeType: 'error',
              error: error instanceof Error ? error.message : 'Unable to inspect local plugin',
            };
          }
        })
    );
  }

  async rollbackPlugin(pluginId: string) {
    await this.marketplace.assertRollbackAllowed(pluginId);
    return this.publishContributionChange(
      this.lifecycleManager.rollback(pluginId, async (candidate) => {
        if (!candidate.manifest.nativeUi)
          await prepareWorker(candidate, this.extensions.currentWorkspace, 0);
        await this.cleanupPluginRuntime(pluginId);
      })
    );
  }

  private assertNativeFeatureMutable(pluginId: string, action: '卸载' | '停用' | '替换') {
    if (isBuiltinNativeId(pluginId) && this.registry.get(pluginId)?.installSource.type === 'builtin')
      throw new PluginApiError(
        'PERMISSION_DENIED',
        BUILTIN_NATIVE_FEATURES[pluginId].label + '不能' + action
      );
  }

  async uninstallPlugin(pluginId: string, retention: PluginStateRetention = 'remove') {
    this.assertNativeFeatureMutable(pluginId, '卸载');
    await this.cleanupPluginRuntime(pluginId);
    const result = await this.publishContributionChange(this.lifecycleManager.uninstall(pluginId, retention));
    if (retention === 'remove') await this.desktopWindows.forgetPlugin(pluginId);
    return result;
  }

  listMarketplaces() {
    return this.marketplaceResolver.list();
  }

  refreshMarketplace(input: { id: string; url: string; ref: string }) {
    return this.marketplaceResolver.refresh(input).then(async (record) => {
      const db = dbManager.getDatabase() as any;
      if (!record.fromCache && typeof db.upsertPluginMarketplace === 'function') {
        await db.upsertPluginMarketplace({
          id: record.marketplaceId,
          url: record.url,
          refName: record.ref,
          catalogJson: JSON.stringify(record.catalog),
          catalogSha256: record.catalogSha256,
          enabled: true,
        });
      }
      return record;
    });
  }

  searchMarketplace(query: string) {
    return this.marketplaceResolver.search(query);
  }

  async enablePluginFromManager(pluginId: string) {
    const current = this.registry.get(pluginId);
    this.startup.assertAllowed(current);
    if (
      current &&
      !current.enabled &&
      current.manifest.workerRuntime === 'pooled' &&
      !current.manifest.nativeUi &&
      current.installSource.type !== 'builtin' &&
      !current.installSource.workerConsent
    ) {
      const record = await this.lifecycleManager.restoreWorkerEntry(current);
      const installSource = { ...record.installSource };
      await confirmWorker(
        record.manifest,
        installSource,
        record.resolvedEntryPaths.worker,
        (prompt) => askWorkerMode(this.mainWindow, prompt)
      );
      if (this.registry.get(pluginId) !== record)
        throw new Error('PLUGIN_UPDATE_INSTALLATION_CHANGED');
      await this.registry.upsert({ ...record, installSource });
    }
    return this.enablePlugin(pluginId);
  }

  async enablePlugin(pluginId: string) {
    this.startup.assertAllowed(this.registry.get(pluginId));
    try {
      const installed = this.registry.get(pluginId);
      if (!installed) throw new Error(`Plugin ${pluginId} is not registered`);
      const record =
        pluginId === 'guyantools.hello-plugin'
          ? await this.refreshDevelopmentDemo(installed)
          : installed;
      this.permissionManager.validateManifest(record.manifest);
      this.permissionManager.validateCompatibility(record.manifest);
      this.permissionManager.validateApprovedPermissions(
        record.manifest,
        record.approvedPermissions
      );
      await this.activateRuntime(record);
      const enabled = await this.lifecycleManager.enable(pluginId);
      this.notifyContributionsChanged();
      if (
        record.manifest.contributes.desktopWidgets?.some(
          (w) => w.render === 'remote' || w.render === 'declarative'
        )
      ) {
        this.desktopWindows.restore();
      }
      this.crashPolicy.recordStartSuccess(pluginId);
      await this.registry.updateStartFailures(pluginId, 0);
      return this.registry.get(pluginId) ?? enabled;
    } catch (error) {
      const tracker = this.crashPolicy.recordStartFailure(pluginId, error);
      const message = tracker.message;
      await this.cleanupPluginRuntime(pluginId);
      if (tracker.shouldAutoDisable) {
        await this.registry.updateStatus(pluginId, 'errored', false, message);
        await this.registry.updateStartFailures(pluginId, tracker.consecutiveFailures, message);
        throw new Error(`PLUGIN_AUTO_DISABLED: ${message}`);
      }
      await this.registry.updateStatus(pluginId, 'disabled', false, message);
      await this.registry.updateStartFailures(pluginId, tracker.consecutiveFailures, message);
      throw error;
    }
  }

  async disablePlugin(pluginId: string) {
    this.assertNativeFeatureMutable(pluginId, '停用');
    await this.cleanupPluginRuntime(pluginId);
    this.crashPolicy.reset(pluginId);
    await this.registry.updateStartFailures(pluginId, 0);
    const result = await this.lifecycleManager.disable(pluginId);
    this.notifyContributionsChanged();
    return result;
  }

  private notifyNativeRuntimesChanged() {
    if (this.mainWindow?.isDestroyed?.()) return;
    const contents = this.mainWindow?.webContents;
    if (contents && !contents.isDestroyed())
      contents.send('plugin-host:native-runtimes-changed', this.listNativeRuntimes());
  }

  listNativeRuntimes(): NativeRuntimeHandleSummary[] {
    return this.nativeRuntimes.list().map((runtime) => ({
      ...runtime.summary(),
      ...(this.startupNativeRuntimes.has(runtime) ? { startedOnStartup: true } : {}),
    }));
  }

  private async ensureNativeRuntime(record: InstalledPluginRecord): Promise<NativeRuntimeHandle> {
    const id = record.manifest.id;
    if (!this.activeNativePlugins.has(id)) throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
    const pending = this.nativeLaunches.get(id);
    if (pending) return pending;
    const existing = this.nativeRuntimes.get(id);
    if (existing?.summary().state === 'draining') throw new Error('NATIVE_RUNTIME_STOPPED');
    if (existing) return existing;
    const launch = resolveNativePluginExecutable(record, this.devSessions.get(id)).then(
      async (executable) => {
        if (this.nativeLaunches.get(id) !== launch || !this.activeNativePlugins.has(id))
          throw new Error('NATIVE_RUNTIME_STOPPED');
        this.permissionManager.validateApprovedPermissions(
          record.manifest,
          record.approvedPermissions
        );
        const handle = await this.nativeRuntimes.start(
          id,
          record.manifest.nativeUi as NativeRuntimeManifest,
          ++this.nativeGeneration,
          executable.rootPath,
          executable.binaryPath
        );
        handle.send({
          version: 1,
          type: 'event',
          channel: 'theme.changed',
          payload: toNativePluginThemeDescriptor(appConfigManager.getCachedConfig().appearance),
        });
        if (id === BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID && isBuiltinDesktop(record)) {
          this.desktopWindows.setShowing(true);
          void this.desktopCards.sync();
        }
        return handle;
      }
    );
    this.nativeLaunches.set(id, launch);
    try {
      return await launch;
    } finally {
      if (this.nativeLaunches.get(id) === launch) this.nativeLaunches.delete(id);
    }
  }

  resolvePluginPageTarget(
    pluginId: string,
    pageId: string,
    preference: PluginPageOpenPreference = 'inherit'
  ): PluginPageOpenTarget {
    const record = this.registry.get(pluginId);
    this.startup.assertAllowed(record);
    if (!record?.enabled || record.status !== 'enabled')
      throw new PluginApiError('PLUGIN_DISABLED', 'Plugin inactive');
    const page = record.manifest.contributes.pages?.find((item) => item.id === pageId);
    if (!page) throw new PluginApiError('INVALID_INPUT', 'Unknown plugin page');
    const window = record.manifest.contributes.windows?.find((item) => item.pageId === pageId);
    const policy = page.openMode ?? (window ? 'both' : 'main');
    const stored = appConfigManager.getCachedConfig().plugins.items[pluginId]?.pageOpenModes;
    const storedPreference =
      stored && typeof stored === 'object' && !Array.isArray(stored)
        ? (stored as Record<string, unknown>)[pageId]
        : undefined;
    const requested = preference === 'inherit' ? storedPreference : preference;
    const mode =
      policy === 'window'
        ? 'window'
        : policy === 'both'
          ? requested === 'window'
            ? 'window'
            : 'main'
          : 'main';
    if (mode === 'window' && !window)
      throw new PluginApiError('INVALID_INPUT', 'Plugin page has no standalone window');
    return {
      mode,
      routePath: page.routePath ?? getPluginPageRoutePath(pluginId, pageId),
      windowId: mode === 'window' ? window?.id : undefined,
    };
  }

  async openPluginWindow(pluginId: string, windowId: string) {
    const record = this.registry.get(pluginId);
    this.startup.assertAllowed(record);
    if (!record?.enabled || record.status !== 'enabled')
      throw new PluginApiError('PLUGIN_DISABLED', 'Plugin inactive');
    if (!['ui', 'hybrid', 'worker'].includes(record.manifest.runtime))
      throw new PluginApiError('PERMISSION_DENIED', 'Plugin window requires a UI-capable plugin');
    if (!record.approvedPermissions.includes('ui.contribute'))
      throw new PluginApiError('PERMISSION_DENIED', 'Plugin UI access denied');
    const contribution = record.manifest.contributes.windows?.find((item) => item.id === windowId);
    if (!contribution) throw new PluginApiError('INVALID_INPUT', 'Unknown plugin window');
    const target = this.resolvePluginPageTarget(pluginId, contribution.pageId, 'window');
    if (target.mode !== 'window' || target.windowId !== windowId)
      throw new PluginApiError(
        'PERMISSION_DENIED',
        'Plugin page is not available in a standalone window'
      );
    await this.pluginWindows.open(
      pluginId,
      contribution,
      appConfigManager.getCachedConfig().appearance
    );
  }

  private getNativeTool(pluginId: string) {
    const record = this.registry.get(pluginId);
    if (
      !record?.enabled ||
      record.status !== 'enabled' ||
      !this.activeNativePlugins.has(pluginId) ||
      pluginId === NATIVE_SCREENSHOT_PLUGIN_ID ||
      record.manifest.trustLevel !== 'trusted' ||
      !record.manifest.nativeUi ||
      !record.approvedPermissions.includes('ui.native-window')
    )
      throw new Error('NATIVE_TOOL_UNAVAILABLE');
    return record;
  }

  private async invokeNativeCommand(pluginId: string, commandId: string, payload?: unknown) {
    const record = this.getNativeTool(pluginId);
    const command = record.manifest.contributes.commands?.find((entry) => entry.id === commandId);
    if (!command) throw new Error('NATIVE_COMMAND_UNDECLARED');
    const handle = await this.ensureNativeRuntime(record);
    const localId = commandId.slice(pluginId.length + 1);
    if (localId === 'open') this.desktopNativeWindows.forget(pluginId);
    const result = await handle.invoke('runtime.command.invoke', {
      commandId: localId,
      ...(command.resultType && command.resultType !== 'void' ? { awaitResult: true } : {}),
      payload: payload ?? null,
    });
    if (localId === 'open') handle.setVisible(true);
    return result;
  }

  async desktopControl(senderId: number, input: unknown) {
    if (
      senderId !== this.mainWindow?.webContents.id ||
      this.startup.safeMode ||
      process.platform !== 'win32'
    )
      throw new Error('DESKTOP_UNAVAILABLE');
    const request = panelRequest(input);
    const id = BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID;
    const record = this.getNativeTool(id);
    if (!isBuiltinDesktop(record)) throw new Error('DESKTOP_UNAVAILABLE');
    const handle =
      request.op === 'read' && request.start
        ? await this.ensureNativeRuntime(record)
        : this.nativeRuntimes.get(id);
    const waiting = request.op === 'wait' || request.op === 'cancel';
    const stopped = () =>
      this.nativeRuntimes.get(id) !== handle ||
      !handle ||
      !['visible', 'ready', 'hidden'].includes(handle.summary().state);
    if (!handle || stopped()) {
      if (waiting)
        return { generation: request.generation, revision: request.revision, stopped: true };
      throw new Error('DESKTOP_STOPPED');
    }
    try {
      const response = await invokePanel(handle, request);
      if (stopped() || !isBuiltinDesktop(this.getNativeTool(id))) throw new Error('DESKTOP_STALE');
      return response;
    } catch (error) {
      if (waiting && (stopped() || /NATIVE_RUNTIME_(?:UNAVAILABLE|STOPPED)/.test(String(error))))
        return { generation: request.generation, revision: request.revision, stopped: true };
      throw error;
    }
  }

  async controlNativeWindow(senderId: number, pluginId: string, action: NativeWindowAction) {
    if (
      !this.mainWindow ||
      senderId !== this.mainWindow.webContents.id ||
      typeof pluginId !== 'string' ||
      !['show', 'focus', 'hide', 'close'].includes(action)
    )
      throw new Error('NATIVE_WINDOW_ACTION_INVALID');
    const record = this.getNativeTool(pluginId);
    const handle =
      action === 'show' || action === 'focus'
        ? await this.ensureNativeRuntime(record)
        : this.nativeRuntimes.get(pluginId);
    if (!handle) return;
    this.desktopNativeWindows.forget(pluginId);
    await handle.invoke('runtime.window.action', { action });
    if (action !== 'close') handle.setVisible(action !== 'hide');
  }

  async stopNativeRuntime(pluginId: string) {
    if (pluginId === BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID) this.desktopWindows.closeAll();
    if (pluginId === NATIVE_SCREENSHOT_PLUGIN_ID) {
      await this.nativeScreenshotHost.dismiss();
      await this.nativeScreenshotHost.shutdownRecording();
    }
    this.nativeLaunches.delete(pluginId);
    await this.nativeRuntimes.stop(pluginId, 'user-request');
  }

  getPluginDebugInfo(pluginId: string) {
    const record = this.registry.get(pluginId);
    if (!record) {
      throw new Error(`Plugin ${pluginId} is not registered`);
    }
    return {
      record,
      audit: this.auditStore.listRecent(pluginId, 50),
      contributions: {
        pages: this.contributionAssembler.listPages([record]),
        widgets: this.contributionAssembler.listWidgets([record]),
        desktopWidgets: this.contributionAssembler.listDesktopWidgets([record]),
        commands: this.contributionAssembler.listCommands([record]),
        menus: this.contributionAssembler.listMenus([record]),
        tray: this.contributionAssembler.listTray([record]),
        shortcuts: this.contributionAssembler.listShortcuts([record]),
        backgroundTasks: this.contributionAssembler.listBackgroundTasks([record]),
      },
      capabilities: this.hostServices.capabilities.list(pluginId),
      consecutiveStartFailures:
        record.consecutiveStartFailures ?? this.crashPolicy.getConsecutiveFailures(pluginId),
    };
  }

  private settingsRecord(pluginId: string) {
    const record = this.registry.get(pluginId);
    if (!record) throw new PluginApiError('PLUGIN_NOT_FOUND', 'Unknown plugin');
    return record;
  }

  async getPluginSettings(pluginId: string, scope?: PluginSettingScope) {
    const record = this.settingsRecord(pluginId);
    return this.hostServices.settings.list(pluginId, record.manifest.settings ?? {}, scope);
  }

  async setPluginSetting(
    pluginId: string,
    key: string,
    value: unknown,
    scope?: PluginSettingScope
  ) {
    return this.extensions.changeSetting(this.settingsRecord(pluginId), key, value, scope);
  }

  async resetPluginSetting(pluginId: string, key: string, scope?: PluginSettingScope) {
    return this.extensions.changeSetting(
      this.settingsRecord(pluginId),
      key,
      undefined,
      scope,
      true
    );
  }

  broadcastJobEvent(pluginId: string, job: JobRecord) {
    for (const target of webContents.getAllWebContents()) {
      const context = this.runtimeRouter.getRuntimeContext(target.id);
      if (!context || context.pluginId !== pluginId || target.isDestroyed()) continue;
      target.send('plugin-runtime:jobs:event', job);
    }
    this.runtimeRouter.broadcastJobEvent(pluginId, job);
  }

  async mountPage(
    pluginId: string,
    pageId: string,
    bounds: PluginViewportBounds,
    knowledgeEditor?: { pageId: string; assetId: string; editorId: string; formatId: string }
  ) {
    if (!this.mainWindow) throw new Error('Main window is not bound to plugin host');
    return this.mountPageOnWindow(this.mainWindow, pluginId, pageId, bounds, knowledgeEditor);
  }

  private requirePageHostWindow(senderId: number) {
    if (this.mainWindow?.webContents.id === senderId) return this.mainWindow;
    const window = this.pluginWindows.getByWebContentsId(senderId);
    if (!window || window.isDestroyed())
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_PAGE_HOST_INVALID');
    return window;
  }

  getPageHostWebContents(senderId: number) {
    return this.requirePageHostWindow(senderId).webContents;
  }

  async mountPageForSender(
    senderId: number,
    pluginId: string,
    pageId: string,
    bounds: PluginViewportBounds,
    knowledgeEditor?: { pageId: string; assetId: string; editorId: string; formatId: string }
  ) {
    return this.mountPageOnWindow(
      this.requirePageHostWindow(senderId),
      pluginId,
      pageId,
      bounds,
      knowledgeEditor
    );
  }

  private async mountPageOnWindow(
    targetWindow: BrowserWindow,
    pluginId: string,
    pageId: string,
    bounds: PluginViewportBounds,
    knowledgeEditor?: {
      pageId: string;
      assetId: string;
      editorId: string;
      formatId: string;
    }
  ) {
    if (!targetWindow) {
      throw new Error('Main window is not bound to plugin host');
    }

    const record = this.registry.get(pluginId);
    this.startup.assertAllowed(record);
    if (!record) {
      throw new Error(`Plugin ${pluginId} is not registered`);
    }
    if (record.status === 'errored' && (record.consecutiveStartFailures ?? 0) >= 3) {
      throw new Error(`PLUGIN_AUTO_DISABLED: ${record.error ?? 'too many start failures'}`);
    }
    if (knowledgeEditor) {
      const contribution = record.manifest.contributes.knowledgeEditors?.find(
        (item) => item.id === knowledgeEditor.editorId
      );
      if (
        !contribution ||
        contribution.pageId !== pageId ||
        !contribution.capabilities.includes('open')
      )
        throw new Error('KNOWLEDGE_EDITOR_CONTRIBUTION_INVALID');
      if (!contribution.formats.some((format) => format.id === knowledgeEditor.formatId))
        throw new Error('KNOWLEDGE_EDITOR_FORMAT_INVALID');
      if (
        contribution.capabilities.includes('save') &&
        (!record.approvedPermissions.includes('files.read') ||
          !record.approvedPermissions.includes('files.write'))
      )
        throw new Error('KNOWLEDGE_EDITOR_PERMISSION_REQUIRED');
    }

    await this.wakeView(record, ('onPage:' + pageId) as PluginActivationEvent);
    await this.runtimeRouter.mountUiPage(targetWindow, record, pageId, bounds, knowledgeEditor);
  }

  async updateMountedPageBoundsForSender(senderId: number, bounds: PluginViewportBounds) {
    await this.runtimeRouter.updateMountedBounds(this.requirePageHostWindow(senderId), bounds);
  }

  async updateMountedPageBounds(bounds: PluginViewportBounds) {
    if (!this.mainWindow) {
      return;
    }

    await this.runtimeRouter.updateMountedBounds(this.mainWindow, bounds);
  }

  presentHostOverlay(senderId: number, state: HostOverlayState) {
    if (!this.mainWindow || senderId !== this.mainWindow.webContents.id) {
      throw new Error('HOST_OVERLAY_MAIN_ONLY');
    }
    return this.runtimeRouter.presentHostOverlay(this.mainWindow, state);
  }

  publishHostOverlayState(senderId: number, state: HostOverlayState) {
    if (!this.mainWindow || senderId !== this.mainWindow.webContents.id) {
      throw new Error('HOST_OVERLAY_MAIN_ONLY');
    }
    return this.runtimeRouter.publishHostOverlayState(this.mainWindow, state);
  }

  hostOverlayReady(senderId: number) {
    if (!this.mainWindow) throw new Error('MAIN_WINDOW_REQUIRED');
    return this.runtimeRouter.hostOverlayReady(this.mainWindow, senderId);
  }

  finishHostOverlay(senderId: number) {
    if (!this.mainWindow) return;
    this.runtimeRouter.finishHostOverlay(this.mainWindow, senderId);
  }

  dispatchHostOverlayAction(senderId: number, action: HostOverlayAction) {
    if (!this.mainWindow) throw new Error('MAIN_WINDOW_REQUIRED');
    return this.runtimeRouter.dispatchHostOverlayAction(this.mainWindow, senderId, action);
  }

  async mountKnowledgeEditor(input: PluginKnowledgeEditorViewInput) {
    this.runtimeRouter.assertLegacyTransport();
    this.startup.assertAllowed(this.registry.get(input.pluginId));
    if (!this.mainWindow) throw new Error('Main window is not bound to plugin host');
    const record = this.registry.get(input.pluginId);
    if (!record || !record.enabled || record.status !== 'enabled') {
      throw new Error('PLUGIN_NOT_ENABLED');
    }
    const contribution = record.manifest.contributes.knowledgeEditors?.find(
      (item) => item.id === input.editorId
    );
    const format = contribution?.formats.find((item) => item.id === input.formatId);
    if (
      !contribution ||
      contribution.pageId !== input.pageId ||
      !contribution.capabilities.includes('open') ||
      !format ||
      (format.capabilities !== undefined && !format.capabilities.includes('open'))
    ) {
      throw new Error('KNOWLEDGE_EDITOR_CONTRIBUTION_INVALID');
    }
    if (
      contribution.capabilities.includes('save') &&
      (!record.approvedPermissions.includes('files.read') ||
        !record.approvedPermissions.includes('files.write'))
    ) {
      throw new Error('KNOWLEDGE_EDITOR_PERMISSION_REQUIRED');
    }
    const session = await createKnowledgeEditorSession({
      pluginId: input.pluginId,
      editorId: input.editorId,
      formatId: input.formatId,
      format,
      pageId: input.knowledgePageId,
      assetId: input.assetId,
      readOnly: !contribution.capabilities.includes('save'),
      capabilities: contribution.capabilities,
    });
    await this.wakeView(record, ('onPage:' + input.pageId) as PluginActivationEvent);
    return this.runtimeRouter.mountKnowledgeEditor(this.mainWindow, record, input, session);
  }
  issueKnowledgeEditorSessionToken() {
    return knowledgeEditorSessions.createEditorSessionToken();
  }
  async updateKnowledgeEditorView(mountId: string, bounds: PluginViewportBounds, visible: boolean) {
    if (!this.mainWindow) throw new Error('Main window is not bound to plugin host');
    return this.runtimeRouter.updateKnowledgeEditorView(this.mainWindow, mountId, bounds, visible);
  }
  async unmountKnowledgeEditor(mountId: string) {
    if (!this.mainWindow) return;
    return this.runtimeRouter.unmountKnowledgeEditor(this.mainWindow, mountId);
  }
  getKnowledgeEditorDirty(mountId: string) {
    if (!this.mainWindow) return false;
    return this.runtimeRouter.getKnowledgeEditorDirty(this.mainWindow, mountId);
  }
  getKnowledgeEditorSessionState(remoteSessionId: string) {
    return knowledgeEditorSessions.getSessionStateForRemoteSession(remoteSessionId);
  }
  requestKnowledgeEditorClose(remoteSessionId: string) {
    return knowledgeEditorSessions.requestCloseForRemoteSession(remoteSessionId);
  }
  forceCloseKnowledgeEditor(remoteSessionId: string) {
    return knowledgeEditorSessions.forceCloseForRemoteSession(remoteSessionId);
  }
  openDevTools(pluginId: string, pageId: string, point?: PluginDevToolsPoint) {
    const record = this.registry.get(pluginId);
    if (
      !this.mainWindow ||
      !record?.enabled ||
      !record.manifest.contributes.pages?.some((page) => page.id === pageId)
    ) {
      throw new Error('PLUGIN_DEVTOOLS_DISABLED');
    }
    this.runtimeRouter.openPageDevTools(this.mainWindow, pluginId, pageId, point);
  }

  async unmountPageForSender(senderId: number, pluginId?: string) {
    await this.runtimeRouter.unmountUiPage(this.requirePageHostWindow(senderId), pluginId);
  }

  async unmountPage(pluginId?: string) {
    if (!this.mainWindow) {
      return;
    }

    await this.runtimeRouter.unmountUiPage(this.mainWindow, pluginId);
  }

  async getPluginStorageValue(pluginId: string, key: string) {
    return this.hostServices.storage.getPluginState(pluginId, key);
  }

  async setPluginStorageValue(pluginId: string, key: string, value: unknown) {
    await this.hostServices.storage.setPluginState(pluginId, key, value);
    this.extensions.events.publish('plugin.stateChanged', {}, { pluginId });
  }

  getHostServices() {
    return this.hostServices;
  }

  pickLocalPluginPath() {
    return this.hostServices.system.pickLocalPluginPath();
  }

  pickPluginZip() {
    return this.hostServices.system.pickPluginZip();
  }

  getModelRuntimeService() {
    return this.modelRuntime;
  }
}

export const pluginHost = new PluginHost();
