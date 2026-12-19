import { BrowserWindow, dialog, shell } from 'electron';
import path from 'node:path';
import { dbManager } from '../../core/database';
import type { FileGrant } from '@/contracts/plugin_media';
import type { PluginCapabilitySummary } from '@/contracts/plugin_host';
import type { NotificationPayload } from '@/contracts/notification';
import { showNotification } from '../windows';
import { NetworkService } from './services/network_service';
import { FileGrantService } from './services/file_grant_service';
import { PluginProcessService, type PluginProcessRecord } from './services/process_service';
import { DownloadsService } from './services/downloads_service';
import { MediaService } from './services/media_service';
import { SecretService } from './services/secret_service';
import { redactPluginLogMeta } from './security_guards';
import { AndroidHostService } from './android_service';
import { PluginQuotaService } from './quota';
import { PluginCommandRouter } from './command_router';
import { CapabilityRouter } from './capability_router';
import { PluginApiError } from './plugin_api_error';
import { WorkspaceService, type WorkspaceDatabase } from './services/workspace_service';
import { StorageService, type PluginStateDatabase } from './services/plugin_state';
import { PluginSettingsService } from './services/plugin_state_settings';

// JsDatabase exposes the native domain methods through an index signature.
const getPluginDatabase = () =>
  dbManager.getDatabase() as unknown as WorkspaceDatabase & PluginStateDatabase;

export class DataService {
  getCapabilities(grants?: readonly string[]): PluginCapabilitySummary['data'] {
    const enabled = (permission: string) => !grants || grants.includes(permission);
    return [
      ...(enabled('data.user.read') ? ['user.read'] : []),
      ...(enabled('data.project.read') ? ['project.read'] : []),
      ...(enabled('data.settings.read') || enabled('settings.self') ? ['settings.read'] : []),
      ...(enabled('data.settings.write') || enabled('settings.self') ? ['settings.write'] : []),
    ];
  }

  private checkPage(offset: number, limit: number) {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw new PluginApiError('INVALID_INPUT', 'Invalid plugin data page');
    }
  }

  async listUsers(offset = 0, limit = 20) {
    this.checkPage(offset, limit);
    const users: { id: number; name: string }[] = await dbManager
      .getDatabase()
      .listUsers(offset, limit);
    return users.map(({ id, name }) => ({ id, name }));
  }

  async listProjects(offset = 0, limit = 20) {
    this.checkPage(offset, limit);
    const projects: { id: number; name: string; status: string }[] = await dbManager
      .getDatabase()
      .listProjects(offset, limit);
    return projects.map(({ id, name, status }) => ({ id, name, status }));
  }
}

class NavigationService {
  private mainWindow: BrowserWindow | null = null;

  setMainWindow(mainWindow: BrowserWindow) {
    this.mainWindow = mainWindow;
  }

  openRoute(route: string) {
    this.mainWindow?.webContents.send('plugin-host:navigate', route);
  }

  getCapabilities(): PluginCapabilitySummary['navigation'] {
    return ['route.open'];
  }
}

export class CommandService {
  constructor(private readonly router: PluginCommandRouter) {}

  async executeHost(pluginId: string, commandId: string, payload?: unknown) {
    return this.router.execute(pluginId, commandId, payload);
  }

  async execute(pluginId: string, commandId: string, payload?: unknown) {
    return this.router.execute(pluginId, commandId, payload);
  }

  getCapabilities(): PluginCapabilitySummary['commands'] {
    return ['execute', 'register'];
  }
}

class UiService {
  getCapabilities(): PluginCapabilitySummary['ui'] {
    return ['pages', 'widgets', 'menus', 'shortcuts'];
  }
}

class SystemService {
  async pickLocalPluginPath(): Promise<string | null> {
    const result = await dialog.showOpenDialog({
      title: '选择插件目录或清单文件',
      properties: ['openFile', 'openDirectory'],
      filters: [{ name: 'Plugin manifest', extensions: ['json'] }],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    return result.filePaths[0];
  }

  async openExternal(url: string) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_EXTERNAL_URL_INVALID');
    }
    await shell.openExternal(url);
  }

  async showNotification(payload: NotificationPayload): Promise<void> {
    await showNotification(payload);
  }

  getCapabilities(): PluginCapabilitySummary['system'] {
    return ['dialog.open', 'external.open', 'notifications', 'clipboard', 'shortcuts'];
  }
}

class ObservabilityService {
  info(pluginId: string, message: string, meta?: unknown) {
    console.log('[plugin-info]', pluginId, message, redactPluginLogMeta(meta ?? ''));
  }

  error(pluginId: string, message: string, meta?: unknown) {
    console.error('[plugin-error]', pluginId, message, redactPluginLogMeta(meta ?? ''));
  }

  getCapabilities(): PluginCapabilitySummary['observability'] {
    return ['logger.info', 'logger.error'];
  }
}

export class HostServiceRegistry {
  readonly workspace = new WorkspaceService(getPluginDatabase);
  readonly data = new DataService();
  readonly storage: StorageService;
  readonly settings = new PluginSettingsService(getPluginDatabase, this.workspace);
  readonly navigation = new NavigationService();
  readonly quota = new PluginQuotaService();
  readonly commandRouter = new PluginCommandRouter();
  readonly commands: CommandService;
  readonly capabilities = new CapabilityRouter();
  readonly ui = new UiService();
  readonly system = new SystemService();
  readonly observability = new ObservabilityService();
  readonly files = new FileGrantService();
  readonly secrets: SecretService;
  readonly network: NetworkService;
  readonly process: PluginProcessService;
  readonly downloads: DownloadsService;
  readonly media: MediaService;
  readonly android: AndroidHostService;
  private readonly pluginDataRoot: string;

