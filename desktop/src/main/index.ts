import { startupTimings } from './dev-env';
import { app, BrowserWindow, ipcMain, protocol } from 'electron';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { dbManager } from '../core/database';
import { registerAppConfigIpcHandlers } from './app-config/ipc';
import { appConfigManager } from './app-config/manager';
import { registerHomeWallpaper } from './home-wallpaper/ipc';
import { registerHomeLayoutIpcHandlers } from './home-layout/ipc';
import { registerHomeProfileIpcHandlers } from './home-profile/ipc';
import { registerHomeWorkspaceIpcHandlers } from './home-workspace/ipc';
import { registerKnowledgeIpcHandlers } from './knowledge/ipc';
import {
  captureClipboardToQuickNoteWindow,
  registerQuickNoteWindowHandlers,
  toggleQuickNoteWindow,
} from './knowledge/quick_note_window';
import { registerMediaIpcHandlers } from './media/ipc';
import { registerMultiDeviceClipboardIpcHandlers } from './multi-device-clipboard/ipc';
import { multiDeviceClipboardService } from './multi-device-clipboard/service';
import {
  registerMultiDeviceClipboardWindowHandlers,
  toggleMultiDeviceClipboardWindow,
} from './multi-device-clipboard/window';
import { registerNotificationIpcHandlers } from './notification/ipc';
import { registerShellIpcHandlers } from './shell/ipc';
import { registerScreenshotIpcHandlers, startScreenshotCaptureFromHost } from './screenshot/ipc';
import { registerTabPreviewIpcHandlers } from './tab_preview/ipc';
import { registerShortcutIpcHandlers } from './shortcuts/ipc';
import { shortcutService } from './shortcuts/service';
import { registerSyncIpcHandlers } from './sync/ipc';
import { syncWorkerClient } from './sync/sync_worker_client';
import { registerQuickLaunchIpcHandlers } from './quick-launch/ipc';
import { quickLaunchService } from './quick-launch/service';
import { preloadQuickLaunchWindow, toggleQuickLaunchWindow } from './quick-launch/window';
import { terminalHost } from './terminal/host';
import { registerTerminalIpcHandlers } from './terminal/ipc';
import { registerTodoIpcHandlers, initializeTodoData } from './todo/ipc';
import { startTodoScheduler, stopTodoScheduler } from './todo/scheduler';
import { registerPluginHostIpcHandlers } from './plugin-host/ipc';
import { pluginHost } from './plugin-host';
import { BrowserIntegrationServer } from './browser-integration/loopback_server';
import { registerWebviewIpcHandlers } from './webview/ipc';
import { webViewManager } from './webview/manager';
import { registerWebScriptBridge } from './webview/script-bridge';
import { registerWorkspaceWindowIpcHandlers } from './workspace-window/ipc';
import { workspaceWindowManager } from './workspace-window/manager';
import { registerSshIpcHandlers } from './ssh/ipc';
import { sshHost } from './ssh/host';
import { registerFtpIpcHandlers } from './ftp/ipc';
import { ftpHost } from './ftp/host';
import {
  handleFtpCliArgs,
  resolveCliExitCode,
  type FtpCliInvocationResult,
} from './ftp/integration';
import { ftpSchedulerService } from './ftp/scheduler';
import { main_window, splash_window } from './windows';
import { finishSplashHandoff } from './windows/startup_visibility';
import { initializeTray, destroyTray } from './tray';
import { registerTrayIpcHandlers } from './tray/ipc';
import { registerTrayMenuWindowHandlers } from './tray/tray_menu_window';
import { registerProcessManagerIpcHandlers } from './process-manager/ipc';
import { setupAutoUpdater } from './updater';
import { registerAndroidToolsIpcHandlers } from './android-tools/ipc';
import { disposeAndroidInput, registerAndroidInputIpcHandlers } from './android-tools/input_ipc';
import {
  disposeAndroidTools,
  initializeAndroidTools,
  setAndroidToolchainConfiguredPath,
  setAndroidToolchainPathPersistence,
} from './android-tools';
import {
  initializeProcessDiagnostics,
  recordProcessDiagnostic,
} from './diagnostics/process_diagnostics';
import { closeDevInspectorIfActive } from './diagnostics/dev_inspector';
import {
  disposeMainInspectorWindow,
  registerDevInspectorIpcHandlers,
} from './diagnostics/dev_inspector_window';

