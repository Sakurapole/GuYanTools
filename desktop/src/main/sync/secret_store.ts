import { app, safeStorage } from 'electron';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function saveSyncSecret(key: string, value: string): Promise<void> {
  const file = secretPath(key);
  await mkdir(path.dirname(file), { recursive: true });
  const payload = (await safeStorage.isAsyncEncryptionAvailable())
    ? (await safeStorage.encryptStringAsync(value)).toString('base64')
    : Buffer.from(value, 'utf8').toString('base64');
  await writeFile(file, payload, 'utf8');
}

export async function readSyncSecret(key: string): Promise<string> {
  const raw = await readFile(secretPath(key), 'utf8').catch(() => '');
  if (!raw) {
    return '';
  }

  const bytes = Buffer.from(raw, 'base64');
  return (await safeStorage.isAsyncEncryptionAvailable())
    ? (await safeStorage.decryptStringAsync(bytes)).result
    : bytes.toString('utf8');
}

export async function deleteSyncSecret(key: string): Promise<void> {
  await rm(secretPath(key), { force: true });
}

function secretPath(key: string) {
  const safeKey = key.replace(/[^\w.-]+/g, '_');
  const root =
    app?.getPath?.('userData') ??
    process.env.GUYANTOOLS_USER_DATA ??
    path.join(process.cwd(), '.guyantools-data');
  return path.join(root, 'sync-secrets', `${safeKey}.secret`);
}
