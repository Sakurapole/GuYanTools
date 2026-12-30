import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { NativeRuntimeManifest } from '@/contracts/native_runtime';
import { LocalEndpoint } from './local_endpoint';
import type { NativeRuntimeLaunchContext, NativeRuntimeProcess } from './manager';
import { capturePluginOutput, type PluginLogSink } from '../plugin-host/runtime_logs';

export interface NativeRuntimeSupervisorContext extends NativeRuntimeLaunchContext {
  rootPath: string;
  resolvedEntryPath?: string;
  log?: PluginLogSink;
}

export async function spawnNativeRuntimeProcess(
  context: NativeRuntimeSupervisorContext
): Promise<NativeRuntimeProcess> {
  const platformKey = process.platform;
  const relativeEntry = context.manifest.entry[platformKey];
  if (!relativeEntry) throw new Error(`NATIVE_RUNTIME_PLATFORM_UNSUPPORTED: ${platformKey}`);
  const rootPath = await fs.realpath(context.rootPath);
  const entryPath = await fs.realpath(context.resolvedEntryPath ?? path.resolve(rootPath, relativeEntry));
  const prefix = `${rootPath}${path.sep}`;
  if (entryPath !== rootPath && !entryPath.startsWith(prefix)) {
    throw new Error('NATIVE_RUNTIME_ENTRY_ESCAPES_ROOT');
  }
  const entryStats = await fs.lstat(entryPath);
  if (!entryStats.isFile() || entryStats.isSymbolicLink()) throw new Error('NATIVE_RUNTIME_ENTRY_INVALID');

  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  let readySettled = false;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = () => {
      if (readySettled) return;
      readySettled = true;
      resolve();
    };
    rejectReady = (error) => {
      if (readySettled) return;
      readySettled = true;
      reject(error);
    };
  });
  let child: ChildProcess | null = null;
  type NativeMessage = import('@/contracts/native_runtime').NativeRuntimeMessage;
  const messageListeners = new Set<(message: NativeMessage) => void>();
  const earlyMessages: NativeMessage[] = [];
  const endpoint = new LocalEndpoint({
    pluginId: context.pluginId,
    generation: context.generation,
    tokensVersion: context.manifest.tokensVersion,
    onMessage: (message) => {
      if (messageListeners.size === 0) {
        earlyMessages.push(message);
        return;
      }
      for (const listener of messageListeners) listener(message);
    },
    onAuthenticated: resolveReady,
  });
  const started = await endpoint.start();
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP']) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  // Installed artifacts with digest directories can exceed the Windows path limit.
  const executable = process.platform === 'win32' ? path.toNamespacedPath(entryPath) : entryPath;
  child = spawn(executable, [], {
    cwd: rootPath,
    env,
    stdio: ['pipe', context.log ? 'pipe' : 'ignore', 'pipe'],
    windowsHide: true,
  });
  if (context.log) {
    capturePluginOutput(child.stdout, 'info', context.log);
    capturePluginOutput(child.stderr, 'error', context.log);
  }
  child.stdin?.end(JSON.stringify({
    version: 1,
    pluginId: context.pluginId,
    generation: context.generation,
    tokensVersion: context.manifest.tokensVersion,
    address: started.address,
    sessionToken: started.sessionToken,
  }));
  child.once('error', (error) => {
    context.log?.('error', error.message);
    rejectReady(error);
    void endpoint.close();
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000); });
  child.once('exit', (code, signal) => {
    if (code !== 0 && signal === null) context.log?.('error', `进程退出（代码 ${code}）`);
    if (stderr) {
      console.error('[native-runtime] process stderr', {
        pluginId: context.pluginId,
        generation: context.generation,
        code,
        stderr: stderr.slice(-4000),
      });
    }
    if (!readySettled) rejectReady(new Error(`NATIVE_RUNTIME_EXITED_BEFORE_HANDSHAKE: ${code}${stderr ? `: ${stderr}` : ''}`));
  });

  return {
    pid: child.pid,
    send: (message) => endpoint.send(message),
    kill: () => {
      child?.kill();
      void endpoint.close();
    },
    onExit: (listener) => {
      const onExit = (code: number | null) => {
        void endpoint.close();
        listener(code);
      };
      child?.once('exit', onExit);
      return () => child?.off('exit', onExit);
    },
    onMessage: (listener) => {
      messageListeners.add(listener);
      for (const message of earlyMessages.splice(0)) listener(message);
      return () => messageListeners.delete(listener);
    },
    waitForReady: () => ready,
  };
}

export function nativeManifestToRuntimeManifest(nativeUi: NonNullable<NativeRuntimeManifest>): NativeRuntimeManifest {
  return nativeUi;
}