initializeProcessDiagnostics();

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const MULTI_DEVICE_CLIPBOARD_ASSET_HOST = 'multi-device-clipboard-assets';
const KNOWLEDGE_ASSET_HOST = 'knowledge-assets';
const HOME_LAYOUT_ASSET_HOST = 'home-layout-assets';
const TERMINAL_PROFILE_ASSET_HOST = 'terminal-profile-assets';
const browserIntegrationServer = new BrowserIntegrationServer(pluginHost);

type KnowledgeAssetProtocolRecord = {
  storagePath: string;
  mimeType?: string;
};

type FtpCliRelayAdditionalData = {
  ftpCliResponsePath?: string;
};

type FtpCliRelayResponse = {
  exitCode: number;
  stdoutLines?: string[];
  stderrLines?: string[];
};

class App {
  private homeWallpaper?: ReturnType<typeof registerHomeWallpaper>;
  public mainWindowCreator: {
    createShell: (theme?: import('@/contracts/app_config').AppTheme, windowOpacity?: number, surfaceMode?: import('@/contracts/app_config').AppSurfaceMode) => Promise<BrowserWindow>;
    loadContent: (theme?: import('@/contracts/app_config').AppTheme, windowOpacity?: number, surfaceMode?: import('@/contracts/app_config').AppSurfaceMode) => Promise<void>;
    init: (theme?: import('@/contracts/app_config').AppTheme, windowOpacity?: number, surfaceMode?: import('@/contracts/app_config').AppSurfaceMode) => Promise<void>;
    getWindow: () => BrowserWindow;
    showWindow: () => void;
    applyAppearance: (theme: import('@/contracts/app_config').AppTheme, windowOpacity: number, surfaceMode: import('@/contracts/app_config').AppSurfaceMode) => void;
    navigateToHash: (hashPath: string) => Promise<void>;
    prepareForQuit: () => void;
  };
  private splashWindowCreator: ReturnType<typeof splash_window>;
  private pluginQuitCleanupStarted = false;
  private systemPlugins: any;
  private readonly cliRelayResponsePath = hasFtpCliArgs(process.argv)
    ? createFtpCliRelayResponsePath()
    : undefined;

  constructor() {
    protocol.registerSchemesAsPrivileged([
      {
        scheme: 'app',
        privileges: {
          secure: true,
          standard: true,
          supportFetchAPI: true,
          corsEnabled: true,
          stream: true,
        },
      },
    ]);
    this.mainWindowCreator = main_window();
    this.splashWindowCreator = splash_window();
    registerAppConfigIpcHandlers();
    registerHomeProfileIpcHandlers();
    registerHomeLayoutIpcHandlers();
    registerHomeWorkspaceIpcHandlers();
    registerKnowledgeIpcHandlers();
    registerQuickNoteWindowHandlers();
    registerMediaIpcHandlers();
    registerMultiDeviceClipboardIpcHandlers();
    registerMultiDeviceClipboardWindowHandlers();
    registerNotificationIpcHandlers(() => {
      try {
        return this.mainWindowCreator.getWindow();
      } catch {
        return null;
      }
    });
    registerShellIpcHandlers();
    registerScreenshotIpcHandlers();
    registerTabPreviewIpcHandlers();
    registerShortcutIpcHandlers();
    registerSyncIpcHandlers();
    registerQuickLaunchIpcHandlers();
    registerTerminalIpcHandlers();
    registerTodoIpcHandlers();
    registerSshIpcHandlers();
    registerFtpIpcHandlers();
    registerTrayIpcHandlers(() => {
      try {
        return this.mainWindowCreator.getWindow();
      } catch {
        return null;
      }
    });
    registerTrayMenuWindowHandlers();
    registerPluginHostIpcHandlers(() => {
      try {
        return this.mainWindowCreator.getWindow();
      } catch {
        return null;
      }
    });
    registerWebviewIpcHandlers(() => {
      return this.mainWindowCreator.getWindow();
    });
    registerWorkspaceWindowIpcHandlers();
    registerWebScriptBridge();
    registerProcessManagerIpcHandlers(() => pluginHost.pluginProcessLabels(), pluginHost);
    registerAndroidToolsIpcHandlers();
    registerAndroidInputIpcHandlers();
    registerDevInspectorIpcHandlers(() => {
      try {
        return this.mainWindowCreator.getWindow();
      } catch {
        return null;
      }
    });

    const singleLock = app.requestSingleInstanceLock(
      this.cliRelayResponsePath ? { ftpCliResponsePath: this.cliRelayResponsePath } : undefined
    );
    if (!singleLock) {
      if (this.cliRelayResponsePath) {
        void this.awaitCliRelayAndExit(this.cliRelayResponsePath);
        return;
      }
      closeDevInspectorIfActive(app.isPackaged);
      app.quit();
    } else {
      this.beforeReady();
      this.onReady();
      this.onRunning();
      this.onQuit();
    }
  }

