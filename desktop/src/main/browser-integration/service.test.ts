import { describe, expect, it } from 'vitest';
import { BrowserIntegrationService } from './service';

const key = {
  browserProfile: 'Default',
  workspaceId: 'w1',
  extensionOrigin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
};
describe('BrowserIntegrationService', () => {
  it('creates a pending request and issues a session after approval', async () => {
    const service = new BrowserIntegrationService(
      new (await import('./store')).BrowserIntegrationStore({
        filePath: `${process.cwd()}/tmp-browser-service-${Date.now()}.json`,
      })
    );
    const pending = service.hello(key.extensionOrigin, 'nonce') as {
      paired: false;
      pairingRequestId: string;
    };
    expect(pending.paired).toBe(false);
    await service.approve(pending.pairingRequestId!, key.workspaceId, key.browserProfile);
    const session = service.hello(key.extensionOrigin, 'nonce-2') as {
      paired: true;
      sessionToken: string;
    };
    expect(session.paired).toBe(true);
    expect(service.session(session.sessionToken!).key.workspaceId).toBe('w1');
  });
  it('reuses an active pairing request for the same extension origin', async () => {
    const service = new BrowserIntegrationService(
      new (await import('./store')).BrowserIntegrationStore({
        filePath: `${process.cwd()}/tmp-browser-service-${Date.now()}-pending.json`,
      }),
      () => 1000
    );
    const first = service.hello(key.extensionOrigin, 'nonce-1') as { pairingRequestId: string };
    const second = service.hello(key.extensionOrigin, 'nonce-2') as { pairingRequestId: string };
    expect(second.pairingRequestId).toBe(first.pairingRequestId);
  });
  it('invalidates sessions on revocation', async () => {
    const service = new BrowserIntegrationService(
      new (await import('./store')).BrowserIntegrationStore({
        filePath: `${process.cwd()}/tmp-browser-service-${Date.now()}.json`,
      })
    );
    await service.store.pair(key);
    const session = service.hello(key.extensionOrigin, 'nonce') as {
      paired: true;
      sessionToken: string;
    };
    await service.revoke(key);
    expect(() => service.session(session.sessionToken!)).toThrow('PAIRING_REQUIRED');
  });
  it('restores unexpired share metadata but requires live requester to resolve', async () => {
    const file = `${process.cwd()}/tmp-browser-share-${Date.now()}.json`;
    const store = new (await import('./store')).BrowserIntegrationStore({
      filePath: `${file}.pair`,
    });
    const first = new BrowserIntegrationService(store, () => 100, file);
    await first.store.pair(key);
    const created = first.createShare('plugin', key, ['pageUrl'], 1000);
    const restarted = new BrowserIntegrationService(
      new (await import('./store')).BrowserIntegrationStore({ filePath: `${file}.pair` }),
      () => 200,
      file
    );
    await restarted.initialize();
    expect(restarted.pendingShares(key)).toHaveLength(1);
    expect(() =>
      restarted.resolveShare(key, created.requestId, { pageUrl: 'https://example.com' })
    ).toThrow('BROWSER_SHARE_REQUESTER_UNAVAILABLE');
  });

  it('makes download handoff completion idempotent and rejects conflicting transitions', async () => {
    const service = new BrowserIntegrationService(
      new (await import('./store')).BrowserIntegrationStore({
        filePath: `${process.cwd()}/tmp-browser-service-${Date.now()}.json`,
      })
    );
    await service.store.pair(key);
    service.bindHandoff('download-1', key, 'plugin-1', 'binding-1', 'task-1');
    expect(service.transitionHandoff('download-1', key, 'confirmed', 'task-1')).toMatchObject({
      status: 'confirmed',
      taskId: 'task-1',
    });
    expect(service.transitionHandoff('download-1', key, 'confirmed', 'task-1')).toMatchObject({
      status: 'confirmed',
    });
    expect(() => service.transitionHandoff('download-1', key, 'recovery-required')).toThrow(
      'BROWSER_HANDOFF_FINAL'
    );
  });

  it('creates initial grants for approved browser actions without overriding disabled grants', async () => {
    const service = new BrowserIntegrationService(
      new (await import('./store')).BrowserIntegrationStore({
        filePath: `${process.cwd()}/tmp-browser-service-${Date.now()}.json`,
      })
    );
    await service.store.pair(key);
    const action = {
      id: 'takeover.download',
      trigger: 'downloads.created',
      mode: 'takeover',
      commandId: 'plugin.browser',
      fields: ['downloadUrl'] as ['downloadUrl'],
      bindingId: 'plugin:takeover.download',
      pluginId: 'plugin',
      pluginName: 'Plugin',
    } as const;
    await service.ensureActionGrants(key, [action]);
    expect(service.listGrants(key)[0]).toMatchObject({
      pluginId: 'plugin',
      enabled: true,
      permissions: ['browser.downloads.read', 'browser.downloads.takeover'],
    });
    expect(() =>
      service.requireGrant(key, 'plugin', action.bindingId, [
        'browser.downloads.read',
        'browser.downloads.takeover',
      ])
    ).not.toThrow();
    await service.store.setGrant(key, {
      pluginId: 'plugin',
      bindingId: action.bindingId,
      permissions: ['browser.downloads.read'],
      enabled: false,
    });
    await service.ensureActionGrants(key, [action]);
    expect(
      service.listGrants(key).find((grant) => grant.bindingId === action.bindingId)?.enabled
    ).toBe(false);
  });
});
