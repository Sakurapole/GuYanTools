import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  emitPluginDomainEvent,
  onPluginDomainEvent,
  type PluginDomainEvent,
} from './domain_events';
import { DownloadsService } from './services/downloads_service';
import { FileGrantService } from './services/file_grant_service';
import { sshHost } from '../ssh/host';
import { ftpHost } from '../ftp/host';

const sinks = vi.hoisted(() => ({
  ssh: vi.fn<(payload: string) => void>(),
  ftp: vi.fn<(payload: string) => void>(),
}));
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: (): never[] => [] } }));
vi.mock('../../core/database', () => ({ dbManager: { getDatabase: () => ({}) } }));
vi.mock('@guyantools/core', () => ({
  JsSshHost: class {
    registerEventSink(callback: (payload: string) => void) {
      sinks.ssh.mockImplementation(callback);
    }
  },
  JsFtpHost: class {
    registerEventSink(callback: (payload: string) => void) {
      sinks.ftp.mockImplementation(callback);
    }
  },
}));
const events: PluginDomainEvent[] = [];
const dispose: (() => void)[] = [];
beforeEach(() => {
  dispose.push(onPluginDomainEvent((event) => events.push(event)));
});
afterEach(() => {
  for (const off of dispose.splice(0)) off();
  events.length = 0;
  sshHost.dispose();
  ftpHost.dispose();
  vi.restoreAllMocks();
});

it('keeps subscriptions independent and isolates throwing and rejecting listeners', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const seen = vi.fn();
  const error = new Error('private');
  dispose.push(
    onPluginDomainEvent(() => {
      throw error;
    }),
    onPluginDomainEvent(async () => {
      throw error;
    })
  );
  const off = onPluginDomainEvent(seen);
  dispose.push(off, onPluginDomainEvent(seen));
  off();
  off();
  const event = {
    name: 'widget.deleted',
    pluginId: 'a',
    workspaceKey: 'one',
    data: { instanceId: 'i' },
  } as const;
  emitPluginDomainEvent(event);
  await Promise.resolve();
  expect(seen).toHaveBeenCalledExactlyOnceWith(event);
  expect(warn).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private');
});

it('only projects native connection transitions and completed upload/download tasks', () => {
  sshHost.initialize();
  ftpHost.initialize();
  const ssh = (status: string) =>
    sinks.ssh(
      JSON.stringify({ eventType: 'state', status, sessionId: 'ssh-4', message: 'secret' })
    );
  const ftp = (direction: string, status = 'completed', eventType = 'taskState') =>
    sinks.ftp(
      JSON.stringify({
        eventType,
        task: { id: 't', direction, status, remotePath: '/private', fileName: 'private' },
      })
    );
  ssh('connecting');
  ssh('connected');
  ssh('disconnecting');
  ssh('exited');
  ftp('upload', 'failed');
  ftp('upload', 'completed', 'taskProgress');
  ftp('fxp');
  ftp('upload');
  ftp('download');
  sshHost.dispose();
  ftpHost.dispose();
  ssh('disconnected');
  ftp('upload');
  expect(events).toEqual([
    { name: 'ssh.connected', data: { sessionId: 'ssh-4' } },
    { name: 'ssh.disconnected', data: { sessionId: 'ssh-4' } },
    { name: 'ftp.uploaded', data: { taskId: 't' } },
    { name: 'ftp.downloaded', data: { taskId: 't' } },
  ]);
});

const owner = 'a';
const createGrant = (grants: FileGrantService, rootPath: string, purpose: string) =>
  grants.create(owner, {
    rootPath,
    purpose,
    maxBytes: 20,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    accessMode: purpose === 'plugin-input' ? 'read' : 'read-write',
  });
it('only reports successful authorized file operations with counts', async ({ onTestFinished }) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'grant-events-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const grants = new FileGrantService();
  const output = createGrant(grants, root, 'plugin-output');
  await grants.write(owner, output.id, 'private', Buffer.from('secret'));
  await grants.append(owner, output.id, 'private', Buffer.from('!'));
  const input = createGrant(grants, root, 'plugin-input');
  await grants.read(owner, input.id, 'private');
  await expect(grants.write(owner, input.id, 'private', Buffer.alloc(1))).rejects.toThrow();
  await expect(grants.read('b', input.id, 'private')).rejects.toThrow();
  grants.revoke(owner, input.id);
  await expect(grants.read(owner, input.id, 'private')).rejects.toThrow();
  expect(events).toEqual(
    ['files.selected', 'files.changed', 'files.changed', 'files.selected', 'files.imported'].map(
      (name) => ({ name, pluginId: owner, data: { count: 1 } })
    )
  );
});

it('emits one terminal download event per item after retries without URL, file or error', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'download-events-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const grants = new FileGrantService();
  const grant = createGrant(grants, root, 'plugin-data');
  const source = { grantId: grant.id, fileName: 'private', url: 'https://private.example/secret' };
  const fetch = vi
    .fn()
    .mockRejectedValue(new Error('secret'))
    .mockRejectedValueOnce(new Error('retry'))
    .mockResolvedValueOnce({ status: 200, body: 'YQ==' });
  const downloads = new DownloadsService({ fetch }, grants);
  await expect(downloads.downloadMany(owner, [source, source], { maxRetries: 1 })).rejects.toThrow(
    'secret'
  );
  expect(fetch).toHaveBeenCalledTimes(4);
  await expect(downloads.download(owner, source)).rejects.toThrow('secret');
  expect(events).toEqual([
    { name: 'files.changed', pluginId: owner, data: { count: 1 } },
    ...['downloads.completed', 'downloads.failed', 'downloads.failed'].map((name) => ({
      name,
      pluginId: owner,
      data: { downloadId: expect.any(String) },
    })),
  ]);
  expect(JSON.stringify(events)).not.toMatch(/private|secret/);
});
