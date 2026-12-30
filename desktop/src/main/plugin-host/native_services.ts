import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { clipboard, dialog } from 'electron';
import type { InstalledPluginRecord, PluginPermission } from '@/contracts/plugin_host';
import type { NetworkRequest } from '@/contracts/plugin_media';
import { normalizeAccelerator } from '@/shared/shortcuts';
import { MAX_NATIVE_RUNTIME_MESSAGE_BYTES } from '../native-runtime/protocol';
import type { FeatureShortcutBinding, shortcutService } from '../shortcuts/service';
import type { HostServiceRegistry } from './host_services';
import { NativePlayback } from './native_playback';
import { PluginApiError } from './plugin_api_error';
import type { JobService } from './services/job_service';

// The protocol allows a 200-character ASCII request ID. Reserve the envelope
// before returning results so an oversized reply becomes an error, not a timeout.
const MAX_RESULT_BYTES = MAX_NATIVE_RUNTIME_MESSAGE_BYTES - 512;

const permissions = {
  'storage.get': ['storage.self'],
  'storage.set': ['storage.self'],
  'storage.delete': ['storage.self'],
  'files.open': ['system.dialog', 'files.read'],
  'files.save': ['system.dialog', 'files.write'],
  'clipboard.read': ['system.clipboard'],
  'clipboard.write': ['system.clipboard'],
  'network.fetch': ['network.fetch'],
  'notifications.show': ['system.notifications'],
  'commands.execute': ['commands.execute'],
  'shortcuts.register': ['system.shortcuts'],
  'shortcuts.unregister': ['system.shortcuts'],
  'jobs.create': ['jobs.manage'],
  'jobs.get': ['jobs.manage'],
  'jobs.cancel': ['jobs.manage'],
  'media.get-state': ['media.preview'],
  'media.get-artwork': ['media.preview'],
  'logger.info': ['observability.logs'],
  'logger.error': ['observability.logs'],
} satisfies Record<string, PluginPermission[]>;

type Channel = keyof typeof permissions;
function isChannel(channel: string): channel is Channel {
  return Object.hasOwn(permissions, channel);
}

const filters = {
  text: {
    name: '文本文件',
    extensions: [
      'txt',
      'md',
      'json',
      'csv',
      'log',
      'rs',
      'ts',
      'js',
      'html',
      'css',
      'xml',
      'toml',
      'yaml',
      'yml',
    ],
  },
  lyrics: { name: '歌词文件', extensions: ['lrc'] },
  image: {
    name: '图片',
    extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'ico'],
  },
};

function invalid(): never {
  throw new PluginApiError('INVALID_INPUT', 'NATIVE_SERVICE_INVALID_INPUT');
}

function checkPermission(record: InstalledPluginRecord, permission: PluginPermission) {
  if (
    !record.manifest.permissions.includes(permission) ||
    !record.approvedPermissions.includes(permission)
  ) {
    throw new PluginApiError('PERMISSION_DENIED', 'NATIVE_PERMISSION_DENIED: ' + permission);
  }
}

function object(value: unknown, allowed?: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (allowed && Object.keys(value).some((key) => !allowed.includes(key)))
  )
    invalid();
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== 'string') invalid();
  return value;
}

function key(value: unknown): string {
  const name = text(value);
  if (!name.trim() || name.includes('\0')) invalid();
  return name;
}

function ownCommand(record: InstalledPluginRecord, value: unknown): string {
  const id = key(value);
  if (
    !id.startsWith(record.manifest.id + '.') ||
    !record.manifest.contributes?.commands?.some((command) => command.id === id)
  ) {
    throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_COMMAND_DENIED');
  }
  return id;
}

function networkRequest(payload: unknown): NetworkRequest {
  const input = object(payload, [
    'url',
    'method',
    'headers',
    'body',
    'responseType',
    'followRedirects',
    'timeoutMs',
    'maxBytes',
  ]);
  const url = key(input.url);
  if (
    input.method !== undefined &&
    !['GET', 'POST', 'PUT', 'DELETE', 'HEAD'].includes(text(input.method))
  )
    invalid();
  if (
    input.responseType !== undefined &&
    !['text', 'json', 'bytes'].includes(text(input.responseType))
  )
    invalid();
  if (input.headers !== undefined) Object.values(object(input.headers)).forEach(text);
  if (input.body !== undefined) text(input.body);
  if (input.followRedirects !== undefined && typeof input.followRedirects !== 'boolean') invalid();
  for (const n of [input.timeoutMs, input.maxBytes]) {
    if (n !== undefined && (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0)) invalid();
  }
  const limit =
    input.responseType === 'bytes' ? Math.floor(MAX_RESULT_BYTES / 4) * 3 : MAX_RESULT_BYTES;
  return {
    ...input,
    url,
    maxBytes: typeof input.maxBytes === 'number' ? Math.min(input.maxBytes, limit) : limit,
  };
}

