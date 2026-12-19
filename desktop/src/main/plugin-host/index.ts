import {
  getPluginPageRoutePath,
  getPluginStartupPage,
  supportsStandaloneWindow,
} from '@/contracts/plugin_host';
import { refreshExtensionWindows } from './extension_windows';
import { PluginWindowManager } from './plugin_window_manager';
import { createWorkflowRuntime } from './workflow_runtime';
import { PluginAiToolBridge } from './ai_tools';
import { MarketplaceManagementService } from './marketplace_management';
import { PluginStartupPolicy } from './safe_mode';
import { PluginExtensionRegistry } from './extension_registry';
import {
  shouldActivateOnStartup,
  matchesActivationEvent,
  type PluginActivationEvent,
  type PluginSettingScope,
  type PluginWidgetSize,
  type PluginCommandContext,
  type PluginCapabilityRequest,
} from '@guyantools/plugin-sdk';
import { PluginActivationManager } from './activation_manager';
import { samplePluginRuntimeMetrics } from './runtime_metrics';
import { PluginBackupService } from './services/plugin_backup';
import { RemoteWidgetSessions } from './remote_widget_sessions';
import { PluginWidgetRuntime } from './widget_runtime';
import { PluginContextManager } from './context_manager';
import { PluginRuntimeExtensions } from './runtime_extensions';
import { PluginApiError } from './plugin_api_error';
import path from 'path';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import fs from 'fs-extra';
import { app, BrowserWindow, clipboard, dialog, powerMonitor, webContents } from 'electron';
import { PlaybackService } from './services/playback_service';
import type { RouteWorker } from './pool/broker';
import { prepareWorker } from './execution/admission';
import { getPluginResourceRoot } from './runtime_security';
import { PLUGIN_INSTALL_DIR } from '../constants/paths';
import PluginManager from '../../core/plugin_core/plugin_manager';
import { appConfigManager } from '../app-config/manager';
import type {
  InstalledPluginRecord,
  PluginManifest,
  PluginWidgetViewInput,
  PluginHostSummary,
  PluginInstallProgress,
  PluginPermission,
  PluginPageDescriptor,
  PluginViewportBounds,
  PluginKnowledgeEditorViewInput,
  PluginContributionsSummary,
  PluginAuditEvent,
  PluginPermissionCopy,
  PluginPageOpenPreference,
  PluginPageOpenTarget,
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
import { UtilityWorkerHost } from './utility_worker_host';
import { MarketplaceResolver } from './marketplace_resolver';
import { dbManager } from '../../core/database';
import { JobService } from './services/job_service';
import { resolvePluginPreloadPath } from './preload_path';
import { PluginDevSessionManager } from './dev_session';
import { LocalPluginDevChannel } from './dev_channel';
import { toPluginThemeDescriptor } from './theme_bridge';
import { PLUGIN_PERMISSION_META, getDefaultApprovedSuggestions } from './permission_matrix';
import { PluginAuditStore } from './audit_store';
import { PluginCrashPolicy } from './crash_policy';
import { assertPluginDependencies, orderPluginActivations } from './dependency_resolver';
import { verifyCatalogSignature } from './plugin_signature';
import { PluginBackgroundTaskScheduler } from './background_task_scheduler';
import { isLegacyBuiltinModelSource, ModelRuntimeService } from './services/model_runtime_service';
import type { JobRecord, PlaybackRequest } from '@/contracts/plugin_media';
import type {
  NativeRuntimeHandleSummary,
  NativeRuntimeManifest,
  NativeRuntimeMessage,
  NativeWindowAction,
} from '@/contracts/native_runtime';
import { NativeRuntimeManager, type NativeRuntimeHandle } from '@/main/native-runtime/manager';
import { spawnNativeRuntimeProcess } from '@/main/native-runtime/supervisor';
import {
  NATIVE_SCREENSHOT_CHANNELS,
  NATIVE_SCREENSHOT_PLUGIN_ID,
  type NativeScreenshotCaptureInput,
  type NativeScreenshotOutputInput,
  type NativeScreenshotPreviewInput,
  type NativeScreenshotSessionRequest,
} from '@/contracts/native_screenshot';
import {
  BUILTIN_NATIVE_PLUGIN_IDS,
  BuiltinNativePlugins,
  isAllowedBuiltinNativeManifest,
} from './builtin_native_plugins';
import { NativeServices } from './native_services';
import { NativeScreenshotHost } from '@/main/screenshot/native_host';
import { broadcastScreenshotResult, broadcastScreenshotState } from '@/main/screenshot/events';

const REGISTRY_FILE = path.join(PLUGIN_INSTALL_DIR, 'guyantools-plugin-registry.json');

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
  private readonly pluginManager = new PluginManager({ baseDir: PLUGIN_INSTALL_DIR });
  private readonly startup = new PluginStartupPolicy();
  private readonly registry = new PluginRegistry(REGISTRY_FILE);
  private readonly hostServices = new HostServiceRegistry(
    path.join(PLUGIN_INSTALL_DIR, 'data'),
    (pluginId) => this.resolvePluginProcessRecord(pluginId)
  );
  readonly backups = new PluginBackupService(
    this.hostServices.storage,
    (id) => this.registry.get(id)?.manifest,
    (id) => this.uninstallPlugin(id)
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
    runtimeActive: (id, pluginId): boolean => this.getRuntimeContext(id)?.pluginId === pluginId,
    locale: () => appConfigManager.getCachedConfig().appearance.language,
    refresh: (target) => this.mainWindow?.webContents.send('plugin-host:widget-updated', target),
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
      this.aiTools.clear();
      this.remoteWidgets.closeAll('workspace');
      this.playback.stopAll();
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
  private nativePlugins?: BuiltinNativePlugins;
  private readonly activeNativePlugins = new Set<string>();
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
  private readonly nativeRuntimes: NativeRuntimeManager = new NativeRuntimeManager({
    onRemoved: (id) => this.nativeServices.disposePlugin(id),
    onChanged: () => {
      const contents = this.mainWindow?.webContents;
      if (contents && !contents.isDestroyed())
        contents.send('plugin-host:native-runtimes-changed', this.listNativeRuntimes());
    },
    createProcess: async (context) => {
      if (!context.rootPath) throw new Error('NATIVE_RUNTIME_ROOT_UNAVAILABLE');
      return spawnNativeRuntimeProcess({ ...context, rootPath: context.rootPath });
    },
    onUnexpectedExit: (pluginId) => {
      void this.handleUnexpectedWorkerExit(pluginId);
    },
    onEvent: (pluginId, message) => this.handleNativeRuntimeEvent(pluginId, message),
    onRequest: async (pluginId, message) => {
      const record = this.registry.get(pluginId);
      const generation = this.nativeRuntimes.get(pluginId)?.generation;
      if (
        !record ||
        !this.nativePlugins ||
        generation === undefined ||
        !message.id?.startsWith(`${generation}:`) ||
        !this.activeNativePlugins.has(pluginId)
      ) {
        throw new Error('NATIVE_RUNTIME_PERMISSION_DENIED');
      }
      this.nativePlugins.assertTrusted(record);
      if (pluginId === NATIVE_SCREENSHOT_PLUGIN_ID) {
        return this.handleNativeScreenshotRequest(message.channel, message.payload);
      }
      switch (message.channel) {
        case 'runtime.host.get-theme':
          return toPluginThemeDescriptor(appConfigManager.getCachedConfig().appearance.theme);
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
  private readonly nativeScreenshotHost = new NativeScreenshotHost();
  private nativeScreenshotPrewarmed = false;
  private nativeScreenshotPrewarmPromise: Promise<void> | null = null;
  private nativeGeneration = 0;
  private readonly manifestResolver = new PluginManifestResolver();
  private readonly permissionManager = new PluginPermissionManager();
  private readonly contributionAssembler = new PluginContributionAssembler();
  private readonly devSessions = new PluginDevSessionManager();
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
    }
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
    async (_previous, nextManifest) => {
      await this.hostServices.storage?.removePluginState?.(nextManifest.id);
    }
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
      this.remoteWidgets.clearRuntime(runtimeId);
      this.extensions.clearRuntime(runtimeId);
    },
    (pluginId) => this.remoteWidgets.clearPlugin(pluginId)
  );
  private readonly pluginWindows = new PluginWindowManager(async (entry) => {
    await this.runtimeRouter.unmountUiPage(entry.window, entry.pluginId);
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
  private readonly playback = new PlaybackService({
    files: this.hostServices.files,
    media: this.hostServices.media,
    network: this.hostServices.network,
    send: (id, channel, state) => this.runtimeRouter.sendToRuntime(id, channel, state),
    lease: (id, active) => this.syncPlaybackLease(id, active),
  });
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
  readonly remoteWidgets = new RemoteWidgetSessions({
    host: () => this.mainWindow?.webContents,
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
    appearance: () => {
      const { theme, language } = appConfigManager.getCachedConfig().appearance;
      return { theme, locale: language };
    },
  });
  readonly extensionRegistry = new PluginExtensionRegistry({
    listPlugins: () => this.listPlugins(),
    getWorkspaceKey: () => this.extensions.currentWorkspace,
    invoke: (id, commandId, source) =>
      this.hostServices.commandRouter.execute(id, commandId, undefined, { source }),
  });
  private readonly widgetSizes = new Map<
    string,
    PluginWidgetSize & { pluginId: string; widgetId: string; instanceId: string }
  >();
  private readonly widgets = new PluginWidgetRuntime({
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
  readonly aiTools = new PluginAiToolBridge({
    listPlugins: () => this.listPlugins(),
    getWorkspaceKey: () => this.extensions.currentWorkspace,
    invoke: (owner, id, payload, signal) =>
      this.hostServices.commandRouter.execute(owner, id, payload, { source: 'automation', signal }),
    audit: (event) => this.auditStore.record(event),
  });
  private readonly devChannel = new LocalPluginDevChannel(async (session) => {
    await this.runtimeRouter.connectDevSession(session);
  });
  private readonly marketplaceResolver = new MarketplaceResolver(async (url, ref) => {
    const source = new URL(url);
    const githubMatch =
      source.hostname === 'github.com' && source.pathname.match(/^\/([^/]+)\/([^/]+)(?:\/|$)/);
    const target = githubMatch
      ? `https://raw.githubusercontent.com/${githubMatch[1]}/${githubMatch[2].replace(/\.git$/, '')}/${encodeURIComponent(ref)}/catalog.json`
      : url;
    const response = await fetch(target);
    if (!response.ok) throw new Error(`PLUGIN_MARKETPLACE_FETCH_FAILED: ${response.status}`);
    const raw = await response.text();
    try {
      const parsed = JSON.parse(raw) as {
        signature?: {
          algorithm: 'ed25519';
          publicKey: string;
          signature: string;
          signedAt: string;
        };
      } & Record<string, unknown>;
      if (parsed?.signature) {
        const { signature, ...body } = parsed;
        verifyCatalogSignature(JSON.stringify(body), signature);
      }
    } catch (error) {
      if (
        String(error).includes('PLUGIN_CATALOG_SIGNATURE_INVALID') ||
        String(error).includes('PLUGIN_SIGNATURE_')
      ) {
        throw error;
      }
    }
    return raw;
  });
  private mainWindow: BrowserWindow | null = null;
  private initialized = false;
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
    this.remoteWidgets.revalidate();
    for (const listener of this.contributionListeners) listener();
    this.mainWindow?.webContents.send('plugin-host:contributions-changed');
    refreshExtensionWindows();
  }

  async dispose() {
    this.activeNativePlugins.clear();
    this.nativeLaunches.clear();
    this.nativeServices.dispose();
    for (const unsubscribe of this.unsubscribePlayback.splice(0)) unsubscribe();
    this.playback.dispose();
    this.remoteWidgets.dispose();
    this.unsubscribeConfig?.();
    this.unsubscribeProviders?.();
    await this.workflowRuntime?.dispose();
    this.aiTools.clear();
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
    await this.nativeRuntimes.stopAll('app-quit');
    await this.nativeScreenshotHost.dispose();
    this.devChannel.stop();
  }

  async initialize() {
    if (this.initialized) {
      return;
    }

    await this.registry.initialize();
    await this.registerBuiltinModelPlugin();
    await this.registerBuiltinKnowledgePlugins();
    await this.registerBuiltinNativePlugins();
    if (!app.isPackaged) await this.connectAvailableDevelopmentSessions();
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
    this.unsubscribeConfig = appConfigManager.subscribe((config) => {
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
      this.nativeRuntimes.broadcast('theme.changed', theme);
    });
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
    // The product explicitly does not migrate legacy plugin state. Clear even
    // when the registry entry is absent so orphaned v2/legacy rows cannot revive.
    await this.hostServices.storage.removePluginState(next.id);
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
      if (manifest.runtime === 'native-ui' || manifest.runtime === 'native-hybrid') return true;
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

  private async registerBuiltinNativePlugins() {
    const root = app.isPackaged
      ? path.join(process.resourcesPath, 'native-plugins')
      : path.join(app.getAppPath(), 'resources', 'native-plugins');
    this.nativePlugins = new BuiltinNativePlugins(root, app.isPackaged, this.manifestResolver);
    const available = new Set<string>();
    for (const id of process.platform === 'win32' ? BUILTIN_NATIVE_PLUGIN_IDS : []) {
      const resolved = await this.nativePlugins.register(id);
      if (!resolved) continue;
      const { manifest, resolvedEntryPaths, pluginRoot } = resolved;
      this.permissionManager.validateManifest(manifest);
      this.permissionManager.validateCompatibility(manifest);
      available.add(id);
      const previous = this.registry.get(manifest.id);
      if (previous && previous.installSource.type !== 'builtin') {
        throw new Error(`BUILTIN_PLUGIN_ID_CONFLICT: ${manifest.id}`);
      }
      const now = new Date().toISOString();
      await this.registry.upsert({
        manifest,
        resolvedEntryPaths,
        installSource: { type: 'builtin', value: pluginRoot },
        enabled: previous?.enabled ?? false,
        status: previous?.status ?? 'resolved',
        approvedPermissions: manifest.permissions,
        installedAt: previous?.installedAt ?? now,
        updatedAt: now,
      });
    }
    for (const { manifest, installSource } of this.registry.list()) {
      if (installSource.type === 'builtin' && manifest.nativeUi && !available.has(manifest.id)) {
        await this.registry.remove(manifest.id);
      }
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
    } else {
      root = record.localPath ?? record.installSource.value;
    }
    return resolvePluginProcessRecord(record, root);
  }

  private async cleanupPluginRuntime(pluginId: string) {
    this.activeNativePlugins.delete(pluginId);
    this.nativeLaunches.delete(pluginId);
    this.nativeServices.disposePlugin(pluginId);
    this.playback.disposePlugin(pluginId);
    this.remoteWidgets.clearPlugin(pluginId);
    this.aiTools.clearPlugin(pluginId);
    this.widgets.clearPlugin(pluginId);
    for (const [id, widget] of this.widgetSizes)
      if (widget.pluginId === pluginId) this.widgetSizes.delete(id);
    this.contexts.clearPlugin(pluginId);
    this.extensions.clearPlugin(pluginId);
    this.backgroundTasks.unregister(pluginId);
    await this.activation.unregister(pluginId);
    await this.modelRuntime.disposePlugin(pluginId);
    this.hostServices.process?.stopPlugin?.(pluginId);
    await this.hostServices.android.stopSessionsForOwner(pluginId);
    await this.runtimeRouter.stopWorker(pluginId).catch((): void => undefined);
    await this.pluginWindows.closePlugin(pluginId);
    await this.nativeRuntimes.stop(pluginId, 'plugin-cleanup');
    if (this.mainWindow) {
      await this.runtimeRouter.unmountUiPage(this.mainWindow, pluginId);
      await this.runtimeRouter.unmountKnowledgeEditorsForPlugin(this.mainWindow, pluginId);
    }
    this.resetPluginRuntimeRegistrations(pluginId);
    this.jobService?.offPlugin(pluginId);
  }

  private async handleUnexpectedWorkerExit(pluginId: string) {
    const record = this.registry.get(pluginId);
    await this.cleanupPluginRuntime(pluginId);
    if (pluginId === NATIVE_SCREENSHOT_PLUGIN_ID) {
      this.nativeScreenshotPrewarmed = false;
      await this.nativeScreenshotHost.dispose();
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
      case NATIVE_SCREENSHOT_CHANNELS.takeSession:
        return this.nativeScreenshotHost.takePendingSession();
      case NATIVE_SCREENSHOT_CHANNELS.capture:
        return this.nativeScreenshotHost.capture(payload as NativeScreenshotCaptureInput);
      case NATIVE_SCREENSHOT_CHANNELS.preview:
        return this.nativeScreenshotHost.preview(payload as NativeScreenshotPreviewInput);
      case NATIVE_SCREENSHOT_CHANNELS.output: {
        const input = payload as NativeScreenshotOutputInput;
        const record = this.registry.get(NATIVE_SCREENSHOT_PLUGIN_ID);
        const requiredPermissions: Record<NativeScreenshotOutputInput['kind'], string[]> = {
          clipboard: ['system.clipboard'],
          file: ['system.dialog', 'files.write'],
          pin: ['ui.native-window'],
          knowledge: ['data.project.write'],
          ai: ['data.project.read'],
        };
        if (
          !record ||
          requiredPermissions[input.kind]?.some(
            (permission) =>
              !record.approvedPermissions.includes(
                permission as import('@/contracts/plugin_host').PluginPermission
              )
          )
        ) {
          throw new Error('NATIVE_SCREENSHOT_OUTPUT_PERMISSION_DENIED');
        }
        const output = await this.nativeScreenshotHost.output(input);
        if (input.kind === 'ai') {
          const result = await this.nativeScreenshotHost.materializeResult(
            input.sessionId,
            input.assetId,
            [],
            input.annotations ?? []
          );
          broadcastScreenshotResult(result);
        }
        return output;
      }
      case NATIVE_SCREENSHOT_CHANNELS.cancel:
        await this.nativeScreenshotHost.cancel((payload as { sessionId: string }).sessionId);
        return { accepted: true };
      case NATIVE_SCREENSHOT_CHANNELS.complete: {
        const input = payload as {
          sessionId: string;
          assetId: string;
          annotations?: NativeScreenshotOutputInput['annotations'];
        };
        const completed = await this.nativeScreenshotHost.complete(
          input.sessionId,
          input.assetId,
          input.annotations ?? []
        );
        const result = await this.nativeScreenshotHost.materializeResult(
          input.sessionId,
          input.assetId,
          [],
          completed.annotations
        );
        broadcastScreenshotResult(result);
        return { accepted: true, sessionId: input.sessionId };
      }
      default:
        throw new Error(`NATIVE_RUNTIME_CHANNEL_UNSUPPORTED: ${channel ?? 'unknown'}`);
    }
  }

  private async handleNativeRuntimeEvent(pluginId: string, message: NativeRuntimeMessage) {
    if (pluginId !== NATIVE_SCREENSHOT_PLUGIN_ID) return;
    const input = message.payload as {
      sessionId: string;
      traceId?: string;
      assetId?: string;
      annotations?: NativeScreenshotOutputInput['annotations'];
      state?: import('@/contracts/native_screenshot').NativeScreenshotSessionState;
      stage?: string;
      elapsedMs?: number;
      details?: Record<string, unknown>;
    };
    if (input.stage) {
      console.info('[screenshot][' + input.stage + ']', {
        traceId: input.traceId,
        sessionId: input.sessionId,
        elapsedMs: input.elapsedMs,
        ...input.details,
      });
    }
    if (message.channel === NATIVE_SCREENSHOT_CHANNELS.state && input.state) {
      broadcastScreenshotState({ sessionId: input.sessionId, state: input.state });
      return;
    }
    if (message.channel === 'runtime.screenshot.session.cancelled') {
      await this.nativeScreenshotHost.cancel(input.sessionId);
      this.nativeScreenshotPrewarmed = Boolean(this.nativeRuntimes.get(pluginId));
      broadcastScreenshotState({
        sessionId: input.sessionId,
        state: 'cancelled',
        message: '截图已取消',
      });
      return;
    }
    if (message.channel !== 'runtime.screenshot.session.completed' || !input.assetId) return;
    const record = this.registry.get(pluginId);
    if (
      !record ||
      record.installSource.type !== 'builtin' ||
      !isAllowedBuiltinNativeManifest(record.manifest)
    ) {
      throw new Error('NATIVE_SCREENSHOT_TRUST_INVALID');
    }
    try {
      const result = await this.nativeScreenshotHost.materializeResult(
        input.sessionId,
        input.assetId,
        [],
        input.annotations ?? []
      );
      broadcastScreenshotResult(result);
      broadcastScreenshotState({
        sessionId: input.sessionId,
        state: 'completed',
        message: '截图完成',
      });
    } catch (error) {
      console.error('[screenshot] native completion failed', error);
      await this.nativeScreenshotHost.cancel(input.sessionId).catch((): void => undefined);
      this.nativeScreenshotPrewarmed = Boolean(this.nativeRuntimes.get(pluginId));
      broadcastScreenshotState({
        sessionId: input.sessionId,
        state: 'failed',
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    await this.nativeScreenshotHost.cancel(input.sessionId);
    this.nativeScreenshotPrewarmed = Boolean(this.nativeRuntimes.get(pluginId));
  }

  async prewarmNativeScreenshot() {
    if (this.nativeScreenshotPrewarmed && this.nativeRuntimes.get(NATIVE_SCREENSHOT_PLUGIN_ID)) {
      return;
    }
    if (this.nativeScreenshotPrewarmPromise) {
      return this.nativeScreenshotPrewarmPromise;
    }
    const task = this.prewarmNativeScreenshotInternal();
    this.nativeScreenshotPrewarmPromise = task;
    try {
      await task;
    } finally {
      if (this.nativeScreenshotPrewarmPromise === task) this.nativeScreenshotPrewarmPromise = null;
    }
  }

  private async prewarmNativeScreenshotInternal() {
    const record = this.registry.get(NATIVE_SCREENSHOT_PLUGIN_ID);
    if (!record) throw new Error('NATIVE_SCREENSHOT_PLUGIN_UNAVAILABLE');
    if (
      record.installSource.type !== 'builtin' ||
      !isAllowedBuiltinNativeManifest(record.manifest)
    ) {
      throw new Error('NATIVE_SCREENSHOT_TRUST_INVALID');
    }
    if (!this.nativePlugins) throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
    this.permissionManager.validateManifest(record.manifest);
    this.permissionManager.validateCompatibility(record.manifest);
    this.permissionManager.validateApprovedPermissions(record.manifest, record.approvedPermissions);
    this.nativePlugins.assertTrusted(record);
    this.activeNativePlugins.add(NATIVE_SCREENSHOT_PLUGIN_ID);
    try {
      await this.ensureNativeRuntime(record);
      this.nativeScreenshotPrewarmed = true;
      console.info('[screenshot] native runtime prewarmed');
    } catch (error) {
      this.activeNativePlugins.delete(NATIVE_SCREENSHOT_PLUGIN_ID);
      this.nativeScreenshotPrewarmed = false;
      throw error;
    }
  }

  async startNativeScreenshot(request: NativeScreenshotSessionRequest) {
    const startedAt = performance.now();
    const traceId = request.traceId ?? randomUUID();
    const normalizedRequest = { ...request, traceId };
    console.info('[screenshot][T1] startNativeScreenshot', { traceId });
    const record = this.registry.get(NATIVE_SCREENSHOT_PLUGIN_ID);
    if (!record) throw new Error('NATIVE_SCREENSHOT_PLUGIN_UNAVAILABLE');
    if (
      record.installSource.type !== 'builtin' ||
      !isAllowedBuiltinNativeManifest(record.manifest)
    ) {
      throw new Error('NATIVE_SCREENSHOT_TRUST_INVALID');
    }
    this.permissionManager.validateManifest(record.manifest);
    this.permissionManager.validateCompatibility(record.manifest);
    this.permissionManager.validateApprovedPermissions(record.manifest, record.approvedPermissions);

    if (this.nativeScreenshotPrewarmPromise) {
      await this.nativeScreenshotPrewarmPromise.catch((): void => undefined);
    }
    let reuseRuntime = Boolean(this.nativeRuntimes.get(NATIVE_SCREENSHOT_PLUGIN_ID));
    if (!reuseRuntime) {
      this.nativeScreenshotPrewarmed = false;
      await this.nativeRuntimes.stop(NATIVE_SCREENSHOT_PLUGIN_ID, 'screenshot-replaced');
      this.activeNativePlugins.delete(NATIVE_SCREENSHOT_PLUGIN_ID);
      this.nativeLaunches.delete(NATIVE_SCREENSHOT_PLUGIN_ID);
    }
    await this.nativeScreenshotHost.dispose();
    const bootstrap = await this.nativeScreenshotHost.start(normalizedRequest);
    console.info('[screenshot][T2-T4] native host session started', {
      traceId,
      sessionId: bootstrap.sessionId,
      elapsedMs: Math.round(performance.now() - startedAt),
      reusedRuntime: reuseRuntime,
    });
    try {
      if (!this.nativePlugins) throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
      this.nativePlugins.assertTrusted(record);
      this.activeNativePlugins.add(NATIVE_SCREENSHOT_PLUGIN_ID);
      await this.ensureNativeRuntime(record);
      reuseRuntime = true;
      this.nativeScreenshotPrewarmed = true;
      console.info('[screenshot][T4] native runtime ready', {
        traceId,
        sessionId: bootstrap.sessionId,
        elapsedMs: Math.round(performance.now() - startedAt),
        reusedRuntime: reuseRuntime,
      });
      broadcastScreenshotState({ sessionId: bootstrap.sessionId, state: 'selecting' });
      return { accepted: true, sessionId: bootstrap.sessionId };
    } catch (error) {
      await this.nativeRuntimes.stop(NATIVE_SCREENSHOT_PLUGIN_ID, 'screenshot-start-failed');
      this.activeNativePlugins.delete(NATIVE_SCREENSHOT_PLUGIN_ID);
      this.nativeScreenshotPrewarmed = false;
      await this.nativeScreenshotHost.dispose();
      broadcastScreenshotState({
        sessionId: bootstrap.sessionId,
        state: 'failed',
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  async stopNativeScreenshot(reason = 'screenshot-finished') {
    await this.nativeScreenshotHost.dispose();
    if (reason === 'renderer-cancelled') {
      await this.nativeRuntimes.stop(NATIVE_SCREENSHOT_PLUGIN_ID, reason);
      this.activeNativePlugins.delete(NATIVE_SCREENSHOT_PLUGIN_ID);
      this.nativeScreenshotPrewarmed = false;
      void this.prewarmNativeScreenshot().catch((error) => {
        console.warn('[screenshot] native runtime re-prewarm failed:', error);
      });
    }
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
    assertPluginDependencies(record, this.hostServices.capabilities);
    if (record.manifest.nativeUi) {
      if (!this.nativePlugins) throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
      this.nativePlugins.assertTrusted(record);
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
    if (record.manifest.runtime === 'native-hybrid') {
      await this.runtimeRouter.startWorker(record);
    } else if (managed && shouldActivateOnStartup(record.manifest)) {
      await this.activation.wake(pluginId, 'onStartup');
    }
    this.backgroundTasks.register(
      pluginId,
      record.manifest.contributes,
      record.approvedPermissions
    );
  }

  async openNativeWindow(pluginId: string) {
    const record = this.registry.get(pluginId);
    this.startup.assertAllowed(record);
    if (!record?.enabled || record.status !== 'enabled')
      throw new PluginApiError('PLUGIN_DISABLED', 'Plugin inactive');
    if (pluginId === NATIVE_SCREENSHOT_PLUGIN_ID || !supportsStandaloneWindow(record))
      throw new PluginApiError('PERMISSION_DENIED', 'Standalone window unavailable');
    await this.ensureNativeRuntime(record);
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
  pluginProcessLabels() {
    const labels = new Map<number, string>();
    for (const slot of this.runtimeRouter.poolDiagnostics()?.slots ?? []) {
      if (slot.pid)
        labels.set(slot.pid, '共享插件宿主 · ' + slot.id + ' · ' + slot.active + ' 个上下文');
    }
    const playback = this.playback.outputProcessId;
    if (playback) labels.set(playback, '共享媒体播放');
    return labels;
  }
  listPluginRuntimeMetrics() {
    return samplePluginRuntimeMetrics({
      records: this.registry.list(),
      getRuntimeContext: (id) => this.getRuntimeContext(id),
      getActivation: (id) => this.activation.snapshot(id),
      getRemoteSessionCount: (id) => this.remoteWidgets.count(id),
      getRemoteSessions: (id) => this.remoteWidgets.metrics(id),
      additionalProcesses: this.runtimeRouter
        .listRuntimeInventory()
        .filter((item) => item.kind === 'utility' || item.kind === 'pooled'),
      poolStats: this.runtimeRouter.poolDiagnostics(),
      playbackPid: this.playback.outputProcessId,
      hasActivePlayback: (id: string) => this.playback.hasActivePlayback(id),
    });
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
    mainWindow.webContents?.once?.('destroyed', () => this.remoteWidgets.clearRuntime(hostId));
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
        this.runtimeRouter.disposeHostOverlayForWindow(mainWindow);
        void this.runtimeRouter.unmountKnowledgeEditorsForWindow(mainWindow);
        void this.devChannel.stop();
      });
    }
  }

  getRuntimeContext(webContentsId: number) {
    return this.runtimeRouter.getRuntimeContext(webContentsId);
  }

  async connectDevSession(session: import('@/contracts/plugin_host').PluginDevSession) {
    return this.runtimeRouter.connectDevSession(session);
  }
  async connectDevSessionFromFile(rootPath: string) {
    const source = (await fs.readJSON(path.join(rootPath, '.guyantools', 'plugin.dev.json'))) as {
      pluginId: string;
      uiUrl: string;
      workerUrl?: string;
      sessionToken: string;
    };
    const url = new URL(source.uiUrl);
    const session = {
      ...source,
      rootPath: path.resolve(rootPath),
      host: '127.0.0.1' as const,
      port: Number(url.port),
      startedAt: new Date().toISOString(),
    };
    return this.runtimeRouter.connectDevSession(session);
  }
  disconnectDevSession(pluginId: string) {
    this.runtimeRouter.disconnectDevSession(pluginId);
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
      this.publishInstallProgress({
        phase: 'failed',
        progress: 1,
        pluginId,
        error: error instanceof Error ? error.message : 'Plugin update failed',
      });
      throw error;
    }
  }

  async rollbackPlugin(pluginId: string) {
    await this.marketplace.assertRollbackAllowed(pluginId);
    return this.publishContributionChange(
      this.lifecycleManager.rollback(pluginId, async (candidate) => {
        await prepareWorker(candidate, this.extensions.currentWorkspace, 0);
        await this.cleanupPluginRuntime(pluginId);
      })
    );
  }

  async uninstallPlugin(pluginId: string) {
    await this.cleanupPluginRuntime(pluginId);
    return this.publishContributionChange(this.lifecycleManager.uninstall(pluginId));
  }

  listMarketplaces() {
    return this.marketplaceResolver.list();
  }

  refreshMarketplace(input: { id: string; url: string; ref: string }) {
    return this.marketplaceResolver.refresh(input).then(async (record) => {
      const db = dbManager.getDatabase() as any;
      if (typeof db.upsertPluginMarketplace === 'function') {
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
    await this.cleanupPluginRuntime(pluginId);
    this.crashPolicy.reset(pluginId);
    await this.registry.updateStartFailures(pluginId, 0);
    const result = await this.lifecycleManager.disable(pluginId);
    this.notifyContributionsChanged();
    return result;
  }

  listNativeRuntimes(): NativeRuntimeHandleSummary[] {
    return this.nativeRuntimes.list().map((runtime) => runtime.summary());
  }

  private async ensureNativeRuntime(record: InstalledPluginRecord): Promise<NativeRuntimeHandle> {
    const id = record.manifest.id;
    const catalog = this.nativePlugins;
    if (!catalog || !this.activeNativePlugins.has(id))
      throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
    catalog.assertTrusted(record);
    const pending = this.nativeLaunches.get(id);
    if (pending) return pending;
    const existing = this.nativeRuntimes.get(id);
    if (existing) return existing;
    const launch = catalog.verifyLaunch(record).then(async ({ manifest, binary, pluginRoot }) => {
      if (this.nativeLaunches.get(id) !== launch || !this.activeNativePlugins.has(id))
        throw new Error('NATIVE_RUNTIME_STOPPED');
      this.permissionManager.validateApprovedPermissions(manifest, record.approvedPermissions);
      const handle = await this.nativeRuntimes.start(
        id,
        manifest.nativeUi as NativeRuntimeManifest,
        ++this.nativeGeneration,
        pluginRoot,
        binary
      );
      handle.send({
        version: 1,
        type: 'event',
        channel: 'theme.changed',
        payload: toPluginThemeDescriptor(appConfigManager.getCachedConfig().appearance.theme),
      });
      return handle;
    });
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
    await this.pluginWindows.open(pluginId, contribution);
  }

  private getNativeTool(pluginId: string) {
    const record = this.registry.get(pluginId);
    if (
      !record?.enabled ||
      record.status !== 'enabled' ||
      !this.activeNativePlugins.has(pluginId) ||
      pluginId === NATIVE_SCREENSHOT_PLUGIN_ID ||
      !this.nativePlugins
    )
      throw new Error('NATIVE_TOOL_UNAVAILABLE');
    this.nativePlugins.assertTrusted(record);
    return record;
  }

  private async invokeNativeCommand(pluginId: string, commandId: string, payload?: unknown) {
    const record = this.getNativeTool(pluginId);
    if (!record.manifest.contributes.commands?.some((command) => command.id === commandId))
      throw new Error('NATIVE_COMMAND_UNDECLARED');
    const handle = await this.ensureNativeRuntime(record);
    const localId = commandId.slice(pluginId.length + 1);
    const result = await handle.invoke('runtime.command.invoke', {
      commandId: localId,
      payload: payload ?? null,
    });
    if (localId === 'open') handle.setVisible(true);
    return result;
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
    await handle.invoke('runtime.window.action', { action });
    if (action !== 'close') handle.setVisible(action !== 'hide');
  }

  async stopNativeRuntime(pluginId: string) {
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
        commands: this.contributionAssembler.listCommands([record]),
        menus: this.contributionAssembler.listMenus([record]),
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
    if (
      !contribution ||
      contribution.pageId !== input.pageId ||
      !contribution.capabilities.includes('open') ||
      !contribution.formats.some((format) => format.id === input.formatId)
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
      pageId: input.knowledgePageId,
      assetId: input.assetId,
      readOnly: !contribution.capabilities.includes('save'),
      capabilities: contribution.capabilities,
    });
    await this.wakeView(record, ('onPage:' + input.pageId) as PluginActivationEvent);
    return this.runtimeRouter.mountKnowledgeEditor(this.mainWindow, record, input, session);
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
  openDevTools(pluginId: string, pageId: string) {
    const record = this.registry.get(pluginId);
    if (!this.mainWindow || !record?.enabled || record.manifest.ui?.showDevToolsButton !== true)
      throw new Error('PLUGIN_DEVTOOLS_DISABLED');
    this.runtimeRouter.openMountedDevTools(this.mainWindow, pluginId, pageId);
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

  getModelRuntimeService() {
    return this.modelRuntime;
  }
}

export const pluginHost = new PluginHost();
