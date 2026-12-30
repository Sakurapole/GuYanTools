import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PluginRuntimeContext } from '@/contracts/plugin_host';
import { FileGrantService } from './file_grant_service';
import { FtpHostService } from './ftp_service';

const context = (pluginId: string): PluginRuntimeContext => ({
  pluginId,
  runtime: 'worker',
  trustLevel: 'sandboxed',
  permissions: [
    'ftp.profiles.read',
    'ftp.sessions.read',
    'ftp.sessions.connect',
    'ftp.directories.read',
    'ftp.transfers.create',
  ],
});

describe('FtpHostService', () => {
  it('returns redacted profile summaries and scopes sessions to the plugin owner', async () => {
    const disconnect = vi.fn(async () => undefined);
    const host = {
      listProfiles: vi.fn(async () => [
        {
          id: 'profile.one',
          label: 'One',
          protocol: 'sftp',
          host: 'example.test',
          port: 22,
          username: 'alice',
          password: 'secret',
          privateKeyPath: 'C:/secret/key',
          defaultRemotePath: '/home/alice',
        },
      ]),
      connect: vi.fn(async () => ({
        sessionId: 'session.one',
        profileId: 'profile.one',
        profileLabel: 'One',
        protocol: 'sftp',
        host: 'example.test',
        port: 22,
        username: 'alice',
        status: 'connected',
        remoteRoot: '/',
        localRoot: 'C:/tmp',
      })),
      listSessions: vi.fn(() => [
        {
          sessionId: 'session.one',
          profileId: 'profile.one',
          profileLabel: 'One',
          protocol: 'sftp',
          host: 'example.test',
          port: 22,
          username: 'alice',
          status: 'connected',
          remoteRoot: '/',
          localRoot: 'C:/tmp',
        },
      ]),
      disconnect,
      pauseTask: vi.fn(async () => undefined),
      listRemoteDirectory: vi.fn(async () => []),
      uploadFile: vi.fn(),
      downloadFile: vi.fn(),
    };
    const service = new FtpHostService(host as never, new FileGrantService());
    const one = context('plugin.one');
    const two = context('plugin.two');

    await expect(service.listProfiles(one)).resolves.toEqual([
      expect.objectContaining({ id: 'profile.one', username: 'alice' }),
    ]);
    expect(await service.listProfiles(one)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ password: 'secret', privateKeyPath: expect.anything() })])
    );
    await service.connect(one, 'profile.one');
    expect(service.listSessions(one)).toHaveLength(1);
    expect(service.listSessions(two)).toEqual([]);
    await expect(service.disconnect(two, 'session.one')).rejects.toThrow('FTP_SESSION_OWNER_MISMATCH');
    await service.disposePlugin('plugin.one');
    expect(disconnect).toHaveBeenCalledWith('session.one');
  });

  it('uses FileGrantService for one-way transfer local paths', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'guyantools-ftp-service-'));
    const grants = new FileGrantService();
    const grant = grants.create('plugin.one', {
      purpose: 'plugin-output',
      rootPath: root,
      accessMode: 'read-write',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      maxBytes: 1024,
    });
    const task = {
      id: 'task.one',
      sessionId: 'session.one',
      profileId: 'profile.one',
      retryCount: 0,
      priority: 'medium',
      direction: 'download',
      localPath: path.join(root, 'out.bin'),
      remotePath: '/out.bin',
      fileName: 'out.bin',
      fileSize: 1,
      transferredSize: 0,
      progress: 0,
      speedBytesPerSec: 0,
      status: 'pending',
      createdAt: Date.now(),
    };
    const host = {
      listProfiles: vi.fn(async () => [
        {
          id: 'profile.one',
          label: 'One',
          protocol: 'sftp',
          host: 'example.test',
          port: 22,
          username: 'alice',
          defaultRemotePath: '/',
        },
      ]),
      connect: vi.fn(async () => ({
        sessionId: 'session.one',
        profileId: 'profile.one',
        profileLabel: 'One',
        protocol: 'sftp',
        host: 'example.test',
        port: 22,
        username: 'alice',
        status: 'connected',
        remoteRoot: '/',
        localRoot: root,
      })),
      listSessions: vi.fn(() => []),
      disconnect: vi.fn(async () => undefined),
      pauseTask: vi.fn(async () => undefined),
      listRemoteDirectory: vi.fn(async () => []),
      uploadFile: vi.fn(async () => task),
      downloadFile: vi.fn(async () => task),
    };
    const service = new FtpHostService(host as never, grants);
    const owner = context('plugin.one');
    await service.connect(owner, 'profile.one');
    await service.transfer(owner, {
      sessionId: 'session.one',
      direction: 'download',
      remotePath: '/out.bin',
      localGrantId: grant.id,
      localPath: 'out.bin',
    });
    expect(host.downloadFile).toHaveBeenCalledWith(
      'session.one',
      '/out.bin',
      path.join(root, 'out.bin'),
      { method: undefined }
    );
    await expect(
      service.transfer(owner, {
        sessionId: 'session.one',
        direction: 'download',
        remotePath: '/out.bin',
        localGrantId: grant.id,
        localPath: '../secret.bin',
      })
    ).rejects.toThrow('PLUGIN_FILE_PATH_DENIED');
  });
});
