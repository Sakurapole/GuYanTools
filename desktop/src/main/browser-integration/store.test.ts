import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BrowserIntegrationStore } from './store';

describe('BrowserIntegrationStore', () => {
  const key = {
    browserProfile: 'Default',
    workspaceId: 'workspace-a',
    extensionOrigin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  };
  it('persists scoped pairings, grants and default handlers', async () => {
    const filePath = path.join(os.tmpdir(), `guyantools-browser-${crypto.randomUUID()}.json`);
    const store = new BrowserIntegrationStore({
      filePath,
      now: () => 100,
      idFactory: () => 'pair-1',
    });
    const paired = await store.pair(key);
    expect(paired.id).toBe('pair-1');
    await store.setGrant(key, {
      pluginId: 'notes',
      bindingId: 'notes.save',
      permissions: ['browser.page.read'],
      enabled: true,
    });
    await store.setDefaultHandler(key, 'downloads.created', 'notes.save');
    const restored = new BrowserIntegrationStore({ filePath });
    await restored.load();
    expect(restored.validate(key, 'notes.save')).toMatchObject({
      defaultHandlers: { 'downloads.created': 'notes.save' },
    });
    await fs.remove(filePath);
  });

  it('rejects revoked pairings and allows re-pairing to restore the session', async () => {
    const filePath = path.join(os.tmpdir(), `guyantools-browser-${crypto.randomUUID()}.json`);
    const store = new BrowserIntegrationStore({ filePath });
    await store.pair(key);
    await store.revoke(key);
    expect(() => store.validate(key)).toThrow('BROWSER_PAIRING_REVOKED');
    const repaired = await store.pair(key);
    expect(repaired.revokedAt).toBeUndefined();
    await fs.remove(filePath);
  });
});
