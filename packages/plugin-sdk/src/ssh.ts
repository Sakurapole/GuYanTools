export interface PluginSshProfileSummary {
  id: string;
  label: string;
  host: string;
  port: number;
  username: string;
  authType: string;
  autoReconnect: boolean;
  folderId?: string;
  sortOrder: number;
  color?: string;
  tags?: string;
}

export type PluginSshSessionStatus =
  | 'connecting'
  | 'connected'
  | 'disconnecting'
  | 'disconnected'
  | 'failed'
  | 'exited'
  | string;

export interface PluginSshSessionSummary {
  sessionId: string;
  profileId: string;
  profileLabel: string;
  host: string;
  port: number;
  username: string;
  status: PluginSshSessionStatus;
  viaJumpHost: boolean;
  attachedTarget?: string;
  ownedByPlugin: boolean;
}

export interface PluginSshConnectInput {
  profileId: string;
  rows?: number;
  cols?: number;
}

export interface PluginSshBufferSnapshot {
  sessionId: string;
  buffer: string;
  bufferGeneration: number;
  truncated: boolean;
}

export interface PluginSshSessionEvent {
  name: 'session.changed' | 'output';
  sessionId: string;
  status?: PluginSshSessionStatus;
  bytes?: number;
  bufferGeneration?: number;
}

export interface PluginSshApi {
  listProfiles: () => Promise<PluginSshProfileSummary[]>;
  listSessions: () => Promise<PluginSshSessionSummary[]>;
  connect: (input: PluginSshConnectInput) => Promise<PluginSshSessionSummary>;
  disconnect: (sessionId: string) => Promise<void>;
  getBufferSnapshot: (sessionId: string) => Promise<PluginSshBufferSnapshot>;
  write: (sessionId: string, data: string) => Promise<void>;
  resize: (sessionId: string, rows: number, cols: number) => Promise<void>;
}
