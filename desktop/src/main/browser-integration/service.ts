import { BrowserIntegrationStore, type BrowserPairingKey } from './store';
import fs from 'fs-extra';
import path from 'node:path';
import { app } from 'electron';
import type { BrowserActionEntry } from '@guyantools/plugin-sdk';

const PAIRING_REQUEST_TTL_MS = 5 * 60_000;

export interface BrowserSession {
  token: string;
  key: BrowserPairingKey;
  expiresAt: number;
}
export interface BrowserHandoffState {
  pluginId: string;
  key: BrowserPairingKey;
  bindingId: string;
  taskId?: string;
  status: string;
  createdAt: number;
  expiresAt: number;
  version: number;
}
export class BrowserIntegrationService {
  readonly store: BrowserIntegrationStore;
  private readonly pending = new Map<string, { origin: string; createdAt: number }>();
  private readonly sessions = new Map<string, BrowserSession>();
  private readonly shares = new Map<
    string,
    {
      pluginId: string;
      key: BrowserPairingKey;
      fields: string[];
      expiresAt: number;
      result?: unknown;
      resolve?: (value: unknown) => void;
    }
  >();
  private readonly handoffs = new Map<string, BrowserHandoffState>();
  private readonly shareFile: string;
  constructor(
    store = new BrowserIntegrationStore(),
    private readonly now = Date.now,
    shareFile?: string
  ) {
    this.store = store;
    this.shareFile =
      shareFile ??
      (app?.getPath
        ? path.join(app.getPath('userData'), 'browser-share-requests.json')
        : path.join(process.cwd(), 'browser-share-requests.json'));
  }
  async initialize() {
    await this.store.load();
    try {
      const records = (await fs.readJSON(this.shareFile)) as Array<{
        requestId: string;
        pluginId: string;
        key: BrowserPairingKey;
        fields: string[];
        expiresAt: number;
      }>;
      for (const record of records)
        if (record.expiresAt >= this.now()) this.shares.set(record.requestId, record);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  hello(origin: string, nonce = '') {
    const existing = this.store
      .list()
      .find((item) => item.extensionOrigin === origin && !item.revokedAt);
    if (!nonce) throw new Error('BROWSER_HELLO_NONCE_REQUIRED');
    if (!existing) {
      const now = this.now();
      for (const [requestId, pending] of this.pending) {
        if (now - pending.createdAt > PAIRING_REQUEST_TTL_MS) this.pending.delete(requestId);
      }
      const current = [...this.pending.entries()].find(([, pending]) => pending.origin === origin);
      if (current) return { paired: false, pairingRequestId: current[0] };
      const requestId = crypto.randomUUID();
      this.pending.set(requestId, { origin, createdAt: now });
      return { paired: false, pairingRequestId: requestId };
    }
    return this.issue(existing);
  }
  listPending() {
    return [...this.pending.entries()].map(([id, item]) => ({ id, ...item }));
  }
  listPairings() {
    return this.store
      .list()
      .map(({ id, browserProfile, workspaceId, extensionOrigin, revokedAt, grantVersion }) => ({
        id,
        browserProfile,
        workspaceId,
        extensionOrigin,
        revokedAt,
        grantVersion,
      }));
  }
  listGrants(key: BrowserPairingKey) {
    return this.store.validate(key).grants;
  }
  requireGrant(key: BrowserPairingKey, pluginId: string, bindingId: string, permissions: string[]) {
    const pairing = this.store.validate(key, bindingId);
    const grant = pairing.grants.find(
      (item) => item.pluginId === pluginId && item.bindingId === bindingId
    );
    if (
      !grant ||
      !grant.enabled ||
      permissions.some((permission) => !grant.permissions.includes(permission))
    )
      throw new Error('BROWSER_GRANT_REQUIRED');
    return grant;
  }
  async approve(requestId: string, workspaceId: string, browserProfile: string) {
    const pending = this.pending.get(requestId);
    if (!pending) throw new Error('PAIRING_REQUEST_NOT_FOUND');
    this.pending.delete(requestId);
    return this.store.pair({ browserProfile, workspaceId, extensionOrigin: pending.origin });
  }
  async revoke(key: BrowserPairingKey) {
    const result = await this.store.revoke(key);
    for (const [token, session] of this.sessions)
      if (sameKey(session.key, key)) this.sessions.delete(token);
    return result;
  }
  async setGrant(
    key: BrowserPairingKey,
    grant: Parameters<BrowserIntegrationStore['setGrant']>[1]
  ) {
    return this.store.setGrant(key, grant);
  }
  async setDefaultHandler(key: BrowserPairingKey, trigger: string, bindingId?: string) {
    return this.store.setDefaultHandler(key, trigger, bindingId);
  }
  async ensureActionGrants(key: BrowserPairingKey, actions: BrowserActionEntry[]) {
    this.store.validate(key);
    const pairing = this.store.find(key);
    if (!pairing) throw new Error('BROWSER_PAIRING_REQUIRED');
    const existing = new Set(pairing.grants.map((grant) => `${grant.pluginId}:${grant.bindingId}`));
    for (const action of actions) {
      const grantKey = `${action.pluginId}:${action.bindingId}`;
      if (existing.has(grantKey)) continue;
      await this.store.setGrant(key, {
        pluginId: action.pluginId,
        bindingId: action.bindingId,
        permissions: browserPermissionsForAction(action),
        enabled: true,
      });
      existing.add(grantKey);
    }
    return this.store.find(key);
  }
  session(token: string) {
    const session = this.sessions.get(token);
    if (!session || session.expiresAt < this.now()) {
      this.sessions.delete(token);
      throw new Error('PAIRING_REQUIRED');
    }
    this.store.validate(session.key);
    return session;
  }
  createShare(pluginId: string, key: BrowserPairingKey, fields: string[], ttlMs = 30_000) {
    const requestId = crypto.randomUUID();
    const expiresAt = this.now() + ttlMs;
    const promise = new Promise<unknown>((resolve) =>
      this.shares.set(requestId, { pluginId, key, fields, expiresAt, resolve })
    );
    void this.persistShares();
    return { requestId, expiresAt, promise };
  }
  pendingShares(key: BrowserPairingKey) {
    return [...this.shares.entries()]
      .filter(
        ([, share]) => sameKey(share.key, key) && !share.result && share.expiresAt >= this.now()
      )
      .map(([requestId, share]) => ({
        requestId,
        fields: share.fields,
        expiresAt: share.expiresAt,
      }));
  }
  resolveShare(key: BrowserPairingKey, requestId: string, result: unknown) {
    const share = this.shares.get(requestId);
    if (!share || share.expiresAt < this.now() || !sameKey(share.key, key))
      throw new Error('BROWSER_SHARE_EXPIRED');
    if (!share.resolve) throw new Error('BROWSER_SHARE_REQUESTER_UNAVAILABLE');
    share.result = result;
    share.resolve(result);
    this.shares.delete(requestId);
    void this.persistShares();
    return { requestId, pluginId: share.pluginId, workspaceId: share.key.workspaceId };
  }
  getShare(requestId: string) {
    return structuredClone(this.shares.get(requestId));
  }
  bindHandoff(
    requestId: string,
    key: BrowserPairingKey,
    pluginId: string,
    bindingId: string,
    taskId: string
  ) {
    const now = this.now();
    this.handoffs.set(requestId, {
      pluginId,
      key,
      bindingId,
      taskId,
      status: 'prepared',
      createdAt: now,
      expiresAt: now + 30_000,
      version: 1,
    });
    return this.handoffs.get(requestId);
  }
  transitionHandoff(requestId: string, key: BrowserPairingKey, status: string, taskId?: string) {
    const handoff = this.handoffs.get(requestId);
    if (!handoff || !sameKey(handoff.key, key)) throw new Error('BROWSER_HANDOFF_NOT_FOUND');
    if (handoff.expiresAt < this.now()) throw new Error('BROWSER_HANDOFF_EXPIRED');
    if (taskId && handoff.taskId !== taskId) throw new Error('BROWSER_HANDOFF_TASK_MISMATCH');
    if (handoff.status !== 'prepared' && handoff.status !== status)
      throw new Error('BROWSER_HANDOFF_FINAL');
    handoff.status = status;
    handoff.version++;
    return structuredClone(handoff);
  }
  private async persistShares() {
    await fs.ensureDir(path.dirname(this.shareFile));
    await fs.writeJSON(
      this.shareFile,
      [...this.shares].map(([requestId, share]) => ({
        requestId,
        pluginId: share.pluginId,
        key: share.key,
        fields: share.fields,
        expiresAt: share.expiresAt,
      })),
      { spaces: 2 }
    );
  }
  private issue(record: BrowserPairingKey) {
    const token = `${crypto.randomUUID()}.${crypto.randomUUID()}`;
    const session = { token, key: record, expiresAt: this.now() + 300_000 };
    this.sessions.set(token, session);
    return { paired: true, sessionToken: token, expiresAt: session.expiresAt };
  }
}
let singleton: BrowserIntegrationService | undefined;
export function getBrowserIntegrationService() {
  singleton ??= new BrowserIntegrationService();
  return singleton;
}
function sameKey(a: BrowserPairingKey, b: BrowserPairingKey) {
  return (
    a.browserProfile === b.browserProfile &&
    a.workspaceId === b.workspaceId &&
    a.extensionOrigin === b.extensionOrigin
  );
}

function browserPermissionsForAction(action: BrowserActionEntry) {
  const permissions = new Set<string>();
  for (const field of action.fields) {
    if (field === 'pageUrl' || field === 'pageTitle') permissions.add('browser.page.read');
    if (field === 'selectionText') permissions.add('browser.selection.read');
    if (field === 'linkUrl') permissions.add('browser.link.read');
    if (
      field === 'downloadUrl' ||
      field === 'finalUrl' ||
      field === 'filename' ||
      field === 'mime' ||
      field === 'totalBytes'
    )
      permissions.add('browser.downloads.read');
  }
  if (action.mode === 'takeover') permissions.add('browser.downloads.takeover');
  return [...permissions];
}
