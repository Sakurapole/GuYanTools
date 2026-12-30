import { mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PluginPaths } from './plugin_paths';
import { SplashProjectStore } from './splash_project_store';

describe('splash media projects', () => {
  let root: string;
  let project: SplashProjectStore;
  const id = 'org.example.test';
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gt-splash-'));
    project = new SplashProjectStore(root, id, id + '.main');
  });
  afterEach(async () => rm(root, { recursive: true, force: true }));

  it('keeps independent assets across reloads and removes them on full uninstall', async () => {
    const paths = new PluginPaths(root);
    const alt = new SplashProjectStore(root, id, id + '.alt');
    expect(await project.read()).toBeNull();
    await project.save(new Uint8Array([1, 3, 7]), () => true);
    expect(await alt.read()).toBeNull();
    await alt.save(new Uint8Array([2]), () => true);
    expect(Array.from((await new SplashProjectStore(root, id, id + '.main').read())!)).toEqual([
      1, 3, 7,
    ]);
    await paths.remove(id, 'remove');
    expect(await project.read()).toBeNull();
    expect(await alt.read()).toBeNull();
  });

  it('keeps a previous save if the editor closes or a project is invalid', async () => {
    await project.save(new Uint8Array([1]), () => true);
    await expect(project.save(new Uint8Array([2]), () => false)).rejects.toThrow();
    await expect(project.save(new Uint8Array(), () => true)).rejects.toThrow();
    expect(Array.from((await project.read())!)).toEqual([1]);
    expect(await readdir(path.join(new PluginPaths(root).dataPath(id), 'splash'))).toHaveLength(1);
  });

  it('rejects other plugin IDs, path segments and linked data roots', async () => {
    expect(() => new SplashProjectStore(root, id, 'org.other.main')).toThrow();
    expect(() => new SplashProjectStore(root, id, id + '../a')).toThrow();
    const paths = new PluginPaths(root);
    await paths.initialize();
    await symlink(paths.cache, paths.dataPath(id), 'junction');
    await expect(project.save(new Uint8Array([1]), () => true)).rejects.toThrow('directory');
    expect(await readdir(paths.cache)).toEqual([]);
  });
});
