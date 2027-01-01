import { createHash, randomUUID } from 'node:crypto';
import type { InstalledPluginRecord, PluginRuntimeContext } from '@/contracts/plugin_host';
import { PluginApiError } from '../plugin_api_error';

// Stable client identifiers are never an authority. The main process owns the
// channel -> binding map and can invalidate it even before outstanding work returns.
export interface ExecutionIdentity {
  readonly id: number;
  readonly runtimeId: string;
  readonly pluginId: string;
  readonly installationKey: string;
  readonly workspaceKey: string;
  readonly workspaceEpoch: number;
  readonly generation: number;
  readonly grantRevision: string;
  readonly poolId: string;
  readonly context: PluginRuntimeContext;
}
export type ExecutionEndpoint = {
  readonly id: number;
  isDestroyed(): boolean;
  getOSProcessId(): number;
  send(channel: string, payload?: unknown): void;
};
export interface RuntimePolicy {
  record(pluginId: string): InstalledPluginRecord | undefined;
  workspaceKey(): string;
}
export const stale = () => new PluginApiError('STALE_CONTEXT', 'STALE_CONTEXT');
export function digest(bytes: string | Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}
export function installationKey(record: InstalledPluginRecord) {
  return digest(
    JSON.stringify([
      record.manifest.id,
      record.manifest.version,
      record.installSource,
      record.installedAt,
      record.packageSha256,
      record.resolvedEntryPaths,
      record.manifest.entry,
      record.manifest.autoHotkey,
      record.manifest.workerRuntime,
      record.manifest.executionApiVersion,
      record.manifest.trustLevel,
      record.manifest.runtime,
    ])
  );
}
function grants(record: InstalledPluginRecord) {
  return digest(
    JSON.stringify([
      [...record.approvedPermissions].sort(),
      [...record.manifest.permissions].sort(),
    ])
  );
}
/** Logical numbers are private compatibility keys for pre-existing command/event maps. */
export const logicalStart = 0x1_0000_0000;
export class ExecutionRegistry {
  private serial = logicalStart;
  private epoch = 0;
  private generation = 0;
  private readonly entries = new Map<number, ExecutionIdentity>();
  constructor(private readonly policy: RuntimePolicy) {}
  get workspaceEpoch() {
    return this.epoch;
  }
  invalidateWorkspace() {
    this.epoch++;
    this.entries.clear();
  }
  issue(
    record: InstalledPluginRecord,
    poolId: string,
    context: PluginRuntimeContext,
    physicalId?: number
  ): ExecutionIdentity {
    if (
      physicalId !== undefined &&
      (!Number.isSafeInteger(physicalId) || physicalId < 0 || physicalId >= logicalStart)
    )
      throw stale();
    const id = physicalId ?? ++this.serial;
    if (
      context.pluginId !== record.manifest.id ||
      this.entries.has(id) ||
      !this.policy.workspaceKey()
    )
      throw stale();
    if (
      context.trustLevel !== record.manifest.trustLevel ||
      context.runtime !== record.manifest.runtime ||
      context.permissions.some(
        (permission) =>
          !record.manifest.permissions.includes(permission) ||
          !record.approvedPermissions.includes(permission)
      )
    )
      throw stale();
    Object.freeze(context.permissions);
    Object.freeze(context);
    const item = Object.freeze({
      id,
      runtimeId: randomUUID(),
      pluginId: context.pluginId,
      poolId,
      workspaceKey: this.policy.workspaceKey(),
      workspaceEpoch: this.epoch,
      generation: ++this.generation,
      installationKey: installationKey(record),
      grantRevision: grants(record),
      context,
    });
    this.entries.set(id, item);
    try {
      this.validate(item);
    } catch (error) {
      this.retire(id);
      throw error;
    }
    return item;
  }
  get(id: number) {
    return this.entries.get(id);
  }
  validate(entry: ExecutionIdentity) {
    const record = this.policy.record(entry.pluginId);
    if (this.entries.get(entry.id) !== entry) throw stale();
    if (
      !record ||
      entry.workspaceEpoch !== this.epoch ||
      entry.workspaceKey !== this.policy.workspaceKey() ||
      installationKey(record) !== entry.installationKey ||
      grants(record) !== entry.grantRevision
    ) {
      this.entries.delete(entry.id);
      throw stale();
    }
    return record;
  }
  retire(id: number) {
    this.entries.delete(id);
  }
}
