import { BrowserWindow, ipcMain, type WebContents } from 'electron';
import os from 'node:os';
import type { AppConfig, AppConfigPatch, AppSettingsTabId } from '@/contracts/app_config';
import {
  createDefaultAppConfig,
  createDefaultSettingsTabPersonalization,
} from '@/contracts/app_config';
import { appConfigManager } from './manager';

let registered = false;
const motionSubscribers = new Set<WebContents>();

export function registerAppConfigIpcHandlers() {
  if (registered) {
    return;
  }

  ipcMain.handle('app-config:get', async () =>
    sanitizeConfigForRenderer(await appConfigManager.getConfig())
  );
  ipcMain.handle('app-config:update', async (_event, patch: AppConfigPatch) =>
    sanitizeConfigForRenderer(await appConfigManager.updateConfig(patch))
  );
  ipcMain.handle('app-config:watch-motion', async ({ sender }) => {
    if (!motionSubscribers.has(sender)) {
      motionSubscribers.add(sender);
      sender.once('destroyed', () => motionSubscribers.delete(sender));
    }
    return (await appConfigManager.getConfig()).appearance.motionPreference;
  });
  ipcMain.handle('app-config:list-fonts', async (event) =>
    appConfigManager.listLocalFonts(event.sender)
  );
  ipcMain.handle('app-config:list-network-interfaces', async () => listNetworkInterfaces());
  appConfigManager.subscribe((config, patch) => {
    const safeConfig = sanitizeConfigForRenderer(config);
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send('app-config:changed', safeConfig);
      }
    }
    if (!patch || patch.appearance?.motionPreference !== undefined) {
      for (const contents of motionSubscribers) {
        if (!contents.isDestroyed()) {
          contents.send('app-config:motion-changed', config.appearance.motionPreference);
        }
      }
    }
  });

  registered = true;
}

function sanitizeConfigForRenderer(config: AppConfig): AppConfig {
  return {
    ...config,
    features: {
      ...config.features,
      settings: {
        ...config.features.settings,
        tabs: sanitizeSettingsTabs(config.features.settings.tabs),
      },
    },
  };
}

function sanitizeSettingsTabs(tabs: AppConfig['features']['settings']['tabs']) {
  const tabIds = Object.keys(createDefaultAppConfig().features.settings.tabs) as AppSettingsTabId[];
  const result = {} as Record<
    AppSettingsTabId,
    ReturnType<typeof createDefaultSettingsTabPersonalization>
  >;
  for (const tabId of tabIds) {
    result[tabId] = tabs[tabId] ?? createDefaultSettingsTabPersonalization();
  }

  return result;
}

function listNetworkInterfaces() {
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, addresses]) =>
      (addresses ?? []).map((address) => ({
        key: `${name}|${address.address}`,
        name,
        address: address.address,
        family: address.family,
        internal: address.internal,
        mac: address.mac,
        cidr: address.cidr,
      }))
    )
    .filter((item) => item.family === 'IPv4')
    .sort(
      (a, b) =>
        Number(a.internal) - Number(b.internal) ||
        a.name.localeCompare(b.name) ||
        a.address.localeCompare(b.address)
    );
}
