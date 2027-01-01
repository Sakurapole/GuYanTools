export interface AutoHotkeyScript {
  /** UTF-8 .ahk entry below the package's scripts/ directory. */
  path: string;
  sha256: string;
}

export interface AutoHotkeyDeclaration {
  scripts: Record<string, AutoHotkeyScript>;
}

export interface AutoHotkeyStatus {
  supported: boolean;
  available: boolean;
  configured: boolean;
  /** Interpreter filename only. The local path stays in the host. */
  name?: string;
  /** Script IDs owned by this Worker. */
  running: string[];
}

export interface AutoHotkeyStartRequest {
  scriptId: string;
  /** Positional A_Args values, never interpreter switches or script text. */
  args?: string[];
}

export interface PluginAutoHotkeyApi {
  getStatus(): Promise<AutoHotkeyStatus>;
  pickInterpreter(): Promise<AutoHotkeyStatus>;
  /** Resolves after validation and launch, without waiting for a persistent script to exit. */
  start(input: AutoHotkeyStartRequest): Promise<void>;
  /** Stopping an already exited script is harmless. */
  stop(scriptId: string): Promise<void>;
}

export const AUTOHOTKEY_SCRIPT_LIMIT = 1024 * 1024;
export const AUTOHOTKEY_SCRIPT_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;
export const AUTOHOTKEY_SCRIPT_PATH =
  /^scripts\/(?:[\w\u4e00-\u9fff-]+\/)*[\w\u4e00-\u9fff-][\w\u4e00-\u9fff.-]*\.ahk$/;

export function validateAutoHotkeySource(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > AUTOHOTKEY_SCRIPT_LIMIT)
    throw new Error('PLUGIN_AUTOHOTKEY_SIZE_INVALID');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.trim() && !text.includes('\0')) return;
  } catch {
    // UTF-16 and local code pages would change the script submitted to the interpreter.
  }
  throw new Error('PLUGIN_AUTOHOTKEY_SOURCE_INVALID');
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function validateAutoHotkey(manifest: {
  autoHotkey?: unknown;
  permissions?: unknown;
  runtime?: unknown;
  workerRuntime?: unknown;
  executionApiVersion?: unknown;
}) {
  const declaration = manifest.autoHotkey;
  const permission =
    Array.isArray(manifest.permissions) && manifest.permissions.includes('autohotkey.execute');
  if (declaration === undefined && !permission) return;
  if (!permission) throw new Error('PLUGIN_AUTOHOTKEY_PERMISSION_REQUIRED');
  if (
    manifest.runtime !== 'worker' ||
    manifest.workerRuntime !== 'pooled' ||
    manifest.executionApiVersion !== 1 ||
    !record(declaration) ||
    Object.keys(declaration).length !== 1 ||
    !record(declaration.scripts)
  )
    throw new Error('PLUGIN_AUTOHOTKEY_INVALID');
  const entries = Object.entries(declaration.scripts);
  if (!entries.length || entries.length > 8) throw new Error('PLUGIN_AUTOHOTKEY_INVALID');
  const paths = new Set<string>();
  for (const [id, script] of entries) {
    if (
      !AUTOHOTKEY_SCRIPT_ID.test(id) ||
      !record(script) ||
      Object.keys(script).length !== 2 ||
      typeof script.path !== 'string' ||
      script.path.length > 200 ||
      !AUTOHOTKEY_SCRIPT_PATH.test(script.path) ||
      /\/(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|\/)/i.test(script.path) ||
      paths.has(script.path.toLowerCase()) ||
      typeof script.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(script.sha256)
    )
      throw new Error('PLUGIN_AUTOHOTKEY_INVALID: ' + id);
    paths.add(script.path.toLowerCase());
  }
}
