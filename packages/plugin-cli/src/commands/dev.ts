import fs from 'node:fs/promises';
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
  const devSession: PluginDevSession = {
    ...session,
    rootPath,
    host: '127.0.0.1',
    port: actualPort,
    startedAt: new Date().toISOString(),
  };
  let sessionPath: string;
  const cleanup = async () => {
    process.off('SIGINT', cleanup);
    process.off('SIGTERM', cleanup);
    child.off('exit', cleanup);
    child.off('error', cleanup);
    if (child.exitCode === null && !child.killed) child.kill();
    await closed;
    await removeSessionFile(rootPath);
  };
  child.once('error', cleanup);
  child.once('exit', cleanup);
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
  try {
    sessionPath = await writeSessionFile(rootPath, session);
    if (options.attach) await options.attach(devSession);
    else if (options.channel) await attachToDevChannel(options.channel, devSession);
  } catch (error) {
    await cleanup();
    throw error;
  }
  return { child, session, devSession, sessionPath, stop: cleanup };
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
