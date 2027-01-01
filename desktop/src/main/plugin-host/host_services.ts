import { app, BrowserWindow, dialog, shell, webContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dbManager } from '../../core/database';
import type { FileGrant } from '@/contracts/plugin_media';
import type { PluginCapabilitySummary } from '@/contracts/plugin_host';
import type { NotificationPayload } from '@/contracts/notification';
import { showNotification } from '../windows';
import { NetworkService } from './services/network_service';
import { createResourceSampler } from './services/resource_sampler';
import { LoopbackServices } from './services/loopback_service';
import { FileGrantService } from './services/file_grant_service';
import { PluginProcessService, type PluginProcessRecord } from './services/process_service';
import { AutoHotkeyService } from './services/autohotkey_service';
import { DownloadsService } from './services/downloads_service';
import { MediaService } from './services/media_service';
import { SecretService } from './services/secret_service';
import { PluginRuntimeLogs } from './runtime_logs';
import { AndroidHostService } from './android_service';
import { FtpHostService } from './services/ftp_service';
import { PluginQuotaService } from './quota';
import { PluginCommandRouter } from './command_router';
import { CapabilityRouter } from './capability_router';
import { PluginApiError } from './plugin_api_error';
import { WorkspaceService, type WorkspaceDatabase } from './services/workspace_service';
import { StorageService, type PluginStateDatabase } from './services/plugin_state';
import { PluginSettingsService } from './services/plugin_state_settings';
import { PluginSshService } from './services/ssh_service';
import { KnowledgeHostService } from './knowledge_service';
import { TodoHostService } from './todo_service';

// JsDatabase exposes the native domain methods through an index signature.
const getPluginDatabase = () =>
  dbManager.getDatabase() as unknown as WorkspaceDatabase & PluginStateDatabase;

const fileTypes: Record<string, string[]> = {
  'image/*': ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif', 'ico', 'tif', 'tiff'],
  'audio/*': ['mp3', 'wav', 'flac', 'ogg', 'aac', 'm4a', 'opus'],
  'video/*': ['mp4', 'mkv', 'mov', 'avi', 'webm'],
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'text/plain': ['txt'],
  'text/csv': ['csv'],
  'application/json': ['json'],
  'application/pdf': ['pdf'],
};

function remoteFileFilters(accept: string) {
  const extensions = new Set(
    accept
      .toLowerCase()
      .split(',')
      .flatMap((entry) => {
        const type = entry.trim();
        return /^\.[a-z0-9][a-z0-9_-]{0,15}$/.test(type)
          ? [type.slice(1)]
          : Object.hasOwn(fileTypes, type)
            ? fileTypes[type]
            : [];
      })
  );
  return extensions.size
    ? [
        { name: '可选文件', extensions: [...extensions] },
        { name: '所有文件', extensions: ['*'] },
      ]
    : undefined;
}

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
    return ['pages', 'widgets', 'menus', 'tray', 'shortcuts'];
  }
}

class SystemService {
  readonly getResourceUsage = createResourceSampler();
  private lastLocalPluginDirectory?: string;
  private localPluginDirectoryWrite = Promise.resolve();
  private mainWindow: BrowserWindow | null = null;

  setMainWindow(mainWindow: BrowserWindow) {
    this.mainWindow = mainWindow;
  }

  async pickLocalPluginPath(): Promise<string | null> {
    const stateFile = path.join(app.getPath('userData'), 'last-local-plugin-directory.json');
    const remembered =
      this.lastLocalPluginDirectory ??
      (await readFile(stateFile, 'utf8')
        .then((text): unknown => JSON.parse(text))
        .catch((): undefined => undefined));
    const defaultPath =
      typeof remembered === 'string' &&
      path.isAbsolute(remembered) &&
      (await stat(remembered).catch((): undefined => undefined))?.isDirectory()
        ? remembered
        : undefined;
    const result = await dialog.showOpenDialog({
      title: '选择插件目录或清单文件',
      properties: ['openFile', 'openDirectory'],
      filters: [{ name: 'Plugin manifest', extensions: ['json'] }],
      ...(defaultPath ? { defaultPath } : {}),
    });

    const selected = result.canceled ? undefined : result.filePaths[0];
    if (!selected) return null;

    const selectedEntry = await stat(selected).catch((): undefined => undefined);
    if (selectedEntry) {
      const directory = selectedEntry.isDirectory() ? selected : path.dirname(selected);
      this.lastLocalPluginDirectory = directory;
      this.localPluginDirectoryWrite = this.localPluginDirectoryWrite.then(async () => {
        const temporary = `${stateFile}.${randomUUID()}.tmp`;
        try {
          await writeFile(temporary, JSON.stringify(directory), { flag: 'wx', mode: 0o600 });
          await rename(temporary, stateFile);
        } catch (error) {
          await unlink(temporary).catch((): undefined => undefined);
          console.warn('[plugin-host] Failed to remember the local plugin directory:', error);
        }
      });
      await this.localPluginDirectoryWrite;
    }
    return selected;
  }

