import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { spawn } from 'node:child_process';
import { buildPlugin } from './build.js';
import { createSessionToken, removeSessionFile, writeSessionFile } from '../session_file.js';
import { viteCliPath } from '@guyantools/plugin-vite';
import type { PluginDevSession } from '@guyantools/plugin-sdk';
import { attachToDevChannel, type PluginDevChannelEndpoint } from '../dev_channel.js';

export interface DevOptions {
  rootPath?: string;
  port?: number;
  command?: string;
  commandArgs?: string[];
  attach?: (session: PluginDevSession) => Promise<void>;
  channel?: PluginDevChannelEndpoint;
  /** Rebuild the pooled worker when source files change and reattach the session. */
  watch?: boolean;
}

export async function devPlugin(options: DevOptions = {}) {
  const rootPath = path.resolve(options.rootPath ?? process.cwd());
  const { manifest } = await buildPlugin(rootPath, true);
  const command = options.command ?? process.execPath;
  const port = options.port ?? 5173;
  const child = spawn(
    command,
    options.commandArgs ?? [
      ...(options.command ? [] : [viteCliPath()]),
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: rootPath, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
  const actualPort = await waitForVitePort(child).catch(async (error) => {
    if (child.exitCode === null && !child.killed) child.kill();
    await closed;
    throw error;
  });
  const pluginId = manifest.id;
  const session = {
    pluginId,
    // The legacy dev channel requires a loopback uiUrl even for headless plugins.
    uiUrl: 'http://127.0.0.1:' + actualPort + '/guyantools.plugin.json',
    workerUrl: 'http://127.0.0.1:' + actualPort + '/worker.js',
    sessionToken: createSessionToken(),
  };
  let currentDevSession: PluginDevSession = {
    ...session,
    rootPath,
    host: '127.0.0.1',
    port: actualPort,
    startedAt: new Date().toISOString(),
  };
  let sessionPath: string;
  let watcher: FSWatcher | undefined;
  let rebuildTimer: NodeJS.Timeout | undefined;
  let rebuilding = false;
  let rebuildQueued = false;
  let cleanupPromise: Promise<void> | undefined;
  let stopped = false;
  const onChildExit = () => void cleanup();

  const attachSession = async (next: PluginDevSession) => {
    if (options.attach) await options.attach(next);
    else if (options.channel) await attachToDevChannel(options.channel, next);
  };

  const rebuild = async () => {
    if (stopped) return;
    if (rebuilding) {
      rebuildQueued = true;
      return;
    }
    rebuilding = true;
    try {
      const result = await buildPlugin(rootPath, true);
      if (result.manifest.id !== pluginId) throw new Error('PLUGIN_DEV_ID_CHANGED');
      currentDevSession = {
        ...currentDevSession,
        // A new timestamp makes the host replace the active worker generation.
        startedAt: new Date().toISOString(),
      };
      await writeSessionFile(rootPath, currentDevSession);
      await attachSession(currentDevSession);
    } catch (error) {
      console.error(
        '[guyantools-plugin] rebuild failed:',
        error instanceof Error ? error.message : error
      );
    } finally {
      rebuilding = false;
      if (rebuildQueued && !stopped) {
        rebuildQueued = false;
        scheduleRebuild();
      }
    }
  };

  const scheduleRebuild = () => {
    if (stopped) return;
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      rebuildTimer = undefined;
      void rebuild();
    }, 180);
  };

  const cleanup = async () => {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      stopped = true;
      process.off('SIGINT', cleanup);
      process.off('SIGTERM', cleanup);
      child.off('exit', onChildExit);
      child.off('error', cleanup);
      if (rebuildTimer) clearTimeout(rebuildTimer);
      watcher?.close();
      watcher = undefined;
      if (child.exitCode === null && !child.killed) child.kill();
      await closed;
      await removeSessionFile(rootPath);
    })();
    return cleanupPromise;
  };

  child.once('error', cleanup);
  child.once('exit', onChildExit);
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
  try {
    sessionPath = await writeSessionFile(rootPath, currentDevSession);
    await attachSession(currentDevSession);
    if (options.watch !== false) {
      try {
        watcher = watch(rootPath, { recursive: true }, (_event, filename) => {
          const relative = filename?.toString().replaceAll('\\', '/') ?? '';
          if (/^(?:dist|node_modules|\.guyantools)(?:\/|$)/.test(relative)) return;
          scheduleRebuild();
        });
      } catch (error) {
        console.warn(
          '[guyantools-plugin] source watch unavailable:',
          error instanceof Error ? error.message : error
        );
      }
    }
  } catch (error) {
    await cleanup();
    throw error;
  }
  return { child, session, devSession: currentDevSession, sessionPath, stop: cleanup };
}

function waitForVitePort(child: ReturnType<typeof spawn>): Promise<number> {
  return new Promise((resolve, reject) => {
    let output = '';
    const onData = (chunk: Buffer | string) => {
      output += chunk.toString();
      const match = stripVTControlCharacters(output).match(/https?:\/\/127\.0\.0\.1:(\d+)\//);
      if (match) finish(Number(match[1]));
    };
    const onExit = (code: number | null) =>
      finish(0, new Error(`PLUGIN_DEV_SERVER_EXITED: ${code}`));
    const onError = (error: Error) => finish(0, error);
    const finish = (port: number, error?: Error) => {
      clearTimeout(timeout);
      child.stdout?.off('data', onData);
      child.stderr?.off('data', onData);
      child.off('exit', onExit);
      child.off('error', onError);
      error ? reject(error) : resolve(port);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.once('exit', onExit);
    child.once('error', onError);
    const timeout = setTimeout(() => finish(0, new Error('PLUGIN_DEV_SERVER_TIMEOUT')), 15_000);
  });
}
