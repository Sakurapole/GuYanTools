import {
  isPluginSettingValue,
  validatePluginSettings,
  type PluginSettingSchema,
} from '@guyantools/plugin-sdk';
import type {
  PluginBackupResult,
  PluginStateManagementApi,
  PluginStateReset,
  PluginStateRetention,
  PluginStateStats,
} from '@/contracts/plugin_state_management';
import { PluginApiError } from '../plugin_api_error';
import {
  decodeLegacyValue,
  validateKey,
  type PluginStateDatabase,
  type PluginStateDocument,
  type StorageService,
} from './plugin_state';
import { MAX_BACKUP_BYTES, nativeBackupFiles } from './plugin_backup_file';

interface Identity {
  id: string;
  version: string;
  settings?: Record<string, PluginSettingSchema>;
}
const format = 'guyantools.plugin-state';
const isCache = (key: string) => /^cache[.:]/.test(key);
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const sensitive =
  /(token|secret|password|passwd|api[-_. ]?key|private[-_. ]?key|cookie|authorization|credential|session|sessdata|grant|handle|rootPath|accessMode|ciphertext)/i;
const unsafeName = (key: string) =>
  ['__proto__', 'prototype', 'constructor'].includes(key) || sensitive.test(key);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
function invalid(): never {
  throw new PluginApiError('INVALID_INPUT', 'PLUGIN_BACKUP_INVALID');
}

