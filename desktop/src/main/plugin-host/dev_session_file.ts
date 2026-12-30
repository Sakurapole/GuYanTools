import { watch } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { PluginDevSession } from '@/contracts/plugin_host';
import { validateDevSession } from './dev_session';

export async function readDevSessionFile(rootPath: string) {
  const source = JSON.parse(
    await fs.readFile(path.join(rootPath, '.guyantools', 'plugin.dev.json'), 'utf8')
  ) as Partial<PluginDevSession>;
  const session = {
    ...source,
    rootPath: path.resolve(rootPath),
    host: source.host ?? '127.0.0.1',
    port: source.port ?? (source.uiUrl ? Number(new URL(source.uiUrl).port) : undefined),
    startedAt: source.startedAt ?? new Date().toISOString(),
  };
  validateDevSession(session);
  return session;
}

// Watch the directory because the CLI replaces the session file atomically.
export function watchNativeDevSession(
  original: PluginDevSession,
  onUpdate: (session: PluginDevSession) => Promise<void>,
  onEnd: () => Promise<void>
) {
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  const watcher = watch(path.join(original.rootPath, '.guyantools'), (_event, filename) => {
    if (filename && filename.toString() !== 'plugin.dev.json') return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 100);
  });
  function close() {
    closed = true;
    if (timer) clearTimeout(timer);
    watcher.close();
  }
  function failed(error: unknown) {
    console.warn('[plugin-host] 本地原生插件会话更新失败', original.pluginId, error);
  }
  async function refresh() {
    try {
      const session = await readDevSessionFile(original.rootPath).catch(
        (error: NodeJS.ErrnoException): null => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        }
      );
      if (closed) return;
      if (
        !session ||
        session.pluginId !== original.pluginId ||
        session.sessionToken !== original.sessionToken ||
        !session.nativeEntry
      )
        return await onEnd();
      await onUpdate(session);
    } catch (error) {
      failed(error);
    }
  }
  watcher.on('error', (error) => {
    failed(error);
    close();
    void onEnd().catch(failed);
  });
  return close;
}
