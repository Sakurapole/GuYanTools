import type {
  ConnectSshInput,
  SshProfile,
  SshSessionDescriptor,
} from '@/contracts/ssh';
import type {
  PluginSshBufferSnapshot,
  PluginSshConnectInput,
  PluginSshProfileSummary,
  PluginSshSessionSummary,
} from '@guyantools/plugin-sdk';
import { sshHost } from '../../ssh/host';
import { emitPluginDomainEvent } from '../domain_events';
import { PluginApiError } from '../plugin_api_error';

const DEFAULT_ROWS = 24;
const DEFAULT_COLS = 80;
const MAX_ROWS = 500;
const MAX_COLS = 500;
const MAX_WRITE_CHARS = 16 * 1024;
const MAX_BUFFER_CHARS = 64 * 1024;

type SshHostBroker = Pick<
  typeof sshHost,
  | 'listProfiles'
  | 'listSessions'
  | 'connect'
  | 'disconnect'
  | 'getBufferSnapshot'
  | 'write'
  | 'resizeSession'
> & {
  onEvent?: (
    listener: (event: {
      eventType?: string;
      sessionId: string;
      status?: string;
      data?: string;
      bufferGeneration?: number;
    }) => void
  ) => () => void;
};

function validId(value: unknown) {
  return typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);
}

function dimension(value: unknown, fallback: number) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_ROWS) {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_SSH_DIMENSION_INVALID');
  }
  return value;
}

function columns(value: unknown, fallback: number) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_COLS) {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_SSH_DIMENSION_INVALID');
  }
  return value;
}

function safeHost(value: string) {
  try {
    const parsed = new URL(value.includes('://') ? value : `ssh://${value}`);
    return parsed.hostname || value.replace(/^[^@/]+@/, '');
  } catch {
    return value.replace(/^[^@/]+@/, '');
  }
}

function profileSummary(profile: SshProfile): PluginSshProfileSummary {
  return {
    id: profile.id,
    label: profile.label,
    host: safeHost(profile.host),
    port: profile.port,
    username: profile.username,
    authType: profile.authType,
    autoReconnect: profile.autoReconnect,
    ...(profile.folderId ? { folderId: profile.folderId } : {}),
    sortOrder: profile.sortOrder,
    ...(profile.color ? { color: profile.color } : {}),
    ...(profile.tags ? { tags: profile.tags } : {}),
  };
}

function sessionSummary(
  session: SshSessionDescriptor,
  ownedByPlugin: boolean
): PluginSshSessionSummary {
  return { ...session, host: safeHost(session.host), ownedByPlugin };
}

export class PluginSshService {
  private readonly owners = new Map<string, string>();
  private readonly stopEvents?: () => void;

  constructor(private readonly host: SshHostBroker = sshHost) {
    this.stopEvents = host.onEvent?.((event) => {
      const pluginId = this.owners.get(event.sessionId);
      if (!pluginId) return;
      if (event.eventType === 'data') {
        emitPluginDomainEvent({
          name: 'ssh.output',
          pluginId,
          data: {
            sessionId: event.sessionId,
            bytes: event.data?.length ?? 0,
            bufferGeneration: event.bufferGeneration ?? 0,
          },
        });
      } else if (event.eventType === 'state' || event.eventType === 'exit') {
        emitPluginDomainEvent({
          name: 'ssh.session.changed',
          pluginId,
          data: {
            sessionId: event.sessionId,
            ...(event.status ? { status: event.status } : {}),
          },
        });
        if (event.eventType === 'exit') this.owners.delete(event.sessionId);
      }
    });
  }

  async listProfiles(): Promise<PluginSshProfileSummary[]> {
    return (await this.host.listProfiles()).map(profileSummary);
  }

  listSessions(pluginId: string): PluginSshSessionSummary[] {
    return this.host
      .listSessions()
      .filter((session) => this.owners.get(session.sessionId) === pluginId)
      .map((session) => sessionSummary(session, true));
  }

  async connect(
    pluginId: string,
    input: PluginSshConnectInput
  ): Promise<PluginSshSessionSummary> {
    if (!input || typeof input !== 'object' || !validId(input.profileId)) {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_SSH_CONNECT_INPUT_INVALID');
    }
    const request: ConnectSshInput = {
      profileId: input.profileId,
      rows: dimension(input.rows, DEFAULT_ROWS),
      cols: columns(input.cols, DEFAULT_COLS),
    };
    const session = await this.host.connect(request);
    this.owners.set(session.sessionId, pluginId);
    emitPluginDomainEvent({
      name: 'ssh.session.changed',
      pluginId,
      data: { sessionId: session.sessionId, status: session.status },
    });
    return sessionSummary(session, true);
  }

  async disconnect(pluginId: string, sessionId: string) {
    this.requireOwner(pluginId, sessionId);
    this.host.disconnect(sessionId);
    emitPluginDomainEvent({
      name: 'ssh.session.changed',
      pluginId,
      data: { sessionId, status: 'disconnecting' },
    });
    this.owners.delete(sessionId);
  }

  getBufferSnapshot(pluginId: string, sessionId: string): PluginSshBufferSnapshot {
    this.requireOwner(pluginId, sessionId);
    const snapshot = this.host.getBufferSnapshot(sessionId);
    const buffer = snapshot.buffer.slice(-MAX_BUFFER_CHARS);
    return {
      sessionId,
      buffer,
      bufferGeneration: snapshot.bufferGeneration,
      truncated: buffer.length !== snapshot.buffer.length,
    };
  }

  write(pluginId: string, sessionId: string, data: unknown) {
    this.requireOwner(pluginId, sessionId);
    if (typeof data !== 'string' || !data || data.length > MAX_WRITE_CHARS) {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_SSH_WRITE_INVALID');
    }
    this.host.write(sessionId, data);
  }

  resize(pluginId: string, sessionId: string, rows: unknown, cols: unknown) {
    this.requireOwner(pluginId, sessionId);
    this.host.resizeSession({
      sessionId: this.validSessionId(sessionId),
      rows: dimension(rows, DEFAULT_ROWS),
      cols: columns(cols, DEFAULT_COLS),
    });
  }

  async clearPlugin(pluginId: string) {
    const owned = [...this.owners.entries()]
      .filter(([, owner]) => owner === pluginId)
      .map(([sessionId]) => sessionId);
    await Promise.allSettled(
      owned.map(async (sessionId) => {
        try {
          this.host.disconnect(sessionId);
          emitPluginDomainEvent({
            name: 'ssh.session.changed',
            pluginId,
            data: { sessionId, status: 'disconnecting' },
          });
        } finally {
          this.owners.delete(sessionId);
        }
      })
    );
  }

  private validSessionId(sessionId: unknown): string {
    if (!validId(sessionId)) throw new PluginApiError('INVALID_INPUT', 'PLUGIN_SSH_SESSION_INVALID');
    return sessionId as string;
  }

  private findSession(sessionId: string) {
    const id = this.validSessionId(sessionId);
    const session = this.host.listSessions().find((item) => item.sessionId === id);
    if (!session) throw new PluginApiError('JOB_NOT_FOUND', 'PLUGIN_SSH_SESSION_NOT_FOUND');
    return session;
  }

  private requireOwner(pluginId: string, sessionId: string) {
    if (!validId(pluginId)) throw new PluginApiError('INVALID_INPUT', 'PLUGIN_PLUGIN_ID_INVALID');
    this.findSession(sessionId);
    if (this.owners.get(sessionId) !== pluginId) {
      throw new PluginApiError('OWNER_MISMATCH', 'PLUGIN_SSH_SESSION_OWNER_MISMATCH');
    }
  }
}