  // Lifecycle hooks
  beforeReady() {
    // Disable automation control flag so third-party sites do not block embedded WebViews
    app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
  }

  onReady() {
    const readyFunc = async () => {
      try {
        startupTimings?.mark('Electron 主进程初始化');
        this.registerAppProtocolHandlers();
        if (!dbManager.isInitialized()) {
          await dbManager.initialize();
        }
        await appConfigManager.initialize();

        const {
          theme: startupTheme,
          language: startupLanguage,
          splashAnimationMode: startupSplashAnimationMode,
          splashAnimationId: startupSplashAnimationId,
          windowOpacity: startupWindowOpacity,
          surfaceMode: startupSurfaceMode,
        } =
          appConfigManager.getCachedConfig().appearance;
        const enterAppPromise = new Promise<void>((resolve) => {
          const onEnter = () => {
            ipcMain.removeListener('splash:enter-app', onEnter);
            ipcMain.removeListener('splash-enter-app', onEnter);
            resolve();
          };
          ipcMain.on('splash:enter-app', onEnter);
          ipcMain.on('splash-enter-app', onEnter);
        });

        // Resolve the startup catalog while the hidden owner is being created.
        const [mainWindow, splashAnimations] = await Promise.all([
          this.mainWindowCreator.createShell(startupTheme, startupWindowOpacity, startupSurfaceMode),
          pluginHost.prepareSplashAnimationSources(),
        ]);
        this.homeWallpaper = registerHomeWallpaper(mainWindow);
        await this.splashWindowCreator.create(
          {
            theme: startupTheme,
            surfaceMode: startupSurfaceMode,
            language: startupLanguage,
            animationMode: startupSplashAnimationMode,
            animationId: startupSplashAnimationId,
          },
          mainWindow,
          splashAnimations
        );

        // Stage 2: Android toolchain and window manager bindings
        startupTimings?.mark('数据库、配置与启动窗口');
        this.splashWindowCreator.updateProgress('android-toolchain');
        setAndroidToolchainConfiguredPath(
          appConfigManager.getCachedConfig().tools.androidToolchainPath
        );
        setAndroidToolchainPathPersistence(async (nextPath) => {
          await appConfigManager.updateConfig({ tools: { androidToolchainPath: nextPath } });
        });
        appConfigManager.subscribe((config) => {
          setAndroidToolchainConfiguredPath(config.tools.androidToolchainPath);
          const target = this.mainWindowCreator.getWindow();
          if (target && !target.isDestroyed()) {
            this.mainWindowCreator.applyAppearance(
              config.appearance.theme,
              config.appearance.windowOpacity,
              config.appearance.surfaceMode
            );
          }
        });
        try {
          const androidToolStatus = await initializeAndroidTools();
          if (!androidToolStatus.available) {
            console.warn('[android-tools] Toolchain unavailable:', androidToolStatus.errorMessage);
          }
        } catch (error) {
          console.warn('[android-tools] Initialization failed:', error);
        }
        quickLaunchService.bindMainWindow({
          getWindow: () => {
            try {
              return this.mainWindowCreator.getWindow();
            } catch {
              return null;
            }
          },
          showWindow: () => {
            try {
              this.mainWindowCreator.showWindow();
            } catch {
              // Main window may still be loading during early global shortcut use
            }
          },
          navigateToHash: async (hashPath: string) => {
            try {
              await this.mainWindowCreator.navigateToHash(hashPath);
            } catch {
              // Main window may still be loading during early global shortcut use
            }
          },
        });
        workspaceWindowManager.bindMainWindow({
          getWindow: () => {
            try {
              return this.mainWindowCreator.getWindow();
            } catch {
              return null;
            }
          },
          showWindow: () => {
            try {
              this.mainWindowCreator.showWindow();
            } catch {
              // Main window may not exist during early shortcut use
            }
          },
          navigateToHash: async (hashPath: string) => {
            try {
              await this.mainWindowCreator.navigateToHash(hashPath);
            } catch {
              // Main window may not exist during early shortcut use
            }
          },
        });

        // Stage 3: Todo system data, SSH host, and FTP host/scheduler
        startupTimings?.mark('Android 工具链与窗口绑定');
        this.splashWindowCreator.updateProgress('core-services');
        await initializeTodoData();
        sshHost.initialize();
        ftpHost.initialize();
        await ftpSchedulerService.initialize();

        // Stage 4: Plugin host discovery and extension manifests
        startupTimings?.mark('待办、SSH 与 FTP 服务');
        this.splashWindowCreator.updateProgress('plugin-host');
        await pluginHost.initialize();
        const browserEndpoint = await browserIntegrationServer.start();
        if (!browserEndpoint) {
          void recordProcessDiagnostic('browser-integration-unavailable', {
            origin: browserIntegrationServer.descriptor().origin,
            reason: 'EADDRINUSE',
          });
        }
        void pluginHost.prewarmNativeScreenshot().catch((error) => {
          console.warn('[screenshot] native runtime prewarm unavailable:', error);
        });

        // Stage 5: Multi-device clipboard, global shortcuts, and quick launch prewarm
        startupTimings?.mark('插件宿主');
        this.splashWindowCreator.updateProgress('clipboard-shortcuts');
        await multiDeviceClipboardService.initialize();
        await shortcutService.initialize(
          () => {
            try {
              return this.mainWindowCreator.getWindow();
            } catch {
              return null;
            }
          },
          toggleMultiDeviceClipboardWindow,
          toggleQuickNoteWindow,
          captureClipboardToQuickNoteWindow,
          toggleQuickLaunchWindow,
          () => {
            void startScreenshotCaptureFromHost({ mode: 'region' }).catch((error) => {
              console.error('[screenshot] Failed to open capture window:', error);
            });
          },
          () => {
            void startScreenshotCaptureFromHost({ mode: 'region' }).catch((error) => {
              console.error('[screenshot] Failed to open annotation window:', error);
            });
          },
          (key) => {
            void workspaceWindowManager.openDetached(key).catch((error) => {
              console.error(`[workspace-window] Failed to open detached ${key} window:`, error);
            });
          }
        );
        pluginHost.onContributionsChanged(() => {
          void shortcutService.syncPluginShortcuts(pluginHost.listContributions().shortcuts);
        });
        await shortcutService.syncPluginShortcuts(pluginHost.listContributions().shortcuts);
        void preloadQuickLaunchWindow();

        // Stage 6: Shared WebView session and auto-updater setup
        startupTimings?.mark('剪贴板、快捷键与快速启动');
        this.splashWindowCreator.updateProgress('webview-updater');
        await webViewManager.initSharedSession();

        setupAutoUpdater({
          getMainWindow: () => {
            try {
              return this.mainWindowCreator.getWindow();
            } catch {
              return null;
            }
          },
          prepareForQuit: () => {
            this.mainWindowCreator.prepareForQuit();
          },
        });

        try {
          // Stage 7: Load main window renderer bundle behind the splash window
          startupTimings?.mark('WebView 与更新服务');
          this.splashWindowCreator.updateProgress('main-window-load');
          let removeMainRendererReadyListener: (() => void) | undefined;
          const onMainRendererProgress = (event: Electron.IpcMainEvent, value: unknown) => {
            if (event.sender !== mainWindow.webContents) return;
            if (typeof value !== 'number' || !Number.isFinite(value)) return;
            const percent = 89 + Math.round(Math.max(0, Math.min(100, value)) * 0.06);
            this.splashWindowCreator.updateProgress('main-renderer-mount', percent);
          };
          ipcMain.on('splash:main-renderer-progress', onMainRendererProgress);

          const mainRendererReadyPromise = new Promise<void>((resolve) => {
            const onReady = (event: Electron.IpcMainEvent) => {
              if (event.sender !== mainWindow.webContents) return;
              ipcMain.removeListener('splash:main-renderer-ready', onReady);
              resolve();
            };
            removeMainRendererReadyListener = () => {
              ipcMain.removeListener('splash:main-renderer-ready', onReady);
            };
            ipcMain.on('splash:main-renderer-ready', onReady);
          });

          await this.mainWindowCreator.loadContent(
            startupTheme,
            startupWindowOpacity,
            startupSurfaceMode
          );

          // Stage 8: Wait for Vue router, stores, and root component mount
          this.splashWindowCreator.updateProgress('main-renderer-mount', 89);
          void mainRendererReadyPromise.then(() => {
            removeMainRendererReadyListener?.();
            ipcMain.removeListener('splash:main-renderer-progress', onMainRendererProgress);
            this.splashWindowCreator.updateProgress('ready');
            startupTimings?.ready();
          });
          const rendererReadyInTime = await Promise.race([
            mainRendererReadyPromise.then(() => true),
            delay(2500).then(() => false),
          ]);
          if (!rendererReadyInTime) {
            console.error('[startup] Main renderer has not become ready within 2500ms');
          }

          pluginHost.bindMainWindow(mainWindow);
          // The renderer may finish after the splash timeout. Wait for its router before opening tabs.
          void mainRendererReadyPromise.then(() => {
            if (!mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
              void pluginHost
                .runStartupPlugins()
                .catch((error) => console.warn('[plugin-host] Startup launch failed', error));
              mainWindow.webContents.send(
                'plugin-host:startup-pages',
                pluginHost.listStartupPages()
              );
            }
          });
          mainWindow.webContents.on(
            'did-start-navigation',
            (_event, _url, isInPlace, isMainFrame) => {
              if (isInPlace || !isMainFrame) return;
              void sshHost.releasePortForwardsForTarget('main');
            }
          );
          if (!mainWindow.isVisible()) {
            mainWindow.showInactive();
          }

          // Initialize system tray after main window is ready
          initializeTray(() => {
            try {
              return this.mainWindowCreator.getWindow();
            } catch {
              return null;
            }
          });

          // Wait for the user to enter after the renderer reports successful readiness.
          await enterAppPromise;

          const splashExitPromise = new Promise<void>((resolve) => {
            const onExitFinished = () => {
              ipcMain.removeListener('splash:exit-finished', onExitFinished);
              ipcMain.removeListener('splash-exit-finished', onExitFinished);
              resolve();
            };
            ipcMain.on('splash:exit-finished', onExitFinished);
            ipcMain.on('splash-exit-finished', onExitFinished);
          });
          this.splashWindowCreator.startExit();
          await Promise.race([splashExitPromise, delay(1800)]);
          await finishSplashHandoff(this.splashWindowCreator, this.mainWindowCreator);

          // Start Todo reminder scheduler
          startTodoScheduler();
          await this.processLaunchArgs(process.argv, { printOutput: true });
        } catch (error) {
          await recordProcessDiagnostic('startup-main-window-failed', error);
          void this.splashWindowCreator.close();
          app.quit();
        }
      } catch (error) {
        await recordProcessDiagnostic('startup-app-ready-failed', error);
        void this.splashWindowCreator.close();
        app.quit();
      }
    };

    if (!app.isReady()) {
      app.on('ready', readyFunc);
    } else {
      readyFunc();
    }
  }

