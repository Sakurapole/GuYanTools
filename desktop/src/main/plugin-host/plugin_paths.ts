import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import type { PluginStateRetention } from '@/contracts/plugin_state_management';

export class PluginPaths {
  readonly root: string;
  readonly packages: string;
  readonly current: string;
  readonly data: string;
  readonly cache: string;
  readonly logs: string;

  constructor(userDataDir: string) {
    this.root = path.join(userDataDir, 'guyantools-plugins');
    this.packages = path.join(this.root, 'packages');
    this.current = path.join(this.root, 'current');
    this.data = path.join(this.root, 'data');
    this.cache = path.join(this.root, 'cache');
    this.logs = path.join(this.root, 'logs');
  }

  async initialize() {
    await Promise.all([
      fs.ensureDir(this.packages),
      fs.ensureDir(this.current),
      fs.ensureDir(this.data),
      fs.ensureDir(this.cache),
      fs.ensureDir(this.logs),
    ]);
  }

  packageVersion(pluginId: string, commit: string) {
    return path.join(this.packages, pluginId, commit);
  }

  currentPath(pluginId: string) {
    return path.join(this.current, pluginId);
  }

  dataPath(pluginId: string) {
    return path.join(this.data, pluginId);
  }

  cachePath(pluginId: string) {
    return path.join(this.cache, pluginId);
  }

  logsPath(pluginId: string) {
    return path.join(this.logs, pluginId);
  }

  async createTemp(prefix = 'plugin-') {
    await this.initialize();
    return fs.mkdtemp(path.join(os.tmpdir(), prefix));
  }

  async activate<T>(
    pluginId: string,
    sourcePath: string,
    register: (destination: string) => Promise<T>
  ): Promise<T> {
    await this.initialize();
    const destination = this.currentPath(pluginId);
    const staging = await fs.mkdtemp(path.join(this.current, `.${pluginId}.`));
    const incoming = path.join(staging, 'incoming');
    const saved = path.join(staging, 'saved');
    const previous = `${destination}.previous`;
    let savedPrevious = false;
    let moved = false;
    let replaced = false;
    try {
      await fs.copy(sourcePath, incoming, { dereference: true });
      if (await fs.pathExists(previous)) {
        await fs.rename(previous, saved);
        savedPrevious = true;
      }
      if (await fs.pathExists(destination)) {
        await fs.rename(destination, previous);
        moved = true;
      }
      await fs.rename(incoming, destination);
      replaced = true;
      const record = await register(destination);
      savedPrevious = false;
      return record;
    } catch (error) {
      if (replaced) await fs.rename(destination, incoming);
      if (moved) await fs.rename(previous, destination);
      if (savedPrevious) {
        await fs.rename(saved, previous);
        savedPrevious = false;
      }
      throw error;
    } finally {
      // Keep the recovery copy if Windows refused to restore a locked directory.
      if (!savedPrevious)
        await fs.remove(staging).catch((error: unknown) => {
          console.warn('[plugin-host] Failed to remove activation staging', error);
        });
    }
  }

  async remove(pluginId: string, retention: PluginStateRetention) {
    await Promise.all([
      fs.remove(this.currentPath(pluginId)),
      fs.remove(path.join(this.packages, pluginId)),
      fs.remove(this.logsPath(pluginId)),
      ...(retention === 'remove'
        ? [fs.remove(this.dataPath(pluginId)), fs.remove(this.cachePath(pluginId))]
        : []),
    ]);
  }
}
