import { createHash } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'fs-extra';
import path from 'node:path';
import type { InstalledPluginRecord, PluginManifest } from '@/contracts/plugin_host';
import type {
  PluginProcessRunRequest,
  PluginProcessRunResult,
  ProcessPlatform,
} from '@guyantools/plugin-sdk';
import { FileGrantService } from './file_grant_service';

export interface PluginProcessRecord {
  manifest: PluginManifest;
  packageRoot: string;
  packageSha256?: string;
}

function platformKey(): ProcessPlatform | undefined {
  if (process.platform === 'win32' && process.arch === 'x64') return 'win32-x64';
  if (process.platform === 'win32' && process.arch === 'arm64') return 'win32-arm64';
  return undefined;
}

function isInside(root: string, target: string) {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
  );
}

function appendOutput(current: string, chunk: Buffer, limit: number) {
  const remaining = limit - Buffer.byteLength(current, 'utf8');
  if (remaining <= 0) return { value: current, overflow: true };
  const text = chunk.toString('utf8');
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.byteLength <= remaining) return { value: current + text, overflow: false };
  return { value: current + bytes.subarray(0, remaining).toString('utf8'), overflow: true };
}

export class PluginProcessService {
  private readonly running = new Map<string, Set<ChildProcessWithoutNullStreams>>();

  constructor(
    private readonly files: FileGrantService,
    private readonly resolveRecord: (pluginId: string) => PluginProcessRecord | undefined,
    private readonly onAudit?: (pluginId: string, message: string, meta?: unknown) => void
  ) {}

  async run(pluginId: string, input: PluginProcessRunRequest): Promise<PluginProcessRunResult> {
    const record = this.resolveRecord(pluginId);
    if (!record) throw new Error('PLUGIN_NOT_FOUND');
    if (!input || typeof input !== 'object' || typeof input.executableId !== 'string')
      throw new Error('PLUGIN_PROCESS_INPUT_INVALID');
    const declaration = record.manifest.bundledProcesses?.[input.executableId];
    const platform = platformKey();
    if (!declaration || !platform) throw new Error('PLUGIN_PROCESS_UNAVAILABLE');
    if (!Array.isArray(input.args) || input.args.length > 128)
      throw new Error('PLUGIN_PROCESS_ARGS_INVALID');

    const packageRoot = await fs.realpath(record.packageRoot);
    const relativeExecutable = declaration.platforms[platform];
    if (
      !relativeExecutable ||
      path.isAbsolute(relativeExecutable) ||
      path.win32.isAbsolute(relativeExecutable)
    ) {
      throw new Error('PLUGIN_PROCESS_PLATFORM_UNSUPPORTED');
    }
    const executable = await fs.realpath(path.resolve(packageRoot, relativeExecutable));
    if (!isInside(packageRoot, executable) || !executable.toLowerCase().endsWith('.exe')) {
      throw new Error('PLUGIN_PROCESS_PATH_DENIED');
    }
    const stats = await fs.stat(executable);
    if (!stats.isFile()) throw new Error('PLUGIN_PROCESS_FILE_INVALID');
    const expectedHash = declaration.sha256?.[platform];
    if (expectedHash) {
      const actualHash = await this.sha256(executable);
      if (actualHash.toLowerCase() !== expectedHash.toLowerCase())
        throw new Error('PLUGIN_PROCESS_HASH_MISMATCH');
    }

    const args: string[] = [];
    const allowedFlags = new Set(declaration.flags ?? []);
    for (const argument of input.args) {
      if (typeof argument === 'string') {
        if (argument.length > 8192 || argument.includes('\0'))
          throw new Error('PLUGIN_PROCESS_ARGS_INVALID');
        args.push(argument);
        continue;
      }
      if (
        !argument ||
        typeof argument !== 'object' ||
        typeof argument.grantId !== 'string' ||
        !['read', 'write', 'read-write'].includes(argument.mode)
      ) {
        throw new Error('PLUGIN_PROCESS_FILE_ARG_INVALID');
      }
      const resolved = this.files.resolve(
        pluginId,
        argument.grantId,
        argument.relativePath || '.',
        argument.mode
      );
      args.push(resolved);
    }

    const timeoutMs = Math.min(30 * 60 * 1000, Math.max(1000, input.timeoutMs ?? 15 * 60 * 1000));
    const startedAt = Date.now();
    this.onAudit?.(pluginId, 'bundled process started', { executableId: input.executableId });
    const child = spawn(executable, args, {
      cwd: packageRoot,
      shell: false,
      windowsHide: true,
      env: {
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const current = this.running.get(pluginId) ?? new Set<ChildProcessWithoutNullStreams>();
    current.add(child);
    this.running.set(pluginId, current);

    return await new Promise<PluginProcessRunResult>((resolve, reject) => {
      const outputLimit = 1024 * 1024;
      let stdout = '';
      let stderr = '';
      let truncated = false;
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        current.delete(child);
        if (current.size === 0) this.running.delete(pluginId);
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
        if (settled) return;
        settled = true;
        cleanup();
        const result: PluginProcessRunResult = {
          exitCode,
          signal: signal ?? null,
          stdout,
          stderr,
          durationMs: Date.now() - startedAt,
          truncated,
        };
        this.onAudit?.(pluginId, 'bundled process finished', {
          executableId: input.executableId,
          exitCode,
          signal,
          durationMs: result.durationMs,
        });
        resolve(result);
      };
      child.stdout.on('data', (chunk: Buffer) => {
        const next = appendOutput(stdout, chunk, outputLimit);
        stdout = next.value;
        if (next.overflow) truncated = true;
      });
      child.stderr.on('data', (chunk: Buffer) => {
        const next = appendOutput(stderr, chunk, outputLimit);
        stderr = next.value;
        if (next.overflow) {
          child.kill();
          fail(new Error('PLUGIN_PROCESS_OUTPUT_LIMIT'));
        }
      });
      child.once('error', (error) =>
        fail(new Error('PLUGIN_PROCESS_START_FAILED: ' + error.message))
      );
      child.once('close', finish);
      timer = setTimeout(() => {
        child.kill();
        fail(new Error('PLUGIN_PROCESS_TIMEOUT'));
      }, timeoutMs);
      timer.unref?.();
    });
  }

  stopPlugin(pluginId: string) {
    for (const child of this.running.get(pluginId) ?? []) child.kill();
    this.running.delete(pluginId);
  }

  stopAll() {
    for (const pluginId of this.running.keys()) this.stopPlugin(pluginId);
  }

  private async sha256(filePath: string) {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(filePath);
    for await (const chunk of stream) hash.update(chunk as Buffer);
    return hash.digest('hex');
  }
}

export function resolvePluginProcessRecord(
  record: InstalledPluginRecord | undefined,
  pluginRoot: string | undefined
): PluginProcessRecord | undefined {
  if (!record || !pluginRoot) return undefined;
  return {
    manifest: record.manifest,
    packageRoot: pluginRoot,
    packageSha256: record.packageSha256,
  };
}
