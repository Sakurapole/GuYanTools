export type ProcessPlatform = 'win32-x64' | 'win32-arm64';
export interface PluginBundledProcessDeclaration {
  platforms: Partial<Record<ProcessPlatform, string>>;
  sha256: Partial<Record<ProcessPlatform, string>>;
  flags?: string[];
}
export type BundledProcesses = Record<string, PluginBundledProcessDeclaration>;
export interface PluginProcessRunRequest {
  executableId: string;
  args: (string | { grantId: string; relativePath?: string; mode: 'read' | 'write' })[];
  timeoutMs?: number;
}
export interface PluginProcessRunResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  truncated: boolean;
}
export interface PluginProcessApi {
  run(input: PluginProcessRunRequest): Promise<PluginProcessRunResult>;
  stop(): Promise<void>;
}

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export function validateBundledProcesses(manifest: {
  bundledProcesses?: unknown;
  permissions?: unknown;
  workerRuntime?: unknown;
  runtime?: unknown;
}) {
  const declared = manifest.bundledProcesses;
  const permission =
    Array.isArray(manifest.permissions) && manifest.permissions.includes('process.execute');
  if (declared === undefined && !permission) return;
  if (!permission) throw new Error('PLUGIN_PROCESS_PERMISSION_REQUIRED');
  if (
    !record(declared) ||
    Object.keys(declared).length < 1 ||
    Object.keys(declared).length > 8 ||
    manifest.runtime !== 'worker' ||
    manifest.workerRuntime !== 'pooled'
  )
    throw new Error('PLUGIN_PROCESS_INVALID');
  const paths = new Set<string>();
  for (const [id, tool] of Object.entries(declared)) {
    if (
      !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(id) ||
      !record(tool) ||
      Object.keys(tool).some((key) => !['platforms', 'sha256', 'flags'].includes(key)) ||
      !record(tool.platforms) ||
      !Object.keys(tool.platforms).length ||
      !record(tool.sha256) ||
      Object.keys(tool.sha256).length !== Object.keys(tool.platforms).length ||
      (tool.flags !== undefined &&
        (!Array.isArray(tool.flags) ||
          tool.flags.length > 64 ||
          tool.flags.some(
            (flag) => typeof flag !== 'string' || !/^--?[a-zA-Z0-9][\w-]{0,62}$/.test(flag)
          )))
    )
      throw new Error('PLUGIN_PROCESS_INVALID: ' + id);
    for (const [platform, file] of Object.entries(tool.platforms)) {
      const hash = tool.sha256[platform];
      if (
        !['win32-x64', 'win32-arm64'].includes(platform) ||
        typeof file !== 'string' ||
        file.length > 200 ||
        !/^bin\/(?:[\w-]+\/)*[\w-][\w.-]*\.exe$/i.test(file) ||
        /\/(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|\/)/i.test(file) ||
        paths.has(file.toLowerCase()) ||
        typeof hash !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(hash)
      )
        throw new Error('PLUGIN_PROCESS_INVALID: ' + id);
      paths.add(file.toLowerCase());
    }
  }
}
