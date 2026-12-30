export type ProcessPlatform = 'win32-x64' | 'win32-arm64' | 'node-service';
export interface PluginBundledProcessDeclaration {
  /** Optional bundled fallback. When external is true, the user may configure a path in the plugin page. */
  external?: boolean;
  platforms?: Partial<Record<ProcessPlatform, string>>;
  sha256?: Partial<Record<ProcessPlatform, string>>;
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
export interface PluginProcessStatus {
  configured: boolean;
  available: boolean;
  name?: string;
}
export interface PluginProcessApi {
  /** Starts a verified package service and returns its health-checked loopback origin. */
  ensureService(executableId: string): Promise<{ origin: string }>;
  stopService(executableId: string): Promise<void>;
  getStatus(executableId: string): Promise<PluginProcessStatus>;
  pickExecutable(executableId: string): Promise<PluginProcessStatus>;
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
    const descriptor = record(tool) ? tool : {};
    const serviceDeclaration =
      record(tool) &&
      record(tool.platforms) &&
      Object.keys(tool.platforms).length === 1 &&
      Object.hasOwn(tool.platforms, 'node-service');
    const platforms = record(descriptor.platforms) ? descriptor.platforms : undefined;
    const invalid =
      !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(id) ||
      !record(tool) ||
      Object.keys(descriptor).some((key) => !['external', 'platforms', 'sha256', 'flags'].includes(key)) ||
      (!descriptor.external &&
        (!platforms ||
          !Object.keys(platforms).length ||
          (!serviceDeclaration &&
            (!record(descriptor.sha256) ||
              Object.keys(descriptor.sha256).length !== Object.keys(platforms).length)))) ||
      (descriptor.external && descriptor.platforms !== undefined && !platforms) ||
      (descriptor.external && descriptor.sha256 !== undefined && !record(descriptor.sha256)) ||
      (descriptor.flags !== undefined &&
        (!Array.isArray(descriptor.flags) ||
          descriptor.flags.length > 64 ||
          descriptor.flags.some(
            (flag: unknown) => typeof flag !== 'string' || !/^--?[a-zA-Z0-9][\\w-]{0,62}$/.test(flag)
          )));
    if (invalid) throw new Error('PLUGIN_PROCESS_INVALID: ' + id);
    for (const [platform, file] of Object.entries(descriptor.platforms ?? {})) {
      const hash = (descriptor.sha256 as Record<string, unknown> | undefined)?.[platform];
      const service = platform === 'node-service';
      if (service && (descriptor.external !== undefined || tool.flags !== undefined ||
          Object.keys(descriptor.platforms ?? {}).length !== 1 ||
          !Array.isArray(manifest.permissions) || !manifest.permissions.includes('network.fetch')))
        throw new Error('PLUGIN_SERVICE_INVALID: ' + id);
      const pattern = service
        ? /^bin\/(?:[\w-]+\/)*[\w-][\w.-]*\.cjs$/i
        : /^bin\/(?:[\w-]+\/)*[\w-][\w.-]*\.exe$/i;
      if (
        !['win32-x64', 'win32-arm64', 'node-service'].includes(platform) ||
        typeof file !== 'string' ||
        file.length > 200 ||
        !pattern.test(file) ||
        /\/(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|\/)/i.test(file) ||
        paths.has(file.toLowerCase()) ||
        (!service && !descriptor.external && (typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash))) ||
        (service && hash !== undefined && (typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash)))
      )
        throw new Error('PLUGIN_PROCESS_INVALID: ' + id);
      paths.add(file.toLowerCase());
    }
  }
}
