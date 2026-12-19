import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { clipboard, shell, type BrowserWindow } from 'electron';
import {
  QUICK_LAUNCH_PROVIDER_DISPLAY_ORDER,
  type QuickLaunchAction,
  type QuickLaunchExecuteOptions,
  type QuickLaunchFeedback,
  type QuickLaunchExecutionMode,
  type QuickLaunchProviderId,
  type QuickLaunchRefreshInput,
  type QuickLaunchRefreshResponse,
  type QuickLaunchResizeInput,
  type QuickLaunchResult,
  type QuickLaunchSearchInput,
  type QuickLaunchSearchProgressEvent,
  type QuickLaunchSearchResultsEvent,
  type QuickLaunchSearchResponse,
  type QuickLaunchStartEverythingResponse,
} from '@/contracts/quick_launch';
import { appConfigManager } from '@/main/app-config/manager';
import { pluginHost } from '@/main/plugin-host';
import { PluginLaunchSession, textInput } from './plugin_session';
import { selectPluginInput } from './plugin_input';
import { quickLaunchHistoryStore } from './history_store';
import { internalRouteProvider } from './providers/internal_route_provider';
import { terminalProvider } from './providers/terminal_provider';
import { sshProvider } from './providers/ssh_provider';
import { ftpProvider } from './providers/ftp_provider';
import { todoProvider } from './providers/todo_provider';
import { knowledgeProvider } from './providers/knowledge_provider';
import { executeQuickLaunchPluginCommand, pluginProvider } from './providers/plugin_provider';
import { appProvider } from './providers/app_provider';
import { everythingFileProvider } from './providers/everything_file_provider';
import { startEverything } from './everything_client';
import type { QuickLaunchProvider } from './types';
import {
  WORKSPACE_WINDOW_DEFINITIONS,
  type WorkspaceWindowKey,
} from '@/contracts/workspace_window';
import { workspaceWindowManager } from '@/main/workspace-window/manager';
import {
  getQuickLaunchGameModeStatus,
  resizeQuickLaunchWindow,
  setQuickLaunchGameMode,
} from './window';

interface MainWindowBridge {
  getWindow: () => BrowserWindow | null;
  showWindow: () => void;
  navigateToHash: (hashPath: string) => Promise<void>;
}

const DEFAULT_LIMIT = 12;
type QuickLaunchSearchProgressReporter = (event: QuickLaunchSearchProgressEvent) => void;
type QuickLaunchSearchResultsReporter = (event: QuickLaunchSearchResultsEvent) => void;
const providerPriority = new Map<QuickLaunchProviderId, number>(
  QUICK_LAUNCH_PROVIDER_DISPLAY_ORDER.map((providerId, index) => [providerId, index])
);

function compareQuickLaunchResults(left: QuickLaunchResult, right: QuickLaunchResult) {
  const priorityDelta =
    (providerPriority.get(left.providerId) ?? Number.MAX_SAFE_INTEGER) -
    (providerPriority.get(right.providerId) ?? Number.MAX_SAFE_INTEGER);
  if (priorityDelta !== 0) {
    return priorityDelta;
  }

  return right.score - left.score || left.title.localeCompare(right.title);
}

export class QuickLaunchService {
  private readonly plugins = new PluginLaunchSession();

  resetPluginInput() {
    this.plugins.begin();
  }

  private mainWindowBridge: MainWindowBridge | null = null;
  private readonly providers = new Map<QuickLaunchProviderId, QuickLaunchProvider>(
    [
      internalRouteProvider,
      terminalProvider,
      sshProvider,
      ftpProvider,
      todoProvider,
      knowledgeProvider,
      pluginProvider,
      appProvider,
      everythingFileProvider,
    ].map((provider) => [provider.id, provider])
  );

  bindMainWindow(bridge: MainWindowBridge): void {
    this.mainWindowBridge = bridge;
  }