// Never include a partial object: stripping just one field could change its meaning on restore.
function portable(value: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') {
    if (
      /(?:\bBearer\s+|-----BEGIN .*PRIVATE KEY|\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b)/i.test(
        value
      )
    )
      return false;
    if (/^\s*[[{]/.test(value)) {
      const parsed = decodeLegacyValue(value);
      if (typeof parsed === 'object') return portable(parsed, depth + 1);
    }
    return true;
  }
  if (Array.isArray(value)) return value.every((item) => portable(item, depth + 1));
  if (record(value))
    return Object.entries(value).every(([k, v]) => !unsafeName(k) && portable(v, depth + 1));
  return value === null || typeof value === 'boolean';
}

function stats(doc: PluginStateDocument, quotaBytes: number): PluginStateStats {
  const kv = Object.keys(doc.kv);
  const cache = kv.filter(isCache);
  const bytes = (keys: string[]) =>
    keys.length ? size(Object.fromEntries(keys.map((key) => [key, doc.kv[key]]))) : 0;
  const settingOverrides = Object.keys(doc.settings).length;
  return {
    kvKeys: kv.length,
    kvBytes: kv.length ? size(doc.kv) : 0,
    cacheKeys: cache.length,
    cacheBytes: bytes(cache),
    settingOverrides,
    settingsBytes: settingOverrides ? size(doc.settings) : 0,
    quotaBytes,
  };
}

function settingAddress(address: string) {
  const path: unknown = address.startsWith('[') ? decodeLegacyValue(address) : [address];
  if (
    !Array.isArray(path) ||
    path.length < 1 ||
    path.length > 3 ||
    !path.every((part) => typeof part === 'string' && part.trim() && part.length <= 512)
  )
    invalid();
  return path as string[];
}

function prepare(doc: PluginStateDocument, manifest: Identity, importing: boolean) {
  const kv: Record<string, unknown> = Object.create(null);
  const settings: Record<string, unknown> = Object.create(null);
  let excluded = 0;
  for (const [key, value] of Object.entries(doc.kv)) {
    if (isCache(key) || unsafeName(key) || !portable(value)) {
      excluded++;
      continue;
    }
    try {
      validateKey(key);
    } catch {
      if (importing) invalid();
      excluded++;
      continue;
    }
    kv[key] = value;
  }
  const schema = manifest.settings ?? {};
  validatePluginSettings(schema);
  for (const [address, raw] of Object.entries(doc.settings)) {
    const path = settingAddress(address);
    const key = path[0];
    if (unsafeName(key) || !portable(raw)) {
      excluded++;
      continue;
    }
    const field = Object.hasOwn(schema, key) ? schema[key] : undefined;
    const value =
      field &&
      !importing &&
      !address.startsWith('[') &&
      typeof raw === 'string' &&
      !isPluginSettingValue(field, raw)
        ? decodeLegacyValue(raw)
        : raw;
    const normalized = JSON.stringify(path);
    if (!field || !isPluginSettingValue(field, value) || Object.hasOwn(settings, normalized)) {
      if (importing) invalid();
      excluded++;
      continue;
    }
    settings[normalized] = value;
  }
  const entries = Object.keys(kv).length + Object.keys(settings).length;
  return { kv, settings, entries, excluded };
}

// Workspace IDs are persisted in the backup, never accepted as proof of ownership.
async function checkScopes(
  db: PluginStateDatabase,
  pluginId: string,
  settings: Record<string, unknown>
) {
  const workspaces = new Map<string, Set<string>>();
  for (const address of Object.keys(settings)) {
    const [, workspace, instance] = settingAddress(address);
    if (!workspace) continue;
    if (!workspaces.has(workspace)) workspaces.set(workspace, new Set());
    if (instance) workspaces.get(workspace)!.add(instance);
  }
  if (!workspaces.size) return;
  const available = new Set(
    ((await db.listHomeWorkspaces?.()) ?? []).map((profile) => profile.key)
  );
  for (const [key, instances] of workspaces) {
    if (!available.has(key)) invalid();
    if (!instances.size) continue;
    const layout = await db.getHomeLayoutMetadata?.(key);
    if (!layout || layout.workspaceKey !== key) invalid();
    for (const category of layout.categories)
      for (const widget of category.widgets) {
        if (
          !instances.has(widget.id) ||
          widget.sourceType !== 'plugin' ||
          widget.widgetType !== 'plugin'
        )
          continue;
        const config = decodeLegacyValue(widget.widgetConfig ?? '');
        if (
          record(config) &&
          config.pluginId === pluginId &&
          typeof config.widgetId === 'string' &&
          config.widgetId.trim()
        )
          instances.delete(widget.id);
      }
    if (instances.size) throw new PluginApiError('OWNER_MISMATCH', 'PLUGIN_WIDGET_INSTANCE_DENIED');
  }
}

export class PluginBackupService implements PluginStateManagementApi {
  constructor(
    private readonly storage: StorageService,
    private readonly getManifest: (pluginId: string) => Identity | undefined | null,
    private readonly uninstall: (
      pluginId: string,
      retention: PluginStateRetention
    ) => Promise<unknown>,
    private readonly files = nativeBackupFiles
  ) {}

  private identity(pluginId: string) {
    const manifest = this.getManifest(pluginId);
    if (!manifest || manifest.id !== pluginId || !manifest.version)
      throw new PluginApiError('PLUGIN_NOT_FOUND', 'PLUGIN_BACKUP_PLUGIN_MISSING');
    return {
      id: manifest.id,
      version: manifest.version,
      settings: structuredClone(manifest.settings),
    };
  }

  async getPluginStateStats(pluginId: string) {
    this.identity(pluginId);
    return this.storage.stateTransaction(pluginId, false, (doc) =>
      stats(doc, this.storage.quotaBytes)
    );
  }

  async exportPluginState(pluginId: string): Promise<PluginBackupResult | null> {
    const manifest = this.identity(pluginId);
    const { kv, settings, entries, excluded } = await this.storage.stateTransaction(
      pluginId,
      false,
      (doc) => prepare(doc, manifest, false)
    );
    const text = JSON.stringify({
      format,
      version: 1,
      pluginId,
      pluginVersion: manifest.version,
      kv,
      settings,
    });
    if (Buffer.byteLength(text) > MAX_BACKUP_BYTES) invalid();
    return (await this.files.save(pluginId, text)) ? { entries, excluded } : null;
  }

  async importPluginState(pluginId: string): Promise<PluginBackupResult | null> {
    const manifest = this.identity(pluginId);
    const text = await this.files.pick();
    if (text === null) return null;
    if (Buffer.byteLength(text) > MAX_BACKUP_BYTES) invalid();
    const data = decodeLegacyValue(text);
    if (
      !record(data) ||
      data.format !== format ||
      data.version !== 1 ||
      !record(data.kv) ||
      !record(data.settings) ||
      Object.keys(data).length !== 6
    )
      invalid();
    if (data.pluginId !== pluginId || data.pluginVersion !== manifest.version)
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_BACKUP_IDENTITY_MISMATCH');
    const { kv, settings, entries, excluded } = prepare(
      { kv: data.kv, settings: data.settings },
      manifest,
      true
    );
    if (!entries) invalid();
    if (!(await this.files.confirm(pluginId, entries))) return null;
    return this.storage.stateTransaction(pluginId, true, async (doc, db) => {
      await checkScopes(db, pluginId, settings);
      const current = this.identity(pluginId);
      if (
        current.version !== manifest.version ||
        JSON.stringify(current.settings) !== JSON.stringify(manifest.settings)
      )
        invalid();
      for (const [key, value] of Object.entries(kv)) {
        if (Object.hasOwn(doc.kv, key) && !portable(doc.kv[key])) invalid();
        doc.kv[key] = value;
      }
      for (const [address, value] of Object.entries(settings)) {
        const path = settingAddress(address);
        if (path.length === 1) delete doc.settings[path[0]];
        doc.settings[address] = value;
      }
      return { entries, excluded };
    });
  }

  async resetPluginState(pluginId: string, target: PluginStateReset) {
    this.identity(pluginId);
    if (!['settings', 'storage', 'cache'].includes(target)) invalid();
    return this.storage.stateTransaction(pluginId, true, (doc) => {
      if (target === 'settings') doc.settings = {};
      else if (target === 'storage') doc.kv = {};
      else for (const key of Object.keys(doc.kv)) if (isCache(key)) delete doc.kv[key];
      return stats(doc, this.storage.quotaBytes);
    });
  }

  async uninstallPluginWithState(pluginId: string, retention: PluginStateRetention) {
    this.identity(pluginId);
    if (retention !== 'keep' && retention !== 'remove') invalid();
    // Persist the choice before removing the registration that distinguishes an upgrade from a reinstall.
    if (retention === 'keep') await this.storage.retainPluginState(pluginId);
    await this.uninstall(pluginId, retention);
    if (retention === 'remove') await this.storage.removePluginState(pluginId);
  }
}
