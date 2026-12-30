import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface PluginDevSessionFile {
  pluginId: string;
  uiUrl?: string;
  workerUrl?: string;
  nativeEntry?: string;
  sessionToken: string;
  rootPath?: string;
  host?: '127.0.0.1';
  port?: number;
  processId?: number;
  startedAt?: string;
}

export async function writeSessionFile(rootPath: string, session: PluginDevSessionFile) {
  const directory = path.join(rootPath, '.guyantools');
  await fs.mkdir(directory, { recursive: true });
  const filePath = path.join(directory, 'plugin.dev.json');
  const temp = filePath + '.' + crypto.randomUUID();
  await fs.writeFile(temp, `${JSON.stringify(session, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  try {
    await fs.rename(temp, filePath);
  } finally {
    await fs.rm(temp, { force: true });
  }
  return filePath;
}

export async function removeSessionFile(rootPath: string) {
  await fs.rm(path.join(rootPath, '.guyantools', 'plugin.dev.json'), { force: true });
}

export function createSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}