  async search(
    input: QuickLaunchSearchInput,
    onProgress?: QuickLaunchSearchProgressReporter,
    onResults?: QuickLaunchSearchResultsReporter
  ): Promise<QuickLaunchSearchResponse> {
    const startedAt = Date.now();
    const signal = this.plugins.begin(input.liveToken);
    const config = await appConfigManager.getConfig();
    const feature = config.features.quickLaunch;
    const query = input.query ?? '';
    if (!signal.aborted && (!feature.enabled || !feature.enabledProviders.includes('plugin'))) {
      this.plugins.resetConsent();
    }
    const sessionId = input.sessionId || `main-${startedAt}`;
    const limit = Math.max(
      1,
      Math.min(50, Math.round(input.limit ?? feature.maxResults ?? DEFAULT_LIMIT))
    );
    const requestedProviders: QuickLaunchProviderId[] =
      input.liveToken || input.pick
        ? ['plugin']
        : input.providers?.length
          ? [...new Set(input.providers)]
          : feature.enabledProviders;
    const searchedProviders = requestedProviders.filter(
      (providerId) =>
        feature.enabledProviders.includes(providerId) && this.providers.has(providerId)
    );
    let completedProviders = 0;
    const emitProgress = (
      stage: QuickLaunchSearchProgressEvent['stage'],
      patch: Partial<
        Omit<
          QuickLaunchSearchProgressEvent,
          'sessionId' | 'query' | 'stage' | 'completedProviders' | 'totalProviders' | 'elapsedMs'
        >
      > = {}
    ) => {
      onProgress?.({
        sessionId,
        query,
        stage,
        completedProviders,
        totalProviders: searchedProviders.length,
        elapsedMs: Date.now() - startedAt,
        ...patch,
      });
    };
    const emitResults = (
      providerId: QuickLaunchProviderId,
      providerResults: QuickLaunchResult[]
    ) => {
      onResults?.({
        sessionId,
        query,
        providerId,
        results: providerResults,
        elapsedMs: Date.now() - startedAt,
      });
    };

    if (input.cancel || signal.aborted || !feature.enabled || searchedProviders.length === 0) {
      emitProgress('completed', {
        message: feature.enabled ? '没有启用的搜索源。' : '快速启动已关闭。',
      });
      return {
        query,
        sessionId,
        results: [],
        searchedProviders,
        elapsedMs: Date.now() - startedAt,
        partial: false,
        errors: [],
      };
    }

    emitProgress('started', { message: '准备搜索。' });
    const errors: QuickLaunchSearchResponse['errors'] = [];
    let inputLabel: string | undefined;
    const batches = await Promise.all(
      searchedProviders.map(async (providerId) => {
        const provider = this.providers.get(providerId);
        if (!provider) {
          return [];
        }

        emitProgress('provider-started', { providerId });
        try {
          let providerResults: QuickLaunchResult[];
          if (providerId === 'plugin' && input.liveToken) {
            providerResults = await this.plugins.query(input.liveToken, query, limit);
          } else if (providerId === 'plugin' && input.pick) {
            const resource = await selectPluginInput(input.pick);
            if (signal.aborted || !resource) return [];
            inputLabel =
              'name' in resource
                ? resource.name
                : resource.type === 'window'
                  ? resource.title
                  : undefined;
            providerResults = this.plugins.offers(resource, limit);
          } else {
            const offers =
              providerId === 'plugin' && query.trim()
                ? this.plugins.offers(textInput(query), limit)
                : [];
            providerResults = [...offers, ...(await provider.search({ query, limit }))]
              .sort(compareQuickLaunchResults)
              .slice(0, limit);
          }
          if (signal.aborted) return [];
          emitResults(providerId, providerResults);
          return providerResults;
        } catch (error) {
          if (signal.aborted) return [];
          if (providerId === 'plugin') {
            errors.push({
              providerId,
              message: input.pick
                ? '无法使用该输入，请检查选择或图片大小'
                : '查询失败或超时，请重试',
            });
            return [];
          }
          const message = error instanceof Error ? error.message : String(error);
          errors.push({ providerId, message });
          console.warn(`[quick-launch] Provider "${providerId}" failed:`, error);
          return [];
        } finally {
          completedProviders += 1;
          emitProgress('provider-completed', { providerId });
        }
      })
    );

    let decorated = batches.flat();
    emitProgress('ranking', {
      message: '整理搜索结果。',
      resultCount: decorated.length,
    });
    try {
      decorated = await quickLaunchHistoryStore.decorate(decorated);
    } catch (error) {
      console.warn('[quick-launch] Failed to apply usage history:', error);
    }
    const results = decorated.sort(compareQuickLaunchResults).slice(0, limit);

    emitProgress('completed', {
      message: '搜索完成。',
      resultCount: results.length,
    });
    return {
      query,
      sessionId,
      results: signal.aborted ? [] : results,
      inputLabel,
      searchedProviders,
      elapsedMs: Date.now() - startedAt,
      partial: errors.length > 0,
      errors,
    };
  }

