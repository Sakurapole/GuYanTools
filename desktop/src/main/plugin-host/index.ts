import path from 'path';
import fs from 'fs-extra';
import { app, BrowserWindow, dialog, webContents } from 'electron';
import { PLUGIN_INSTALL_DIR } from '../constants/paths';
import PluginManager from '../../core/plugin_core/plugin_manager';
import { appConfigManager } from '../app-config/manager';
import type {
  InstalledPluginRecord,
  PluginHostSummary,
  PluginInstallProgress,
  PluginPermission,
  PluginPageDescriptor,
  PluginViewportBounds,
  PluginKnowledgeEditorViewInput,
  PluginContributionsSummary,
  PluginAuditEvent,
  PluginPermissionCopy,
} from '@/contracts/plugin_host';
import { HostServiceRegistry } from './host_services';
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
import type { JobRecord } from '@/contracts/plugin_media';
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
  type NativeScreenshotRecognitionInput,
  type NativeScreenshotSessionRequest,
} from '@/contracts/native_screenshot';
import { BUILTIN_NATIVE_PLUGIN_IDS, BuiltinNativePlugins, isAllowedBuiltinNativeManifest } from './builtin_native_plugins';
import { NativeServices } from './native_services';
import { NativeScreenshotHost } from '@/main/screenshot/native_host';
import { showScreenshotWindow } from '@/main/screenshot/window';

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
  private readonly registry = new PluginRegistry(REGISTRY_FILE);
  private readonly hostServices = new HostServiceRegistry(path.join(PLUGIN_INSTALL_DIR, 'data'));
  private readonly utilityWorkers = new UtilityWorkerHost(this.hostServices, () =>
    this.getJobService()
  );
  private nativePlugins?: BuiltinNativePlugins;
  private readonly activeNativePlugins = new Set<string>();
  private readonly nativeLaunches = new Map<string, Promise<NativeRuntimeHandle>>();
  private unsubscribeTheme?: () => void;
  private readonly nativeServices: NativeServices = new NativeServices(this.hostServices, () => this.getJobService(),
    (pluginId, generation, channel, payload) => {
      const runtime = this.nativeRuntimes.get(pluginId);
      if (runtime?.generation === generation) runtime.send({ version: 1, type: 'event', channel, payload });
    });
  private readonly nativeRuntimes: NativeRuntimeManager = new NativeRuntimeManager({
    onRemoved: (id) => this.nativeServices.disposePlugin(id),
    onChanged: () => {
      const contents = this.mainWindow?.webContents;
      if (contents && !contents.isDestroyed()) contents.send('plugin-host:native-runtimes-changed', this.listNativeRuntimes());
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
      if (!record || !this.nativePlugins || generation === undefined ||
          !message.id?.startsWith(`${generation}:`) || !this.activeNativePlugins.has(pluginId)) {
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
          return this.nativeServices.request(record, generation, message.channel ?? '', message.payload);
      }
    },
  });
  private readonly nativeScreenshotHost = new NativeScreenshotHost();
  private nativeGeneration = 0;
  private readonly manifestResolver = new PluginManifestResolver();
  private readonly permissionManager = new PluginPermissionManager();
  private readonly contributionAssembler = new PluginContributionAssembler();
  private readonly devSessions = new PluginDevSessionManager();
  private readonly auditStore = new PluginAuditStore();
  private readonly crashPolicy = new PluginCrashPolicy();
  private readonly backgroundTasks = new PluginBackgroundTaskScheduler(
    (pluginId, commandId) => this.hostServices.commands.execute(pluginId, commandId),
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
      'warn'
  );
  private readonly runtimeRouter = new PluginRuntimeRouter(
    this.hostServices,
    resolvePluginPreloadPath(path.join(__dirname, '..', '..', '.vite', 'build')),
    () => appConfigManager.getCachedConfig().plugins.unloadAfterMinutes,
    this.devSessions,
    (pluginId) => {
      void this.handleUnexpectedWorkerExit(pluginId);
    },
    this.utilityWorkers
  );
  private readonly devChannel = new LocalPluginDevChannel((session) => {
    this.runtimeRouter.connectDevSession(session);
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

  private notifyContributionsChanged() {
    for (const listener of this.contributionListeners) listener();
    this.mainWindow?.webContents.send('plugin-host:contributions-changed');
  }

  async dispose() {
    this.unsubscribeTheme?.();
    this.activeNativePlugins.clear();
    this.nativeLaunches.clear();
    this.nativeServices.dispose();
    this.backgroundTasks.dispose();
    for (const record of this.registry.list())
      await this.modelRuntime.disposePlugin(record.manifest.id);
    await this.runtimeRouter.stopAll();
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
    await this.restoreEnabledPlugins();
    this.initialized = true;
    await this.devChannel.start();
    this.unsubscribeTheme = appConfigManager.subscribe((config) => {
      const theme = toPluginThemeDescriptor(config.appearance.theme);
      this.runtimeRouter.broadcastTheme(theme);
      this.nativeRuntimes.broadcast('theme.changed', theme);
    });
  }

  private async registerBuiltinModelPlugin() {
    const root = this.getBuiltinModelRoot();
    const { manifest, resolvedEntryPaths } = await this.manifestResolver.resolveFromDirectory(root);
    const legacyRoot = app.isPackaged
      ? path.join(process.resourcesPath, 'model-plugins', 'real-cugan')
      : path.join(app.getAppPath(), 'resources', 'model-plugins', 'real-cugan');
    const legacy = this.registry.get('guyantools.real-cugan');
    const legacyIsBuiltin =
      legacy?.installSource.type === 'builtin' || isLegacyBuiltinModelSource(legacy, legacyRoot);
    const migrated = legacy && legacyIsBuiltin ? { ...legacy, manifest } : undefined;
    const previous = this.registry.get(manifest.id) ?? migrated;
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
    if (legacy && legacyIsBuiltin && legacy.manifest.id !== manifest.id) {
      await this.registry.remove(legacy.manifest.id);
    }
  }

  private async registerBuiltinKnowledgePlugins() {
    const names = ['knowledge-excalidraw', 'knowledge-drawio', 'knowledge-text'];
    for (const name of names) {
      const root = app.isPackaged
        ? path.join(process.resourcesPath, 'knowledge-plugins', name)
        : path.join(app.getAppPath(), 'resources', 'knowledge-plugins', name);
      if (!(await fs.pathExists(path.join(root, 'guyantools.plugin.json')))) continue;
      const resolved = await this.manifestResolver.resolveFromDirectory(root);
      const manifest = resolved.manifest;
      const previous = this.registry.get(manifest.id);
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

  async prepareDevelopmentDemo() {
    const root = path.resolve(this.getPluginDevelopmentDemoRoot());
    const existing = this.registry.get('guyantools.hello-plugin');
    if (existing) {
      const sameLocalDemo = existing.installSource.type === 'local' &&
        path.resolve(existing.installSource.value ?? '') === root &&
        existing.manifest.id === 'guyantools.hello-plugin';
      if (!sameLocalDemo) throw new Error('PLUGIN_DEVELOPMENT_DEMO_ID_CONFLICT');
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

  private async cleanupPluginRuntime(pluginId: string) {
    this.activeNativePlugins.delete(pluginId);
    this.nativeLaunches.delete(pluginId);
    this.nativeServices.disposePlugin(pluginId);
    this.backgroundTasks.unregister(pluginId);
    await this.modelRuntime.disposePlugin(pluginId);
    await this.hostServices.android.stopSessionsForOwner(pluginId);
    await this.runtimeRouter.stopWorker(pluginId).catch((): void => undefined);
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
    const fallbackRequest =
      pluginId === NATIVE_SCREENSHOT_PLUGIN_ID ? this.nativeScreenshotHost.getActiveRequest() : undefined;
    await this.cleanupPluginRuntime(pluginId);
    if (pluginId === NATIVE_SCREENSHOT_PLUGIN_ID) {
      await this.nativeScreenshotHost.dispose();
      if (fallbackRequest) {
        await showScreenshotWindow(fallbackRequest).catch((error) => {
          console.warn('[screenshot] Electron fallback could not be shown after native crash', error);
        });
      }
    }
    if (record?.enabled && record.status === 'enabled') {
      const failure = this.crashPolicy.recordStartFailure(
        pluginId,
        new Error('PLUGIN_RUNTIME_EXITED')
      );
      await this.registry.updateStatus(pluginId, 'errored', false, failure.message);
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
      case NATIVE_SCREENSHOT_CHANNELS.recognize:
        return this.nativeScreenshotHost.recognize(payload as NativeScreenshotRecognitionInput);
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
          this.broadcastNativeScreenshotResult(result);
          this.broadcastNativeScreenshotAiRequest();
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
        this.broadcastNativeScreenshotResult(result);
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
      assetId?: string;
      annotations?: NativeScreenshotOutputInput['annotations'];
      blocks?: import('@/contracts/screenshot').ScreenshotRecognitionResult['blocks'];
    };
    if (message.channel === 'runtime.screenshot.session.cancelled') {
      await this.nativeScreenshotHost.cancel(input.sessionId);
      await this.nativeRuntimes.stop(pluginId, 'screenshot-cancelled');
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
    const request = this.nativeScreenshotHost.getRequest(input.sessionId);
    try {
      let blocks: import('@/contracts/screenshot').ScreenshotRecognitionResult['blocks'] = [];
      const warnings: string[] = [];
      if (request.recognize) {
        try {
          blocks = (
            await this.nativeScreenshotHost.recognize({
              sessionId: input.sessionId,
              assetId: input.assetId,
              mode: request.recognitionMode ?? 'local-heuristic',
            })
          ).blocks;
        } catch (error) {
          warnings.push(error instanceof Error ? error.message : String(error));
        }
      }
      const result = await this.nativeScreenshotHost.materializeResult(
        input.sessionId,
        input.assetId,
        input.blocks ?? blocks,
        input.annotations ?? [],
        warnings
      );
      if (request.saveToKnowledge) {
        await this.nativeScreenshotHost.output({
          sessionId: input.sessionId,
          assetId: input.assetId,
          kind: 'knowledge',
          annotations: input.annotations ?? [],
        });
      }
      if (request.sendToAi) {
        // The final result event carries the image; the renderer submits it through AiChatService.
      }
      this.broadcastNativeScreenshotResult(result);
      if (request.sendToAi) this.broadcastNativeScreenshotAiRequest();
      if (request.sendToAi) this.broadcastNativeScreenshotAiRequest();
    } catch (error) {
      console.error('[screenshot] native completion failed; restoring Electron fallback', error);
      await this.nativeScreenshotHost.cancel(input.sessionId).catch((): void => undefined);
      await this.nativeRuntimes.stop(pluginId, 'screenshot-completion-failed');
      await showScreenshotWindow(request).catch((fallbackError) => {
        console.error('[screenshot] Electron fallback could not recover failed native completion', fallbackError);
      });
      return;
    }
    await this.nativeScreenshotHost.cancel(input.sessionId);
    await this.nativeRuntimes.stop(pluginId, 'screenshot-completed');
  }

  private broadcastNativeScreenshotResult(
    result: import('@/contracts/screenshot').ScreenshotRecognitionResult
  ) {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('screenshot:capture-result', result);
    }
  }

  private broadcastNativeScreenshotAiRequest() {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('screenshot:native-ai-request');
    }
  }

  async startNativeScreenshot(request: NativeScreenshotSessionRequest) {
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
    await this.cleanupPluginRuntime(NATIVE_SCREENSHOT_PLUGIN_ID);
    await this.nativeScreenshotHost.dispose();
    await this.nativeScreenshotHost.start(request);
    try {
      await this.activateRuntime(record);
      await this.ensureNativeRuntime(record);
      return { accepted: true };
    } catch (error) {
      await this.nativeRuntimes.stop(NATIVE_SCREENSHOT_PLUGIN_ID, 'screenshot-start-failed');
      await this.nativeScreenshotHost.dispose();
      throw error;
    }
  }

  async stopNativeScreenshot(reason = 'screenshot-finished') {
    await this.nativeRuntimes.stop(NATIVE_SCREENSHOT_PLUGIN_ID, reason);
    await this.nativeScreenshotHost.dispose();
  }

  private async activateRuntime(record: InstalledPluginRecord) {
    const pluginId = record.manifest.id;
    assertPluginDependencies(record, this.hostServices.capabilities);
    if (record.manifest.nativeUi) {
      if (!this.nativePlugins) throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
      this.nativePlugins.assertTrusted(record);
      this.activeNativePlugins.add(pluginId);
    }
    this.hostServices.capabilities.register(pluginId, record.manifest.capabilities ?? []);
    for (const command of record.manifest.contributes.commands ?? []) {
      this.hostServices.commandRouter.register(pluginId, command.id, (payload) =>
        record.manifest.nativeUi && !this.runtimeRouter.hasWorkerCommand(pluginId, command.id)
          ? this.invokeNativeCommand(pluginId, command.id, payload)
          : this.runtimeRouter.invokeCommand(pluginId, command.id, payload)
      );
    }
    this.attachJobEventBridge(pluginId);
    // A hybrid worker starts on enable. Tool windows only start on an explicit user action.
    if (record.manifest.runtime !== 'native-ui') await this.runtimeRouter.startWorker(record);
    this.backgroundTasks.register(
      pluginId,
      record.manifest.contributes,
      record.approvedPermissions
    );
  }

  private async restoreEnabledPlugins() {
    const enabled = this.registry
      .list()
      .filter((record) => record.enabled && record.status === 'enabled');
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

  async invokePluginCapability(
    requesterPluginId: string,
    input: { capabilityId: string; operation: string; payload?: unknown }
  ) {
    const candidate = this.hostServices.capabilities
      .list()
      .find(
        (item) =>
          item.qualifiedId === input.capabilityId ||
          (item.pluginId === requesterPluginId && item.id === input.capabilityId)
      );
    if (!candidate) throw new Error(`PLUGIN_CAPABILITY_NOT_FOUND: ${input.capabilityId}`);
    if (candidate.pluginId !== requesterPluginId) {
      const requester = this.registry.get(requesterPluginId);
      const declared = requester?.manifest.dependencies?.some(
        (dependency) =>
          dependency.capability === candidate.qualifiedId || dependency.capability === candidate.id
      );
      if (!declared) throw new Error('PLUGIN_CAPABILITY_DEPENDENCY_NOT_DECLARED');
    }
    return this.hostServices.capabilities.invoke(candidate.pluginId, {
      ...input,
      capabilityId: candidate.qualifiedId,
    });
  }

  getCommandRouter() {
    return this.hostServices.commandRouter;
  }

  async executePluginCommand(pluginId: string, commandId: string, payload?: unknown) {
    return this.hostServices.commands.executeHost(pluginId, commandId, payload);
  }

  registerPluginCommandRuntime(runtimeId: number, commandId: string) {
    const context = this.runtimeRouter.getRuntimeContext(runtimeId);
    const record = context && this.registry.get(context.pluginId);
    if (!record?.manifest.contributes.commands?.some((command) => command.id === commandId)) {
      throw new Error(`PLUGIN_COMMAND_NOT_DECLARED: ${commandId}`);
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
    this.mainWindow = mainWindow;
    this.hostServices.bindMainWindow(mainWindow);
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

  connectDevSession(session: import('@/contracts/plugin_host').PluginDevSession) {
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
      pluginDirectory: PLUGIN_INSTALL_DIR,
      registryFile: REGISTRY_FILE,
      capabilities: this.hostServices.getCapabilitySummary(),
    };
  }

  listPlugins(): InstalledPluginRecord[] {
    return this.registry.list();
  }

  listPages(): PluginPageDescriptor[] {
    return this.contributionAssembler.listPages(this.registry.list());
  }

  listContributions(): PluginContributionsSummary {
    return this.contributionAssembler.listAll(this.registry.list());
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

  async installPluginFromPackage(packageName: string, approvedPermissions?: PluginPermission[]) {
    return this.lifecycleManager.installFromPackage(packageName, {
      approvedPermissions: approvedPermissions ?? [],
    });
  }

  async registerLocalPlugin(inputPath: string, approvedPermissions?: PluginPermission[]) {
    const record = await this.lifecycleManager.registerLocalPlugin(inputPath, {
      approvedPermissions: approvedPermissions ?? [],
    });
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
    return this.lifecycleManager.approvePermissions(pluginId, approvedPermissions);
  }

  async installFromGit(input: GitPluginInstallInput) {
    try {
      return await this.lifecycleManager.installFromGit(
        {
          ...input,
          approvedPermissions: input.approvedPermissions ?? [],
        },
        (progress) => this.publishInstallProgress(progress)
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
    const entry = this.marketplaceResolver
      .list()
      .find((marketplace) => marketplace.marketplaceId === marketplaceId)
      ?.catalog.plugins.find((plugin) => plugin.id === pluginId);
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
      return await this.lifecycleManager.update(
        pluginId,
        (progress) => this.publishInstallProgress(progress),
        approvedPermissions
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
    return this.lifecycleManager.rollback(pluginId);
  }

  async uninstallPlugin(pluginId: string) {
    await this.cleanupPluginRuntime(pluginId);
    return this.lifecycleManager.uninstall(pluginId);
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
    try {
      const record = this.registry.get(pluginId);
      if (!record) throw new Error(`Plugin ${pluginId} is not registered`);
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
    if (!catalog || !this.activeNativePlugins.has(id)) throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
    catalog.assertTrusted(record);
    const pending = this.nativeLaunches.get(id);
    if (pending) return pending;
    const existing = this.nativeRuntimes.get(id);
    if (existing) return existing;
    const launch = catalog.verifyLaunch(record).then(async ({ manifest, binary, pluginRoot }) => {
      if (this.nativeLaunches.get(id) !== launch || !this.activeNativePlugins.has(id))
        throw new Error('NATIVE_RUNTIME_STOPPED');
      this.permissionManager.validateApprovedPermissions(manifest, record.approvedPermissions);
      const handle = await this.nativeRuntimes.start(id, manifest.nativeUi as NativeRuntimeManifest,
        ++this.nativeGeneration, pluginRoot, binary);
      handle.send({ version: 1, type: 'event', channel: 'theme.changed',
        payload: toPluginThemeDescriptor(appConfigManager.getCachedConfig().appearance.theme) });
      return handle;
    });
    this.nativeLaunches.set(id, launch);
    try {
      return await launch;
    } finally {
      if (this.nativeLaunches.get(id) === launch) this.nativeLaunches.delete(id);
    }
  }

  private getNativeTool(pluginId: string) {
    const record = this.registry.get(pluginId);
    if (!record?.enabled || record.status !== 'enabled' || !this.activeNativePlugins.has(pluginId) ||
        pluginId === NATIVE_SCREENSHOT_PLUGIN_ID || !this.nativePlugins) throw new Error('NATIVE_TOOL_UNAVAILABLE');
    this.nativePlugins.assertTrusted(record);
    return record;
  }

  private async invokeNativeCommand(pluginId: string, commandId: string, payload?: unknown) {
    const record = this.getNativeTool(pluginId);
    if (!record.manifest.contributes.commands?.some(command => command.id === commandId))
      throw new Error('NATIVE_COMMAND_UNDECLARED');
    const handle = await this.ensureNativeRuntime(record);
    const localId = commandId.slice(pluginId.length + 1);
    const result = await handle.invoke('runtime.command.invoke', { commandId: localId, payload: payload ?? null });
    if (localId === 'open') handle.setVisible(true);
    return result;
  }

  async controlNativeWindow(senderId: number, pluginId: string, action: NativeWindowAction) {
    if (!this.mainWindow || senderId !== this.mainWindow.webContents.id || typeof pluginId !== 'string' ||
        !['show', 'focus', 'hide', 'close'].includes(action)) throw new Error('NATIVE_WINDOW_ACTION_INVALID');
    const record = this.getNativeTool(pluginId);
    const handle = action === 'show' || action === 'focus'
      ? await this.ensureNativeRuntime(record) : this.nativeRuntimes.get(pluginId);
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

  async getPluginSettings(pluginId: string): Promise<Record<string, unknown>> {
    const record = this.registry.get(pluginId);
    if (!record) {
      throw new Error(`Plugin ${pluginId} is not registered`);
    }
    const schema = record.manifest.settings ?? {};
    const values: Record<string, unknown> = {};
    for (const [key, definition] of Object.entries(schema)) {
      const stored = await this.hostServices.storage.getPluginState(pluginId, `settings.${key}`);
      values[key] = stored === null || stored === undefined ? definition.default : stored;
    }
    return values;
  }

  async setPluginSetting(pluginId: string, key: string, value: unknown) {
    const record = this.registry.get(pluginId);
    if (!record) {
      throw new Error(`Plugin ${pluginId} is not registered`);
    }
    const definition = record.manifest.settings?.[key];
    if (!definition) {
      throw new Error(`PLUGIN_SETTING_UNKNOWN: ${key}`);
    }
    if (definition.type === 'boolean' && typeof value !== 'boolean') {
      throw new Error('PLUGIN_SETTING_INVALID');
    }
    if (definition.type === 'number' && typeof value !== 'number') {
      throw new Error('PLUGIN_SETTING_INVALID');
    }
    if (definition.type === 'string' && typeof value !== 'string') {
      throw new Error('PLUGIN_SETTING_INVALID');
    }
    if (definition.type === 'select') {
      const allowed = (definition.options ?? []).map((option) => option.value);
      if (!allowed.includes(value as string | number)) {
        throw new Error('PLUGIN_SETTING_INVALID');
      }
    }
    await this.hostServices.storage.setPluginState(pluginId, `settings.${key}`, value);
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
    knowledgeEditor?: {
      pageId: string;
      assetId: string;
      editorId: string;
      formatId: string;
    }
  ) {
    if (!this.mainWindow) {
      throw new Error('Main window is not bound to plugin host');
    }

    const record = this.registry.get(pluginId);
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

    await this.runtimeRouter.mountUiPage(this.mainWindow, record, pageId, bounds, knowledgeEditor);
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
