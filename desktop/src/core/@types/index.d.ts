import type { AiWorkbenchApi } from '@/contracts/ai_workbench';
import type { HomeWallpaperApi } from '@/contracts/home_wallpaper';
import type { HomeLayoutApi } from '@/contracts/home_layout';
import type { AppConfigApi } from '@/contracts/app_config';
import type { SyncApi } from '@/contracts/sync';
import type { HomeProfileApi } from '@/contracts/home_profile';
import type { HomeWorkspaceApi } from '@/contracts/home_workspace';
import type { PluginHostApi, PluginRuntimeApi } from '@/contracts/plugin_host';
import type { HostOverlayApi } from '@/contracts/host_overlay';
import type { ShortcutsApi } from '@/contracts/shortcuts';
import type { QuickLaunchApi } from '@/contracts/quick_launch';
import type { WorkspaceWindowApi } from '@/contracts/workspace_window';
import type { NotificationApi } from '@/contracts/notification';
import type { TrayApi } from '@/contracts/tray';
import type { FtpApi } from '@/contracts/ftp';
import type { MultiDeviceClipboardApi } from '@/contracts/multi_device_clipboard';
import type { TodoApi } from '@/contracts/todo';
import type { KnowledgeApi, QuickNoteWindowApi } from '@/contracts/knowledge';
import type { ScreenshotApi } from '@/contracts/screenshot';
import type { MusicHostApi } from '@/contracts/music';

// export * from './plugin.d.ts';
export {};

interface IpcRenderer {
  send: (channel: string, ...args: any[]) => void;
  on: (channel: string, listener: (...args: any[]) => void) => () => void;
}

type PluginAPI = PluginRuntimeApi;

declare global {
  namespace globalThis {
    var LOCAL_PLUGINS: {
      plguins: PluginInfo[];
      downloadPlugin: (plugin: PluginInfo) => Promise<void>;
      importFromLocalFiles: () => Promise<void>;
      getPluginWebContentsView: (
        plugin: PluginInfo,
        windowOptions: { width: number; height: number; x: number; y: number }
      ) => Promise<WebContentsView>;
    };
  }

  interface Window {
    ipcRenderer?: IpcRenderer;
    pluginAPI?: PluginAPI;
    homeLayoutApi?: HomeLayoutApi;
    homeWallpaperApi?: HomeWallpaperApi;
    homeProfileApi?: HomeProfileApi;
    pluginHostApi?: PluginHostApi;
    hostOverlayApi?: HostOverlayApi;
    appConfigApi?: AppConfigApi;
    syncApi?: SyncApi;
    shortcutsApi?: ShortcutsApi;
    quickLaunchApi?: QuickLaunchApi;
    workspaceWindowApi?: WorkspaceWindowApi;
    notificationApi?: NotificationApi;
    homeWorkspaceApi?: HomeWorkspaceApi;
    todoApi?: TodoApi;
    knowledgeApi?: KnowledgeApi;
    quickNoteWindowApi?: QuickNoteWindowApi;
    screenshotApi?: ScreenshotApi;
    musicApi?: MusicHostApi;
    aiWorkbenchApi?: AiWorkbenchApi;
    trayApi?: TrayApi;
    multiDeviceClipboardApi?: MultiDeviceClipboardApi;
    ftpApi: FtpApi;
  }
}