  async execute(
    result: QuickLaunchResult,
    options?: QuickLaunchExecuteOptions
  ): Promise<void | QuickLaunchFeedback> {
    const mode = normalizeQuickLaunchExecutionMode(options?.mode);
    if (mode === 'copy' || mode === 'copy-path') {
      await clipboard.writeText(copyQuickLaunchResultText(result, mode === 'copy-path'));
      return;
    }

    const action = result.action;
    if (action.type === 'plugin-selection' || action.type === 'execute-plugin-command') {
      if (mode !== 'default') throw new Error('不支持该插件操作');
      const { quickLaunch } = appConfigManager.getCachedConfig().features;
      if (!quickLaunch.enabled || !quickLaunch.enabledProviders.includes('plugin')) {
        this.resetPluginInput();
        throw new Error('插件搜索已关闭');
      }
      if (action.type === 'execute-plugin-command') {
        return executeQuickLaunchPluginCommand(
          { ...action, payload: options?.arguments ?? action.payload },
          this.plugins
        );
      }
      const next = await this.plugins.select(action.token, options?.arguments);
      if (!('type' in next)) return next;
      await this.executeAction(next);
      if (next.type === 'copy-text') return { output: '已复制' };
      return;
    }
    try {
      await quickLaunchHistoryStore.record(result);
    } catch (error) {
      console.warn('[quick-launch] Failed to record usage history:', error);
    }
    await this.executeAction(action, mode);
  }

  async refreshIndex(input?: QuickLaunchRefreshInput): Promise<QuickLaunchRefreshResponse> {
    const startedAt = Date.now();
    const config = await appConfigManager.getConfig();
    const enabledProviders = input?.providers?.length
      ? input.providers.filter((providerId) =>
          config.features.quickLaunch.enabledProviders.includes(providerId)
        )
      : config.features.quickLaunch.enabledProviders;

    const refreshedProviders = enabledProviders.filter((providerId) =>
      this.providers.has(providerId)
    );
    await Promise.all(
      refreshedProviders.map(async (providerId) => {
        const provider = this.providers.get(providerId);
        await provider?.refresh?.();
      })
    );

    return {
      refreshedProviders,
      elapsedMs: Date.now() - startedAt,
    };
  }

  async startEverything(): Promise<QuickLaunchStartEverythingResponse> {
    const config = await appConfigManager.getConfig();
    return startEverything(config.features.quickLaunch.everythingEsPath);
  }

  setGameMode(enabled: boolean): boolean {
    return setQuickLaunchGameMode(enabled);
  }

  getGameModeStatus(): boolean {
    return getQuickLaunchGameModeStatus();
  }

  resizeWindow(input: QuickLaunchResizeInput): void {
    resizeQuickLaunchWindow(input);
  }

