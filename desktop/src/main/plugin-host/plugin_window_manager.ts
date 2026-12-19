import { BrowserWindow } from 'electron';
import path from 'node:path';
import type { PluginWindowContribution } from '@/contracts/plugin_host';
import { waitForDevServer } from '../windows/wait_for_dev_server';
import { resolveWindowIconPath } from '../windows/window_icon';

type PluginWindowEntry = {
  pluginId: string;
  windowId: string;
  window: BrowserWindow;
};

type PluginWindowClosedHandler = (entry: PluginWindowEntry) => void | Promise<void>;

export class PluginWindowManager {
  private readonly entries = new Map<string, PluginWindowEntry>();

  constructor(private readonly onClosed: PluginWindowClosedHandler) {}

  async open(pluginId: string, contribution: PluginWindowContribution) {
    const key = this.key(pluginId, contribution.id);
    const existing = this.entries.get(key);
    if (existing && !existing.window.isDestroyed()) {
      this.show(existing.window);
      return existing.window;
    }
    if (existing) this.entries.delete(key);

    const window = new BrowserWindow({
      width: contribution.width ?? 1120,
      height: contribution.height ?? 760,
      minWidth: contribution.minWidth ?? 720,
      minHeight: contribution.minHeight ?? 520,
      show: false,
      title: contribution.title,
      icon: resolveWindowIconPath(),
      backgroundColor: '#f7fbff',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        webviewTag: true,
      },
    });
    const entry = { pluginId, windowId: contribution.id, window };
    this.entries.set(key, entry);
    window.on('closed', () => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      void this.onClosed(entry);
    });

    const hash = this.routeHash(pluginId, contribution.pageId, contribution.id);
    try {
      if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
        const url = MAIN_WINDOW_VITE_DEV_SERVER_URL + '/plugin_window.html';
        await waitForDevServer(url);
        await window.loadURL(url + '#' + hash);
      } else {
        await window.loadFile(
          path.join(__dirname, '../renderer/' + MAIN_WINDOW_VITE_NAME + '/plugin_window.html'),
          { hash }
        );
      }
      this.show(window);
      return window;
    } catch (error) {
      if (!window.isDestroyed()) window.close();
      throw error;
    }
  }

  getByWebContentsId(id: number) {
    return [...this.entries.values()].find((entry) => entry.window.webContents.id === id)?.window;
  }

  async closePlugin(pluginId: string) {
    for (const [key, entry] of this.entries) {
      if (entry.pluginId !== pluginId) continue;
      this.entries.delete(key);
      if (!entry.window.isDestroyed()) entry.window.close();
    }
  }

  async dispose() {
    for (const entry of this.entries.values()) {
      if (!entry.window.isDestroyed()) entry.window.close();
    }
    this.entries.clear();
  }

  private show(window: BrowserWindow) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  private key(pluginId: string, windowId: string) {
    return pluginId + ':' + windowId;
  }

  private routeHash(pluginId: string, pageId: string, windowId: string) {
    return (
      '/plugins/runtime/' +
      encodeURIComponent(pluginId) +
      '/' +
      encodeURIComponent(pageId) +
      '?pluginWindow=' +
      encodeURIComponent(windowId)
    );
  }
}
