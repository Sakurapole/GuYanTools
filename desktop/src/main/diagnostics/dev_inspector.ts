import inspector from 'node:inspector';

export const DEFAULT_MAIN_INSPECT_PORT = 9229;
export const DEFAULT_SYNC_INSPECT_PORT = 9230;
export const DEFAULT_PLUGIN_INSPECT_PORT_BASE = 9231;

export type WorkerInspectorRole = 'sync' | 'plugin';

export interface WorkerInspectorOptions {
  isPackaged: boolean;
  pluginId?: string;
  env?: NodeJS.ProcessEnv;
}

const INSPECTOR_BANNER_PATTERNS = [
  /^Debugger listening on ws:\/\/\S+$/,
  /^For help, see: https:\/\/nodejs\.org\/\S+$/,
  /^Debugger attached\.$/,
  /^Waiting for the debugger to disconnect\.\.\.$/,
];

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d{1,5}$/.test(raw)) return fallback;
  const port = Number(raw);
  return port >= 1 && port <= 65535 ? port : fallback;
}

export function isDevInspectorEnabled(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return !isPackaged && env.GUYANTOOLS_DEV_INSPECT === '1';
}

export function isWorkerInspectorEnabled(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return isDevInspectorEnabled(isPackaged, env) && env.GUYANTOOLS_DEV_INSPECT_WORKERS !== '0';
}

export function isNodeInspectorBannerLine(line: string): boolean {
  const trimmed = line.trim();
  return INSPECTOR_BANNER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function buildDevToolsFrontendUrl(wsUrl: string): string {
  const trimmed = wsUrl.trim();
  const match = /^(wss?):\/\/(.+)$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid inspector WebSocket URL: ${wsUrl}`);
  }
  const [, scheme, target] = match;
  // Chromium devtools:// rejects percent-encoded colons/slashes in the ws= parameter.
  return `devtools://devtools/bundled/js_app.html?experiments=true&v8only=true&${scheme}=${target}`;
}

export function hasNetworkInspectionFlag(
  argv: readonly string[] = process.argv,
  execArgv: readonly string[] = process.execArgv,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return (
    argv.includes('--experimental-network-inspection') ||
    execArgv.includes('--experimental-network-inspection') ||
    env.GUYANTOOLS_DEV_INSPECT === '1'
  );
}

export function ensureMainInspectorUrl(
  isPackaged: boolean,
  options: {
    port?: number;
    inspectorApi?: Pick<typeof inspector, 'url' | 'open'>;
  } = {}
): string {
  if (isPackaged) {
    throw new Error('DEV_INSPECTOR_DISABLED');
  }
  const inspectorApi = options.inspectorApi ?? inspector;
  const existing = inspectorApi.url();
  if (existing) {
    return existing;
  }
  const port = options.port ?? DEFAULT_MAIN_INSPECT_PORT;
  try {
    inspectorApi.open(port, '127.0.0.1', false);
  } catch {
    inspectorApi.open(0, '127.0.0.1', false);
  }
  const opened = inspectorApi.url();
  if (!opened) {
    throw new Error('Failed to open Node inspector URL');
  }
  return opened;
}

export function closeDevInspectorIfActive(
  isPackaged: boolean,
  _env: NodeJS.ProcessEnv = process.env,
  inspectorApi: Pick<typeof inspector, 'url' | 'close'> = inspector
): boolean {
  if (isPackaged) {
    return false;
  }
  try {
    if (!inspectorApi.url()) {
      return false;
    }
    inspectorApi.close();
    return true;
  } catch {
    return false;
  }
}

export function createWorkerInspectorAllocator() {
  const pluginPorts = new Map<string, number>();
  let anonymousCount = 0;

  function getExecArgv(
    role: WorkerInspectorRole,
    options: WorkerInspectorOptions
  ): string[] | undefined {
    const env = options.env ?? process.env;
    if (!isWorkerInspectorEnabled(options.isPackaged, env)) {
      return undefined;
    }

    let port: number;
    if (role === 'sync') {
      port = parsePort(env.GUYANTOOLS_DEV_INSPECT_SYNC_PORT, DEFAULT_SYNC_INSPECT_PORT);
    } else {
      const basePort = parsePort(
        env.GUYANTOOLS_DEV_INSPECT_PLUGIN_PORT_BASE,
        DEFAULT_PLUGIN_INSPECT_PORT_BASE
      );
      const key = options.pluginId || `__anonymous_${++anonymousCount}`;
      const existing = pluginPorts.get(key);
      if (existing !== undefined) {
        port = existing;
      } else {
        port = basePort + pluginPorts.size;
        pluginPorts.set(key, port);
      }
    }

    return [
      `--inspect=127.0.0.1:${port}`,
      '--experimental-network-inspection',
      '--enable-source-maps',
    ];
  }

  return { getExecArgv };
}

export const devWorkerInspector = createWorkerInspectorAllocator();
