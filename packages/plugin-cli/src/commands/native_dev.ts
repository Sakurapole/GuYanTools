import { watch, type FSWatcher } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import type { PluginDevSession } from '@guyantools/plugin-sdk';
import { createSessionToken, removeSessionFile, writeSessionFile } from '../session_file.js';
import { attachToDevChannel, type PluginDevChannelEndpoint } from '../dev_channel.js';
import { buildNativePlugin } from './native_cargo.js';
import { checkNativePath } from './native.js';

export interface NativeDevOptions {
  rootPath?: string;
  attach?: (session: PluginDevSession) => Promise<void>;
  channel?: PluginDevChannelEndpoint;
  watch?: boolean;
}

export async function devNativePlugin(options: NativeDevOptions = {}) {
  const rootPath = path.resolve(options.rootPath ?? process.cwd());
  const sessionPath = path.join(rootPath, '.guyantools', 'plugin.dev.json');
  const sessionToken = createSessionToken();
  let current: PluginDevSession | undefined;
  let watcher: FSWatcher | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let building: Promise<void> | undefined;
  let queued = false;
  let cleanup: Promise<void> | undefined;
  const copies = new Set<string>();

  async function discardCopies(keep: string[]) {
    for (const file of copies) {
      if (keep.includes(file)) continue;
      try {
        await fs.rm(path.join(rootPath, file), { force: true });
        copies.delete(file);
      } catch {
        // Windows can hold the old image until the host has finished switching.
      }
    }
  }

  async function refresh() {
    const build = await buildNativePlugin(rootPath, {
      development: true,
      pluginId: current?.pluginId,
    });
    if (stopped) return;
    const nativeEntry = '.guyantools/native/' + randomUUID() + path.extname(build.binary);
    await checkNativePath(rootPath, nativeEntry, false);
    await fs.mkdir(path.dirname(path.join(rootPath, nativeEntry)), { recursive: true });
    await fs.copyFile(build.source, path.join(rootPath, nativeEntry), fs.constants.COPYFILE_EXCL);
    copies.add(nativeEntry);
    const session: PluginDevSession = {
      pluginId: build.manifest.id,
      rootPath,
      nativeEntry,
      host: '127.0.0.1',
      sessionToken,
      processId: process.pid,
      startedAt: new Date().toISOString(),
    };
    if (stopped) return;
    await writeSessionFile(rootPath, session);
    if (options.attach) await options.attach(session);
    else if (options.channel) await attachToDevChannel(options.channel, session);
    const previous = current?.nativeEntry;
    current = session;
    await discardCopies(previous ? [nativeEntry, previous] : [nativeEntry]);
    if (previous) console.error('[guyantools-plugin] Rust 编译完成，已更新开发会话');
  }

  function schedule() {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      if (building) {
        queued = true;
        return;
      }
      building = refresh()
        .catch((error: unknown) => {
          console.error(
            '[guyantools-plugin] Rust 热更新失败',
            error instanceof Error ? error.message : error
          );
        })
        .finally(() => {
          building = undefined;
          if (queued) {
            queued = false;
            schedule();
          }
        });
    }, 200);
  }

  function stop() {
    return (cleanup ??= (async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      watcher?.close();
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      await building;
      const saved = await fs
        .readFile(sessionPath, 'utf8')
        .then((data) => JSON.parse(data))
        .catch(() => null);
      if (saved?.sessionToken === sessionToken) await removeSessionFile(rootPath);
      await discardCopies([]);
      // The host consumes the unlink asynchronously, then Windows releases the running image.
      for (let retry = 0; copies.size && retry < 6; retry++) {
        await wait(200);
        await discardCopies([]);
      }
    })());
  }

  try {
    await refresh();
    if (options.watch !== false) {
      watcher = watch(rootPath, { recursive: true }, (_event, filename) => {
        const name = filename?.toString().replaceAll('\\', '/') ?? '';
        if (/^(?:target|bin|\.git|\.guyantools|node_modules)(?:\/|$)/.test(name)) return;
        if (
          /^(?:src|ui|assets|resources)\/|^(?:build\.rs|Cargo\.(?:toml|lock)|guyantools\.plugin\.json)$/.test(
            name
          )
        )
          schedule();
      });
      watcher.on('error', (error) => {
        console.error(error.message);
        void stop();
      });
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return {
      get devSession() {
        return current!;
      },
      sessionPath,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
