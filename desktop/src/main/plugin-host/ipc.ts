import { createRuntimeDispatch, requireTopFrame, type RuntimeRoutes } from './execution/dispatch';
import { emitPluginDomainEvent } from './domain_events';
import { isExtensionWindow } from './extension_windows';
import { marketplaceManagementChannels } from '@/contracts/plugin_marketplace_management';
import { runtimeExtensionChannels } from './runtime_extensions';
import { BrowserWindow, ipcMain, webContents } from 'electron';
import { pluginHost } from './index';
import { PluginContextGuard } from './context_guard';
import { toPluginThemeDescriptor } from './theme_bridge';
import { getBrowserIntegrationService } from '../browser-integration/service';
import { createBrowserIntegrationEndpoint } from '../browser-integration/loopback_server';
import { appConfigManager } from '../app-config/manager';
import { isMusicAudioDeviceId, isMusicDspConfig } from '@/contracts/music_audio_effects';
import { androidAdbService, androidScrcpyService } from '../android-tools';
import type { AndroidDeviceEvent, AndroidSessionEvent } from '@/contracts/android-tools';
import type { FileGrant } from '@/contracts/plugin_media';
import {
  getPluginPageRoutePath,
  type PluginPermission,
  type PluginRuntimeContext,
} from '@/contracts/plugin_host';
import { isPluginLogLevel, type PluginRuntimeLogQuery } from '@/contracts/plugin_runtime_logs';
import type {
  ModelInferenceInput,
  ModelFileHandle,
  ModelEnvironmentCreateInput,
  ModelPackageChangeInput,
  ModelPackageManager,
} from '@/contracts/plugin_model';
import { PluginApiError } from './plugin_api_error';
import { knowledgeEditorSessions } from './knowledge_editor_sessions';
import type { FtpPluginTransferInput } from './services/ftp_service';
import type { AutoHotkeyStartRequest } from '@guyantools/plugin-sdk';

let registered = false;
const guard = new PluginContextGuard();

function getSenderPluginContext(senderId: number) {
  const context = pluginHost.getRuntimeContext(senderId);
  if (!context) {
    throw new PluginApiError('PLUGIN_NOT_FOUND', 'Plugin runtime context not found');
  }

  return context;
}

function autoHotkeyOwner(runtimeId: number) {
  const context = getSenderPluginContext(runtimeId);
  if (context.runtime !== 'worker' || context.pageId !== '__worker__')
    throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_AUTOHOTKEY_WORKER_REQUIRED');
  return { pluginId: context.pluginId, runtimeId };
}

function requireFileAccess(
  context: PluginRuntimeContext,
  requested?: unknown
): FileGrant['accessMode'] {
  // Legacy callers omit the mode. Limit their grant to the approved scopes.
  let mode = requested;
  if (mode === undefined) {
    mode = context.permissions.includes('files.read')
      ? context.permissions.includes('files.write')
        ? 'read-write'
        : 'read'
      : 'write';
  }
  if (mode !== 'read' && mode !== 'write' && mode !== 'read-write') {
    throw new PluginApiError('INVALID_INPUT', 'Invalid file grant access mode');
  }
  if (mode !== 'write') guard.requirePermission(context, 'files.read');
  if (mode !== 'read') guard.requirePermission(context, 'files.write');
  return mode;
}

function runtimeTargets() {
  return [...webContents.getAllWebContents(), ...(pluginHost.pooledEndpoints?.() ?? [])];
}

function broadcastPluginDevices(event: AndroidDeviceEvent) {
  for (const target of runtimeTargets()) {
    const context = pluginHost.getRuntimeContext(target.id);
    if (!context || !context.permissions.includes('android.devices.read') || target.isDestroyed())
      continue;
    target.send('plugin-runtime:android:devices:changed', event);
  }
}

function broadcastPluginSession(event: AndroidSessionEvent) {
  for (const target of runtimeTargets()) {
    const context = pluginHost.getRuntimeContext(target.id);
    if (
      !context ||
      context.pluginId !== event.session.ownerPluginId ||
      !context.permissions.includes('android.sessions.read') ||
      target.isDestroyed()
    )
      continue;
    target.send('plugin-runtime:android:sessions:event', event);
  }
}

