import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import fs from 'fs-extra';
import type { AutoHotkeyStartRequest, AutoHotkeyStatus } from '@guyantools/plugin-sdk';
import { PluginApiError } from '../plugin_api_error';
import { capturePluginOutput, type PluginProcessLogSink } from '../runtime_logs';
import { readAutoHotkeyScript } from './autohotkey_script';
import type { PluginProcessRecord } from './process_service';

interface Owner {
  pluginId: string;
  runtimeId: number;
}

interface Instance extends Owner {
  scriptId: string;
  controller: AbortController;
  child?: ChildProcessWithoutNullStreams;
}

const switches = ['/ErrorStdOut=UTF-8', '/CP65001'];
const environment = {
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
};

function installedInterpreters() {
  const roots = [
    process.env.ProgramW6432,
    process.env.ProgramFiles,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
  ];
  return [...new Set(roots)].flatMap((root) =>
    root && path.isAbsolute(root)
      ? ['AutoHotkey64.exe', 'AutoHotkey32.exe'].map((name) =>
          path.join(root, 'AutoHotkey', 'v2', name)
        )
      : []
  );
}

async function interpreterFile(file: unknown) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return;
  try {
    const resolved = await fs.realpath(file);
    if (
      /^AutoHotkey(?:32|64)\.exe$/i.test(path.basename(resolved)) &&
      (await fs.stat(resolved)).isFile()
    )
      return resolved;
  } catch {
    // A previously selected interpreter may have been removed.
  }
}

function checkRequest(input: AutoHotkeyStartRequest) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== 'scriptId' && key !== 'args') ||
    (input.args !== undefined &&
      (!Array.isArray(input.args) ||
        input.args.length > 32 ||
        [...input.args].some((arg) => typeof arg !== 'string' || arg.includes('\0')) ||
        input.args.join(' ').length > 8192))
  )
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_AUTOHOTKEY_INPUT_INVALID');
}

/** Only the native picker and known installation directories can supply an interpreter. */
export class AutoHotkeyService {
  private readonly active = new Set<Instance>();
  private readonly pickers = new Map<number, { pluginId: string; controller: AbortController }>();

  constructor(
    private readonly configDir: string,
    private readonly resolveRecord: (pluginId: string) => PluginProcessRecord | undefined,
    private readonly pick: () => Promise<string | null>,
    private readonly log: PluginProcessLogSink,
    private readonly candidates = installedInterpreters(),
    private readonly supported = process.platform === 'win32'
  ) {}

  private script(pluginId: string, id: string) {
    const record = this.resolveRecord(pluginId);
    const scripts = record?.manifest.autoHotkey?.scripts;
    if (!record || !scripts || typeof id !== 'string' || !Object.hasOwn(scripts, id))
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_AUTOHOTKEY_SCRIPT_UNKNOWN');
    return { root: record.packageRoot, script: scripts[id] };
  }

  private configFile(pluginId: string) {
    return path.join(this.configDir, createHash('sha256').update(pluginId).digest('hex') + '.json');
  }

  private async interpreter(pluginId: string) {
    if (!this.supported) return;
    const config = await fs.readJson(this.configFile(pluginId)).catch((): undefined => undefined);
    const selected = await interpreterFile(config?.file);
    if (selected) return { file: selected, configured: true };
    for (const candidate of this.candidates) {
      const file = await interpreterFile(candidate);
      if (file) return { file, configured: false };
    }
  }

  async getStatus(owner: Owner): Promise<AutoHotkeyStatus> {
    const found = await this.interpreter(owner.pluginId);
    return {
      supported: this.supported,
      available: !!found,
      configured: !!found?.configured,
      ...(found ? { name: path.basename(found.file) } : {}),
      running: [...this.active]
        .filter(
          (item) =>
            item.pluginId === owner.pluginId && item.runtimeId === owner.runtimeId && item.child
        )
        .map((item) => item.scriptId),
    };
  }

  async pickInterpreter(owner: Owner) {
    if (!this.supported)
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_AUTOHOTKEY_WINDOWS_ONLY');
    if (this.pickers.has(owner.runtimeId))
      throw new PluginApiError('RUNTIME_BUSY', 'PLUGIN_AUTOHOTKEY_PICKING');
    const controller = new AbortController();
    this.pickers.set(owner.runtimeId, { pluginId: owner.pluginId, controller });
    try {
      const selected = await this.pick();
      controller.signal.throwIfAborted();
      if (selected) {
        const file = await interpreterFile(selected);
        if (!file)
          throw new PluginApiError('INVALID_INPUT', 'PLUGIN_AUTOHOTKEY_INTERPRETER_INVALID');
        await this.validate(
          owner.pluginId,
          file,
          path.dirname(file),
          Buffer.alloc(0),
          controller.signal
        );
        controller.signal.throwIfAborted();
        await fs.outputJson(this.configFile(owner.pluginId), { file });
      }
      return await this.getStatus(owner);
    } finally {
      this.pickers.delete(owner.runtimeId);
    }
  }