  onRunning() {
    app.on(
      'second-instance',
      async (_event, argv, _workingDirectory, additionalData: FtpCliRelayAdditionalData) => {
        try {
          await this.processLaunchArgs(argv, {
            responsePath: additionalData?.ftpCliResponsePath,
            printOutput: false,
          });
        } catch (error) {
          console.error('Failed to process second-instance FTP args:', error);
        }
        try {
          this.mainWindowCreator.showWindow();
        } catch {
          // ignore
        }
      }
    );
  }

  onQuit() {
    // Do not quit when all windows are closed — app lives in the system tray
    app.on('window-all-closed', () => {
      // macOS: standard behavior, do nothing here
      // Windows/Linux: keep process alive (tray icon remains)
    });

    const disconnectNativeEvents = () => {
      ftpSchedulerService.dispose();
      ftpHost.dispose();
      sshHost.dispose();
      terminalHost.dispose();
      multiDeviceClipboardService.disconnectEvents();
    };
    app.once('quit', disconnectNativeEvents);

    app.on('will-quit', (event) => {
      if (this.pluginQuitCleanupStarted) return;
      this.pluginQuitCleanupStarted = true;
      event.preventDefault();
      stopTodoScheduler();
      disconnectNativeEvents();
      shortcutService.dispose();
      destroyTray();
      syncWorkerClient.dispose();
      void (async () => {
        const results = await Promise.allSettled([
          this.homeWallpaper?.dispose(),
          browserIntegrationServer.dispose(),
          pluginHost.dispose(),
          multiDeviceClipboardService.dispose(),
          disposeAndroidTools(),
          disposeAndroidInput(),
        ]);
        for (const result of results) {
          if (result.status === 'rejected')
            console.error('[shutdown] Cleanup failed', result.reason);
        }
        // Leave the cancelled will-quit event before asking Electron to quit again.
        setImmediate(() => {
          disposeMainInspectorWindow();
          closeDevInspectorIfActive(app.isPackaged);
          app.quit();
        });
      })();
    });
  }

