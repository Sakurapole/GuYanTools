import { randomUUID } from 'node:crypto';
import { PluginApiError } from './plugin_api_error';

type HandleRecord = {
  kind: string;
  id: string;
  expiresAt: number;
};

/** In-memory, plugin-owned handles. Raw database identifiers never cross the runtime boundary. */
export class ScopedHandleStore {
  private readonly records = new Map<string, Map<string, HandleRecord>>();

  issue(pluginId: string, kind: string, id: string, ttlMs = 10 * 60 * 1000) {
    const handle = `gt_${randomUUID()}`;
    const owned = this.records.get(pluginId) ?? new Map<string, HandleRecord>();
    owned.set(handle, { kind, id, expiresAt: Date.now() + ttlMs });
    this.records.set(pluginId, owned);
    return handle;
  }

  resolve(pluginId: string, handle: unknown, kind: string) {
    if (typeof handle !== 'string' || handle.length < 8 || handle.length > 80) {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_HANDLE_INVALID');
    }
    const record = this.records.get(pluginId)?.get(handle);
    if (!record || record.kind !== kind || record.expiresAt < Date.now()) {
      this.records.get(pluginId)?.delete(handle);
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_HANDLE_EXPIRED');
    }
    return record.id;
  }

  clearPlugin(pluginId: string) {
    this.records.delete(pluginId);
  }
}
