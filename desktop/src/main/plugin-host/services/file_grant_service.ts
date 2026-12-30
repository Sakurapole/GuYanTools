import { watch as watchDirectory } from 'node:fs';
import { open } from 'node:fs/promises';
import type { RemoteFileSelection } from '@guyantools/plugin-sdk';
import { emitPluginDomainEvent } from '../domain_events';
import crypto from 'node:crypto';
import fs from 'fs-extra';
import path from 'node:path';
import type { FileGrant } from '@/contracts/plugin_media';

const selectionLimit = 16;
const selectionBytes = 16 * 1024 * 1024;
interface SelectedFile {
  path: string;
  name: string;
  size: number;
  dev: bigint;
  ino: bigint;
}

export class FileGrantService {
  private readonly grants = new Map<string, FileGrant>();
  private readonly selectedFiles = new Map<string, SelectedFile>();
  private readonly watches = new Map<
    string,
    { runtimeId: number; pluginId: string; stop: () => void }
  >();

  private readonly playbackRevocations = new Set<(pluginId: string, id: string) => void>();

  subscribePlaybackRevocation(callback: (pluginId: string, id: string) => void): () => void {
    this.playbackRevocations.add(callback);
    return () => {
      this.playbackRevocations.delete(callback);
    };
  }

  getPlaybackGrant(pluginId: string, id: string): FileGrant {
    const grant = this.require(pluginId, id);
    if (this.selectedFiles.has(id) || grant.purpose !== 'plugin-input' || grant.accessMode !== 'read')
      throw new Error('PLUGIN_FILE_ACCESS_DENIED');
    return { ...grant };
  }