  private registerAppProtocolHandlers() {
    if (protocol.isProtocolHandled('app')) {
      return;
    }

    protocol.handle('app', async (request) => {
      const url = new URL(request.url);
      if (url.hostname === MULTI_DEVICE_CLIPBOARD_ASSET_HOST) {
        const assetRoot = path.resolve(app.getPath('userData'), 'multi-device-clipboard-assets');
        const requestedPath = decodeURIComponent(url.pathname.slice(1));
        return serveLocalAsset(request, requestedPath, assetRoot);
      }

      if (url.hostname === KNOWLEDGE_ASSET_HOST) {
        return this.handleKnowledgeAssetProtocolRequest(url, request);
      }

      if (url.hostname === HOME_LAYOUT_ASSET_HOST) {
        const requestedPath = decodeURIComponent(url.pathname.slice(1));
        const assetRoot = path.resolve(app.getPath('userData'), 'home-layout-assets');
        return serveLocalAsset(request, requestedPath, assetRoot);
      }

      if (url.hostname === TERMINAL_PROFILE_ASSET_HOST) {
        const requestedPath = decodeURIComponent(url.pathname.slice(1));
        const assetRoot = path.resolve(app.getPath('userData'), 'terminal-profile-assets');
        return serveLocalAsset(request, requestedPath, assetRoot);
      }

      if (url.hostname === 'plugin-media-preview') {
        return pluginHost.getHostServices().media.handlePreviewRequest(request);
      }

      return new Response('Not found', { status: 404 });
    });
  }

