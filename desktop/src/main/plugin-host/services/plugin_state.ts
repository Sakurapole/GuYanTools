import { PluginApiError } from '../plugin_api_error';
import { DEFAULT_PLUGIN_QUOTA_LIMITS } from '../quota';

import type { WorkspaceDatabase } from './workspace_service';

export interface PluginStateDatabase extends Partial<WorkspaceDatabase> {
  deletePluginStateValue?(pluginId: string, key: string): Promise<void>;
  getPluginStateValue(pluginId: string, key: string): Promise<string | null>;
  setPluginStateValue(pluginId: string, key: string, value: string): Promise<void>;
  listSettings(): Promise<Array<{ key: string; value: string; description?: string | null }>>;
}

export type PluginStateOperation =
  { type: 'set'; key: string; value: unknown } | { type: 'delete'; key: string };

type Values = Record<string, unknown>;

export function decodeLegacyValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function isObject(value: unknown): value is Values {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

export interface PluginStateDocument {
  kv: Values;
  settings: Values;
}

// The native key is plugin.<owner>.<key>. Underscores cannot occur in a manifest ID.
const OWNER = '__plugin_state_v3__';
const RETENTION_OWNER = '__plugin_state_retention__';
const queues = new WeakMap<PluginStateDatabase, Map<string, Promise<unknown>>>();

function parseMap(raw: string): Values {
  const value = decodeLegacyValue(raw);
  if (!isObject(value)) throw new PluginApiError('INTERNAL', 'PLUGIN_STATE_CORRUPT');
  return value;
}

async function migrate(db: PluginStateDatabase, pluginId: string) {
  const [kv, settings] = await Promise.all(
    ['kv', 'settings'].map((name) => db.getPluginStateValue('__plugin_' + name + '_v2__', pluginId))
  );
  const doc: PluginStateDocument = {
    kv: kv == null ? Object.create(null) : parseMap(kv),
    settings: settings == null ? Object.create(null) : parseMap(settings),
  };
  if (kv != null && settings != null) return doc;
  // An existing v2 namespace is authoritative even when empty. Do not revive deleted keys.
  const prefix = 'plugin.' + pluginId + '.';
  for (const row of await db.listSettings()) {
    if (row.description !== 'Plugin state: ' + pluginId || !row.key.startsWith(prefix)) continue;
    const key = row.key.slice(prefix.length);
    if (/^settings\.[A-Za-z][A-Za-z0-9._-]*$/.test(key)) {
      if (settings == null) doc.settings[key.slice('settings.'.length)] = row.value;
    } else if (kv == null) doc.kv[key] = decodeLegacyValue(row.value);
  }
  return doc;
}

export class PluginStateStore {
  constructor(
    private readonly getDatabase: () => PluginStateDatabase,
    private readonly namespace: keyof PluginStateDocument,
    readonly maxBytes = DEFAULT_PLUGIN_QUOTA_LIMITS.storageBytes
  ) {}

  access<T>(pluginId: string, write: boolean, apply: (values: Values) => T | Promise<T>) {
    return this.transaction(pluginId, write, (doc) => apply(doc[this.namespace]));
  }

  // Each operation receives a private working copy. The sole commit point is one SQLite
  // upsert, shared across KV, scoped settings and management, including first migration.
  async transaction<T>(
    pluginId: string,
    write: boolean,
    apply: (doc: PluginStateDocument, db: PluginStateDatabase) => T | Promise<T>
  ): Promise<T> {
    if (typeof pluginId !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/.test(pluginId))
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_ID_INVALID');
    const db = this.getDatabase();
    let pending = queues.get(db);
    if (!pending) queues.set(db, (pending = new Map()));
    const run = async () => {
      const raw = await db.getPluginStateValue(OWNER, pluginId);
      const doc = raw == null ? await migrate(db, pluginId) : parseMap(raw);
      if (!isObject(doc.kv) || !isObject(doc.settings))
        throw new PluginApiError('INTERNAL', 'PLUGIN_STATE_CORRUPT');
      const state = { kv: doc.kv, settings: doc.settings };
      const original = raw ?? JSON.stringify(state);
      const result = await apply(state, db);
      if (write || raw == null) {
        const next = JSON.stringify(state);
        const size = Buffer.byteLength(next);
        if (
          write &&
          next !== original &&
          size > this.maxBytes &&
          size >= Buffer.byteLength(original)
        )
          throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_STORAGE_LIMIT');
        if (next !== raw) await db.setPluginStateValue(OWNER, pluginId, next);
      }
      return result;
    };
    const previous = pending.get(pluginId);
    const current = previous ? previous.then(run, run) : run();
    pending.set(pluginId, current);
    try {
      return await current;
    } finally {
      if (pending.get(pluginId) === current) pending.delete(pluginId);
    }
  }
}

export function validateKey(key: string, prefix = false) {
  if (
    typeof key !== 'string' ||
    (!prefix && !key.trim()) ||
    key.length > 512 ||
    /\p{Cc}/u.test(key)
  ) {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_STORAGE_KEY_INVALID');
  }
}

// IPC can carry cycles, binary data and non-finite numbers. Refuse lossy JSON conversions.
function snapshot(value: unknown) {
  try {
    const seen = new Set<object>();
    const text = JSON.stringify(value, function (key, item: unknown) {
      if (typeof item === 'number' && !Number.isFinite(item)) throw new Error();
      if (['undefined', 'bigint', 'function', 'symbol'].includes(typeof item)) throw new Error();
      if (item !== this[key]) throw new Error();
      if (item && typeof item === 'object') {
        if (seen.has(item) || (!Array.isArray(item) && !isObject(item))) throw new Error();
        seen.add(item);
      }
      return item;
    });
    return JSON.parse(text) as unknown;
  } catch {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_STORAGE_VALUE_INVALID');
  }
}

export class StorageService {
  private readonly store: PluginStateStore;
  constructor(
    private readonly getDatabase: () => PluginStateDatabase,
    maxBytes?: number
  ) {
    this.store = new PluginStateStore(getDatabase, 'kv', maxBytes);
  }

  get quotaBytes() {
    return this.store.maxBytes;
  }

  // Main-process management only. Never expose a callback or the database through IPC.
  stateTransaction<T>(
    pluginId: string,
    write: boolean,
    apply: (state: PluginStateDocument, db: PluginStateDatabase) => T | Promise<T>
  ) {
    return this.store.transaction(pluginId, write, apply);
  }

  async retainPluginState(pluginId: string) {
    await this.getDatabase().setPluginStateValue(RETENTION_OWNER, pluginId, 'true');
  }

  async removePluginState(pluginId: string, options?: { preserveRetained: boolean }) {
    const db = await this.stateTransaction(pluginId, true, async (doc, db) => {
      if (
        options?.preserveRetained &&
        (await db.getPluginStateValue(RETENTION_OWNER, pluginId)) === 'true'
      ) {
        return;
      }
      doc.kv = {};
      doc.settings = {};
      return db;
    });
    // Leave the empty v3 document as a tombstone, even if old-row cleanup is interrupted.
    if (!db?.deletePluginStateValue) return;
    for (const owner of [RETENTION_OWNER, '__plugin_kv_v2__', '__plugin_settings_v2__'])
      await db.deletePluginStateValue(owner, pluginId);
    const prefix = 'plugin.' + pluginId + '.';
    for (const row of await db.listSettings()) {
      if (row.description === 'Plugin state: ' + pluginId && row.key.startsWith(prefix))
        await db.deletePluginStateValue(pluginId, row.key.slice(prefix.length));
    }
  }

  async getPluginState(pluginId: string, key: string) {
    validateKey(key);
    return this.store.access(pluginId, false, (values) =>
      Object.hasOwn(values, key) ? values[key] : null
    );
  }

  async listPluginStateKeys(pluginId: string, prefix = '') {
    validateKey(prefix, true);
    return this.store.access(pluginId, false, (values) =>
      Object.keys(values)
        .filter((key) => key.startsWith(prefix))
        .sort()
    );
  }

  setPluginState(pluginId: string, key: string, value: unknown) {
    return this.batchPluginState(pluginId, [{ type: 'set', key, value }]);
  }

  deletePluginState(pluginId: string, key: string) {
    return this.batchPluginState(pluginId, [{ type: 'delete', key }]);
  }

  async batchPluginState(pluginId: string, operations: readonly PluginStateOperation[]) {
    if (!Array.isArray(operations) || operations.length > 1000) {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_STORAGE_BATCH_INVALID');
    }
    const changes = new Map<string, unknown>();
    for (const op of operations) {
      if (op?.type !== 'set' && op?.type !== 'delete')
        throw new PluginApiError('INVALID_INPUT', 'PLUGIN_STORAGE_OPERATION_INVALID');
      validateKey(op.key);
      changes.set(op.key, op.type === 'set' ? snapshot(op.value) : undefined);
    }
    await this.store.access(pluginId, true, (values) => {
      for (const [key, value] of changes) {
        if (value === undefined) delete values[key];
        else
          Object.defineProperty(values, key, {
            value,
            enumerable: true,
            configurable: true,
            writable: true,
          });
      }
    });
  }

  getCapabilities() {
    return [
      'plugin.self.get',
      'plugin.self.set',
      'plugin.self.delete',
      'plugin.self.keys',
      'plugin.self.batch',
    ];
  }
}
