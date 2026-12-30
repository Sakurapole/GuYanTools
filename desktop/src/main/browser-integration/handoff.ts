import {
  createBrowserHandoff,
  type BrowserHandoffRecord,
  type BrowserHandoffStatus,
} from '@guyantools/plugin-sdk';
import fs from 'fs-extra';
import path from 'node:path';
import { app } from 'electron';

const FILE_VERSION = 1;
type Stored = { version: number; records: BrowserHandoffRecord[] };
export interface BrowserHandoffScope {
  browserProfile?: string;
  workspaceId?: string;
  extensionOrigin?: string;
}

export class BrowserHandoffStore {
  private readonly records = new Map<string, BrowserHandoffRecord>();
  private readonly filePath: string;
  constructor(filePath?: string) {
    this.filePath =
      filePath ??
      (app?.getPath
        ? path.join(app.getPath('userData'), 'browser-integration-handoffs.json')
        : path.join(process.cwd(), 'browser-integration-handoffs.json'));
  }
  async load() {
    try {
      const value = (await fs.readJSON(this.filePath)) as Stored;
      if (value.version !== FILE_VERSION)
        throw new Error('BROWSER_HANDOFF_STORE_VERSION_UNSUPPORTED');
      for (const record of value.records) this.records.set(record.id, record);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return this.list();
  }
  prepare(pluginId: string, bindingId: string, ttlMs?: number, scope?: BrowserHandoffScope) {
    const record = createBrowserHandoff(pluginId, bindingId, ttlMs);
    Object.assign(record, { scope });
    this.records.set(record.id, record);
    void this.persist();
    return record;
  }
  transition(id: string, status: Exclude<BrowserHandoffStatus, 'prepared'>, result?: unknown) {
    const current = this.records.get(id);
    if (!current) throw new Error('BROWSER_HANDOFF_NOT_FOUND');
    if (Date.now() > current.expiresAt && status !== 'expired') {
      current.status = 'expired';
      current.version++;
      throw new Error('BROWSER_HANDOFF_EXPIRED');
    }
    if (current.status !== 'prepared' && current.status !== 'recovery-required')
      throw new Error('BROWSER_HANDOFF_FINAL');
    current.status = status;
    current.result = result;
    current.version++;
    void this.persist();
    return structuredClone(current);
  }
  recover(id: string) {
    const current = this.records.get(id);
    if (!current) throw new Error('BROWSER_HANDOFF_NOT_FOUND');
    if (current.status === 'prepared') current.status = 'recovery-required';
    current.version++;
    void this.persist();
    return structuredClone(current);
  }
  get(id: string) {
    return structuredClone(this.records.get(id));
  }
  list() {
    return [...this.records.values()].map((record) => structuredClone(record));
  }
  revokeScope(scope: BrowserHandoffScope) {
    for (const record of this.records.values())
      if (
        sameScope(
          (record as BrowserHandoffRecord & { scope?: BrowserHandoffScope }).scope,
          scope
        ) &&
        ['prepared', 'recovery-required'].includes(record.status)
      ) {
        record.status = 'rejected';
        record.version++;
      }
    void this.persist();
  }
  private async persist() {
    await fs.ensureDir(path.dirname(this.filePath));
    await fs.writeJSON(
      this.filePath,
      { version: FILE_VERSION, records: this.list() },
      { spaces: 2 }
    );
  }
}
function sameScope(a?: BrowserHandoffScope, b?: BrowserHandoffScope) {
  return (
    !b ||
    (!!a &&
      (!b.workspaceId || a.workspaceId === b.workspaceId) &&
      (!b.browserProfile || a.browserProfile === b.browserProfile) &&
      (!b.extensionOrigin || a.extensionOrigin === b.extensionOrigin))
  );
}