  private async handleKnowledgeAssetProtocolRequest(url: URL, request: Request) {
    const parts = url.pathname
      .split('/')
      .filter(Boolean)
      .map((part) => decodeURIComponent(part));
    const mode = parts[0];
    const config = await appConfigManager.getConfig();
    const defaultRoot = path.resolve(app.getPath('userData'), 'knowledge-assets');
    const customRoot =
      config.features.knowledge.assetStorageMode === 'custom' &&
      config.features.knowledge.customAssetDirectory
        ? path.resolve(config.features.knowledge.customAssetDirectory)
        : undefined;
    const assetRoots = [
      ...new Set([defaultRoot, customRoot].filter((root): root is string => Boolean(root))),
    ];

    if (mode === 'path' && parts[1]) {
      for (const root of assetRoots) {
        if (isPathInsideRoot(path.resolve(root, parts[1]), root)) {
          const response = await serveLocalAsset(request, parts[1], root);
          if (response.status !== 404) return response;
        }
      }
      return new Response('Not found', { status: 404 });
    }

    if (mode !== 'id' || !parts[1]) {
      return new Response('Bad request', { status: 400 });
    }

    if (!dbManager.isInitialized()) {
      return new Response('Database is not ready', { status: 503 });
    }

    try {
      const database = dbManager.getDatabase() as unknown as {
        getKnowledgeAsset: (assetId: string) => Promise<KnowledgeAssetProtocolRecord>;
      };
      const asset = await database.getKnowledgeAsset(parts[1]);
      const assetRoot = assetRoots.find((root) => isPathInsideRoot(asset.storagePath, root));
      if (!assetRoot) return new Response('Forbidden', { status: 403 });
      return serveLocalAsset(request, asset.storagePath, assetRoot, asset.mimeType);
    } catch {
      return new Response('Not found', { status: 404 });
    }
  }