  async pickPluginZip(): Promise<string | null> {
    const result = await dialog.showOpenDialog({
      title: '选择 ZIP 插件包',
      properties: ['openFile'],
      filters: [{ name: 'ZIP 插件包', extensions: ['zip'] }],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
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

  showInAppNotification(payload: NotificationPayload): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;
    this.mainWindow.webContents.send('plugin-host:in-app-notification', payload);
  }

  getCapabilities(): PluginCapabilitySummary['system'] {
    return ['dialog.open', 'external.open', 'notifications', 'clipboard', 'shortcuts', 'metrics.read'];
  }
}

class ObservabilityService {
  constructor(private readonly logs: PluginRuntimeLogs) {}

  info(pluginId: string, message: string, meta?: unknown) {
    const entry = this.logs.append(pluginId, 'logger', 'info', message, meta);
    if (entry) console.log('[plugin-info]', pluginId, entry.message, entry.meta ?? '');
  }

  error(pluginId: string, message: string, meta?: unknown) {
    const entry = this.logs.append(pluginId, 'logger', 'error', message, meta);
    if (entry) console.error('[plugin-error]', pluginId, entry.message, entry.meta ?? '');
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
  readonly logs: PluginRuntimeLogs;
  readonly observability: ObservabilityService;
  readonly files = new FileGrantService();
  readonly secrets: SecretService;
  readonly network: NetworkService;
  readonly process: PluginProcessService;
  readonly autoHotkey: AutoHotkeyService;
  readonly loopback = new LoopbackServices();
  readonly downloads: DownloadsService;
  readonly media: MediaService;
  readonly android: AndroidHostService;
  readonly ssh = new PluginSshService();
  readonly ftp: FtpHostService;
  readonly knowledge = new KnowledgeHostService();
  readonly todo = new TodoHostService();
  private readonly pluginDataRoot: string;

  constructor(
    pluginDataRoot = path.join(process.cwd(), 'guyantools-plugin-data'),
    resolveProcessRecord?: (pluginId: string) => PluginProcessRecord | undefined,
    networkWhitelist: () => readonly string[] = () => [],
    networkIpWhitelist: () => readonly string[] = () => [],
    hasUnrestrictedNetworkAccess?: (pluginId: string) => boolean,
    isSyntheticTunAllowed?: (pluginId: string) => boolean
  ) {
    this.pluginDataRoot = pluginDataRoot;
    this.logs = new PluginRuntimeLogs(path.join(pluginDataRoot, '_runtime-logs'));
    this.observability = new ObservabilityService(this.logs);
    this.storage = new StorageService(getPluginDatabase, this.quota.getLimits().storageBytes);
    this.commands = new CommandService(this.commandRouter);
    this.android = new AndroidHostService();
    this.ftp = new FtpHostService(undefined, this.files);
    this.secrets = new SecretService(() => dbManager.getDatabase() as any);
    this.network = new NetworkService(
      (pluginId, key) => this.secrets.get(pluginId, key),
      undefined,
      this.quota,
      undefined,
      {
        allowSyntheticTun: process.platform === 'win32',
        networkWhitelist,
        networkIpWhitelist,
        hasUnrestrictedNetworkAccess,
        isSyntheticTunAllowed,
        isLoopbackServiceAllowed: (pluginId, origin) => this.loopback.ownsOrigin(pluginId, origin),
      }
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
      },
      (pluginId, level, message) => this.logs.append(pluginId, 'process', level, message),
      this.loopback
    );
    this.autoHotkey = new AutoHotkeyService(
      path.join(pluginDataRoot, '_autohotkey'),
      (pluginId) => resolveProcessRecord?.(pluginId),
      async () => {
        const result = await dialog.showOpenDialog({
          title: '选择可信的 AutoHotkey v2 解释器（AutoHotkey64.exe 或 AutoHotkey32.exe）',
          properties: ['openFile'],
          filters: [{ name: 'AutoHotkey v2', extensions: ['exe'] }],
        });
        return result.canceled ? null : (result.filePaths[0] ?? null);
      },
      (pluginId, level, message) => {
        if (this.quota.allowLog(pluginId)) this.logs.append(pluginId, 'process', level, message);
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
    if (this.files.isSelectedFileGrant(grantId)) return grant;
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

  async pickRemoteFiles(
    pluginId: string,
    hostId: number,
    options: { accept: string; multiple: boolean },
    authorize: () => Promise<unknown>
  ) {
    const contents = webContents.fromId(hostId);
    const owner = contents && BrowserWindow.fromWebContents(contents);
    if (!owner || owner.isDestroyed())
      throw new PluginApiError('PERMISSION_DENIED', 'REMOTE_FILE_HOST');
    const result = await dialog.showOpenDialog(owner, {
      title: '为插件选择文件',
      properties: options.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: remoteFileFilters(options.accept),
    });
    return this.files.grantSelectedFiles(
      pluginId,
      result.canceled ? [] : result.filePaths,
      authorize
    );
  }

  bindMainWindow(mainWindow: BrowserWindow) {
    this.system.setMainWindow(mainWindow);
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
      autoHotkey: [
        'autoHotkey.getStatus',
        'autoHotkey.pickInterpreter',
        'autoHotkey.start',
        'autoHotkey.stop',
      ],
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
      ssh: [
        'ssh.profiles.list',
        'ssh.sessions.list',
        'ssh.sessions.connect',
        'ssh.sessions.disconnect',
        'ssh.sessions.buffer',
        'ssh.sessions.write',
        'ssh.sessions.resize',
      ],
      knowledge: [
        'knowledge.listLibraries',
        'knowledge.listSpaces',
        'knowledge.listNodes',
        'knowledge.search',
        'knowledge.readPage',
        'knowledge.createPage',
        'knowledge.updatePage',
        'knowledge.deletePage',
        'knowledge.deleteNode',
      ],
      todo: [
        'todo.listLists',
        'todo.search',
        'todo.read',
        'todo.create',
        'todo.update',
        'todo.complete',
        'todo.delete',
      ],
      ftp: [
        'ftp.profiles.list',
        'ftp.sessions.list',
        'ftp.sessions.connect',
        'ftp.sessions.disconnect',
        'ftp.directories.list',
        'ftp.transfers.create',
      ],
    };
  }
}

export { PluginApiError };
