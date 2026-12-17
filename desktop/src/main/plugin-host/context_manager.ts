import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { mkdtemp, open, rm, stat as fileStat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  matchesPluginWhen,
  type PluginCommandContext,
  type PluginMenuContribution,
} from '@guyantools/plugin-sdk';
import type { FileGrantService } from './services/file_grant_service';

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('PLUGIN_MENU_CONTEXT_INVALID');
}

function identifier(value: unknown) {
  return (
    typeof value === 'string' && /^[\w.:-]{1,256}$/.test(value) && value !== '.' && value !== '..'
  );
}

function onlyKeys(value: unknown, keys: string[]) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => keys.includes(key))
  );
}

/** The caller resolves the menu in the enabled plugin registry, never from IPC data. */
export function recheckMenuContext(
  pluginId: string,
  menu: PluginMenuContribution,
  input: PluginCommandContext,
  workspaceKey: string
): PluginCommandContext {
  onlyKeys(input, ['source', 'workspaceKey', 'selection', 'resource', 'widget']);
  check(menu.target === 'context' || menu.target === 'app');
  check(
    input.source === menu.target &&
      typeof workspaceKey === 'string' &&
      workspaceKey &&
      input.workspaceKey === workspaceKey
  );
  const { resource, selection, widget } = input;
  if (menu.target === 'app') check(!resource && !selection && !widget && menu.input === undefined);
  if (widget !== undefined) {
    onlyKeys(widget, ['pluginId', 'widgetId', 'instanceId']);
    check(!resource && !selection && identifier(widget.widgetId) && identifier(widget.instanceId));
    check(widget.pluginId === undefined || widget.pluginId === pluginId);
  }
  if (selection !== undefined) {
    onlyKeys(selection, ['count', 'hasText', 'text']);
    check(Number.isSafeInteger(selection.count) && selection.count > 0);
    check(selection.hasText === undefined || typeof selection.hasText === 'boolean');
    if (selection.hasText) check(selection.count === 1);
    if (menu.input !== 'text') check(selection.text === undefined);
  }
  if (resource !== undefined) {
    onlyKeys(resource, ['origin', 'kind', 'extension', 'id', 'fingerprint']);
    check(selection?.count === 1 && ['local', 'ftp', 'knowledge'].includes(resource.origin));
    check(['file', 'directory', 'image', 'video', 'markdown', 'document'].includes(resource.kind));
    check(
      resource.extension === undefined ||
        (typeof resource.extension === 'string' && /^[a-z0-9]{1,16}$/.test(resource.extension))
    );
    check(resource.origin === 'knowledge' ? identifier(resource.id) : resource.id === undefined);
    if (menu.input !== 'file') check(resource.fingerprint === undefined);
  }
  if (menu.input === 'text') {
    check(
      selection?.hasText &&
        typeof selection.text === 'string' &&
        selection.text.trim() &&
        selection.text.length <= 16384
    );
  } else if (menu.input === 'file') {
    check(resource?.origin === 'local' && resource.kind !== 'directory' && !selection?.hasText);
    check(typeof resource.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(resource.fingerprint));
  } else check(menu.input === undefined);
  check(matchesPluginWhen(menu.when, input));
  const context = structuredClone(input);
  if (context.resource) delete context.resource.fingerprint;
  return context;
}

export interface MenuExecution {
  pluginId: string;
  menu: PluginMenuContribution;
  context: PluginCommandContext;
  /** Re-resolve enabled contribution, command, owner, workspace and domain selection. Throw on changes. */
  recheck: () => Promise<{ workspaceKey: string; permissions: readonly string[] }>;
  /** Native host dialogs identify the recipient. Cancellation denies delivery. */
  confirmText?: () => Promise<boolean>;
  pickFile?: () => Promise<string | null>;
}

/** One invocation per explicit menu click. An action must await the command result. */
export class PluginContextManager {
  private readonly active = new Set<{ pluginId: string; revoke?: () => void }>();
  private disposed = false;

  constructor(private readonly files: FileGrantService) {}

  clearPlugin(pluginId: string) {
    for (const entry of this.active) {
      if (entry.pluginId !== pluginId) continue;
      this.active.delete(entry);
      entry.revoke?.();
    }
  }

  dispose() {
    this.disposed = true;
    for (const entry of this.active) this.clearPlugin(entry.pluginId);
  }

  async execute<T>(
    request: MenuExecution,
    run: (context: PluginCommandContext) => Promise<T>
  ): Promise<T> {
    check(!this.disposed);
    const { pluginId } = request;
    const menu = { ...request.menu };
    const context = structuredClone(request.context);
    const entry: { pluginId: string; revoke?: () => void } = { pluginId };
    this.active.add(entry);
    const verify = async () => {
      const state = await request.recheck();
      check(this.active.has(entry));
      if (menu.input === 'file') check(state.permissions.includes('files.read'));
      const payload = recheckMenuContext(pluginId, menu, context, state.workspaceKey);
      if (!state.permissions.includes('workspace.read')) delete payload.workspaceKey;
      return payload;
    };
    let directory: string | undefined;
    try {
      let payload = await verify();
      if (menu.input === 'text') {
        check((await request.confirmText?.()) === true);
        payload = await verify();
      } else if (menu.input === 'file') {
        const chosen = await request.pickFile?.();
        check(chosen && path.isAbsolute(chosen) && this.active.has(entry));
        // Never grant the containing folder. Only the host picker supplies a path.
        directory = await mkdtemp(path.join(tmpdir(), 'guyantools-menu-'));
        const file = await snapshotFile(chosen, directory, context.resource!).catch(() => {
          throw new Error('PLUGIN_MENU_FILE_UNAVAILABLE');
        });
        payload = await verify();
        const grant = this.files.create(pluginId, {
          accessMode: 'read',
          rootPath: directory,
          purpose: 'menu-input',
          maxBytes: file.size,
          expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        });
        entry.revoke = () => {
          if (!grant.revoked && Date.parse(grant.expiresAt) > Date.now())
            this.files.revoke(pluginId, grant.id);
        };
        payload.resource!.file = { grantId: grant.id, name: file.name };
      }
      check(this.active.has(entry));
      return await run(payload);
    } finally {
      this.active.delete(entry);
      try {
        entry.revoke?.();
      } finally {
        if (directory) await rm(directory, { recursive: true, force: true });
      }
    }
  }
}

async function snapshotFile(
  chosen: string,
  directory: string,
  resource: NonNullable<PluginCommandContext['resource']>
) {
  const source = await open(chosen, 'r');
  try {
    const stat = await source.stat();
    check(stat.isFile() && stat.size <= 512 * 1024 * 1024);
    const digest = createHash('sha256')
      .update(JSON.stringify([chosen, stat.size, Math.trunc(stat.mtimeMs)]))
      .digest('hex');
    check(digest === resource.fingerprint);
    check(
      /\.([a-z0-9]{1,16})$/i.exec(path.basename(chosen))?.[1].toLowerCase() === resource.extension
    );
    const name = resource.extension ? 'input.' + resource.extension : 'input';
    const destination = path.join(directory, name);
    const copy = createWriteStream(destination, { flags: 'wx', mode: 0o600 });
    await pipeline(
      source.createReadStream({ autoClose: false, end: Math.max(0, stat.size - 1) }),
      copy
    );
    const after = await source.stat();
    check(
      (await fileStat(destination)).size === stat.size &&
        after.size === stat.size &&
        after.mtimeMs === stat.mtimeMs
    );
    return { name, size: stat.size };
  } finally {
    await source.close();
  }
}