  private async processLaunchArgs(
    argv: string[],
    options: {
      responsePath?: string;
      printOutput?: boolean;
    } = {}
  ) {
    try {
      const result = await handleFtpCliArgs(argv);
      if (!result) return null;
      this.emitCliOutput(result, options.printOutput !== false);
      if (options.responsePath) {
        await writeFtpCliRelayResponse(options.responsePath, {
          exitCode: result.exitCode ?? 0,
          stdoutLines: result.stdoutLines,
          stderrLines: result.stderrLines,
        });
      } else if (typeof result.exitCode === 'number') {
        process.exitCode = result.exitCode;
      }
      this.mainWindowCreator.showWindow();
      if (result.route) {
        await this.mainWindowCreator.navigateToHash(result.route);
      }
      return result;
    } catch (error) {
      const exitCode = resolveCliExitCode(error);
      const stderrLines = [error instanceof Error ? error.message : String(error)];
      if (options.printOutput !== false) {
        for (const line of stderrLines) {
          console.error(line);
        }
      }
      if (options.responsePath) {
        await writeFtpCliRelayResponse(options.responsePath, {
          exitCode,
          stderrLines,
        });
      } else {
        process.exitCode = exitCode;
      }
      return null;
    }
  }

  private emitCliOutput(result: FtpCliInvocationResult, printOutput: boolean) {
    if (!printOutput) return;
    for (const line of result.stdoutLines ?? []) {
      console.log(line);
    }
    for (const line of result.stderrLines ?? []) {
      console.error(line);
    }
    if (!result.stdoutLines?.length && result.summary) {
      console.log(result.summary);
    }
  }

  private async awaitCliRelayAndExit(responsePath: string) {
    try {
      const response = await waitForFtpCliRelayResponse(responsePath, 20_000);
      for (const line of response.stdoutLines ?? []) {
        console.log(line);
      }
      for (const line of response.stderrLines ?? []) {
        console.error(line);
      }
      app.exit(response.exitCode);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      app.exit(3);
    }
  }
}