  private async executeAction(
    action: Exclude<QuickLaunchAction, { type: 'plugin-selection' | 'execute-plugin-command' }>,
    mode: QuickLaunchExecutionMode = 'default'
  ): Promise<void> {
    if (mode === 'open-detached-window' && action.type === 'open-plugin-window') {
      await pluginHost.openPluginWindow(action.pluginId, action.windowId);
      return;
    }

    if (mode === 'open-detached-window') {
      const target = workspaceWindowTargetFromAction(action, () => this.nextRequestId());
      if (!target) {
        throw new Error('当前结果不支持独立窗口打开。');
      }
      await workspaceWindowManager.openDetached(target.key, { routeOverride: target.route });
      return;
    }

    if (mode === 'open-containing-folder') {
      const targetPath = extractQuickLaunchPath(action);
      if (!targetPath) {
        throw new Error('当前结果不支持打开所在位置。');
      }
      shell.showItemInFolder(targetPath);
      return;
    }

    if (mode === 'run-as-admin') {
      const targetPath = extractQuickLaunchPath(action);
      if (!targetPath) {
        throw new Error('当前结果不支持以管理员身份启动。');
      }
      await this.runPathAsAdmin(targetPath);
      return;
    }

    switch (action.type) {
      case 'open-route':
        await this.openMainRoute(action.route);
        return;
      case 'open-terminal-profile':
        await this.openMainRoute(
          `/terminal?openTerminalRequestId=${this.nextRequestId()}&openLocalProfileId=${encodeURIComponent(action.profileId)}`
        );
        return;
      case 'open-ssh-profile':
        await this.openMainRoute(
          `/terminal?openTerminalRequestId=${this.nextRequestId()}&connectSshProfileId=${encodeURIComponent(action.profileId)}`
        );
        return;
      case 'open-ftp-profile':
        await this.openMainRoute(
          `/ftp?openFtpRequestId=${this.nextRequestId()}&openFtpProfileId=${encodeURIComponent(action.profileId)}`
        );
        return;
      case 'open-todo':
        await this.openMainRoute(
          `/todo?openTodoRequestId=${this.nextRequestId()}&todoId=${encodeURIComponent(action.todoId)}`
        );
        return;
      case 'open-knowledge-result':
        await this.openMainRoute(
          `/knowledge?openKnowledgeRequestId=${this.nextRequestId()}&nodeId=${encodeURIComponent(action.nodeId ?? action.sourceId)}`
        );
        return;
      case 'open-plugin-page': {
        const target = pluginHost.resolvePluginPageTarget(action.pluginId, action.pageId);
        if (target.mode === 'window' && target.windowId) {
          await pluginHost.openPluginWindow(action.pluginId, target.windowId);
        } else {
          await this.openMainRoute(target.routePath || action.routePath);
        }
        return;
      }
      case 'open-plugin-window':
        await pluginHost.openPluginWindow(action.pluginId, action.windowId);
        return;
      case 'open-path':
        await this.openPath(action.path);
        return;
      case 'open-windows-app':
        await this.launchWindowsApp(action.appUserModelId);
        return;
      case 'show-path-in-folder':
        shell.showItemInFolder(action.path);
        return;
      case 'open-external':
        await shell.openExternal(action.url);
        return;
      case 'copy-text':
        await clipboard.writeText(action.text);
        return;
      case 'start-everything':
        await this.startEverything();
        return;
      default:
        assertNever(action);
    }
  }

  private async openMainRoute(route: string): Promise<void> {
    if (!this.mainWindowBridge) {
      return;
    }

    const window = this.mainWindowBridge.getWindow();
    if (window && !window.isDestroyed()) {
      this.mainWindowBridge.showWindow();
    }
    await this.mainWindowBridge.navigateToHash(route);
  }

  private nextRequestId(): string {
    return randomUUID();
  }

  private async openPath(path: string): Promise<void> {
    const message = await shell.openPath(path);
    if (message) {
      throw new Error(message);
    }
  }

  private async runPathAsAdmin(targetPath: string): Promise<void> {
    if (process.platform !== 'win32') {
      throw new Error('当前平台不支持以管理员身份启动。');
    }

    const stat = await fs.stat(targetPath).catch((): undefined => undefined);
    if (stat?.isDirectory()) {
      await this.openPath(targetPath);
      return;
    }

    await runWindowsPathAsAdmin(targetPath, stat ? path.dirname(targetPath) : '');
  }