interface Session {
  generation: number;
  bindings: Map<string, FeatureShortcutBinding>;
  shortcuts?: typeof shortcutService;
}

export class NativeServices {
  private readonly sessions = new Map<string, Session>();
  private readonly playback: NativePlayback;
  private disposed = false;

  constructor(
    private readonly services: HostServiceRegistry,
    private readonly getJobService: () => JobService,
    emit: (pluginId: string, generation: number, channel: string, payload: unknown) => void
  ) {
    this.playback = new NativePlayback(emit);
  }

  get mediaReaderPid() {
    return this.playback.readerPid;
  }

  async request(
    record: InstalledPluginRecord,
    generation: number,
    channel: string,
    payload: unknown
  ): Promise<unknown> {
    if (this.disposed) throw new PluginApiError('PLUGIN_DISABLED', 'NATIVE_SERVICE_DISPOSED');
    if (!isChannel(channel)) throw new PluginApiError('PERMISSION_DENIED', 'NATIVE_CHANNEL_DENIED');
    for (const permission of permissions[channel]) checkPermission(record, permission);
    const result = await this.dispatch(record, generation, channel, payload);
    if (result != null && Buffer.byteLength(JSON.stringify(result)) > MAX_RESULT_BYTES) {
      throw new PluginApiError('QUOTA_EXCEEDED', 'NATIVE_RUNTIME_MESSAGE_TOO_LARGE');
    }
    return result ?? null;
  }

