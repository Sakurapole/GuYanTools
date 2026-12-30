import { createHash } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { capturePluginOutput, type PluginProcessLogSink } from '../runtime_logs';
import fs from 'fs-extra';
import path from 'node:path';
import type { InstalledPluginRecord, PluginManifest } from '@/contracts/plugin_host';
import type {
  PluginProcessRunRequest,
  PluginProcessRunResult,
  PluginProcessStatus,
  ProcessPlatform,
} from '@guyantools/plugin-sdk';
import { FileGrantService } from './file_grant_service';
import { LoopbackServices } from './loopback_service';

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

export async function resolveBundledProcessExecutable(
  packageRoot: string,
  relativePath: string,
  expectedHash?: string,
  service = false
) {
  try {
    const root = await fs.realpath(packageRoot);
    const executable = await fs.realpath(path.resolve(root, relativePath));
    if (!isInside(root, executable) || !executable.toLowerCase().endsWith(service ? '.cjs' : '.exe'))
      return undefined;
    if (!(await fs.stat(executable)).isFile()) return undefined;
    if (expectedHash) {
      const hash = createHash('sha256');
      for await (const chunk of fs.createReadStream(executable)) hash.update(chunk as Buffer);
      if (hash.digest('hex') !== expectedHash.toLowerCase()) return undefined;
    }
    return executable;
  } catch {
    return undefined;
  }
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
    private readonly onAudit?: (pluginId: string, message: string, meta?: unknown) => void,
    private readonly configFile = path.join(process.cwd(), 'guyantools-process-executables.json'),
    private readonly pickExecutablePath?: (
      pluginId: string,
      executableId: string
    ) => Promise<string | null>,
    private readonly onOutput?: PluginProcessLogSink,
    readonly services = new LoopbackServices()
  ) {}

  async ensureService(pluginId: string, runtimeId: number, executableId: string) {
    const record = this.resolveRecord(pluginId);
    const declaration = record?.manifest.bundledProcesses?.[executableId];
    const entry = (declaration?.platforms as Record<string, string> | undefined)?.['node-service'];
    if (!record || !declaration || !entry) throw new Error('PLUGIN_SERVICE_UNAVAILABLE');
    const expected = (declaration.sha256 as Record<string, string> | undefined)?.['node-service'];
    return this.services.ensure(pluginId, runtimeId, executableId, async () =>
      resolveBundledProcessExecutable(record.packageRoot, entry, expected, true), () => undefined);
  }

  async getStatus(pluginId: string, executableId: string): Promise<PluginProcessStatus> {
    const record = this.resolveRecord(pluginId);
    const declaration = record?.manifest.bundledProcesses?.[executableId];
    if (!record || !declaration) throw new Error('PLUGIN_PROCESS_UNAVAILABLE');
    const configured = await this.readConfiguredPath(pluginId, executableId);
    const executable = configured || (await this.resolveBundledPath(record, declaration));
    if (!executable) return { configured: false, available: false };
    return { configured: Boolean(configured), available: true, name: path.basename(executable) };
  }

  async pickExecutable(pluginId: string, executableId: string): Promise<PluginProcessStatus> {
    const record = this.resolveRecord(pluginId);
    if (!record?.manifest.bundledProcesses?.[executableId])
      throw new Error('PLUGIN_PROCESS_UNAVAILABLE');
    if (!this.pickExecutablePath) throw new Error('PLUGIN_PROCESS_PICKER_UNAVAILABLE');
    const selected = await this.pickExecutablePath(pluginId, executableId);
    if (!selected) return this.getStatus(pluginId, executableId);
    const resolved = await fs.realpath(selected);
    const stats = await fs.stat(resolved);
    if (!stats.isFile() || !resolved.toLowerCase().endsWith('.exe'))
      throw new Error('PLUGIN_PROCESS_FILE_INVALID');
    const config = await this.readConfig();
    config[pluginId] = { ...(config[pluginId] ?? {}), [executableId]: resolved };
    await fs.ensureDir(path.dirname(this.configFile));
    await fs.writeJson(this.configFile, config, { spaces: 2 });
    this.onAudit?.(pluginId, 'bundled process path configured', { executableId });
    return { configured: true, available: true, name: path.basename(resolved) };
  }

  private async readConfig(): Promise<Record<string, Record<string, string>>> {
    try {
      return await fs.readJson(this.configFile);
    } catch {
      return {};
    }
  }

  private async readConfiguredPath(pluginId: string, executableId: string) {
    const configured = (await this.readConfig())[pluginId]?.[executableId];
    if (!configured) return undefined;
    try {
      const resolved = await fs.realpath(configured);
      const stats = await fs.stat(resolved);
      return stats.isFile() && resolved.toLowerCase().endsWith('.exe') ? resolved : undefined;
    } catch {
      return undefined;
    }
  }

  private async resolveBundledPath(
    record: PluginProcessRecord,
    declaration: NonNullable<PluginManifest['bundledProcesses']>[string]
  ) {
    const platform = platformKey();
    const relative = platform ? declaration.platforms?.[platform] : undefined;
    if (!platform || !relative) return undefined;
    return resolveBundledProcessExecutable(
      record.packageRoot,
      relative,
      declaration.sha256?.[platform]
    );
  }

  private async resolveExecutable(
    record: PluginProcessRecord,
    executableId: string,
    declaration: NonNullable<PluginManifest['bundledProcesses']>[string]
  ) {
    const configured = await this.readConfiguredPath(record.manifest.id, executableId);
    if (configured) return { path: configured, cwd: path.dirname(configured) };
    const bundled = await this.resolveBundledPath(record, declaration);
    if (bundled) return { path: bundled, cwd: record.packageRoot };
    throw new Error('PLUGIN_PROCESS_UNAVAILABLE');
  }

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

    const executableInfo = await this.resolveExecutable(record, input.executableId, declaration);
    const executable = executableInfo.path;

    const args: string[] = [];
    const allowedFlags = new Set(declaration.flags ?? []);
    for (const argument of input.args) {
      if (typeof argument === 'string') {
        if (argument.length > 8192 || argument.includes('\0'))
          throw new Error('PLUGIN_PROCESS_ARGS_INVALID');
        if (argument.startsWith('-') && !allowedFlags.has(argument))
          throw new Error('PLUGIN_PROCESS_FLAG_DENIED');
        args.push(argument);
        continue;
      }
      if (
        !argument ||
        typeof argument !== 'object' ||
        typeof argument.grantId !== 'string' ||
        !['read', 'write'].includes(argument.mode)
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
      cwd: executableInfo.cwd,
      shell: false,
      windowsHide: true,
      env: {
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (this.onOutput) {
      const output: PluginProcessLogSink = this.onOutput;
      capturePluginOutput(child.stdout, 'info', (level, message) => output(pluginId, level, message));
      capturePluginOutput(child.stderr, 'error', (level, message) => output(pluginId, level, message));
    }
    const current = this.running.get(pluginId) ?? new Set<ChildProcessWithoutNullStreams>();
    current.add(child);
    this.running.set(pluginId, current);

    return await new Promise<PluginProcessRunResult>((resolve, reject) => {
      const outputLimit = 1024 * 1024;
      let stdout = '';
      let stderr = '';
      let truncated = false;
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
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
      const timer = setTimeout(() => {
        child.kill();
        fail(new Error('PLUGIN_PROCESS_TIMEOUT'));
      }, timeoutMs);
      timer.unref?.();
    });
  }

  listProcesses() {
    return [...this.running].flatMap(([pluginId, children]) =>
      [...children].flatMap((child) =>
        child.pid && child.exitCode === null && !child.killed ? [{ pluginId, pid: child.pid }] : []
      )
    );
  }

  stopPlugin(pluginId: string) {
    for (const child of this.running.get(pluginId) ?? []) child.kill();
    this.running.delete(pluginId);
  }

  stopAll() {
    for (const pluginId of this.running.keys()) this.stopPlugin(pluginId);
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