  constructor(
    pluginDataRoot = path.join(process.cwd(), 'guyantools-plugin-data'),
    resolveProcessRecord?: (pluginId: string) => PluginProcessRecord | undefined
  ) {
    this.pluginDataRoot = pluginDataRoot;
    this.storage = new StorageService(getPluginDatabase, this.quota.getLimits().storageBytes);
    this.commands = new CommandService(this.commandRouter);
    this.android = new AndroidHostService();
    this.secrets = new SecretService(() => dbManager.getDatabase() as any);
    this.network = new NetworkService(
      (pluginId, key) => this.secrets.get(pluginId, key),
      undefined,
      this.quota
    );
    this.process = new PluginProcessService(
      this.files,
      (pluginId) => resolveProcessRecord?.(pluginId),
      (pluginId, message, meta) => this.observability.info(pluginId, message, meta),
      path.join(pluginDataRoot, 'process-executables.json'),
      async (pluginId, executableId) => {
        const result = await dialog.showOpenDialog({
          title: '选择 ' + executableId + ' 可执行文件',
          properties: ['openFile'],
          filters: [{ name: 'Windows 可执行文件', extensions: ['exe'] }],
        });
        return result.canceled ? null : (result.filePaths[0] ?? null);
      }
    );
    this.downloads = new DownloadsService(this.network, this.files);
    this.media = new MediaService(this.files, undefined, undefined, (pluginId, key) =>
      this.secrets.get(pluginId, key)
    );
  }

  resetPluginQuota(pluginId: string) {
    this.quota.releaseAllJobSlots(pluginId);
    this.quota.resetPlugin(pluginId);
    this.commandRouter.unregisterPlugin(pluginId);
    this.capabilities.unregister(pluginId);
  }

  async createPluginDataGrant(
    pluginId: string,
    accessMode: 'read' | 'write' | 'read-write' = 'read-write'
  ) {
    const grant = this.files.create(pluginId, {
      purpose: 'plugin-data',
      rootPath: path.join(this.pluginDataRoot, pluginId),
      accessMode,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      maxBytes: 512 * 1024 * 1024,
    });
    const db = dbManager.getDatabase() as any;
    if (typeof db.createFileGrant === 'function') {
      await db.createFileGrant({
        id: grant.id,
        pluginId: grant.pluginId,
        purpose: grant.purpose,
        rootPath: grant.rootPath,
        accessMode: grant.accessMode,
        expiresAt: grant.expiresAt,
        maxBytes: grant.maxBytes,
      });
    }
    return grant;
  }

  async revokePluginDataGrant(pluginId: string, grantId: string) {
    const grant = this.files.revoke(pluginId, grantId);
    const db = dbManager.getDatabase() as any;
    if (typeof db.revokeFileGrant === 'function') await db.revokeFileGrant(pluginId, grantId);
    return grant;
  }

  async pickPluginDirectoryGrant(
    pluginId: string,
    accessMode: FileGrant['accessMode'] = 'read-write'
  ) {
    const readOnly = accessMode === 'read';
    const result = await dialog.showOpenDialog({
      title: readOnly ? '选择读取目录' : '选择输出目录',
      properties: readOnly ? ['openDirectory'] : ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const grant = this.files.create(pluginId, {
      purpose: readOnly ? 'plugin-input' : 'plugin-output',
      rootPath: result.filePaths[0],
      accessMode,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      maxBytes: 2 * 1024 * 1024 * 1024,
    });
    const db = dbManager.getDatabase() as any;
    if (typeof db.createFileGrant === 'function')
      await db.createFileGrant({
        id: grant.id,
        pluginId: grant.pluginId,
        purpose: grant.purpose,
        rootPath: grant.rootPath,
        accessMode: grant.accessMode,
        expiresAt: grant.expiresAt,
        maxBytes: grant.maxBytes,
      });
    return grant;
  }

  bindMainWindow(mainWindow: BrowserWindow) {
    this.navigation.setMainWindow(mainWindow);
  }

  getCapabilitySummary(): PluginCapabilitySummary {
    return {
      workspace: ['workspace.current'],
      data: this.data.getCapabilities(),
      storage: this.storage.getCapabilities(),
      navigation: this.navigation.getCapabilities(),
      commands: this.commands.getCapabilities(),
      ui: this.ui.getCapabilities(),
      system: this.system.getCapabilities(),
      observability: this.observability.getCapabilities(),
      network: ['network.fetch'],
      process: ['process.run'],
      downloads: ['downloads.direct'],
      jobs: ['jobs.create', 'jobs.list', 'jobs.update', 'jobs.onEvent'],
      files: [
        'files.createDataGrant',
        'files.pickDirectoryGrant',
        'files.read',
        'files.write',
        'files.revoke',
      ],
      media: ['media.probe', 'media.transcode', 'media.preview', 'media.writeTags'],
      models: [
        'models.listPython',
        'models.installMiniforge',
        'models.createEnvironment',
        'models.installDependencies',
        'models.pickFile',
        'models.startInference',
        'models.cancel',
      ],
      secrets: ['secrets.get', 'secrets.set', 'secrets.delete'],
      android: this.android.getCapabilities(),
    };
  }
}

export { PluginApiError };
