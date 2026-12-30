import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserIntegrationServer, isBrowserExtensionOrigin } from './loopback_server';
import type { BrowserIntegrationService } from './service';

const origin = `chrome-extension://${'a'.repeat(32)}`;
const key = {
  browserProfile: 'Default',
  workspaceId: 'workspace-1',
  extensionOrigin: origin,
};

describe('BrowserIntegrationServer', () => {
  const servers: BrowserIntegrationServer[] = [];

  function createStartupServer(
    port?: number,
    initialize: BrowserIntegrationService['initialize'] = async () => undefined
  ) {
    const server = new BrowserIntegrationServer(
      {
        listBrowserDirectory: vi.fn(),
        executeBrowserAction: vi.fn(),
        notifyBrowserHandoff: vi.fn(),
        getCurrentWorkspace: vi.fn(),
      },
      port,
      { initialize } as BrowserIntegrationService
    );
    servers.push(server);
    return server;
  }

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.dispose()));
  });

  it('accepts only Chromium extension origins', () => {
    expect(isBrowserExtensionOrigin(origin)).toBe(true);
    expect(isBrowserExtensionOrigin('https://example.com')).toBe(false);
    expect(isBrowserExtensionOrigin(`chrome-extension://${'z'.repeat(32)}`)).toBe(false);
  });

  it('skips a busy endpoint without disturbing its owner and can bind after release', async () => {
    const owner = createServer();
    await once(owner.listen(0, '127.0.0.1'), 'listening');
    const { port } = owner.address() as AddressInfo;
    const server = createStartupServer(port);
    try {
      await expect(server.start()).resolves.toBeUndefined();
      expect(server.isRunning()).toBe(false);
      await server.dispose();
      expect(owner.listening).toBe(true);
    } finally {
      await new Promise<void>((resolve) => owner.close(() => resolve()));
    }

    await expect(server.start()).resolves.toEqual(server.descriptor());
    expect(server.isRunning()).toBe(true);
  });

  it('propagates integration initialization errors before binding', async () => {
    const failure = new Error('BROWSER_INTEGRATION_STORE_VERSION_UNSUPPORTED');
    const server = createStartupServer(undefined, async () => {
      throw failure;
    });
    await expect(server.start()).rejects.toBe(failure);
    expect(server.isRunning()).toBe(false);
  });

  it('serves an authenticated directory and binds download handoffs', async () => {
    const handoffs: unknown[] = [];
    const notifications: unknown[] = [];
    const integration = {
      initialize: async (): Promise<void> => undefined,
      hello: () => ({ paired: true, sessionToken: 'session-1' }),
      session: (token: string) => {
        if (token !== 'session-1') throw new Error('PAIRING_REQUIRED');
        return { token, key, expiresAt: Date.now() + 60_000 };
      },
      pendingShares: (): never[] => [],
      resolveShare: () => ({ requestId: 'share-1' }),
      transitionHandoff: () => ({ status: 'confirmed' }),
      requireGrant: (): void => undefined,
      ensureActionGrants: async (): Promise<void> => undefined,
      bindHandoff: (...args: unknown[]) => handoffs.push(args),
      notifyBrowserHandoff: (record: unknown) => notifications.push(record),
      getCurrentWorkspace: async () => ({ workspaceKey: 'workspace-1', name: 'Workspace' }),
    } as never;
    const server = new BrowserIntegrationServer(
      {
        listBrowserDirectory: () => ({
          version: 1,
          actions: [
            {
              id: 'download.takeover',
              title: 'Download',
              trigger: 'downloads.created',
              mode: 'takeover',
              commandId: 'download-manager.create',
              fields: ['downloadUrl'],
              bindingId: 'binding-1',
              pluginId: 'download-manager',
              pluginName: 'Download Manager',
            },
          ],
        }),
        executeBrowserAction: async () => ({ accepted: true, result: { id: 'task-1' } }),
        notifyBrowserHandoff: (record: unknown) => notifications.push(record),
        getCurrentWorkspace: async () => ({ workspaceKey: 'workspace-1', name: 'Workspace' }),
      },
      32146,
      integration
    );
    servers.push(server);
    await server.start();

    const hello = await fetch(server.descriptor().origin, {
      method: 'POST',
      headers: { Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'hello', origin, nonce: 'nonce-1', protocolVersion: 1 }),
    });
    expect(await hello.json()).toMatchObject({ ok: true, sessionToken: 'session-1' });

    const directory = await fetch(server.descriptor().origin, {
      method: 'POST',
      headers: { Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'directory.get', sessionToken: 'session-1' }),
    });
    expect(await directory.json()).toMatchObject({ ok: true, version: 1 });

    const action = await fetch(server.descriptor().origin, {
      method: 'POST',
      headers: { Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'browser.action',
        sessionToken: 'session-1',
        requestId: 'download-1',
        bindingId: 'binding-1',
        context: { downloadUrl: 'https://example.com/file.zip' },
      }),
    });
    expect(await action.json()).toMatchObject({ ok: true, result: { result: { id: 'task-1' } } });
    expect(handoffs).toHaveLength(1);

    const handoff = await fetch(server.descriptor().origin, {
      method: 'POST',
      headers: { Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'handoff.status',
        sessionToken: 'session-1',
        requestId: 'download-1',
        status: 'confirmed',
        taskId: 'task-1',
      }),
    });
    expect(await handoff.json()).toMatchObject({ ok: true, handoff: { status: 'confirmed' } });
    expect(notifications).toHaveLength(1);
  });

  it('rejects a request whose Origin does not match the hello origin', async () => {
    const integration = {
      initialize: async (): Promise<void> => undefined,
      hello: () => ({ paired: true, sessionToken: 'session-1' }),
      session: () => ({ token: 'session-1', key, expiresAt: Date.now() + 60_000 }),
    } as never;
    const server = new BrowserIntegrationServer(
      {
        listBrowserDirectory: () => ({ version: 1, actions: [] }),
        executeBrowserAction: async () => ({ accepted: true, result: undefined }),
        notifyBrowserHandoff: () => undefined,
        getCurrentWorkspace: async () => ({ workspaceKey: 'workspace-1', name: 'Workspace' }),
      },
      32147,
      integration
    );
    servers.push(server);
    await server.start();
    const response = await fetch(server.descriptor().origin, {
      method: 'POST',
      headers: { Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'hello',
        origin: `chrome-extension://${'b'.repeat(32)}`,
        nonce: 'nonce-1',
        protocolVersion: 1,
      }),
    });
    expect(await response.json()).toEqual({ ok: false, error: 'BROWSER_ORIGIN_MISMATCH' });
  });

  it('lets the extension approve its pending pairing for the current workspace', async () => {
    const pairingRequests: string[] = [];
    const integration = {
      initialize: async (): Promise<void> => undefined,
      hello: (extensionOrigin: string) => {
        if (pairingRequests.length === 0) {
          pairingRequests.push('pair-1');
          return { paired: false, pairingRequestId: 'pair-1' };
        }
        return { paired: true, sessionToken: 'session-2', extensionOrigin };
      },
      approve: async (requestId: string, workspaceId: string, browserProfile: string) => {
        expect(requestId).toBe('pair-1');
        expect(workspaceId).toBe('workspace-1');
        expect(browserProfile).toBe('Default');
      },
      session: () => ({ token: 'session-2', key, expiresAt: Date.now() + 60_000 }),
    } as never;
    const server = new BrowserIntegrationServer(
      {
        listBrowserDirectory: () => ({ version: 1, actions: [] }),
        executeBrowserAction: async () => ({ accepted: true, result: undefined }),
        notifyBrowserHandoff: () => undefined,
        getCurrentWorkspace: async () => ({ workspaceKey: 'workspace-1', name: 'Workspace' }),
      },
      32148,
      integration
    );
    servers.push(server);
    await server.start();
    const pending = await fetch(server.descriptor().origin, {
      method: 'POST',
      headers: { Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'hello', origin, nonce: 'nonce-1', protocolVersion: 1 }),
    });
    expect(await pending.json()).toMatchObject({ paired: false, pairingRequestId: 'pair-1' });
    const approved = await fetch(server.descriptor().origin, {
      method: 'POST',
      headers: { Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'pairing.approve',
        requestId: 'pair-1',
        browserProfile: 'Default',
      }),
    });
    expect(await approved.json()).toMatchObject({ ok: true, sessionToken: 'session-2' });
  });

  it('lets the paired extension forget its pairing and returns a new request', async () => {
    const revoked: unknown[] = [];
    const integration = {
      initialize: async (): Promise<void> => undefined,
      hello: (extensionOrigin: string) => {
        if (revoked.length === 0) return { paired: true, sessionToken: 'session-3' };
        return { paired: false, pairingRequestId: 'pair-2', extensionOrigin };
      },
      session: () => ({ token: 'session-3', key, expiresAt: Date.now() + 60_000 }),
      revoke: async (pairingKey: unknown) => {
        revoked.push(pairingKey);
      },
    } as never;
    const server = new BrowserIntegrationServer(
      {
        listBrowserDirectory: () => ({ version: 1, actions: [] }),
        executeBrowserAction: async () => ({ accepted: true, result: undefined }),
        notifyBrowserHandoff: () => undefined,
        getCurrentWorkspace: async () => ({ workspaceKey: 'workspace-1', name: 'Workspace' }),
      },
      32149,
      integration
    );
    servers.push(server);
    await server.start();
    const response = await fetch(server.descriptor().origin, {
      method: 'POST',
      headers: { Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'pairing.revoke', sessionToken: 'session-3' }),
    });
    expect(await response.json()).toMatchObject({
      ok: true,
      type: 'pairing.revoke',
      paired: false,
      pairingRequestId: 'pair-2',
    });
    expect(revoked).toHaveLength(1);
  });
});
