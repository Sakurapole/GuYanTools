export interface PluginFtpProfile {
  id: string;
  label: string;
  protocol: string;
  host: string;
  port: number;
  username: string;
  folderId?: string;
  defaultRemotePath: string;
}

export interface PluginFtpSession {
  sessionId: string;
  profileId: string;
  profileLabel: string;
  protocol: string;
  host: string;
  port: number;
  username: string;
  status: string;
  remoteRoot: string;
  localRoot: string;
}

export interface PluginFtpDirectoryEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modifiedAt?: number;
  permissions?: string;
  owner?: string;
  source: string;
}

export interface PluginFtpTransferInput {
  sessionId: string;
  direction: 'upload' | 'download';
  remotePath: string;
  localGrantId: string;
  localPath: string;
  method?: 'direct' | 'archive';
}

export interface PluginFtpTransferTask {
  id: string;
  sessionId: string;
  profileId: string;
  retryCount: number;
  priority: string;
  direction: string;
  localPath: string;
  remotePath: string;
  fileName: string;
  fileSize: number;
  transferredSize: number;
  progress: number;
  speedBytesPerSec: number;
  status: string;
  errorMessage?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
}
