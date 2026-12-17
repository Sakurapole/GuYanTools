import { describe, expect, it, vi } from 'vitest';
import { FileGrantService } from './file_grant_service';

describe('FileGrantService', () => {
  it('enforces plugin ownership, expiry, and path boundaries', () => {
    const service = new FileGrantService();
    const grant = service.create('plugin.one', {
      purpose: 'test',
      rootPath: 'C:/tmp/plugin-one',
      accessMode: 'read-write',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      maxBytes: 10,
    });
    expect(() => service.resolve('plugin.two', grant.id, 'file.txt', 'read')).toThrow(
      'PLUGIN_FILE_GRANT_INVALID'
    );
    expect(() => service.resolve('plugin.one', grant.id, '../outside.txt', 'read')).toThrow(
      'PLUGIN_FILE_PATH_DENIED'
    );
    service.revoke('plugin.one', grant.id);
    expect(() => service.resolve('plugin.one', grant.id, 'file.txt', 'read')).toThrow(
      'PLUGIN_FILE_GRANT_INVALID'
    );
  });
});

describe('FileGrantService playback', () => {
  const input = {
    purpose: 'plugin-input',
    rootPath: 'C:/tmp/plugin-one',
    accessMode: 'read' as const,
    expiresAt: '2099-01-01T00:00:00Z',
    maxBytes: 512,
  };

  it('exposes only active read-only user selections for the requesting plugin', () => {
    const files = new FileGrantService();
    const grant = files.create('plugin.one', input);
    const snapshot = files.getPlaybackGrant('plugin.one', grant.id);
    expect(snapshot).toEqual(grant);
    snapshot.maxBytes = 1000;
    expect(files.getPlaybackGrant('plugin.one', grant.id).maxBytes).toBe(512);
    expect(() => files.getPlaybackGrant('plugin.two', grant.id)).toThrow(
      'PLUGIN_FILE_GRANT_INVALID'
    );
    for (const override of [
      { expiresAt: 'invalid' },
      { expiresAt: '2001-01-01T00:00:00Z' },
      { accessMode: 'read-write' as const },
      { accessMode: 'write' as const },
      { purpose: 'plugin-data' },
    ]) {
      const denied = files.create('plugin.one', { ...input, ...override });
      expect(() => files.getPlaybackGrant('plugin.one', denied.id)).toThrow();
    }
  });

  it('invalidates the grant before synchronous notification and supports unsubscribe', () => {
    const files = new FileGrantService();
    const first = files.create('plugin.one', input);
    const other = files.create('plugin.one', input);
    const callback = vi.fn((pluginId: string, id: string) => files.getPlaybackGrant(pluginId, id));
    const notified = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const off = files.subscribePlaybackRevocation(callback);
      const stop = files.subscribePlaybackRevocation(notified);
      expect(() => files.revoke('plugin.two', first.id)).toThrow('PLUGIN_FILE_GRANT_INVALID');
      expect(callback).not.toHaveBeenCalled();
      files.revoke('plugin.one', first.id);
      expect(callback.mock.results[0].type).toBe('throw');
      expect(notified.mock.calls).toEqual([['plugin.one', first.id]]);
      expect(warn).toHaveBeenCalledWith('PLAYBACK_REVOCATION_LISTENER_FAILED');
      expect(() => files.getPlaybackGrant('plugin.one', first.id)).toThrow(
        'PLUGIN_FILE_GRANT_INVALID'
      );
      expect(() => files.revoke('plugin.one', first.id)).toThrow('PLUGIN_FILE_GRANT_INVALID');
      off();
      stop();
      stop();
      files.revoke('plugin.one', other.id);
      expect(notified).toHaveBeenCalledOnce();
      expect(callback).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });
});