function hasFtpCliArgs(argv: string[]) {
  return argv.includes('ftp');
}

function createFtpCliRelayResponsePath() {
  return path.join(os.tmpdir(), 'guyantools-cli', `${randomUUID()}.json`);
}

async function writeFtpCliRelayResponse(responsePath: string, response: FtpCliRelayResponse) {
  await fs.mkdir(path.dirname(responsePath), { recursive: true });
  await fs.writeFile(responsePath, JSON.stringify(response, null, 2), 'utf8');
}

async function waitForFtpCliRelayResponse(responsePath: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const raw = await fs.readFile(responsePath, 'utf8');
      const parsed = JSON.parse(raw) as FtpCliRelayResponse;
      await fs.rm(responsePath, { force: true });
      return parsed;
    } catch {
      await delay(100);
    }
  }
  throw new Error('等待主实例返回 FTP CLI 结果超时');
}

function isPathInsideRoot(filePath: string, rootPath: string) {
  const resolvedPath = path.resolve(filePath);
  const resolvedRoot = path.resolve(rootPath);
  return resolvedPath === resolvedRoot || resolvedPath.startsWith(`${resolvedRoot}${path.sep}`);
}

async function serveLocalAsset(
  request: Request,
  filePath: string,
  rootPath: string,
  contentType?: string
) {
  // Protocol URLs carry a root-relative asset name; knowledge records may already
  // contain an absolute storage path. Resolve both forms before the traversal check.
  const resolvedPath = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(rootPath, filePath);
  if (!isPathInsideRoot(resolvedPath, rootPath)) {
    return new Response('Forbidden', { status: 403 });
  }

  try {
    const file = await fs.stat(resolvedPath);
    if (!file.isFile()) {
      return new Response('Not found', { status: 404 });
    }

    const headers = new Headers({
      'Content-Type': contentType || guessLocalAssetMimeType(resolvedPath),
      'Cache-Control': 'no-store',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(file.size),
      'Access-Control-Allow-Origin': '*',
    });
    const range = parseByteRange(request.headers.get('range'), file.size);
    if (range && 'invalid' in range) {
      headers.set('Content-Range', `bytes */${file.size}`);
      headers.set('Content-Length', '0');
      return new Response(null, { status: 416, headers });
    }

    const start = range && 'start' in range ? range.start : 0;
    const end = range && 'end' in range ? range.end : Math.max(0, file.size - 1);
    headers.set('Content-Length', String(Math.max(0, end - start + 1)));
    if (range && 'start' in range) {
      headers.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
    }

    if (request.method === 'HEAD' || file.size === 0) {
      return new Response(null, { status: range && 'start' in range ? 206 : 200, headers });
    }

    const stream = createReadStream(resolvedPath, { start, end });
    return new Response(Readable.toWeb(stream) as unknown as BodyInit, {
      status: range && 'start' in range ? 206 : 200,
      headers,
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

function parseByteRange(
  value: string | null,
  size: number
): { start: number; end: number } | { invalid: true } | null {
  if (!value || size <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return { invalid: true };

  const requestedStart = match[1] ? Number(match[1]) : null;
  const requestedEnd = match[2] ? Number(match[2]) : null;
  if (
    (requestedStart !== null && !Number.isSafeInteger(requestedStart)) ||
    (requestedEnd !== null && !Number.isSafeInteger(requestedEnd))
  ) {
    return { invalid: true };
  }

  const isSuffixRange = requestedStart === null;
  const start = isSuffixRange ? Math.max(0, size - (requestedEnd ?? 0)) : requestedStart;
  const end = isSuffixRange ? size - 1 : Math.min(size - 1, requestedEnd ?? size - 1);
  return start <= end && start < size ? { start, end } : { invalid: true };
}

function guessLocalAssetMimeType(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.md' || ext === '.markdown') return 'text/markdown; charset=utf-8';
  if (ext === '.txt' || ext === '.csv' || ext === '.log') return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

export default new App();