  private async dispatch(
    record: InstalledPluginRecord,
    generation: number,
    channel: Channel,
    payload: unknown
  ): Promise<unknown> {
    const pluginId = record.manifest.id;
    let session = this.sessions.get(pluginId);
    if (session?.generation !== generation) {
      if (session) this.disposePlugin(pluginId);
      session = { generation, bindings: new Map() };
      this.sessions.set(pluginId, session);
    }
    // The parent checked generation on entry. Repeat after awaits before side effects.
    const assertCurrent = () => {
      if (this.sessions.get(pluginId) !== session)
        throw new PluginApiError('PLUGIN_DISABLED', 'NATIVE_SESSION_CLOSED');
    };
    switch (channel) {
      case 'storage.get':
      case 'storage.set':
      case 'storage.delete': {
        const data = object(payload, channel === 'storage.set' ? ['key', 'value'] : ['key']);
        const name = key(data.key);
        if (channel === 'storage.get') return this.services.storage.getPluginState(pluginId, name);
        if (channel === 'storage.set') {
          if (data.value === undefined) invalid();
          await this.services.storage.setPluginState(pluginId, name, data.value);
        } else await this.services.storage.deletePluginState(pluginId, name);
        return null;
      }
      case 'files.open': {
        const kind = key(object(payload, ['kind']).kind);
        if (kind !== 'text' && kind !== 'image' && kind !== 'lyrics' && kind !== 'folder')
          invalid();
        const result = await dialog.showOpenDialog(
          kind === 'folder'
            ? { properties: ['openDirectory'] }
            : {
                properties: ['openFile'],
                filters: [filters[kind], { name: '所有文件', extensions: ['*'] }],
              }
        );
        assertCurrent();
        const selected = result.filePaths[0];
        return result.canceled || !selected
          ? null
          : { name: path.basename(selected), path: selected };
      }
      case 'files.save': {
        const data = object(payload, ['name', 'text']);
        const name = key(data.name);
        if (name === '.' || name === '..' || /[<>:"/\\|?*]/.test(name) || /\p{Cc}/u.test(name))
          invalid();
        const content = text(data.text);
        const result = await dialog.showSaveDialog({ defaultPath: name });
        if (result.canceled || !result.filePath) return null;
        assertCurrent();
        await writeFile(result.filePath, content, 'utf8');
        return { name: path.basename(result.filePath), path: result.filePath };
      }
      case 'clipboard.read':
        object(payload, []);
        return clipboard.readText();
      case 'clipboard.write':
        await clipboard.writeText(text(object(payload, ['text']).text));
        return null;
      case 'network.fetch': {
        const input = networkRequest(payload);
        const endpoints = record.manifest.nativeUi?.publicHttpsEndpoints;
        return endpoints
          ? this.services.network.fetch(input, pluginId, endpoints)
          : this.services.network.fetch(input, pluginId);
      }
      case 'notifications.show': {
        const data = object(payload, ['title', 'message']);
        await this.services.system.showNotification({
          type: 'text',
          size: 'sm',
          title: key(data.title),
          message: text(data.message),
        });
        return null;
      }
      case 'logger.info':
      case 'logger.error': {
        const data = object(payload, ['message', 'meta']);
        const message = text(data.message);
        if (!message || message.length > 4096) invalid();
        if (!this.services.quota.allowLog(pluginId)) {
          throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_LOG_QUOTA');
        }
        this.services.logs.append(
          pluginId,
          'native',
          channel === 'logger.error' ? 'error' : 'info',
          message,
          data.meta
        );
        return null;
      }
      case 'commands.execute': {
        const data = object(payload, ['commandId', 'payload']);
        return this.services.commands.execute(
          pluginId,
          ownCommand(record, data.commandId),
          data.payload
        );
      }
      case 'jobs.create': {
        const data = object(payload, ['kind', 'input', 'parentJobId']);
        const kind = key(data.kind);
        if (data.input === undefined) invalid();
        const parent = data.parentJobId == null ? undefined : key(data.parentJobId);
        const jobs = this.getJobService();
        if (parent) {
          await jobs.get(pluginId, parent);
          assertCurrent();
        }
        return jobs.create(pluginId, kind, data.input, parent);
      }
      case 'jobs.get':
      case 'jobs.cancel': {
        const id = key(object(payload, ['id']).id);
        return channel === 'jobs.get'
          ? this.getJobService().get(pluginId, id)
          : this.getJobService().cancel(pluginId, id);
      }
      case 'media.get-state':
        object(payload, []);
        return this.playback.subscribe(pluginId, generation);
      case 'media.get-artwork':
        object(payload, []);
        return this.playback.artwork(pluginId, generation);
      case 'shortcuts.register':
      case 'shortcuts.unregister': {
        const register = channel === 'shortcuts.register';
        const data = object(payload, register ? ['accelerator', 'commandId'] : ['accelerator']);
        const accelerator = normalizeAccelerator(key(data.accelerator));
        if (!accelerator) invalid();
        const commandId = register ? ownCommand(record, data.commandId) : undefined;
        // ShortcutService imports PluginHost. Load it after the host has initialized.
        const { shortcutService } = await import('../shortcuts/service');
        assertCurrent();
        session.shortcuts = shortcutService;
        if (!register && !session.bindings.delete(accelerator)) return false;
        if (commandId) {
          const action = () => {
            if (
              this.sessions.get(pluginId) !== session ||
              session.bindings.get(accelerator)?.action !== action
            )
              return;
            void this.services.commands
              .execute(pluginId, commandId)
              .catch((error) =>
                this.services.observability.error(pluginId, 'Native shortcut failed', error)
              );
          };
          session.bindings.set(accelerator, { id: accelerator, accelerator, action });
        }
        const results = await shortcutService.syncFeatureShortcuts('native:' + pluginId, [
          ...session.bindings.values(),
        ]);
        assertCurrent();
        for (const result of results) {
          if (result.status !== 'registered') session.bindings.delete(result.id);
        }
        return (
          !register ||
          results.some((result) => result.id === accelerator && result.status === 'registered')
        );
      }
    }
  }

  disposePlugin(pluginId: string): void {
    const session = this.sessions.get(pluginId);
    this.sessions.delete(pluginId);
    this.playback.disposePlugin(pluginId);
    session?.shortcuts?.clearFeatureShortcuts('native:' + pluginId);
  }

  dispose(): void {
    this.disposed = true;
    for (const id of this.sessions.keys()) this.disposePlugin(id);
  }
}
