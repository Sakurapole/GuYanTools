import { app } from 'electron';
import fs from 'fs-extra';
import path from 'node:path';

export const BROWSER_INTEGRATION_STORE_VERSION = 1;
export interface BrowserPairingKey {
  browserProfile: string;
  workspaceId: string;
  extensionOrigin: string;
}
export interface BrowserGrant {
  pluginId: string;
  bindingId: string;
  permissions: string[];
  enabled: boolean;
  version: number;
}
export interface BrowserPairingRecord extends BrowserPairingKey {
  id: string;
  createdAt: number;
  updatedAt: number;
  revokedAt?: number;
  grantVersion: number;
  grants: BrowserGrant[];
  defaultHandlers: Record<string, string>;
}
interface PersistedState {
  version: number;
  pairings: BrowserPairingRecord[];
}
export interface BrowserIntegrationStoreOptions {
  filePath?: string;
  now?: () => number;
  idFactory?: () => string;
}

export class BrowserIntegrationStore {
  private readonly filePath: string;
  private readonly now: () => number;
  private readonly idFactory: () => string;
  private state: PersistedState = { version: BROWSER_INTEGRATION_STORE_VERSION, pairings: [] };
  constructor(options: BrowserIntegrationStoreOptions = {}) {
    this.filePath =
      options.filePath ?? path.join(app.getPath('userData'), 'browser-integration.json');
    this.now = options.now ?? Date.now;
    this.idFactory = options.idFactory ?? (() => crypto.randomUUID());
  }
  async load() {
    try {
      const payload = (await fs.readJSON(this.filePath)) as PersistedState;
      if (
        payload?.version !== BROWSER_INTEGRATION_STORE_VERSION ||
        !Array.isArray(payload.pairings)
      )
        throw new Error('BROWSER_INTEGRATION_STORE_VERSION_UNSUPPORTED');
      this.state = {
        version: payload.version,
        pairings: payload.pairings.map((item) => ({ ...item })),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      this.state = { version: BROWSER_INTEGRATION_STORE_VERSION, pairings: [] };
    }
    return this.snapshot();
  }
  list() {
    return this.state.pairings.map((record) => structuredClone(record));
  }
  find(key: BrowserPairingKey) {
    const record = this.state.pairings.find((item) => sameKey(item, key));
    return record ? structuredClone(record) : undefined;
  }
  async pair(key: BrowserPairingKey) {
    validateKey(key);
    const timestamp = this.now();
    const existing = this.state.pairings.find((item) => sameKey(item, key));
    if (existing) {
      existing.revokedAt = undefined;
      existing.updatedAt = timestamp;
      existing.grantVersion++;
      await this.persist();
      return structuredClone(existing);
    }
    const record: BrowserPairingRecord = {
      ...key,
      id: this.idFactory(),
      createdAt: timestamp,
      updatedAt: timestamp,
      grantVersion: 1,
      grants: [],
      defaultHandlers: {},
    };
    this.state.pairings.push(record);
    await this.persist();
    return structuredClone(record);
  }
  async revoke(key: BrowserPairingKey) {
    const record = this.require(key);
    record.revokedAt = this.now();
    record.updatedAt = record.revokedAt;
    record.grantVersion++;
    await this.persist();
    return structuredClone(record);
  }
  async setGrant(
    key: BrowserPairingKey,
    grant: Omit<BrowserGrant, 'version'> & { version?: number }
  ) {
    const record = this.requireActive(key);
    if (!grant.pluginId || !grant.bindingId) throw new Error('BROWSER_GRANT_INVALID');
    const next: BrowserGrant = {
      ...grant,
      permissions: [...new Set(grant.permissions)],
      version: (grant.version ?? 0) + 1,
    };
    const index = record.grants.findIndex(
      (item) => item.pluginId === next.pluginId && item.bindingId === next.bindingId
    );
    if (index >= 0) record.grants[index] = next;
    else record.grants.push(next);
    record.grantVersion++;
    record.updatedAt = this.now();
    await this.persist();
    return structuredClone(next);
  }
  async setDefaultHandler(key: BrowserPairingKey, trigger: string, bindingId: string | undefined) {
    const record = this.requireActive(key);
    if (!trigger || (bindingId !== undefined && !bindingId))
      throw new Error('BROWSER_HANDLER_INVALID');
    if (bindingId === undefined) delete record.defaultHandlers[trigger];
    else record.defaultHandlers[trigger] = bindingId;
    record.grantVersion++;
    record.updatedAt = this.now();
    await this.persist();
    return structuredClone(record);
  }
  validate(key: BrowserPairingKey, bindingId?: string) {
    const record = this.requireActive(key);
    if (!bindingId) return record;
    const grant = record.grants.find((item) => item.bindingId === bindingId);
    if (!grant || !grant.enabled) throw new Error('BROWSER_GRANT_REQUIRED');
    return record;
  }
  private require(key: BrowserPairingKey) {
    validateKey(key);
    const record = this.state.pairings.find((item) => sameKey(item, key));
    if (!record) throw new Error('BROWSER_PAIRING_REQUIRED');
    return record;
  }
  private requireActive(key: BrowserPairingKey) {
    const record = this.require(key);
    if (record.revokedAt) throw new Error('BROWSER_PAIRING_REVOKED');
    return record;
  }
  private async persist() {
    await fs.ensureDir(path.dirname(this.filePath));
    await fs.writeJSON(this.filePath, this.state, { spaces: 2 });
  }
  private snapshot(): PersistedState {
    return structuredClone(this.state);
  }
}
function sameKey(left: BrowserPairingKey, right: BrowserPairingKey) {
  return (
    left.browserProfile === right.browserProfile &&
    left.workspaceId === right.workspaceId &&
    left.extensionOrigin === right.extensionOrigin
  );
}
function validateKey(key: BrowserPairingKey) {
  if (
    !key ||
    !key.browserProfile ||
    !key.workspaceId ||
    !/^chrome-extension:\/\/[a-z]{32}$/.test(key.extensionOrigin)
  )
    throw new Error('BROWSER_PAIRING_KEY_INVALID');
}
