/** Management UI only. Do not expose these operations to plugin runtimes. */
export interface PluginStateStats {
  kvKeys: number;
  kvBytes: number;
  cacheKeys: number;
  cacheBytes: number;
  settingOverrides: number;
  settingsBytes: number;
  quotaBytes: number;
}

export interface PluginBackupResult {
  entries: number;
  excluded: number;
}

export type PluginStateReset = 'cache' | 'settings' | 'storage';
export type PluginStateRetention = 'keep' | 'remove';

// File paths and backup contents stay in the main process. Null means cancelled.
export interface PluginStateManagementApi {
  /** plugin-host:state-stats */
  getPluginStateStats(pluginId: string): Promise<PluginStateStats>;
  /** plugin-host:state-export */
  exportPluginState(pluginId: string): Promise<PluginBackupResult | null>;
  /** plugin-host:state-import */
  importPluginState(pluginId: string): Promise<PluginBackupResult | null>;
  /** plugin-host:state-reset */
  resetPluginState(pluginId: string, target: PluginStateReset): Promise<PluginStateStats>;
  /** plugin-host:uninstall-with-state */
  uninstallPluginWithState(pluginId: string, retention: PluginStateRetention): Promise<void>;
}