  private async launchWindowsApp(appUserModelId: string): Promise<void> {
    if (process.platform !== 'win32') {
      throw new Error('当前平台不支持启动 Windows 开始菜单应用。');
    }

    await launchWindowsShellTarget(`shell:AppsFolder\\${appUserModelId}`);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unsupported quick launch action: ${JSON.stringify(value)}`);
}

function normalizeQuickLaunchExecutionMode(
  value: QuickLaunchExecuteOptions['mode']
): QuickLaunchExecutionMode {
  switch (value) {
    case 'open-detached-window':
    case 'open-containing-folder':
    case 'run-as-admin':
    case 'copy':
    case 'copy-path':
      return value;
    default:
      return 'default';
  }
}

function workspaceWindowKeyFromAction(action: QuickLaunchAction): WorkspaceWindowKey | null {
  if (action.type !== 'open-route') {
    return null;
  }

  const routePath = action.route.split('?')[0];
  const definition = Object.values(WORKSPACE_WINDOW_DEFINITIONS).find(
    (item) => item.route === routePath
  );
  return definition?.key ?? null;
}

function workspaceWindowTargetFromAction(
  action: QuickLaunchAction,
  nextRequestId: () => string
): { key: WorkspaceWindowKey; route: string } | null {
  const key = workspaceWindowKeyFromAction(action);
  if (key && action.type === 'open-route') {
    return { key, route: action.route };
  }

  if (action.type === 'open-terminal-profile') {
    return {
      key: 'terminal',
      route: `/terminal?openTerminalRequestId=${nextRequestId()}&openLocalProfileId=${encodeURIComponent(action.profileId)}`,
    };
  }

  if (action.type === 'open-ssh-profile') {
    return {
      key: 'terminal',
      route: `/terminal?openTerminalRequestId=${nextRequestId()}&connectSshProfileId=${encodeURIComponent(action.profileId)}`,
    };
  }

  if (action.type === 'open-ftp-profile') {
    return {
      key: 'ftp',
      route: `/ftp?openFtpRequestId=${nextRequestId()}&openFtpProfileId=${encodeURIComponent(action.profileId)}`,
    };
  }

  if (action.type === 'open-todo') {
    return {
      key: 'todo',
      route: `/todo?openTodoRequestId=${nextRequestId()}&todoId=${encodeURIComponent(action.todoId)}`,
    };
  }

  if (action.type === 'open-knowledge-result') {
    return {
      key: 'knowledge',
      route: `/knowledge?openKnowledgeRequestId=${nextRequestId()}&nodeId=${encodeURIComponent(action.nodeId ?? action.sourceId)}`,
    };
  }

  return null;
}

function copyQuickLaunchResultText(result: QuickLaunchResult, pathOnly: boolean): string {
  const targetPath = extractQuickLaunchPath(result.action);
  if (pathOnly) {
    if (!targetPath) {
      throw new Error('当前结果没有可复制的路径。');
    }
    return targetPath;
  }

  if (result.action.type === 'copy-text') {
    return result.action.text;
  }
  if (targetPath) {
    return targetPath;
  }
  if (result.action.type === 'open-external') {
    return result.action.url;
  }
  if (result.action.type === 'open-windows-app') {
    return result.action.appUserModelId;
  }
  return result.detail || result.subtitle || result.title;
}

function extractQuickLaunchPath(action: QuickLaunchAction): string {
  switch (action.type) {
    case 'open-path':
    case 'show-path-in-folder':
      return action.path;
    default:
      return '';
  }
}

function launchWindowsShellTarget(target: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn('explorer.exe', [target], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });

    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function runWindowsPathAsAdmin(targetPath: string, workingDirectory: string): Promise<void> {
  const command = [
    '$ErrorActionPreference = "Stop";',
    '$target = $env:QUICK_LAUNCH_TARGET;',
    '$workingDirectory = $env:QUICK_LAUNCH_WORKING_DIRECTORY;',
    'if ([string]::IsNullOrWhiteSpace($workingDirectory)) {',
    '  Start-Process -FilePath $target -Verb RunAs;',
    '} else {',
    '  Start-Process -FilePath $target -WorkingDirectory $workingDirectory -Verb RunAs;',
    '}',
  ].join(' ');

  return new Promise<void>((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      {
        windowsHide: true,
        env: {
          ...process.env,
          QUICK_LAUNCH_TARGET: targetPath,
          QUICK_LAUNCH_WORKING_DIRECTORY: workingDirectory,
        },
      },
      (error, _stdout, stderr) => {
        if (error) {
          const message =
            typeof stderr === 'string' && stderr.trim() ? stderr.trim() : error.message;
          reject(new Error(message));
          return;
        }
        resolve();
      }
    );
  });
}

export const quickLaunchService = new QuickLaunchService();
