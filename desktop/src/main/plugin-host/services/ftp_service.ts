import type {
  FileTransferEntry,
  FtpConnectionDescriptor,
  FtpProfile,
  TransferTask,
} from '@/contracts/ftp';
import type { PluginRuntimeContext } from '@/contracts/plugin_host';
import { ftpHost } from '@/main/ftp/host';
import { PluginContextGuard } from '../context_guard';
import { FileGrantService } from './file_grant_service';

export interface FtpPluginProfile {
  id: string;
  label: string;
  protocol: string;
  host: string;
  port: number;
  username: string;
  folderId?: string;
  defaultRemotePath: string;
}

export type FtpPluginSession = FtpConnectionDescriptor;

export interface FtpPluginTransferInput {
  sessionId: string;
  direction: 'upload' | 'download';
  remotePath: string;
  localGrantId: string;
  localPath: string;
  method?: 'direct' | 'archive';
}

function profileSummary(profile: FtpProfile): FtpPluginProfile {
  return {
    id: profile.id,
    label: profile.label,
    protocol: profile.protocol,
    host: profile.host,
    port: profile.port,
    username: profile.username,
    folderId: profile.folderId,
    defaultRemotePath: profile.defaultRemotePath,
  };
}

function sessionSummary(session: FtpConnectionDescriptor): FtpPluginSession {
  return { ...session };
}

/** Narrow FTP bridge for plugins. Credentials and mutating filesystem APIs stay host-only. */
export class FtpHostService {
  private readonly sessions = new Map<string, Set<string>>();
  private readonly transfers = new Map<string, Set<string>>();

  constructor(
    private readonly host = ftpHost,
    private readonly files = new FileGrantService(),
    private readonly guard = new PluginContextGuard()
  ) {}

  async listProfiles(context: PluginRuntimeContext): Promise<FtpPluginProfile[]> {
    this.guard.requirePermission(context, 'ftp.profiles.read');
    const profiles = await this.host.listProfiles();
    return profiles.map(profileSummary);
  }

  listSessions(context: PluginRuntimeContext): FtpPluginSession[] {
    this.guard.requirePermission(context, 'ftp.sessions.read');
    const owned = this.sessions.get(context.pluginId) ?? new Set<string>();
    return this.host
      .listSessions()
      .filter((session) => owned.has(session.sessionId))
      .map(sessionSummary);
  }

  async connect(context: PluginRuntimeContext, profileId: string): Promise<FtpPluginSession> {
    this.guard.requirePermission(context, 'ftp.profiles.read');
    this.guard.requirePermission(context, 'ftp.sessions.connect');
    if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(profileId)) throw new Error('FTP_PROFILE_INVALID');
    const profile = (await this.host.listProfiles()).find((item) => item.id === profileId);
    if (!profile) throw new Error('FTP_PROFILE_NOT_FOUND');
    const session = await this.host.connect({ profileId });
    const owned = this.sessions.get(context.pluginId) ?? new Set<string>();
    owned.add(session.sessionId);
    this.sessions.set(context.pluginId, owned);
    return sessionSummary(session);
  }

  async disconnect(context: PluginRuntimeContext, sessionId: string): Promise<void> {
    this.guard.requirePermission(context, 'ftp.sessions.connect');
    this.requireOwnedSession(context, sessionId);
    await this.host.disconnect(sessionId);
    this.sessions.get(context.pluginId)?.delete(sessionId);
  }

  async listRemoteDirectory(
    context: PluginRuntimeContext,
    sessionId: string,
    remotePath: string
  ): Promise<FileTransferEntry[]> {
    this.guard.requirePermission(context, 'ftp.directories.read');
    this.requireOwnedSession(context, sessionId);
    if (!remotePath || remotePath.length > 4096 || remotePath.includes('\0'))
      throw new Error('FTP_REMOTE_PATH_INVALID');
    return this.host.listRemoteDirectory(sessionId, remotePath);
  }

  async transfer(
    context: PluginRuntimeContext,
    input: FtpPluginTransferInput
  ): Promise<TransferTask> {
    this.guard.requirePermission(context, 'ftp.transfers.create');
    if (
      !input ||
      typeof input !== 'object' ||
      (input.direction !== 'upload' && input.direction !== 'download') ||
      !input.remotePath ||
      !input.localGrantId ||
      !input.localPath ||
      input.remotePath.length > 4096 ||
      input.localPath.length > 4096 ||
      input.remotePath.includes('\0') ||
      input.localPath.includes('\0') ||
      (input.method !== undefined && input.method !== 'direct' && input.method !== 'archive')
    ) {
      throw new Error('FTP_TRANSFER_INVALID');
    }
    this.requireOwnedSession(context, input.sessionId);
    const localPath = this.files.resolve(
      context.pluginId,
      input.localGrantId,
      input.localPath,
      input.direction === 'upload' ? 'read' : 'write'
    );
    const task =
      input.direction === 'upload'
        ? await this.host.uploadFile(input.sessionId, localPath, input.remotePath, {
            method: input.method,
          })
        : await this.host.downloadFile(input.sessionId, input.remotePath, localPath, {
            method: input.method,
          });
    const owned = this.transfers.get(context.pluginId) ?? new Set<string>();
    owned.add(task.id);
    this.transfers.set(context.pluginId, owned);
    return task;
  }

  async disposePlugin(pluginId: string) {
    const transferIds = this.transfers.get(pluginId);
    if (transferIds) {
      for (const taskId of transferIds) {
        try {
          await this.host.pauseTask(taskId);
        } catch {
          // The native host may have completed or removed the task already.
        }
      }
    }
    this.transfers.delete(pluginId);
    const sessionIds = this.sessions.get(pluginId);
    if (sessionIds) {
      for (const sessionId of sessionIds) {
        try {
          await this.host.disconnect(sessionId);
        } catch {
          // The native host may have disconnected the session already.
        }
      }
    }
    this.sessions.delete(pluginId);
  }

  async dispose() {
    await Promise.all(
      [...new Set([...this.sessions.keys(), ...this.transfers.keys()])].map((pluginId) =>
        this.disposePlugin(pluginId)
      )
    );
  }

  private requireOwnedSession(context: PluginRuntimeContext, sessionId: string) {
    if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(sessionId)) throw new Error('FTP_SESSION_INVALID');
    if (!this.sessions.get(context.pluginId)?.has(sessionId))
      throw new Error('FTP_SESSION_OWNER_MISMATCH');
  }
}
