import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SPLASH_PROJECT_MAX_BYTES } from '../../contracts/splash';
import { PluginPaths } from './plugin_paths';

// A media project is one opaque asset, separate from the JSON key/value settings.
// No path or filename crosses the bridge. Upgrades keep the same plugin data directory.
export class SplashProjectStore {
  private readonly directories: string[];
  private readonly file: string;

  constructor(userData: string, pluginId: string, id: string) {
    if (
      !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(pluginId) ||
      !id.startsWith(pluginId + '.') ||
      !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)
    )
      throw new Error('Invalid splash project identifier');
    const paths = new PluginPaths(userData);
    const data = paths.dataPath(pluginId);
    const folder = path.join(data, 'splash');
    this.directories = [paths.root, paths.data, data, folder];
    this.file = path.join(folder, id + '.bin');
  }

  private async check(create: boolean) {
    for (const dir of this.directories) {
      if (create) {
        await mkdir(dir).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
        });
      }
      const stat = await lstat(dir);
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new Error('Invalid splash data directory');
    }
  }

  async read(): Promise<Uint8Array | null> {
    try {
      await this.check(false);
      const file = await lstat(this.file);
      if (!file.isFile() || file.isSymbolicLink() || file.size > SPLASH_PROJECT_MAX_BYTES)
        throw new Error('Invalid splash project file');
      return await readFile(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async save(bytes: Uint8Array, active: () => boolean): Promise<void> {
    if (
      !(bytes instanceof Uint8Array) ||
      !bytes.byteLength ||
      bytes.byteLength > SPLASH_PROJECT_MAX_BYTES
    )
      throw new Error('启动动画作品为空或超过保存上限。');
    await this.check(true);
    const tmp = this.file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tmp, bytes, { flag: 'wx' });
      if (!active()) throw new Error('启动动画编辑器已关闭。');
      await rename(tmp, this.file);
    } finally {
      await unlink(tmp).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  }
}
