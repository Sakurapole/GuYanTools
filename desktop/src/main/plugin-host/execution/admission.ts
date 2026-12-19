import { app } from 'electron';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { lstat, readFile, realpath } from 'node:fs/promises';
import type { InstalledPluginRecord, PluginDevSession } from '@/contracts/plugin_host';
import { getPluginResourceRoot } from '../runtime_security';
import { PluginApiError } from '../plugin_api_error';
import { decideIsolation } from '../pool/isolation';
import { digest } from './registry';
import approvedWorkers from './approved_workers.json';

export interface Approval {
  pluginId: string;
  sha256: string;
  cohort: string;
}
function processPlatform() {
  if (process.platform === 'win32' && process.arch === 'x64') return 'win32-x64' as const;
  if (process.platform === 'win32' && process.arch === 'arm64') return 'win32-arm64' as const;
  return undefined;
}

async function hasApprovedBundledProcess(record: InstalledPluginRecord, root: string) {
  const platform = processPlatform();
  const declarations = record.manifest.bundledProcesses;
  if (!platform || !declarations || !record.approvedPermissions.includes('process.execute'))
    return false;
  const packageRoot = await realpath(root);
  for (const declaration of Object.values(declarations)) {
    const relative = declaration.platforms[platform];
    const expected = declaration.sha256[platform];
    if (!relative || !expected) return false;
    const resolved = path.resolve(packageRoot, relative);
    const relativeToRoot = path.relative(packageRoot, resolved);
    if (
      !relativeToRoot ||
      relativeToRoot === '..' ||
      relativeToRoot.startsWith('..' + path.sep) ||
      path.isAbsolute(relativeToRoot)
    )
      return false;
    const stat = await lstat(resolved);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    const actual = createHash('sha256')
      .update(await readFile(resolved))
      .digest('hex');
    if (actual.toLowerCase() !== expected.toLowerCase()) return false;
  }
  return true;
}

// Packaged execution remains platform-approved. Non-packaged execution may use an
// authenticated loopback DevSession, but only for the explicitly connected local plugin root.
async function approvals(record: InstalledPluginRecord): Promise<readonly Approval[]> {
  const root = process.env.GT_BENCH_ROOT;
  if (
    !app.isPackaged &&
    root &&
    /^gt-(?:remote-bench|music-smoke)-[a-zA-Z0-9]+$/.test(path.basename(root)) &&
    path.dirname(path.resolve(root)) === path.resolve(app.getPath('temp')) &&
    path.resolve(process.env.GUYANTOOLS_USER_DATA ?? '') === path.resolve(root) &&
    path.resolve(app.getPath('userData')).startsWith(path.resolve(root) + path.sep) &&
    record.installSource.type === 'local' &&
    path.resolve(record.installSource.value).startsWith(path.resolve(root) + path.sep)
  ) {
    try {
      const list = JSON.parse(await readFile(path.join(root, 'approved-cohorts.json'), 'utf8'));
      if (Array.isArray(list)) return list;
    } catch {
      /* no test policy */
    }
  }
  return approvedWorkers.filter((a) => a.source === record.installSource.type);
}
async function fetchDevWorker(url: string) {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_DEV_WORKER_UNAVAILABLE');
  }
  if (!response.ok) throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_DEV_WORKER_UNAVAILABLE');
  return Buffer.from(await response.arrayBuffer());
}

export async function prepareWorker(
  record: InstalledPluginRecord,
  workspaceKey: string,
  workspaceEpoch: number,
  devSession?: PluginDevSession | null
) {
  if (process.env.GUYANTOOLS_DISABLE_PLUGIN_POOL === '1')
    throw new PluginApiError('ISOLATION_UNAVAILABLE', 'PLUGIN_POOL_DISABLED');
  const worker = record.resolvedEntryPaths.worker;
  if (
    !worker ||
    record.manifest.workerRuntime !== 'pooled' ||
    record.manifest.executionApiVersion !== 1 ||
    record.manifest.entry.worker !== 'dist/worker.js'
  )
    throw new PluginApiError('RUNTIME_INCOMPATIBLE', 'RUNTIME_INCOMPATIBLE');
  const root = await realpath(getPluginResourceRoot(record, 'worker'));
  const resolved = await realpath(worker);
  if (path.relative(root, resolved) !== path.join('dist', 'worker.js'))
    throw new PluginApiError('PERMISSION_DENIED', 'WORKER_ROOT_DENIED');
  const stat = await lstat(resolved);
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024)
    throw new PluginApiError('QUOTA_EXCEEDED', 'WORKER_SIZE');
  if (devSession) {
    if (app.isPackaged) throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_DEV_PACKAGED');
    if (!['local', 'builtin'].includes(record.installSource.type))
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_DEV_SOURCE_DENIED');
    const sessionRoot = await realpath(devSession.rootPath);
    if (sessionRoot !== root)
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_DEV_ROOT_MISMATCH');
  }
  const code = devSession?.workerUrl
    ? await fetchDevWorker(devSession.workerUrl)
    : await readFile(resolved);
  if (code.length > 8 * 1024 * 1024) throw new PluginApiError('QUOTA_EXCEEDED', 'WORKER_SIZE');
  const sha = digest(code),
    id = record.manifest.id;
  const approval = (await approvals(record)).find(
    (a) =>
      a?.pluginId === id &&
      a.sha256 === sha &&
      typeof a.cohort === 'string' &&
      /^[\w.-]{1,64}$/.test(a.cohort)
  );
  const source = record.installSource.type;
  if (devSession && !app.isPackaged) {
    return {
      domain: 'DEV:' + JSON.stringify([record.manifest.id, sha, workspaceKey, workspaceEpoch]),
      source: code.toString('utf8'),
      sha,
    };
  }
  if (record.manifest.bundledProcesses && record.manifest.permissions.includes('process.execute')) {
    return {
      domain:
        'L1:process-capability:' +
        JSON.stringify([record.manifest.id, sha, workspaceKey, workspaceEpoch]),
      source: code.toString('utf8'),
      sha,
    };
  }
  if (await hasApprovedBundledProcess(record, root)) {
    return {
      domain:
        'L1:process-approved:' +
        JSON.stringify([record.manifest.id, sha, workspaceKey, workspaceEpoch]),
      source: code.toString('utf8'),
      sha,
    };
  }
  const decision = decideIsolation(
    {
      authorized: true,
      compatible: true,
      quarantined: false,
      staticOnly: false,
      digest: sha,
      source,
      verifiedSigner: approval ? 'platform-pin' : undefined,
      workspaceKey,
      workspaceEpoch,
      grantRevision: 0,
    },
    approval
      ? [
          {
            backendApproved: true,
            source,
            digest: sha,
            signer: 'platform-pin',
            cohort: approval.cohort,
          },
        ]
      : []
  );
  if (decision.executable !== true)
    throw new PluginApiError(
      'ISOLATION_UNAVAILABLE',
      'ISOLATION_UNAVAILABLE: this module has no approved isolation backend'
    );
  return { domain: decision.domain, source: code.toString('utf8'), sha };
}