const runtimeRoutes: RuntimeRoutes = {
  'plugin-runtime:models:list-python': {
    permission: 'models.execute',
    handler: (event) =>
      pluginHost
        .getModelRuntimeService()
        .listPython(getSenderPluginContext(event.sender.id).pluginId),
  },
  'plugin-runtime:models:install-miniforge': {
    permission: 'models.execute',
    handler: (event) =>
      pluginHost
        .getModelRuntimeService()
        .installMiniforge(getSenderPluginContext(event.sender.id).pluginId),
  },
  'plugin-runtime:models:create-environment': {
    permission: 'models.execute',
    handler: (event, baseId: string) =>
      pluginHost
        .getModelRuntimeService()
        .createEnvironment(getSenderPluginContext(event.sender.id).pluginId, baseId),
  },
  'plugin-runtime:models:check-dependencies': {
    permission: 'models.execute',
    handler: (event, device: 'cpu' | 'cuda') =>
      pluginHost
        .getModelRuntimeService()
        .checkDependencies(getSenderPluginContext(event.sender.id).pluginId, device),
  },
  'plugin-runtime:models:install-dependencies': {
    permission: 'models.execute',
    handler: (event, device: 'cpu' | 'cuda', profileId?: string) =>
      pluginHost
        .getModelRuntimeService()
        .installDependencies(getSenderPluginContext(event.sender.id).pluginId, device, profileId),
  },
  'plugin-runtime:models:environments:list': {
    permission: 'models.execute',
    handler: (event) =>
      pluginHost
        .getModelRuntimeService()
        .environments.getEnvironmentSnapshot(getSenderPluginContext(event.sender.id).pluginId),
  },
  'plugin-runtime:models:environments:import': {
    permission: 'models.execute',
    handler: (event) =>
      pluginHost
        .getModelRuntimeService()
        .environments.importEnvironment(getSenderPluginContext(event.sender.id).pluginId),
  },
  'plugin-runtime:models:environments:create': {
    permission: 'models.execute',
    handler: (event, input: ModelEnvironmentCreateInput) =>
      pluginHost
        .getModelRuntimeService()
        .environments.createManagedEnvironment(
          getSenderPluginContext(event.sender.id).pluginId,
          input
        ),
  },
  'plugin-runtime:models:environments:select': {
    permission: 'models.execute',
    handler: (event, id: string) =>
      pluginHost
        .getModelRuntimeService()
        .environments.selectEnvironment(getSenderPluginContext(event.sender.id).pluginId, id),
  },
  'plugin-runtime:models:environments:clear-active': {
    permission: 'models.execute',
    handler: (event) =>
      pluginHost
        .getModelRuntimeService()
        .environments.clearActiveEnvironment(getSenderPluginContext(event.sender.id).pluginId),
  },
  'plugin-runtime:models:environments:remove': {
    permission: 'models.execute',
    handler: (event, id: string) =>
      pluginHost
        .getModelRuntimeService()
        .environments.removeEnvironment(getSenderPluginContext(event.sender.id).pluginId, id),
  },
  'plugin-runtime:models:packages:list': {
    permission: 'models.execute',
    handler: (event, id: string, manager: ModelPackageManager) =>
      pluginHost
        .getModelRuntimeService()
        .environments.listPackages(getSenderPluginContext(event.sender.id).pluginId, id, manager),
  },
  'plugin-runtime:models:packages:change': {
    permission: 'models.execute',
    handler: (event, input: ModelPackageChangeInput) =>
      pluginHost
        .getModelRuntimeService()
        .environments.changePackages(getSenderPluginContext(event.sender.id).pluginId, input),
  },
  'plugin-runtime:models:packages:check': {
    permission: 'models.execute',
    handler: (event, id: string, manager: ModelPackageManager) =>
      pluginHost
        .getModelRuntimeService()
        .environments.checkPackages(getSenderPluginContext(event.sender.id).pluginId, id, manager),
  },
  'plugin-runtime:models:packages:export': {
    permission: 'models.execute',
    handler: (event, id: string, manager: ModelPackageManager) =>
      pluginHost
        .getModelRuntimeService()
        .environments.exportPackages(getSenderPluginContext(event.sender.id).pluginId, id, manager),
  },
  'plugin-runtime:models:inspect': {
    permission: 'models.execute',
    handler: (event, id?: string) =>
      pluginHost
        .getModelRuntimeService()
        .environments.inspectRuntime(getSenderPluginContext(event.sender.id).pluginId, id),
  },
  'plugin-runtime:models:profiles': {
    permission: 'models.execute',
    handler: (event) =>
      pluginHost
        .getModelRuntimeService()
        .environments.getDependencyProfiles(getSenderPluginContext(event.sender.id).pluginId),
  },
  'plugin-runtime:models:pick-file': {
    permission: 'models.execute',
    handler: (event, kind: ModelFileHandle['kind']) =>
      pluginHost
        .getModelRuntimeService()
        .pickFile(getSenderPluginContext(event.sender.id).pluginId, kind),
  },
  'plugin-runtime:models:start-inference': {
    permission: 'models.execute',
    handler: (event, input: ModelInferenceInput) =>
      pluginHost
        .getModelRuntimeService()
        .startInference(getSenderPluginContext(event.sender.id).pluginId, input),
  },
  'plugin-runtime:models:cancel': {
    permission: 'models.execute',
    handler: (event, jobId: string) =>
      pluginHost
        .getModelRuntimeService()
        .cancel(getSenderPluginContext(event.sender.id).pluginId, jobId),
  },
  'plugin-runtime:get-context': {
    handler: (event) => getSenderPluginContext(event.sender.id),
  },
  'plugin-runtime:knowledge-editor:get-context': {
    handler: (event) => knowledgeEditorSessions.getContext(event.sender.id),
  },
  'plugin-runtime:knowledge-editor:get-asset-metadata': {
    handler: (event) => knowledgeEditorSessions.getAssetMetadata(event.sender.id),
  },
  'plugin-runtime:knowledge-editor:read-working-asset': {
    handler: (event) => knowledgeEditorSessions.readWorkingAsset(event.sender.id),
  },
  'plugin-runtime:knowledge-editor:save-working-asset': {
    handler: (event, input) => knowledgeEditorSessions.saveWorkingAsset(event.sender.id, input),
  },
  'plugin-runtime:knowledge-editor:save-derived-content': {
    handler: (event, input) => knowledgeEditorSessions.saveDerivedContent(event.sender.id, input),
  },
  'plugin-runtime:knowledge-editor:export-file': {
    handler: (event, input) => knowledgeEditorSessions.exportFile(event.sender.id, input),
  },
  'plugin-runtime:knowledge-editor:set-dirty': {
    handler: (event, dirty) => knowledgeEditorSessions.setDirty(event.sender.id, dirty),
  },
  'plugin-runtime:knowledge-editor:set-ready': {
    handler: (event, input) => knowledgeEditorSessions.setReady(event.sender.id, input),
  },
  'plugin-runtime:knowledge-editor:get-state': {
    handler: (event) => knowledgeEditorSessions.getSessionState(event.sender.id),
  },
  'plugin-runtime:knowledge-editor:request-close': {
    handler: (event) => knowledgeEditorSessions.requestClose(event.sender.id),
  },
  'plugin-runtime:knowledge-editor:force-close': {
    handler: (event) => knowledgeEditorSessions.forceClose(event.sender.id),
  },
  'plugin-runtime:knowledge-editor:scoped:get-context': {
    handler: (event, token: string) =>
      knowledgeEditorSessions.getContextForTokenRuntime(token, event.sender.id),
  },
  'plugin-runtime:knowledge-editor:scoped:get-asset-metadata': {
    handler: (event, token: string) =>
      knowledgeEditorSessions.getAssetMetadataForTokenRuntime(token, event.sender.id),
  },
  'plugin-runtime:knowledge-editor:scoped:read-working-asset': {
    handler: (event, token: string) =>
      knowledgeEditorSessions.readWorkingAssetForToken(token, event.sender.id),
  },
  'plugin-runtime:knowledge-editor:scoped:save-working-asset': {
    handler: (event, token: string, input) =>
      knowledgeEditorSessions.saveWorkingAssetForToken(token, event.sender.id, input),
  },
  'plugin-runtime:knowledge-editor:scoped:save-derived-content': {
    handler: (event, token: string, input) =>
      knowledgeEditorSessions.saveDerivedContentForToken(token, event.sender.id, input),
  },
  'plugin-runtime:knowledge-editor:scoped:export-file': {
    handler: (event, token: string, input) =>
      knowledgeEditorSessions.exportFileForToken(token, event.sender.id, input),
  },
  'plugin-runtime:knowledge-editor:scoped:set-dirty': {
    handler: (event, token: string, dirty: boolean) =>
      knowledgeEditorSessions.setDirtyForTokenRuntime(token, event.sender.id, dirty),
  },
  'plugin-runtime:knowledge-editor:scoped:set-ready': {
    handler: (event, token: string, input) =>
      knowledgeEditorSessions.setReadyForToken(token, event.sender.id, input),
  },
  'plugin-runtime:knowledge-editor:scoped:get-state': {
    handler: (event, token: string) =>
      knowledgeEditorSessions.getSessionStateForToken(token, event.sender.id),
  },
  'plugin-runtime:knowledge-editor:scoped:request-close': {
    handler: (event, token: string) =>
      knowledgeEditorSessions.requestCloseForToken(token, event.sender.id),
  },
  'plugin-runtime:knowledge-editor:scoped:force-close': {
    handler: (event, token: string) =>
      knowledgeEditorSessions.forceCloseForToken(token, event.sender.id),
  },
  'plugin-runtime:remote-ui:frame': {
    permission: 'ui.contribute',
    handler: (event, frame) => pluginHost.remoteWidgets.frame(event.sender, frame),
  },
  'plugin-runtime:media:playback': {
    permission: 'media.playback',
    handler: (event, request) => pluginHost.handlePlayback(event.sender.id, request),
  },
  'plugin-runtime:music:sources:register': {
    handler: (event, descriptor) =>
      pluginHost.registerMusicSourceRuntime(event.sender.id, descriptor),
  },
  'plugin-runtime:music:sources:unregister': {
    handler: (event, sourceId: string) =>
      pluginHost.unregisterMusicSourceRuntime(event.sender.id, sourceId),
  },
  'plugin-runtime:music:sources:changed': {
    handler: (event, sourceId: string) =>
      pluginHost.changedMusicSourceRuntime(event.sender.id, sourceId),
  },
  'plugin-runtime:music:sources:respond': {
    handler: (event, requestId: string, result) =>
      pluginHost.resolveMusicSourceResult(event.sender.id, requestId, result),
  },
  'plugin-runtime:worker:ready': {
    handler: (event) => pluginHost.markPluginWorkerReady(event.sender.id),
  },
  'plugin-runtime:native-core:invoke': {
    permission: 'native.execute',
    handler: (event, method: string, payload?: unknown) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.invokeNativeCore(context.pluginId, method, payload);
    },
  },
  'plugin-runtime:workspace:get-current': {
    permission: 'workspace.read',
    handler: () => pluginHost.getHostServices().workspace.getCurrentWorkspace(),
  },
  'plugin-runtime:storage:get': {
    permission: 'storage.self',
    handler: (event, key: string) =>
      pluginHost.getPluginStorageValue(getSenderPluginContext(event.sender.id).pluginId, key),
  },
  'plugin-runtime:storage:set': {
    permission: 'storage.self',
    handler: async (event, key: string, value: unknown) => {
      await pluginHost.setPluginStorageValue(
        getSenderPluginContext(event.sender.id).pluginId,
        key,
        value
      );
    },
  },
  'plugin-runtime:navigation:open-route': {
    permission: 'navigation.open',
    handler: (event, route: string) => {
      pluginHost.getHostServices().navigation.openRoute(route);
    },
  },
  'plugin-runtime:navigation:open-page': {
    permission: 'ui.contribute',
    handler: (event, pageId: string, pageTarget?: string) => {
      const { pluginId } = getSenderPluginContext(event.sender.id);
      if (
        typeof pageId !== 'string' ||
        (pageTarget !== undefined && (typeof pageTarget !== 'string' || pageTarget.length > 256))
      ) {
        throw new PluginApiError('INVALID_INPUT', 'Invalid plugin page target');
      }
      const target = pluginHost.resolvePluginPageTarget(pluginId, pageId, 'main');
      if (target.mode !== 'main')
        throw new PluginApiError('INVALID_INPUT', 'Plugin page is unavailable in the main window');
      const query = pageTarget ? '?' + new URLSearchParams({ pluginTarget: pageTarget }) : '';
      pluginHost
        .getHostServices()
        .navigation.openRoute(getPluginPageRoutePath(pluginId, pageId) + query);
    },
  },
  'plugin-runtime:commands:execute': {
    permission: 'commands.execute',
    handler: (event, commandId: string, payload?: unknown) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost
        .getCommandRouter()
        .execute(context.pluginId, commandId, payload, { source: 'internal' });
    },
  },
  'plugin-runtime:commands:register': {
    permission: 'commands.execute',
    handler: (event, commandId: string) => {
      pluginHost.registerPluginCommandRuntime(event.sender.id, commandId);
    },
  },
  'plugin-runtime:commands:progress': {
    permission: 'commands.execute',
    handler: (event, requestId: string, update: unknown) =>
      pluginHost.reportCommandProgress(event.sender.id, requestId, update),
  },
  'plugin-runtime:commands:respond': {
    permission: 'commands.execute',
    handler: (event, requestId: string, result) => {
      pluginHost.resolvePluginCommandResult(event.sender.id, { requestId, ...result });
    },
  },
  'plugin-runtime:ui:get-pages': {
    permission: 'ui.contribute',
    handler: () => pluginHost.listPages(),
  },
  'plugin-runtime:ui:get-theme': {
    handler: (event) => {
      getSenderPluginContext(event.sender.id);
      return toPluginThemeDescriptor(appConfigManager.getCachedConfig().appearance.theme);
    },
  },
  'plugin-runtime:system:get-capabilities': {
    permission: 'system.notifications',
    handler: () => pluginHost.getHostServices().system.getCapabilities(),
  },
  'plugin-runtime:system:show-notification': {
    permission: 'system.notifications',
    handler: async (event, payload) => {
      await pluginHost.getHostServices().system.showNotification(payload);
    },
  },
  'plugin-runtime:system:show-in-app-notification': {
    permission: 'system.notifications',
    handler: async (event, payload) => {
      pluginHost.getHostServices().system.showInAppNotification(payload);
    },
  },
  'plugin-runtime:system:open-external': {
    permission: 'navigation.open',
    handler: (_event, url: string) => pluginHost.getHostServices().system.openExternal(url),
  },
  'plugin-runtime:logger:info': {
    permission: 'observability.logs',
    handler: (event, message: string, meta?: unknown) => {
      const context = getSenderPluginContext(event.sender.id);
      if (!pluginHost.getQuotaService().allowLog(context.pluginId)) {
        throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_LOG_QUOTA');
      }
      pluginHost.getHostServices().observability.info(context.pluginId, message, meta);
    },
  },
  'plugin-runtime:logger:error': {
    permission: 'observability.logs',
    handler: (event, message: string, meta?: unknown) => {
      const context = getSenderPluginContext(event.sender.id);
      if (!pluginHost.getQuotaService().allowLog(context.pluginId)) {
        throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_LOG_QUOTA');
      }
      pluginHost.getHostServices().observability.error(context.pluginId, message, meta);
    },
  },
  'plugin-runtime:network:fetch': {
    permission: 'network.fetch',
    handler: (event, input) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getHostServices().network.fetch(input, context.pluginId);
    },
  },
  'plugin-runtime:autohotkey:status': {
    permission: 'autohotkey.execute',
    handler: ({ sender }) =>
      pluginHost.getHostServices().autoHotkey.getStatus(autoHotkeyOwner(sender.id)),
  },
  'plugin-runtime:autohotkey:pick-interpreter': {
    permission: ['autohotkey.execute', 'system.dialog'],
    handler: ({ sender }) =>
      pluginHost.getHostServices().autoHotkey.pickInterpreter(autoHotkeyOwner(sender.id)),
  },
  'plugin-runtime:autohotkey:start': {
    permission: 'autohotkey.execute',
    handler: ({ sender }, input: AutoHotkeyStartRequest) =>
      pluginHost.getHostServices().autoHotkey.start(autoHotkeyOwner(sender.id), input),
  },
  'plugin-runtime:autohotkey:stop': {
    permission: 'autohotkey.execute',
    handler: ({ sender }, scriptId: string) =>
      pluginHost.getHostServices().autoHotkey.stop(autoHotkeyOwner(sender.id), scriptId),
  },
  'plugin-runtime:process:status': {
    handler: (event, executableId: string) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getHostServices().process.getStatus(context.pluginId, executableId);
    },
  },
  'plugin-runtime:process:ensure-service': {
    permission: ['process.execute', 'network.fetch'],
    handler: (event, executableId: string) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost
        .getHostServices()
        .process.ensureService(context.pluginId, event.sender.id, executableId);
    },
  },
  'plugin-runtime:process:stop-service': {
    permission: 'process.execute',
    handler: (event, executableId: string) => {
      const context = getSenderPluginContext(event.sender.id);
      pluginHost
        .getHostServices()
        .process.services.stopService(context.pluginId, event.sender.id, executableId);
    },
  },
  'plugin-runtime:process:pick-executable': {
    permission: 'system.dialog',
    handler: (event, executableId: string) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getHostServices().process.pickExecutable(context.pluginId, executableId);
    },
  },
  'plugin-runtime:process:run': {
    permission: 'process.execute',
    handler: (event, input) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getHostServices().process.run(context.pluginId, input);
    },
  },
  'plugin-runtime:process:stop': {
    permission: 'process.execute',
    handler: (event) => {
      const context = getSenderPluginContext(event.sender.id);
      pluginHost.getHostServices().process.stopPlugin(context.pluginId);
    },
  },
  'plugin-runtime:files:create-data-grant': {
    handler: (event, accessMode) => {
      const context = getSenderPluginContext(event.sender.id);
      const mode = requireFileAccess(context, accessMode);
      return pluginHost.getHostServices().createPluginDataGrant(context.pluginId, mode);
    },
  },
  'plugin-runtime:files:pick-directory-grant': {
    permission: 'system.dialog',
    handler: (event, accessMode) => {
      const context = getSenderPluginContext(event.sender.id);
      const mode = requireFileAccess(context, accessMode);
      return pluginHost.getHostServices().pickPluginDirectoryGrant(context.pluginId, mode);
    },
  },
  'plugin-runtime:files:revoke': {
    handler: async (event, grantId: string) => {
      const context = getSenderPluginContext(event.sender.id);
      const services = pluginHost.getHostServices();
      const mode = services.files.getAccessMode(context.pluginId, grantId);
      guard.requirePermission(context, mode === 'read' ? 'files.read' : 'files.write');
      await services.revokePluginDataGrant(context.pluginId, grantId);
    },
  },
  'plugin-runtime:files:read': {
    permission: 'files.read',
    handler: async (event, grantId: string, targetPath: string) => {
      const context = getSenderPluginContext(event.sender.id);
      const data = await pluginHost
        .getHostServices()
        .files.read(context.pluginId, grantId, targetPath);
      return data.toString('base64');
    },
  },
  'plugin-runtime:files:write': {
    permission: 'files.write',
    handler: async (event, grantId: string, targetPath: string, bytesBase64: string) => {
      const context = getSenderPluginContext(event.sender.id);
      await pluginHost
        .getHostServices()
        .files.write(context.pluginId, grantId, targetPath, Buffer.from(bytesBase64, 'base64'));
    },
  },
  'plugin-runtime:downloads:direct': {
    permission: 'downloads.manage',
    handler: (event, input) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getHostServices().downloads.download(context.pluginId, input);
    },
  },
  'plugin-runtime:jobs:create': {
    permission: 'jobs.manage',
    handler: (event, kind: string, input: unknown, parentJobId?: string) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getJobService().create(context.pluginId, kind, input, parentJobId);
    },
  },
  'plugin-runtime:jobs:list': {
    permission: 'jobs.manage',
    handler: (event) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getJobService().list(context.pluginId);
    },
  },
  'plugin-runtime:jobs:get': {
    permission: 'jobs.manage',
    handler: (event, id: string) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getJobService().get(context.pluginId, id);
    },
  },
  'plugin-runtime:jobs:update': {
    permission: 'jobs.manage',
    handler: (event, id: string, input: unknown) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getJobService().update(context.pluginId, id, input);
    },
  },
  'plugin-runtime:jobs:cancel': {
    permission: 'jobs.manage',
    handler: (event, id: string) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getJobService().cancel(context.pluginId, id);
    },
  },
  'plugin-runtime:jobs:retry': {
    permission: 'jobs.manage',
    handler: (event, sourceId: string) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getJobService().retry(context.pluginId, sourceId);
    },
  },
  'plugin-runtime:capabilities:list': {
    permission: 'ui.contribute',
    handler: (event) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getCapabilityRouter().list(context.pluginId);
    },
  },
  'plugin-runtime:capabilities:resolve-by-url': {
    permission: 'ui.contribute',
    handler: (event, url: string) => {
      getSenderPluginContext(event.sender.id);
      return pluginHost.getCapabilityRouter().findByUrl(url);
    },
  },
  'plugin-runtime:capabilities:discover': {
    permission: 'commands.execute',
    handler: (event, query) =>
      pluginHost.discoverProviders(getSenderPluginContext(event.sender.id).pluginId, query),
  },
  'plugin-runtime:capabilities:default': {
    permission: 'commands.execute',
    handler: (event, id: string, provider?: string) =>
      pluginHost.setDefaultProvider(getSenderPluginContext(event.sender.id).pluginId, id, provider),
  },
  'plugin-runtime:capabilities:read-grant': {
    permission: 'files.read',
    handler: (event, handle, offset, length) => {
      const owner = getSenderPluginContext(event.sender.id).pluginId;
      return pluginHost.getCapabilityRouter().readGrant(owner, handle, offset, length);
    },
  },
  'plugin-runtime:capabilities:invoke': {
    permission: 'commands.execute',
    handler: (event, input: { capabilityId: string; operation: string; payload?: unknown }) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.invokePluginCapability(context.pluginId, input);
    },
  },
  'plugin-runtime:capabilities:register': {
    handler: (event, capabilityId: string) =>
      pluginHost.registerPluginCapabilityRuntime(event.sender.id, capabilityId),
  },
  'plugin-runtime:capabilities:respond': {
    handler: (event, requestId: string, result) =>
      pluginHost.resolvePluginCapabilityResult(event.sender.id, { requestId, ...result }),
  },
  'plugin-runtime:media:probe': {
    permission: 'media.preview',
    handler: (event, grantId: string, targetPath: string) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getHostServices().media.probe(context.pluginId, grantId, targetPath);
    },
  },
  'plugin-runtime:media:transcode': {
    permission: 'media.transcode',
    handler: (event, input) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost
        .getHostServices()
        .media.transcode(
          context.pluginId,
          input.inputGrantId,
          input.inputPath,
          input.outputGrantId,
          input.outputPath,
          input.options
        );
    },
  },
  'plugin-runtime:media:preview': {
    permission: 'media.preview',
    handler: (
      event,
      url: string,
      mimeType?: string,
      headers?: Record<string, string>,
      credential?: import('@/contracts/plugin_media').PluginCredentialReference
    ) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost
        .getHostServices()
        .media.createPreview(context.pluginId, url, mimeType, headers, credential);
    },
  },
  'plugin-runtime:media:write-tags': {
    permission: 'media.tag',
    handler: (event, grantId: string, targetPath: string, tags) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost
        .getHostServices()
        .media.writeTags(context.pluginId, grantId, targetPath, tags);
    },
  },
  'plugin-runtime:secrets:get': {
    permission: 'secrets.self',
    handler: (event, key: string) => {
      const context = getSenderPluginContext(event.sender.id);
      return pluginHost.getHostServices().secrets.get(context.pluginId, key);
    },
  },
  'plugin-runtime:secrets:set': {
    permission: 'secrets.self',
    handler: async (event, key: string, value: string) => {
      const context = getSenderPluginContext(event.sender.id);
      await pluginHost.getHostServices().secrets.set(context.pluginId, key, value);
    },
  },
  'plugin-runtime:secrets:delete': {
    permission: 'secrets.self',
    handler: async (event, key: string) => {
      const context = getSenderPluginContext(event.sender.id);
      await pluginHost.getHostServices().secrets.delete(context.pluginId, key);
    },
  },
  'plugin-runtime:android:devices:list': {
    handler: (event) =>
      pluginHost.getHostServices().android.listDevices(getSenderPluginContext(event.sender.id)),
  },
  'plugin-runtime:android:sessions:list': {
    handler: (event) =>
      pluginHost.getHostServices().android.listSessions(getSenderPluginContext(event.sender.id)),
  },
  'plugin-runtime:android:sessions:start-mirror': {
    handler: (event, input: unknown) =>
      pluginHost
        .getHostServices()
        .android.startMirror(getSenderPluginContext(event.sender.id), input as never),
  },
  'plugin-runtime:android:sessions:start-audio': {
    handler: (event, input: unknown) =>
      pluginHost
        .getHostServices()
        .android.startAudio(getSenderPluginContext(event.sender.id), input as never),
  },
  'plugin-runtime:android:sessions:start-otg': {
    handler: (event, input: unknown) =>
      pluginHost
        .getHostServices()
        .android.startOtg(getSenderPluginContext(event.sender.id), input as never),
  },
  'plugin-runtime:android:sessions:stop': {
    handler: async (event, sessionId: unknown) => {
      await pluginHost
        .getHostServices()
        .android.stop(getSenderPluginContext(event.sender.id), sessionId as string);
    },
  },
  'plugin-runtime:android:fastboot:list': {
    handler: (event) =>
      pluginHost
        .getHostServices()
        .android.getFastbootDevices(getSenderPluginContext(event.sender.id)),
  },
  'plugin-runtime:android:fastboot:get-vars': {
    handler: (event, serial: unknown, names: unknown) =>
      pluginHost
        .getHostServices()
        .android.getFastbootVars(
          getSenderPluginContext(event.sender.id),
          serial as string,
          names as string[]
        ),
  },
  'plugin-runtime:android:fastboot:reboot': {
    handler: async (event, serial: unknown, target: unknown) => {
      await pluginHost
        .getHostServices()
        .android.fastbootReboot(
          getSenderPluginContext(event.sender.id),
          serial as string,
          target as 'system' | 'bootloader' | undefined
        );
    },
  },
  'plugin-runtime:ftp:profiles:list': {
    permission: 'ftp.profiles.read',
    handler: (event) =>
      pluginHost.getHostServices().ftp.listProfiles(getSenderPluginContext(event.sender.id)),
  },
  'plugin-runtime:ftp:sessions:list': {
    permission: 'ftp.sessions.read',
    handler: (event) =>
      pluginHost.getHostServices().ftp.listSessions(getSenderPluginContext(event.sender.id)),
  },
  'plugin-runtime:ftp:sessions:connect': {
    permission: 'ftp.sessions.connect',
    handler: (event, profileId: unknown) =>
      pluginHost
        .getHostServices()
        .ftp.connect(getSenderPluginContext(event.sender.id), String(profileId)),
  },
  'plugin-runtime:ftp:sessions:disconnect': {
    permission: 'ftp.sessions.connect',
    handler: async (event, sessionId: unknown) => {
      await pluginHost
        .getHostServices()
        .ftp.disconnect(getSenderPluginContext(event.sender.id), String(sessionId));
    },
  },
  'plugin-runtime:ftp:directories:list': {
    permission: 'ftp.directories.read',
    handler: (event, sessionId: unknown, remotePath: unknown) =>
      pluginHost
        .getHostServices()
        .ftp.listRemoteDirectory(
          getSenderPluginContext(event.sender.id),
          String(sessionId),
          String(remotePath)
        ),
  },
  'plugin-runtime:ftp:transfer': {
    permission: 'ftp.transfers.create',
    handler: (event, input: unknown) =>
      pluginHost
        .getHostServices()
        .ftp.transfer(getSenderPluginContext(event.sender.id), input as FtpPluginTransferInput),
  },
};

