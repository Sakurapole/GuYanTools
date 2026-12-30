import { describe, expect, it, vi } from 'vitest';
import type { SshProfile, SshSessionDescriptor } from '@/contracts/ssh';
import { PluginApiError } from '../plugin_api_error';
import { PluginSshService } from './ssh_service';

const profile: SshProfile = {
  id: 'profile-1',
  label: 'Build host',
  host: 'build.example.com',
  port: 22,
  username: 'builder',
  authType: 'privateKey',
  savePassword: true,
  privateKeyPath: 'C:/secret/id_ed25519',
  certificatePath: 'C:/secret/cert.pub',
  hostCaKeyPath: 'C:/secret/ca.pub',
  jumpHostJson: '{"host":"jump"}',
  autoReconnect: true,
  folderId: 'folder-1',
  sortOrder: 1,
  color: '#abc',
  tags: '["prod"]',
  terminalConfigJson: '{"cwd":"/root"}',
  createdAt: 1,
  updatedAt: 2,
};

const session: SshSessionDescriptor = {
  sessionId: 'ssh-1',
  profileId: profile.id,
  profileLabel: profile.label,
  host: profile.host,
  port: profile.port,
  username: profile.username,
  status: 'connected',
  viaJumpHost: false,
};

function fakeHost() {
  return {
    listProfiles: vi.fn(async () => [profile]),
    listSessions: vi.fn(() => [session]),
    connect: vi.fn(async (input: { profileId: string; rows: number; cols: number }) => {
      expect(input).toEqual({ profileId: profile.id, rows: 24, cols: 80 });
      return session;
    }),
    disconnect: vi.fn(),
    getBufferSnapshot: vi.fn(() => ({ buffer: 'x'.repeat(70_000), bufferGeneration: 3 })),
    write: vi.fn(),
    resizeSession: vi.fn(),
  };
}

describe('PluginSshService', () => {
  it('returns profile metadata without credential or path material', async () => {
    const service = new PluginSshService(fakeHost());
    const result = await service.listProfiles();
    expect(result[0]).toEqual({
      id: profile.id,
      label: profile.label,
      host: profile.host,
      port: profile.port,
      username: profile.username,
      authType: profile.authType,
      autoReconnect: true,
      folderId: profile.folderId,
      sortOrder: 1,
      color: profile.color,
      tags: profile.tags,
    });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain('jump');
  });

  it('strips credentials accidentally embedded in a host field', async () => {
    const host = fakeHost();
    host.listProfiles.mockResolvedValue([{ ...profile, host: 'ssh://user:secret@host.example' }]);
    const [result] = await new PluginSshService(host).listProfiles();
    expect(result.host).toBe('host.example');
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('owns sessions created by the calling plugin and restricts control', async () => {
    const host = fakeHost();
    const service = new PluginSshService(host);
    const created = await service.connect('plugin.a', { profileId: profile.id });
    expect(created.ownedByPlugin).toBe(true);
    expect(service.listSessions('plugin.a')[0].ownedByPlugin).toBe(true);
    expect(service.listSessions('plugin.b')).toEqual([]);
    await expect(service.disconnect('plugin.b', session.sessionId)).rejects.toMatchObject({
      code: 'OWNER_MISMATCH',
    });
    expect(() => service.getBufferSnapshot('plugin.b', session.sessionId)).toThrow(
      'PLUGIN_SSH_SESSION_OWNER_MISMATCH'
    );
    await service.disconnect('plugin.a', session.sessionId);
    expect(host.disconnect).toHaveBeenCalledWith(session.sessionId);
  });

  it('limits buffer reads and terminal writes', async () => {
    const host = fakeHost();
    const service = new PluginSshService(host);
    await service.connect('plugin.a', { profileId: profile.id });
    const snapshot = service.getBufferSnapshot('plugin.a', session.sessionId);
    expect(snapshot.buffer).toHaveLength(65_536);
    expect(snapshot.truncated).toBe(true);
    expect(() => service.write('plugin.a', session.sessionId, 'x'.repeat(16_385))).toThrow(
      PluginApiError
    );
    service.write('plugin.a', session.sessionId, 'echo ok\n');
    expect(host.write).toHaveBeenCalledWith(session.sessionId, 'echo ok\n');
  });

  it('disconnects all sessions when a plugin is cleared', async () => {
    const host = fakeHost();
    const service = new PluginSshService(host);
    await service.connect('plugin.a', { profileId: profile.id });
    await service.clearPlugin('plugin.a');
    expect(host.disconnect).toHaveBeenCalledWith(session.sessionId);
  });
});
