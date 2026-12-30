import type { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import type {
  PluginInstallSource,
  PluginManifest,
  WorkerRunChoice,
  WorkerRunPrompt,
} from '@/contracts/plugin_host';
import { digest } from './registry';
import { PluginApiError } from '../plugin_api_error';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => [key, canonical(item)])
  );
}

export function consentKey(
  manifest: PluginManifest,
  source: PluginInstallSource,
  sha: string,
  mode: 'full' | 'restricted'
) {
  const origin = { ...source };
  delete origin.workerConsent;
  return digest(JSON.stringify(canonical([manifest, origin, sha, mode])));
}

function describeSource(source: PluginInstallSource) {
  if (source.type === 'local') return '本地目录 · ' + source.value;
  if (source.type === 'zip') return 'ZIP 文件 · ' + source.value;
  if (!source.url) return source.type + ' · ' + source.value;
  const url = new URL(source.url);
  const marketplace = source.marketplaceId ? '市场 ' + source.marketplaceId + ' · ' : 'Git · ';
  return (
    marketplace + url.origin + url.pathname + ' · ' + (source.resolvedCommit ?? '回退的本地副本')
  );
}

export function askWorkerMode(
  window: BrowserWindow | null,
  prompt: WorkerRunPrompt
): Promise<WorkerRunChoice> {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed())
    return Promise.resolve('cancel');
  const contents = window.webContents;
  const ipc = contents.ipc;
  return new Promise((resolve) => {
    function finish(choice: WorkerRunChoice) {
      ipc.removeListener('plugin-host:worker-run-answer', answer);
      contents.removeListener('destroyed', cancel);
      contents.removeListener('render-process-gone', cancel);
      contents.removeListener('did-start-navigation', navigate);
      resolve(choice);
    }
    function cancel() {
      finish('cancel');
    }
    function navigate(_event: Electron.Event, _url: string, inPlace: boolean, main: boolean) {
      if (main && !inPlace) cancel();
    }
    function answer(event: Electron.IpcMainEvent, id: string, choice: WorkerRunChoice) {
      if (event.senderFrame !== contents.mainFrame || id !== prompt.requestId) return;
      finish(choice === 'restricted' || choice === 'full' ? choice : 'cancel');
    }
    ipc.on('plugin-host:worker-run-answer', answer);
    contents.once('destroyed', cancel);
    contents.once('render-process-gone', cancel);
    contents.on('did-start-navigation', navigate);
    try {
      contents.send('plugin-host:worker-run-prompt', prompt);
    } catch {
      cancel();
    }
  });
}

export async function confirmWorker(
  manifest: PluginManifest,
  source: PluginInstallSource,
  worker: string | undefined,
  ask: (prompt: WorkerRunPrompt) => Promise<WorkerRunChoice>
) {
  if (manifest.workerRuntime !== 'pooled' || manifest.nativeUi || source.type === 'builtin') return;
  if (!worker) throw new Error('PLUGIN_ENTRY_INVALID');
  const file = await stat(worker);
  if (!file.isFile() || file.size > 8 * 1024 * 1024) throw new Error('WORKER_SIZE');
  const sha = digest(await readFile(worker));
  const clean = (s: string) => s.replace(/[\r\n\u202a-\u202e\u2066-\u2069]/g, ' ');
  const mode = await ask({
    requestId: randomUUID(),
    pluginId: manifest.id,
    displayName: clean(manifest.displayName),
    version: clean(manifest.version),
    source: clean(describeSource(source)),
    sha256: sha,
  });
  if (mode !== 'restricted' && mode !== 'full') throw new Error('已取消插件安装');
  if (digest(await readFile(worker)) !== sha) throw new Error('插件内容已变化，请重新安装');
  source.workerConsent = { mode, key: consentKey(manifest, source, sha, mode) };
}

const restrictedChannels = new Set(
  [
    'worker:ready',
    'get-context',
    'ui:get-theme',
    'remote-ui:frame',
    'i18n:locale',
    'system:get-resource-usage',
    'navigation:open-page',
    'widgets:refresh',
    'desktop:instances',
    'commands:register',
    'commands:progress',
    'commands:respond',
    'logger:info',
    'logger:error',
    'storage:get',
    'storage:set',
    'storage:delete',
    'storage:batch',
    'storage:keys',
    'settings:get',
    'settings:list',
    'settings:set',
    'settings:reset',
    'events:subscribe',
    'events:unsubscribe',
  ].map((name) => 'plugin-runtime:' + name)
);

export function requireRestrictedChannel(channel: string, args: unknown[]) {
  if (
    !restrictedChannels.has(channel) ||
    (channel.includes(':events:') &&
      !['settings.changed', 'network.changed', 'theme.changed', 'desktop.instance'].includes(String(args[0])))
  )
    throw new PluginApiError('PERMISSION_DENIED', 'RESTRICTED_WORKER');
}