  watchGrant(runtimeId: number, pluginId: string, grantId: string) {
    const grant = this.require(pluginId, grantId);
    if (this.selectedFiles.has(grantId) || grant.purpose !== 'plugin-input' || grant.accessMode !== 'read')
      throw new Error('PLUGIN_FILE_ACCESS_DENIED');
    const key = runtimeId + ':' + grant.id;
    if (this.watches.has(key)) return;
    if ([...this.watches.values()].filter((item) => item.pluginId === pluginId).length >= 8)
      throw new Error('PLUGIN_WATCH_LIMIT');
    const watcher = watchDirectory(grant.rootPath, { persistent: false });
    const expires = setTimeout(
      () => stop(),
      Math.min(2147483647, Math.max(0, Date.parse(grant.expiresAt) - Date.now()))
    );
    expires.unref?.();
    let batch: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(expires);
      clearTimeout(batch);
      watcher.close();
      this.watches.delete(key);
    };
    watcher.on('error', stop);
    watcher.on('change', () => {
      if (batch) return;
      batch = setTimeout(() => {
        batch = undefined;
        if (!grant.revoked && Date.parse(grant.expiresAt) > Date.now())
          this.notify(grant, 'files.changed');
      }, 100);
    });
    this.watches.set(key, { runtimeId, pluginId, stop });
  }

  stopWatching(filter: { runtimeId?: number; pluginId?: string; grantId?: string } = {}) {
    for (const [key, watch] of this.watches) {
      if (filter.runtimeId !== undefined && watch.runtimeId !== filter.runtimeId) continue;
      if (filter.pluginId !== undefined && watch.pluginId !== filter.pluginId) continue;
      if (filter.grantId !== undefined && key !== watch.runtimeId + ':' + filter.grantId) continue;
      watch.stop();
    }
  }

  create(pluginId: string, input: Omit<FileGrant, 'id' | 'pluginId' | 'revoked'>) {
    const rootPath = path.resolve(input.rootPath);
    const grant: FileGrant = {
      ...input,
      id: crypto.randomUUID(),
      pluginId,
      rootPath,
      revoked: false,
    };
    this.grants.set(grant.id, grant);
    if (grant.purpose === 'plugin-input' || grant.purpose === 'plugin-output') {
      this.notify(grant, 'files.selected');
    }
    return grant;
  }

  async grantSelectedFiles(
    pluginId: string,
    paths: string[],
    authorize: () => Promise<unknown>
  ): Promise<RemoteFileSelection[]> {
    if (paths.length > selectionLimit) throw new Error('PLUGIN_FILE_SELECTION_LIMIT');
    const files = await Promise.all([...new Set(paths)].map(async (selected) => {
      const actual = await fs.realpath(selected);
      const stats = await fs.stat(actual, { bigint: true });
      if (!stats.isFile() || stats.size > BigInt(selectionBytes))
        throw new Error('PLUGIN_FILE_SIZE_DENIED');
      return {
        path: actual,
        name: path.basename(selected),
        size: Number(stats.size),
        dev: stats.dev,
        ino: stats.ino,
      };
    }));
    await authorize();
    let active = 0;
    for (const id of this.selectedFiles.keys()) {
      const grant = this.grants.get(id)!;
      if (grant.revoked || Date.parse(grant.expiresAt) <= Date.now()) {
        this.selectedFiles.delete(id);
        this.grants.delete(id);
      } else if (grant.pluginId === pluginId) active++;
    }
    if (active + files.length > 64) throw new Error('PLUGIN_FILE_SELECTION_LIMIT');
    return files.map((file) => {
      const grant = this.create(pluginId, {
        purpose: 'plugin-input',
        rootPath: path.dirname(file.path),
        accessMode: 'read',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        maxBytes: selectionBytes,
      });
      this.selectedFiles.set(grant.id, file);
      return { grantId: grant.id, name: file.name, size: file.size };
    });
  }

  getAccessMode(pluginId: string, grantId: string) {
    return this.require(pluginId, grantId).accessMode;
  }

  isSelectedFileGrant(grantId: string) {
    return this.selectedFiles.has(grantId);
  }

  revoke(pluginId: string, grantId: string) {
    const grant = this.require(pluginId, grantId);
    this.stopWatching({ pluginId, grantId });
    grant.revoked = true;
    for (const callback of [...this.playbackRevocations]) {
      try {
        callback(pluginId, grantId);
      } catch {
        // One failed consumer must not prevent the remaining players from stopping.
        console.warn('PLAYBACK_REVOCATION_LISTENER_FAILED');
      }
    }
    return grant;
  }

  resolve(
    pluginId: string,
    grantId: string,
    targetPath: string,
    mode: 'read' | 'write' | 'read-write'
  ) {
    const grant = this.require(pluginId, grantId);
    if (this.selectedFiles.has(grantId)) throw new Error('PLUGIN_FILE_PATH_DENIED');
    if (grant.accessMode !== 'read-write' && grant.accessMode !== mode)
      throw new Error('PLUGIN_FILE_ACCESS_DENIED');
    if (!targetPath || path.isAbsolute(targetPath)) throw new Error('PLUGIN_FILE_PATH_DENIED');
    const resolved = path.resolve(grant.rootPath, targetPath);
    const relative = path.relative(grant.rootPath, resolved);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
      throw new Error('PLUGIN_FILE_PATH_DENIED');
    return resolved;
  }

  async write(pluginId: string, grantId: string, targetPath: string, bytes: Uint8Array) {
    const resolved = this.resolve(pluginId, grantId, targetPath, 'write');
    const grant = this.require(pluginId, grantId);
    if (bytes.byteLength > grant.maxBytes) throw new Error('PLUGIN_FILE_SIZE_DENIED');
    await fs.ensureDir(path.dirname(resolved));
    await fs.writeFile(resolved, bytes);
    this.notify(grant, 'files.changed');
    return resolved;
  }

  async append(pluginId: string, grantId: string, targetPath: string, bytes: Uint8Array) {
    const resolved = this.resolve(pluginId, grantId, targetPath, 'write');
    const grant = this.require(pluginId, grantId);
    const existingSize = (await fs.pathExists(resolved)) ? (await fs.stat(resolved)).size : 0;
    if (existingSize + bytes.byteLength > grant.maxBytes)
      throw new Error('PLUGIN_FILE_SIZE_DENIED');
    await fs.ensureDir(path.dirname(resolved));
    await fs.appendFile(resolved, bytes);
    this.notify(grant, 'files.changed');
    return resolved;
  }

  async read(pluginId: string, grantId: string, targetPath: string) {
    const selected = this.selectedFiles.get(grantId);
    if (selected) {
      const grant = this.require(pluginId, grantId);
      if (targetPath !== selected.name) throw new Error('PLUGIN_FILE_PATH_DENIED');
      const handle = await open(selected.path, 'r');
      try {
        const stats = await handle.stat({ bigint: true });
        if (!stats.isFile() || stats.dev !== selected.dev || stats.ino !== selected.ino)
          throw new Error('PLUGIN_FILE_PATH_DENIED');
        if (stats.size > BigInt(grant.maxBytes)) throw new Error('PLUGIN_FILE_SIZE_DENIED');
        const bytes = Buffer.alloc(Number(stats.size) + 1);
        let length = 0;
        while (length < bytes.length) {
          const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
          if (!bytesRead) break;
          length += bytesRead;
        }
        if (length === bytes.length) throw new Error('PLUGIN_FILE_CHANGED');
        this.require(pluginId, grantId);
        this.notify(grant, 'files.imported');
        return bytes.subarray(0, length);
      } finally {
        await handle.close();
      }
    }
    const resolved = this.resolve(pluginId, grantId, targetPath, 'read');
    const grant = this.require(pluginId, grantId);
    const stat = await fs.stat(resolved);
    if (stat.size > grant.maxBytes) throw new Error('PLUGIN_FILE_SIZE_DENIED');
    const bytes = await fs.readFile(resolved);
    // Only user-selected inputs cross from an external directory into the plugin.
    if (grant.purpose === 'plugin-input') this.notify(grant, 'files.imported');
    return bytes;
  }

  private notify(grant: FileGrant, name: 'files.selected' | 'files.changed' | 'files.imported') {
    if (grant.revoked || !(Date.parse(grant.expiresAt) > Date.now())) return;
    emitPluginDomainEvent({ name, pluginId: grant.pluginId, data: { count: 1 } });
  }

  private require(pluginId: string, grantId: string) {
    const grant = this.grants.get(grantId);
    if (
      !grant ||
      grant.pluginId !== pluginId ||
      grant.revoked ||
      !(Date.parse(grant.expiresAt) > Date.now())
    ) {
      throw new Error('PLUGIN_FILE_GRANT_INVALID');
    }
    return grant;
  }
}