export function registerPluginHostIpcHandlers(getMainWindow: () => BrowserWindow | null) {
  if (registered) {
    return;
  }

  const requireMain = (event: Electron.IpcMainInvokeEvent) => {
    const host = getMainWindow();
    if (!host || event.sender.id !== host.webContents.id)
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_HOST_ONLY');
    return host;
  };
  ipcMain.handle('desktop:pins', (event, action) => {
    requireTopFrame(event);
    requireMain(event);
    return pluginHost.desktopWindows.manage(action);
  });
  // Dedicated sandboxed preload. Every call is bound to the actual WebContents.
  const desktopHost = (event: Electron.IpcMainInvokeEvent) => {
    requireTopFrame(event);
    pluginHost.desktopWindows.context(event.sender);
    return event.sender;
  };
  ipcMain.handle('desktop:widget-context', (event) =>
    pluginHost.desktopWindows.context(desktopHost(event))
  );
  ipcMain.handle('desktop:widget-command', (event, trigger) =>
    pluginHost.desktopWindows.command(desktopHost(event), trigger)
  );
  ipcMain.handle('desktop:widget-remove', async (event) => {
    await pluginHost.desktopWindows.remove(desktopHost(event));
  });
  ipcMain.handle('desktop:widget-mount', (event, input) =>
    pluginHost.remoteWidgets.mountDesktop(desktopHost(event), input)
  );
  ipcMain.handle('desktop:widget-input', (event, input) =>
    pluginHost.remoteWidgets.send(desktopHost(event), input)
  );
  ipcMain.handle('desktop:widget-asset', (event, id, asset) =>
    pluginHost.remoteWidgets.readAsset(desktopHost(event), id, asset)
  );
  ipcMain.handle('desktop:widget-component', (event, id, node, action) =>
    pluginHost.remoteWidgets.componentAction(desktopHost(event), id, node, action)
  );
  ipcMain.handle('desktop:control', (event, input: unknown) => {
    requireTopFrame(event);
    requireMain(event);
    return pluginHost.desktopControl(event.sender.id, input);
  });
  ipcMain.handle('music:audio:devices:list', (event) => {
    requireMain(event);
    return pluginHost.listMusicAudioDevices();
  });
  ipcMain.handle('music:audio:device:set', (event, deviceId: unknown) => {
    requireMain(event);
    if (deviceId === null) return pluginHost.setMusicAudioDevice(null);
    if (!isMusicAudioDeviceId(deviceId))
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_AUDIO_DEVICE_INVALID');
    return pluginHost.setMusicAudioDevice(deviceId);
  });
  ipcMain.handle('music:audio:dsp:get', (event) => {
    requireMain(event);
    return pluginHost.getMusicDspConfig();
  });
  ipcMain.handle('music:audio:dsp:set', (event, input: unknown) => {
    requireMain(event);
    if (!isMusicDspConfig(input))
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_AUDIO_DSP_INVALID');
    return pluginHost.setMusicDspConfig(input);
  });
  ipcMain.handle('music:audio:engine:get', (event) => {
    requireMain(event);
    return pluginHost.getMusicAudioEngineStatus();
  });
  ipcMain.handle('music:audio:engine:set', (event, mode: unknown) => {
    requireMain(event);
    if (mode !== 'native' && mode !== 'chromium')
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_AUDIO_ENGINE_INVALID');
    return pluginHost.setMusicAudioEngineMode(mode);
  });
  ipcMain.handle('music:sources:list', (event) => {
    requireMain(event);
    return pluginHost.listMusicSources();
  });
  ipcMain.handle('music:sources:auth-state', (event, sourceId: unknown) => {
    requireMain(event);
    if (typeof sourceId !== 'string' || !/^[a-z][a-z0-9-]{1,63}$/.test(sourceId))
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_ID_INVALID');
    return pluginHost.getMusicSourceAuthState(sourceId);
  });
  ipcMain.handle('music:sources:login', (event, sourceId: unknown, method: unknown) => {
    requireMain(event);
    if (typeof sourceId !== 'string' || !/^[a-z][a-z0-9-]{1,63}$/.test(sourceId))
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_ID_INVALID');
    if (method !== undefined && (typeof method !== 'string' || method.length > 64))
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_AUTH_METHOD_INVALID');
    return pluginHost.loginMusicSource(sourceId, method as string | undefined);
  });
  ipcMain.handle('music:sources:logout', (event, sourceId: unknown) => {
    requireMain(event);
    if (typeof sourceId !== 'string' || !/^[a-z][a-z0-9-]{1,63}$/.test(sourceId))
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_ID_INVALID');
    return pluginHost.logoutMusicSource(sourceId);
  });
  ipcMain.handle('music:library:import', (event) =>
    pluginHost.importMusicFiles(requireMain(event))
  );
  ipcMain.handle('music:library:list', (event) => {
    requireMain(event);
    return pluginHost.music.listLocalSongs();
  });
  ipcMain.handle('music:collections:get', (event) => {
    requireMain(event);
    return pluginHost.music.collections.snapshot();
  });
  ipcMain.handle('music:collections:update', async (event, request) => {
    requireMain(event);
    const snapshot = pluginHost.music.collections.update(request);
    await pluginHost.music.saveLibrary();
    return snapshot;
  });
  ipcMain.handle('music:queue:update', (event, request) => {
    requireMain(event);
    return pluginHost.music.updateQueue(request);
  });
  ipcMain.handle(
    'music:sources:search',
    (event, sourceId: unknown, query: unknown, page?: unknown) => {
      requireMain(event);
      if (
        typeof sourceId !== 'string' ||
        !/^[a-z][a-z0-9-]{1,63}$/.test(sourceId) ||
        typeof query !== 'string' ||
        query.length > 512
      )
        throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_SEARCH_INVALID');
      const raw = page && typeof page === 'object' ? (page as Record<string, unknown>) : {};
      const limit = Number(raw.limit ?? 30);
      const offset = Number(raw.offset ?? 0);
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 100 ||
        !Number.isInteger(offset) ||
        offset < 0
      )
        throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_PAGE_INVALID');
      return pluginHost.searchMusicSource(sourceId, query, { limit, offset });
    }
  );
  ipcMain.handle('music:sources:history', (event, sourceId, view) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.music.service.getHistory(sourceId, view);
  });
  ipcMain.handle('music:sources:comments', (event, song, query) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.music.service.listComments(song, query);
  });
  ipcMain.handle('music:sources:comment-mutation', (event, song, change) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.music.service.mutateComment(song, change);
  });
  const musicSections = new Set([
    'playlists',
    'recommend',
    'explore',
    'albums',
    'favorites',
    'recent',
    'cloud',
    'daily',
    'daily-playlists',
    'heart',
  ]);
  const musicCollectionKinds = new Set([
    'playlist',
    'favorites',
    'album',
    'recent',
    'cloud',
    'daily',
    'heart',
  ]);
  ipcMain.handle(
    'music:sources:collections',
    (event, sourceId: unknown, section: unknown, page?: unknown) => {
      requireMain(event);
      if (
        typeof sourceId !== 'string' ||
        !/^[a-z][a-z0-9-]{1,63}$/.test(sourceId) ||
        typeof section !== 'string' ||
        !musicSections.has(section)
      )
        throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_COLLECTIONS_INVALID');
      const raw = page && typeof page === 'object' ? (page as Record<string, unknown>) : {};
      const limit = Number(raw.limit ?? 50);
      const offset = Number(raw.offset ?? 0);
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 100 ||
        !Number.isInteger(offset) ||
        offset < 0
      )
        throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_PAGE_INVALID');
      return pluginHost.listMusicSourceCollections(
        sourceId,
        section as import('@/contracts/music').MusicSourceSection,
        { limit, offset }
      );
    }
  );
  ipcMain.handle(
    'music:sources:collection-detail',
    (event, sourceId: unknown, collectionId: unknown, kind: unknown, page?: unknown) => {
      requireMain(event);
      if (
        typeof sourceId !== 'string' ||
        !/^[a-z][a-z0-9-]{1,63}$/.test(sourceId) ||
        typeof collectionId !== 'string' ||
        !collectionId.trim() ||
        collectionId.length > 128 ||
        typeof kind !== 'string' ||
        !musicCollectionKinds.has(kind)
      )
        throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_COLLECTION_DETAIL_INVALID');
      const raw = page && typeof page === 'object' ? (page as Record<string, unknown>) : {};
      const limit = Number(raw.limit ?? 200);
      const offset = Number(raw.offset ?? 0);
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 1000 ||
        !Number.isInteger(offset) ||
        offset < 0
      )
        throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_PAGE_INVALID');
      return pluginHost.getMusicSourceCollectionDetail(
        sourceId,
        collectionId,
        kind as import('@/contracts/music').MusicSourceCollectionKind,
        { limit, offset }
      );
    }
  );
  ipcMain.handle('music:sources:favorite', (event, sourceId: unknown, songId: unknown) => {
    requireMain(event);
    requireTopFrame(event);
    if (
      typeof sourceId !== 'string' ||
      !/^[a-z][a-z0-9-]{1,63}$/.test(sourceId) ||
      typeof songId !== 'string' ||
      !songId.trim() ||
      songId.length > 256
    )
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_SONG_INVALID');
    return pluginHost.getMusicSourceFavorite(sourceId, songId);
  });
  ipcMain.handle('music:sources:mutate', (event, song: unknown, change: unknown) => {
    requireMain(event);
    requireTopFrame(event);
    if (!song || typeof song !== 'object' || !change || typeof change !== 'object')
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_MUTATION_INVALID');
    const { action, playlistId, liked } = change as Record<string, unknown>;
    const track = song as import('@/contracts/music').MusicSong;
    if (action === 'setFavorite' && typeof liked === 'boolean')
      return pluginHost.mutateMusicSourceCollection(track, { action, liked });
    if (
      action === 'addToPlaylist' &&
      typeof playlistId === 'string' &&
      playlistId.trim() &&
      playlistId.length <= 128
    )
      return pluginHost.mutateMusicSourceCollection(track, { action, playlistId });
    throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_MUTATION_INVALID');
  });
  ipcMain.handle('music:sources:lyrics', (event, song: unknown) => {
    requireMain(event);
    if (!song || typeof song !== 'object')
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_SOURCE_SONG_INVALID');
    return pluginHost.getMusicLyrics(song as never);
  });
  ipcMain.handle('music:cover:data-url', (event, url: unknown) => {
    requireMain(event);
    if (typeof url !== 'string' || !url.trim() || url.length > 2048) {
      return null;
    }
    return pluginHost.readMusicCoverDataUrl(url);
  });
  ipcMain.handle('music:playback:play-song', (event, song, quality) => {
    requireMain(event);
    return pluginHost.playMusicSong(song, quality);
  });
  ipcMain.handle('music:playback:command', (event, action: unknown) => {
    requireMain(event);
    if (!['play', 'pause', 'stop', 'dispose', 'getState'].includes(String(action)))
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_PLAYBACK_ACTION_INVALID');
    return pluginHost.commandMusicPlayback(
      action as 'play' | 'pause' | 'stop' | 'dispose' | 'getState'
    );
  });
  ipcMain.handle('music:playback:seek', (event, position: unknown) => {
    requireMain(event);
    if (typeof position !== 'number' || !Number.isFinite(position) || position < 0)
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_PLAYBACK_POSITION_INVALID');
    return pluginHost.seekMusicPlayback(position);
  });
  ipcMain.handle('music:playback:volume', (event, volume: unknown) => {
    requireMain(event);
    if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > 1)
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_PLAYBACK_VOLUME_INVALID');
    return pluginHost.setMusicVolume(volume);
  });
  ipcMain.handle('music:playback:muted', (event, muted: unknown) => {
    requireMain(event);
    if (typeof muted !== 'boolean')
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_PLAYBACK_MUTED_INVALID');
    return pluginHost.setMusicMuted(muted);
  });
  ipcMain.handle('music:playback:quality', (event, quality: unknown) => {
    requireMain(event);
    if (!['standard', 'high', 'lossless', 'hires'].includes(String(quality)))
      throw new PluginApiError('INVALID_INPUT', 'MUSIC_QUALITY_INVALID');
    return pluginHost.setMusicQuality(quality as import('@/contracts/music').MusicAudioQuality);
  });
  ipcMain.handle('music:playback:state', (event) => {
    requireMain(event);
    return pluginHost.getMusicPlaybackState();
  });
  ipcMain.on('plugin-host:network-state', (event, online) => {
    if (event.sender.id === getMainWindow()?.webContents.id && typeof online === 'boolean') {
      emitPluginDomainEvent({ name: 'network.changed', data: { online } });
    }
  });
  ipcMain.handle('plugin-host:get-summary', async () => pluginHost.getHostSummary());
  ipcMain.handle('plugin-host:prepare-development-demo', async (event) => {
    const mainWindow = getMainWindow();
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id)
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_DEVELOPMENT_DEMO_HOST_ONLY');
    return pluginHost.prepareDevelopmentDemo();
  });
  ipcMain.handle('plugin-host:list-plugins', async () => pluginHost.listPlugins());
  const validLogPluginId = (value: unknown): value is string =>
    typeof value === 'string' && /^[a-z0-9][a-z0-9.-]{0,199}$/.test(value);
  const invalidLogQuery = () => new PluginApiError('INVALID_INPUT', 'PLUGIN_LOG_QUERY_INVALID');
  ipcMain.handle('plugin-host:list-runtime-log-dates', (event, pluginId: unknown) => {
    requireMain(event);
    requireTopFrame(event);
    if (!validLogPluginId(pluginId)) throw invalidLogQuery();
    return pluginHost.listRuntimeLogDates(pluginId);
  });
  ipcMain.handle('plugin-host:list-runtime-logs', (event, input: unknown) => {
    requireMain(event);
    requireTopFrame(event);
    if (!input || typeof input !== 'object') throw invalidLogQuery();
    const query = input as PluginRuntimeLogQuery;
    const { pluginId, date, before, level, search, live } = query;
    if (
      !validLogPluginId(pluginId) ||
      typeof date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      (before !== undefined && (typeof before !== 'string' || before.length > 100)) ||
      (level !== undefined && !isPluginLogLevel(level)) ||
      (search !== undefined && (typeof search !== 'string' || search.length > 500)) ||
      (live !== undefined &&
        (!live ||
          typeof live.segment !== 'string' ||
          live.segment.length > 60 ||
          !Number.isSafeInteger(live.offset) ||
          live.offset < 0 ||
          before !== undefined))
    ) {
      throw invalidLogQuery();
    }
    return pluginHost.listRuntimeLogs(query);
  });
  ipcMain.handle('plugin-host:list-pages', async () => pluginHost.listPages());
  ipcMain.handle('plugin-host:list-contributions', async () => pluginHost.listContributions());
  ipcMain.handle('plugin-host:list-splash-animations', async () =>
    pluginHost.listSplashAnimations()
  );
  ipcMain.handle('plugin-host:browser-directory', async () => pluginHost.listBrowserDirectory());
  ipcMain.handle(
    'plugin-host:browser-action',
    async (_event, bindingId: string, context: Record<string, unknown>) =>
      pluginHost.executeBrowserAction(bindingId, context)
  );
  ipcMain.handle(
    'plugin-host:browser-handoff:prepare',
    async (_event, pluginId: string, bindingId: string, ttlMs?: number) =>
      pluginHost.browserHandoffs.prepare(pluginId, bindingId, ttlMs)
  );
  ipcMain.handle(
    'plugin-host:browser-handoff:transition',
    async (
      _event,
      id: string,
      status: 'confirmed' | 'rejected' | 'expired' | 'recovery-required',
      result?: unknown
    ) => pluginHost.browserHandoffs.transition(id, status, result)
  );
  ipcMain.handle('plugin-host:browser-handoff:recover', async (_event, id: string) =>
    pluginHost.browserHandoffs.recover(id)
  );
  ipcMain.handle('browser-integration:list-pending', (event) => {
    requireMain(event);
    return getBrowserIntegrationService().listPending();
  });
  ipcMain.handle('browser-integration:descriptor', (event) => {
    requireMain(event);
    return createBrowserIntegrationEndpoint();
  });
  ipcMain.handle('browser-integration:list-pairings', (event) => {
    requireMain(event);
    return getBrowserIntegrationService().listPairings();
  });
  ipcMain.handle(
    'browser-integration:approve',
    async (event, requestId: string, workspaceId: string, browserProfile: string) => {
      requireMain(event);
      return getBrowserIntegrationService().approve(requestId, workspaceId, browserProfile);
    }
  );
  ipcMain.handle('browser-integration:revoke', async (event, key) => {
    requireMain(event);
    return getBrowserIntegrationService().revoke(key);
  });
  ipcMain.handle('browser-integration:list-grants', (event, key) => {
    requireMain(event);
    return getBrowserIntegrationService().listGrants(key);
  });
  ipcMain.handle('browser-integration:set-grant', async (event, key, grant) => {
    requireMain(event);
    return getBrowserIntegrationService().setGrant(key, grant);
  });
  ipcMain.handle(
    'browser-integration:set-default-handler',
    async (event, key, trigger, bindingId) => {
      requireMain(event);
      return getBrowserIntegrationService().setDefaultHandler(key, trigger, bindingId);
    }
  );
  ipcMain.handle('plugin-host:list-tray-contributions', (event) => {
    requireTopFrame(event);
    if (!isExtensionWindow(event.sender.id, 'tray')) requireMain(event);
    return pluginHost.listTrayContributions();
  });
  ipcMain.handle('plugin-host:list-audit-events', async (_event, pluginId?: string) =>
    pluginHost.listAuditEvents(pluginId)
  );
  ipcMain.handle('plugin-host:get-plugin-debug-info', async (_event, pluginId: string) =>
    pluginHost.getPluginDebugInfo(pluginId)
  );
  ipcMain.handle('plugin-host:list-extensions', (event, location, context) => {
    if (location === 'main.floating') requireTopFrame(event);
    if (!isExtensionWindow(event.sender.id, location)) requireMain(event);
    return pluginHost.extensionRegistry.list(location, context);
  });
  ipcMain.handle('plugin-host:execute-extension', (event, owner, id, location, context, input) => {
    if (location === 'main.floating') requireTopFrame(event);
    if (!isExtensionWindow(event.sender.id, location)) requireMain(event);
    return pluginHost.extensionRegistry.execute(owner, id, location, context, input);
  });
  for (const [method, channel] of Object.entries(marketplaceManagementChannels)) {
    ipcMain.handle(channel, (event, input) => {
      requireMain(event);
      return pluginHost.marketplace[method as keyof typeof marketplaceManagementChannels](input);
    });
  }
  ipcMain.handle(
    'plugin-host:workflow-list',
    (event, ...args: Parameters<typeof pluginHost.workflows.listDefinitions>) => {
      requireMain(event);
      return pluginHost.workflows.listDefinitions(...args);
    }
  );
  ipcMain.handle(
    'plugin-host:workflow-save',
    (event, ...args: Parameters<typeof pluginHost.workflows.saveDefinition>) => {
      requireMain(event);
      return pluginHost.workflows.saveDefinition(...args);
    }
  );
  ipcMain.handle(
    'plugin-host:workflow-delete',
    (event, ...args: Parameters<typeof pluginHost.workflows.deleteDefinition>) => {
      requireMain(event);
      return pluginHost.workflows.deleteDefinition(...args);
    }
  );
  ipcMain.handle(
    'plugin-host:workflow-validate',
    (event, ...args: Parameters<typeof pluginHost.workflows.validate>) => {
      requireMain(event);
      return pluginHost.workflows.validate(...args);
    }
  );
  ipcMain.handle(
    'plugin-host:workflow-run',
    (event, ...args: Parameters<typeof pluginHost.workflows.run>) => {
      requireMain(event);
      return pluginHost.workflows.run(...args);
    }
  );
  ipcMain.handle(
    'plugin-host:workflow-trial',
    (event, ...args: Parameters<typeof pluginHost.workflows.trial>) => {
      requireMain(event);
      return pluginHost.workflows.trial(...args);
    }
  );
  ipcMain.handle(
    'plugin-host:workflow-cancel',
    (event, ...args: Parameters<typeof pluginHost.workflows.cancel>) => {
      requireMain(event);
      return pluginHost.workflows.cancel(...args);
    }
  );
  ipcMain.handle(
    'plugin-host:workflow-history',
    (event, ...args: Parameters<typeof pluginHost.workflows.listRuns>) => {
      requireMain(event);
      return pluginHost.workflows.listRuns(...args);
    }
  );
  ipcMain.handle(
    'plugin-host:workflow-status',
    (event, ...args: Parameters<typeof pluginHost.workflows.getRun>) => {
      requireMain(event);
      return pluginHost.workflows.getRun(...args);
    }
  );
  ipcMain.handle('plugin-host:runtime-metrics', (event) => {
    requireMain(event);
    return pluginHost.listPluginRuntimeMetrics();
  });
  ipcMain.handle('plugin-host:retry-runtime', (event, id) => {
    requireMain(event);
    return pluginHost.retryPluginRuntime(id);
  });
  ipcMain.handle('plugin-host:stop-playback', (event, id) => {
    requireMain(event);
    return pluginHost.stopPluginPlayback(id);
  });
  ipcMain.handle('plugin-host:runtime-suspension', (event, id, suspended) => {
    requireMain(event);
    return pluginHost.setPluginSuspended(id, suspended);
  });
  ipcMain.handle('plugin-host:state-stats', (event, id) => {
    requireMain(event);
    return pluginHost.backups.getPluginStateStats(id);
  });
  ipcMain.handle('plugin-host:state-export', (event, id) => {
    requireMain(event);
    return pluginHost.backups.exportPluginState(id);
  });
  ipcMain.handle('plugin-host:state-import', async (event, id) => {
    const window = requireMain(event);
    const result = await pluginHost.backups.importPluginState(id);
    if (result) window.webContents.send('plugin-host:settings-changed', id);
    return result;
  });
  ipcMain.handle('plugin-host:state-reset', async (event, id, target) => {
    const window = requireMain(event);
    const result = await pluginHost.backups.resetPluginState(id, target);
    window.webContents.send('plugin-host:settings-changed', id);
    return result;
  });
  ipcMain.handle('plugin-host:uninstall-with-state', (event, id, retention) => {
    requireMain(event);
    return pluginHost.backups.uninstallPluginWithState(id, retention);
  });
  ipcMain.handle('plugin-host:get-plugin-settings', (event, pluginId, scope) => {
    requireMain(event);
    return pluginHost.getPluginSettings(pluginId, scope);
  });
  ipcMain.handle('plugin-host:set-plugin-setting', (event, pluginId, key, value, scope) => {
    requireMain(event);
    return pluginHost.setPluginSetting(pluginId, key, value, scope);
  });
  ipcMain.handle('plugin-host:reset-plugin-setting', (event, pluginId, key, scope) => {
    requireMain(event);
    return pluginHost.resetPluginSetting(pluginId, key, scope);
  });
  ipcMain.handle('plugin-host:get-permission-copy', async () => pluginHost.getPermissionCopy());
  ipcMain.handle('plugin-host:list-jobs', async (_event, pluginId: string) =>
    pluginHost.listPluginJobs(pluginId)
  );
  ipcMain.handle('plugin-host:list-native-runtimes', async () => pluginHost.listNativeRuntimes());
  ipcMain.handle(
    'plugin-host:control-native-window',
    async (
      event,
      pluginId: string,
      action: import('@/contracts/native_runtime').NativeWindowAction
    ) => pluginHost.controlNativeWindow(event.sender.id, pluginId, action)
  );
  ipcMain.handle('plugin-host:open-plugin-window', (_event, pluginId: string, windowId: string) =>
    pluginHost.openPluginWindow(pluginId, windowId)
  );
  ipcMain.handle(
    'plugin-host:resolve-plugin-page-target',
    (_event, pluginId: string, pageId: string, preference) =>
      pluginHost.resolvePluginPageTarget(pluginId, pageId, preference)
  );
  ipcMain.handle('plugin-host:open-native-window', (event, pluginId: string) => {
    requireMain(event);
    return pluginHost.openNativeWindow(pluginId);
  });
  ipcMain.handle('plugin-host:stop-native-runtime', async (_event, pluginId: string) =>
    pluginHost.stopNativeRuntime(pluginId)
  );
  ipcMain.handle('plugin-host:execute-command', (event, pluginId, commandId, payload) => {
    requireMain(event);
    return pluginHost.executePluginCommand(pluginId, commandId, payload);
  });
  ipcMain.handle(
    'plugin-host:execute-tray-command',
    (event, ...args: Parameters<typeof pluginHost.executeTrayCommand>) => {
      requireTopFrame(event);
      if (!isExtensionWindow(event.sender.id, 'tray'))
        throw new PluginApiError('PERMISSION_DENIED', 'TRAY_WINDOW_ONLY');
      if (typeof args[0] !== 'string' || typeof args[1] !== 'string' || args.length > 3)
        throw new PluginApiError('INVALID_INPUT', 'Invalid tray request');
      return pluginHost.executeTrayCommand(...args);
    }
  );
  ipcMain.handle('plugin-host:execute-menu', (event, pluginId, menuId, context) => {
    requireMain(event);
    return pluginHost.executeMenuCommand(pluginId, menuId, context);
  });
  const remoteHost = (event: Electron.IpcMainInvokeEvent) => {
    requireTopFrame(event);
    return pluginHost.getPageHostWebContents(event.sender.id);
  };
  ipcMain.handle('plugin-host:remote-ui:page', (event, input) =>
    pluginHost.remoteWidgets.mountPage(remoteHost(event), input)
  );
  ipcMain.handle('plugin-host:remote-ui:mount', (event, input) =>
    pluginHost.remoteWidgets.mount(remoteHost(event), input)
  );
  ipcMain.handle('plugin-host:remote-ui:input', (event, input) =>
    pluginHost.remoteWidgets.send(remoteHost(event), input)
  );
  ipcMain.handle('plugin-host:remote-ui:asset', (event, sessionId, asset) =>
    pluginHost.remoteWidgets.readAsset(remoteHost(event), sessionId, asset)
  );
  ipcMain.handle('plugin-host:remote-ui:component-action', (event, sessionId, id, action) =>
    pluginHost.remoteWidgets.componentAction(remoteHost(event), sessionId, id, action)
  );
  ipcMain.handle('plugin-host:remote-ui:motion-project', (event, sessionId, nodeId, request) => {
    requireTopFrame(event);
    return pluginHost.remoteWidgets.motionProject(
      requireMain(event).webContents,
      sessionId,
      nodeId,
      request
    );
  });
  ipcMain.handle('plugin-host:mount-widget', (event, input) =>
    pluginHost.mountWidget(requireMain(event), input)
  );
  ipcMain.handle('plugin-host:widget-bounds', (event, input) =>
    pluginHost.updateWidgetBounds(requireMain(event), input)
  );
  ipcMain.handle('plugin-host:unmount-widget', (event, instanceId) =>
    pluginHost.unmountWidget(requireMain(event), instanceId)
  );
  ipcMain.handle(
    'plugin-host:widget-visibility',
    (event, pluginId, widgetId, instanceId, visible) =>
      pluginHost.widgetVisibility(requireMain(event), pluginId, widgetId, instanceId, visible)
  );
  ipcMain.handle(
    'plugin-host:execute-widget',
    (event, pluginId, widgetId, instanceId, trigger, size, actionId) => {
      requireMain(event);
      return pluginHost.executeWidgetCommand(
        pluginId,
        widgetId,
        instanceId,
        trigger,
        size,
        actionId
      );
    }
  );
  ipcMain.handle(
    'plugin-host:install-package',
    async (_event, packageName: string, approvedPermissions?: PluginPermission[]) =>
      pluginHost.installPluginFromPackage(packageName, approvedPermissions)
  );
  ipcMain.handle(
    'plugin-host:register-local',
    async (_event, inputPath: string, approvedPermissions?: PluginPermission[]) =>
      pluginHost.registerLocalPlugin(inputPath, approvedPermissions)
  );
  ipcMain.handle('plugin-host:check-local-updates', (event) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.checkLocalPluginUpdates();
  });
  ipcMain.handle('plugin-host:pick-local-path', () => pluginHost.pickLocalPluginPath());
  ipcMain.handle('plugin-host:pick-zip', (event) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.pickPluginZip();
  });
  ipcMain.handle('plugin-host:install-zip', (event, inputPath: string) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.installFromZip(inputPath);
  });
  ipcMain.handle(
    'plugin-host:approve-permissions',
    async (_event, pluginId: string, approvedPermissions: PluginPermission[]) =>
      pluginHost.approvePermissions(pluginId, approvedPermissions)
  );
  ipcMain.handle('plugin-host:install-git', async (event, input) => {
    requireMain(event);
    requireTopFrame(event);
    const { url, ref, refType, approvedPermissions } = input;
    return pluginHost.installFromGit({ url, ref, refType, approvedPermissions });
  });
  ipcMain.handle(
    'plugin-host:install-marketplace',
    async (_event, marketplaceId: string, pluginId: string, approvedPermissions) =>
      pluginHost.installFromMarketplace(marketplaceId, pluginId, approvedPermissions)
  );
  ipcMain.handle(
    'plugin-host:update',
    async (_event, pluginId: string, approvedPermissions?: PluginPermission[]) =>
      pluginHost.updatePlugin(pluginId, approvedPermissions)
  );
  ipcMain.handle('plugin-host:rollback', async (_event, pluginId: string) =>
    pluginHost.rollbackPlugin(pluginId)
  );
  ipcMain.handle('plugin-host:uninstall', async (_event, pluginId: string) =>
    pluginHost.uninstallPlugin(pluginId)
  );
  ipcMain.handle('plugin-host:dev-sessions:list', (event) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.listDevSessions();
  });
  ipcMain.handle('plugin-host:dev-sessions:connect', (event, session) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.connectDevSession(session);
  });
  ipcMain.handle('plugin-host:dev-sessions:connect-file', (event, rootPath: string) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.connectDevSessionFromFile(rootPath);
  });
  ipcMain.handle('plugin-host:dev-sessions:disconnect', (event, pluginId: string) => {
    requireMain(event);
    requireTopFrame(event);
    return pluginHost.disconnectDevSession(pluginId);
  });
  ipcMain.handle('plugin-host:marketplaces:list', async () => pluginHost.listMarketplaces());
  ipcMain.handle('plugin-host:marketplaces:refresh', async (_event, input) =>
    pluginHost.refreshMarketplace(input)
  );
  ipcMain.handle('plugin-host:marketplaces:search', async (_event, query: string) =>
    pluginHost.searchMarketplace(query)
  );
  ipcMain.handle('plugin-host:enable', async (_event, pluginId: string) =>
    pluginHost.enablePluginFromManager(pluginId)
  );
  ipcMain.handle('plugin-host:disable', async (_event, pluginId: string) =>
    pluginHost.disablePlugin(pluginId)
  );
  ipcMain.handle(
    'plugin-host:mount-page',
    async (event, pluginId: string, pageId: string, bounds, knowledgeEditor) =>
      pluginHost.mountPageForSender(event.sender.id, pluginId, pageId, bounds, knowledgeEditor)
  );
  ipcMain.handle('plugin-host:mount-knowledge-editor', async (event, input) => {
    const mainWindow = getMainWindow();
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id)
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_HOST_ONLY');
    return pluginHost.mountKnowledgeEditor(input);
  });
  ipcMain.handle('plugin-host:issue-knowledge-editor-session-token', (event) => {
    requireMain(event);
    return pluginHost.issueKnowledgeEditorSessionToken();
  });
  ipcMain.handle(
    'plugin-host:update-knowledge-editor-view',
    async (event, mountId: string, bounds, visible: boolean) => {
      const mainWindow = getMainWindow();
      if (!mainWindow || event.sender.id !== mainWindow.webContents.id)
        throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_HOST_ONLY');
      return pluginHost.updateKnowledgeEditorView(mountId, bounds, visible);
    }
  );
  ipcMain.handle('plugin-host:unmount-knowledge-editor', async (event, mountId: string) => {
    const mainWindow = getMainWindow();
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id)
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_HOST_ONLY');
    return pluginHost.unmountKnowledgeEditor(mountId);
  });
  ipcMain.handle('plugin-host:get-knowledge-editor-dirty', async (event, mountId: string) => {
    const mainWindow = getMainWindow();
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id)
      throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_HOST_ONLY');
    return pluginHost.getKnowledgeEditorDirty(mountId);
  });
  ipcMain.handle(
    'plugin-host:get-knowledge-editor-session-state',
    async (event, remoteSessionId: string) => {
      const mainWindow = getMainWindow();
      if (!mainWindow || event.sender.id !== mainWindow.webContents.id)
        throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_HOST_ONLY');
      return pluginHost.getKnowledgeEditorSessionState(remoteSessionId);
    }
  );
  ipcMain.handle(
    'plugin-host:request-knowledge-editor-close',
    async (event, remoteSessionId: string) => {
      const mainWindow = getMainWindow();
      if (!mainWindow || event.sender.id !== mainWindow.webContents.id)
        throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_HOST_ONLY');
      return pluginHost.requestKnowledgeEditorClose(remoteSessionId);
    }
  );
  ipcMain.handle(
    'plugin-host:force-close-knowledge-editor',
    async (event, remoteSessionId: string) => {
      const mainWindow = getMainWindow();
      if (!mainWindow || event.sender.id !== mainWindow.webContents.id)
        throw new PluginApiError('PERMISSION_DENIED', 'KNOWLEDGE_EDITOR_HOST_ONLY');
      return pluginHost.forceCloseKnowledgeEditor(remoteSessionId);
    }
  );
  ipcMain.handle('plugin-host:update-page-bounds', async (event, bounds) =>
    pluginHost.updateMountedPageBoundsForSender(event.sender.id, bounds)
  );
  ipcMain.handle('host-overlay:present', (event, state) =>
    pluginHost.presentHostOverlay(event.sender.id, state)
  );
  ipcMain.handle('host-overlay:publish', (event, state) =>
    pluginHost.publishHostOverlayState(event.sender.id, state)
  );
  ipcMain.handle('host-overlay:ready', (event) => pluginHost.hostOverlayReady(event.sender.id));
  ipcMain.handle('host-overlay:finish', (event) => pluginHost.finishHostOverlay(event.sender.id));
  ipcMain.handle('host-overlay:dispatch', (event, action) =>
    pluginHost.dispatchHostOverlayAction(event.sender.id, action)
  );
  ipcMain.handle('plugin-host:unmount-page', async (event, pluginId?: string) =>
    pluginHost.unmountPageForSender(event.sender.id, pluginId)
  );
  ipcMain.handle(
    'plugin-host:open-devtools',
    (event, ...[pluginId, pageId, point]: Parameters<typeof pluginHost.openDevTools>) => {
      requireMain(event);
      requireTopFrame(event);
      if (
        typeof pluginId !== 'string' ||
        typeof pageId !== 'string' ||
        (point !== undefined &&
          (!point ||
            !Number.isSafeInteger(point.x) ||
            !Number.isSafeInteger(point.y) ||
            point.x < 0 ||
            point.y < 0))
      ) {
        throw new PluginApiError('INVALID_INPUT', 'PLUGIN_DEVTOOLS_TARGET_INVALID');
      }
      return pluginHost.openDevTools(pluginId, pageId, point);
    }
  );

  for (const channel of runtimeExtensionChannels) {
    runtimeRoutes[channel] = {
      handler: (event, ...args) => pluginHost.runtimeExtension(event.sender.id, channel, args),
    };
  }
  const { dispatch, physical } = createRuntimeDispatch(
    runtimeRoutes,
    getSenderPluginContext,
    guard
  );
  pluginHost.setWorkerDispatch?.(dispatch);
  for (const channel of Object.keys(runtimeRoutes)) ipcMain.handle(channel, physical(channel));

  // Job event bridging requires the database and installed-plugin registry;
  // it is attached later in pluginHost.initialize() after dbManager.initialize().
  androidAdbService.onDevicesChanged(broadcastPluginDevices);
  androidScrcpyService.onSessionEvent(broadcastPluginSession);

  ipcMain.on('plugin-host:navigate-complete', () => {
    const mainWindow = getMainWindow();
    if (mainWindow) {
      void pluginHost.unmountPage().catch((error) => {
        pluginHost.getHostServices().observability.error('Plugin page cleanup failed', error);
      });
    }
  });

  registered = true;
}
