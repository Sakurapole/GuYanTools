import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { PluginApiError } from './plugin_api_error';

/** Applies to this process only. Never persist this filtered view of the registry. */
export class PluginStartupPolicy {
  readonly safeMode: boolean;
  constructor(argv: readonly string[] = process.argv) {
    this.safeMode = argv.includes('--disable-plugins') || argv.includes('--plugin-safe-mode');
  }
  allowed(record: InstalledPluginRecord) {
    return !this.safeMode || record.installSource?.type === 'builtin';
  }
  assertAllowed(record?: InstalledPluginRecord | null) {
    if (record && !this.allowed(record))
      throw new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_SAFE_MODE');
  }
  visible(records: InstalledPluginRecord[]): InstalledPluginRecord[] {
    if (!this.safeMode) return records;
    return records.map((record) =>
      this.allowed(record)
        ? record
        : {
            ...record,
            enabled: false,
            status: 'disabled',
            error: '安全模式下已临时停用第三方插件',
          }
    );
  }
}
