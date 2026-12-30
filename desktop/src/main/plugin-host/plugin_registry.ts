import fs from 'fs-extra';
import { dbManager } from '../../core/database';
import type { InstalledPluginRecord, PluginLifecycleState } from '@/contracts/plugin_host';

function nowIso() {
  return new Date().toISOString();
}

function isInstalledPluginRecord(value: unknown): value is InstalledPluginRecord {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const record = value as InstalledPluginRecord;
  return Boolean(record.manifest?.id && record.manifest?.entry && record.status);
}

/** 将 InstalledPluginRecord 序列化为 JSON 字符串供 NAPI 使用 */
function serializeRecord(record: InstalledPluginRecord): string {
  return JSON.stringify({
    manifest: record.manifest,
    enabled: record.enabled,
    status: record.status,
    installSource: record.installSource,
    resolvedEntryPaths: record.resolvedEntryPaths,
    approvedPermissions: record.approvedPermissions,
    packageName: record.packageName ?? null,
    localPath: record.localPath ?? null,
    error: record.error ?? null,
    consecutiveStartFailures: record.consecutiveStartFailures ?? 0,
    signatureVerified: record.signatureVerified ?? false,
    signatureWarning: record.signatureWarning ?? null,
    installedAt: record.installedAt,
    updatedAt: record.updatedAt,
    packageSha256: record.packageSha256 ?? null,
  });
}

/** 将 NAPI 返回的 JSON 字符串反序列化为 InstalledPluginRecord */
function deserializeRecord(json: string): InstalledPluginRecord | null {
  try {
    const parsed = JSON.parse(json);
    if (!isInstalledPluginRecord(parsed)) {
      return null;
    }
    if (
      (parsed.installSource?.type === 'zip' || parsed.installSource?.type === 'marketplace') &&
      parsed.installSource.archive
    ) {
      const { sha256, signatureVerified, signatureWarning } = parsed.installSource.archive;
      return { ...parsed, packageSha256: sha256, signatureVerified, signatureWarning };
    }
    return parsed;
  } catch {
    return null;
  }
}

export class PluginRegistry {
  /** 内存缓存：保持与 SQLite 同步 */
  private records = new Map<string, InstalledPluginRecord>();

  constructor(
    /** 仅用于删除已废弃的旧版 JSON 注册表及其备份 */
    private readonly legacyRegistryFile: string
  ) {}

  async initialize() {
    const db = dbManager.getDatabase();

    // 1. 从 SQLite 加载现有记录
    const rows: string[] = await db.listInstalledPlugins();
    this.records.clear();
    for (const json of rows) {
      const record = deserializeRecord(json);
      if (record) {
        this.records.set(record.manifest.id, record);
      }
    }

    // The JSON registry is obsolete. Discard it after SQLite has been loaded;
    // it must never override or populate the current database.
    await this.discardLegacyFiles();
  }

  private async discardLegacyFiles() {
    try {
      await fs.remove(this.legacyRegistryFile);
      await fs.remove(this.legacyRegistryFile + '.bak');
    } catch (error) {
      console.error('[PluginRegistry] 删除旧版 JSON 注册表失败:', error);
    }
  }

  private async persistRecord(record: InstalledPluginRecord) {
    const db = dbManager.getDatabase();
    await db.upsertPlugin(serializeRecord(record));
  }

  list() {
    return Array.from(this.records.values()).sort((a, b) =>
      a.manifest.displayName.localeCompare(b.manifest.displayName)
    );
  }

  get(pluginId: string) {
    return this.records.get(pluginId);
  }

  async upsert(record: InstalledPluginRecord) {
    const next: InstalledPluginRecord = { ...record, updatedAt: nowIso() };
    await this.persistRecord(next);
    this.records.set(next.manifest.id, next);
    return next;
  }

  async updateStatus(
    pluginId: string,
    status: PluginLifecycleState,
    enabled?: boolean,
    error?: string
  ) {
    const current = this.records.get(pluginId);
    if (!current) {
      throw new Error(`Plugin ${pluginId} is not registered`);
    }

    const next: InstalledPluginRecord = {
      ...current,
      status,
      enabled: typeof enabled === 'boolean' ? enabled : current.enabled,
      error,
      updatedAt: nowIso(),
    };

    this.records.set(pluginId, next);
    await this.persistRecord(next);
    return next;
  }

  async updateStartFailures(pluginId: string, consecutiveStartFailures: number, error?: string) {
    const current = this.records.get(pluginId);
    if (!current) {
      throw new Error(`Plugin ${pluginId} is not registered`);
    }

    const next: InstalledPluginRecord = {
      ...current,
      consecutiveStartFailures,
      error,
      updatedAt: nowIso(),
    };

    this.records.set(pluginId, next);
    await this.persistRecord(next);
    return next;
  }

  async remove(pluginId: string) {
    this.records.delete(pluginId);
    const db = dbManager.getDatabase();
    await db.removePlugin(pluginId);
  }
}