  // /Validate parses without executing the script. Feed stdin so a file replacement after
  // verification cannot change the script launched below. A_Args always follows the '*' operand.
  private validate(
    pluginId: string,
    file: string,
    cwd: string,
    bytes: Buffer,
    signal: AbortSignal
  ) {
    return new Promise<void>((resolve, reject) => {
      const child = execFile(
        file,
        [...switches, '/Validate', '*'],
        { cwd, signal, env: environment, windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024 },
        (error, _stdout, stderr) => {
          if (signal.aborted) return reject(signal.reason);
          if (!error) return resolve();
          if (stderr) this.log(pluginId, 'error', stderr.trim().slice(0, 2048));
          reject(new PluginApiError('TOOL_FAILED', 'PLUGIN_AUTOHOTKEY_VALIDATION_FAILED'));
        }
      );
      child.stdin?.on('error', () => child.kill());
      child.stdin?.end(
        '#Requires AutoHotkey v2.0\n' + bytes.toString('utf8').replace(/^\uFEFF/, '')
      );
    });
  }

  async start(owner: Owner, input: AutoHotkeyStartRequest) {
    if (!this.supported)
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_AUTOHOTKEY_WINDOWS_ONLY');
    checkRequest(input);
    const { pluginId } = owner;
    const { scriptId, args = [] } = input;
    const { root, script } = this.script(pluginId, scriptId);
    if ([...this.active].some((item) => item.pluginId === pluginId && item.scriptId === scriptId))
      throw new PluginApiError('RUNTIME_BUSY', 'PLUGIN_AUTOHOTKEY_ALREADY_RUNNING');
    // Reserve before the first await. stop() and teardown must also cancel pending validation.
    const item: Instance = { ...owner, scriptId, controller: new AbortController() };
    this.active.add(item);
    const { signal } = item.controller;
    try {
      const interpreter = await this.interpreter(pluginId);
      signal.throwIfAborted();
      if (!interpreter) throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_AUTOHOTKEY_NOT_FOUND');
      const { bytes, cwd } = await readAutoHotkeyScript(root, script).catch(() => {
        throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_AUTOHOTKEY_INTEGRITY_FAILED');
      });
      signal.throwIfAborted();
      await this.validate(pluginId, interpreter.file, cwd, bytes, signal);
      signal.throwIfAborted();
      const child = spawn(interpreter.file, [...switches, '*', ...args], {
        cwd,
        env: environment,
        shell: false,
        windowsHide: true,
        stdio: 'pipe',
      });
      item.child = child;
      child.once('exit', (code) => {
        this.active.delete(item);
        if (!signal.aborted && code !== 0)
          this.log(pluginId, 'error', 'AutoHotkey ' + scriptId + ' exited (' + code + ')');
      });
      capturePluginOutput(child.stdout, 'info', (level, line) =>
        this.log(pluginId, level, '[' + scriptId + '] ' + line)
      );
      capturePluginOutput(child.stderr, 'error', (level, line) =>
        this.log(pluginId, level, '[' + scriptId + '] ' + line)
      );
      try {
        await once(child, 'spawn');
        await pipeline([bytes], child.stdin, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        });
      } catch {
        signal.throwIfAborted();
        throw new PluginApiError('TOOL_FAILED', 'PLUGIN_AUTOHOTKEY_START_FAILED');
      }
      signal.throwIfAborted();
    } catch (error) {
      this.cancel(item);
      throw error;
    }
  }

  private cancel(item: Instance) {
    if (!this.active.has(item)) return;
    item.controller.abort(new PluginApiError('JOB_CANCELLED', 'PLUGIN_AUTOHOTKEY_STOPPED'));
    if (!item.child?.pid) this.active.delete(item);
    else if (!item.child.killed) item.child.kill();
  }

  async stop(owner: Owner, scriptId: string) {
    this.script(owner.pluginId, scriptId);
    const item = [...this.active].find(
      (entry) =>
        entry.pluginId === owner.pluginId &&
        entry.runtimeId === owner.runtimeId &&
        entry.scriptId === scriptId
    );
    if (!item) return;
    // Wait for Windows to release the hotkey before allowing an immediate restart.
    const exited =
      item.child?.pid && once(item.child, 'exit', { signal: AbortSignal.timeout(3000) });
    this.cancel(item);
    if (exited)
      await exited.catch(() => {
        throw new PluginApiError('TOOL_FAILED', 'PLUGIN_AUTOHOTKEY_STOP_FAILED');
      });
  }

  stopRuntime(runtimeId: number) {
    this.pickers
      .get(runtimeId)
      ?.controller.abort(new PluginApiError('STALE_CONTEXT', 'STALE_CONTEXT'));
    for (const item of this.active) if (item.runtimeId === runtimeId) this.cancel(item);
  }

  stopPlugin(pluginId: string) {
    for (const picker of this.pickers.values())
      if (picker.pluginId === pluginId)
        picker.controller.abort(new PluginApiError('STALE_CONTEXT', 'STALE_CONTEXT'));
    for (const item of this.active) if (item.pluginId === pluginId) this.cancel(item);
  }

  stopAll() {
    for (const { controller } of this.pickers.values())
      controller.abort(new PluginApiError('STALE_CONTEXT', 'STALE_CONTEXT'));
    for (const item of this.active) this.cancel(item);
  }

  listProcesses() {
    return [...this.active].flatMap(({ pluginId, child }) =>
      child?.pid && child.exitCode === null && !child.killed ? [{ pluginId, pid: child.pid }] : []
    );
  }
}
