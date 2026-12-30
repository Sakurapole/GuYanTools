import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createNativePlugin,
  nativeAppsRoot,
  validateNativePlugin,
  nativeManifestSchema,
} from '../src/commands/native';
import { buildAllNativePlugins, discoverNativePluginRoots } from '../src/commands/native_cargo';
import { devNativePlugin } from '../src/commands/native_dev';
import { validatePlugin } from '../src/commands/validate';
import { publish } from '../src/commands/publish';
import { packPlugin } from '../src/commands/pack';
import { doctor } from '../src/commands/doctor';
import { main } from '../src/index';

describe('Rust plugin CLI', () => {
  let parent: string;
  const hasCargo = spawnSync('cargo', ['--version'], { windowsHide: true }).status === 0;
  beforeEach(async () => {
    parent = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-rust-cli-'));
    vi.stubEnv('CARGO_TARGET_DIR', path.join(parent, 'shared target'));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(parent, { recursive: true, force: true, maxRetries: 5 });
  });
  it('checks the external lyrics contribution and its desktop role before compilation', async () => {
    const lyrics = path.join(nativeAppsRoot(), 'desktop-lyrics');
    const report = await doctor(lyrics, '1.2.0', true);
    expect(report.desktopWidgets).toBe(1);
    expect(report.errors).toEqual([]);
    const manifest = JSON.parse(await fs.readFile(path.join(lyrics, 'guyantools.plugin.json'), 'utf8'));
    manifest.nativeUi.windows[0].role = 'tool-window';
    await expect(validateNativePlugin(lyrics, { checkEntryFiles: false }, manifest)).rejects.toThrow('windowId');
  });

  it('discovers only complete native plugin projects for build-all', async () => {
    const appsRoot = path.join(parent, 'apps');
    await fs.mkdir(appsRoot, { recursive: true });
    await createNativePlugin('first', 'slint', appsRoot);
    await createNativePlugin('second', 'slint', appsRoot);
    await fs.mkdir(path.join(appsRoot, 'incomplete'), { recursive: true });
    await fs.writeFile(path.join(appsRoot, 'incomplete', 'Cargo.toml'), '[workspace]\n');
    expect(await discoverNativePluginRoots(appsRoot)).toEqual([
      path.join(appsRoot, 'first'),
      path.join(appsRoot, 'second'),
    ]);
    const repositoryApps = await discoverNativePluginRoots();
    expect(repositoryApps).toContain(path.join(nativeAppsRoot(), 'screenshot-native'));
    expect(repositoryApps).not.toContain(path.join(nativeAppsRoot(), 'fake-native-runtime'));
    await expect(buildAllNativePlugins(path.join(appsRoot, 'incomplete'))).rejects.toThrow(
      'PLUGIN_NATIVE_PROJECTS_NOT_FOUND'
    );
    await expect(main(['native', 'build-all', '--root', appsRoot, '--source'])).rejects.toThrow(
      'build-all'
    );
  });
  it.each(['slint', 'gpui', 'wgpu'] as const)(
    'scaffolds a standalone %s tool with an editable manifest',
    async (backend) => {
      const root = await createNativePlugin('demo-tool', backend, parent, { pluginId: 'org.demo' });
      const m = await validateNativePlugin(root, { checkEntryFiles: false });
      expect(m).toMatchObject({
        id: 'org.demo',
        runtime: 'native-ui',
        trustLevel: 'trusted',
        nativeUi: { backend },
        contributes: { commands: [{ id: 'org.demo.open' }] },
      });
      expect(await fs.readFile(path.join(root, 'Cargo.toml'), 'utf8')).toContain(
        'guyantools-demo-tool'
      );
      expect(await fs.readFile(path.join(root, 'src/main.rs'), 'utf8')).toContain(
        'GuyanApp::connect()'
      );
      expect(JSON.parse(await fs.readFile(path.join(root, m.$schema), 'utf8'))).toEqual(
        nativeManifestSchema()
      );
      expect((await doctor(root, undefined, true)).errors).toEqual([]);
      expect((await doctor(root, '0.1.0', true)).errors).toHaveLength(1);
      await expect(validatePlugin(root)).rejects.toThrow('ENTRY_MISSING');
      await expect(createNativePlugin('demo-tool', backend, parent)).rejects.toThrow(
        'TARGET_EXISTS'
      );
    }
  );
  it('rejects invalid names, unknown switches, bad permissions and entries before invoking Cargo', async () => {
    for (const name of ['../bad', 'nul', 'c:bad', 'x/y', 'bad.'])
      await expect(createNativePlugin(name, 'slint', parent)).rejects.toThrow('INVALID_NAME');
    await expect(main(['native', 'create', 'demo', '--trusted'])).rejects.toThrow();
    const root = await createNativePlugin('test-tool', 'slint', parent);
    await main(['native', 'schema', '--root', root]);
    expect(
      JSON.parse(await fs.readFile(path.join(root, 'guyantools.native.plugin.schema.json'), 'utf8'))
    ).toEqual(nativeManifestSchema());
    const file = path.join(root, 'guyantools.plugin.json');
    const m = JSON.parse(await fs.readFile(file, 'utf8'));
    for (const update of [
      { nativeEntry: 'test.exe' },
      { trustLevel: 'sandboxed' },
      { permissions: [] },
      { contributes: { commands: [{ id: 'other.plugin.open' }] } },
      { nativeUi: { ...m.nativeUi, entry: { win32: 'bin/../outside.exe' } } },
      { nativeUi: { ...m.nativeUi, windows: [{ id: 'a', role: 'invalid' }] } },
      { nativeUi: { ...m.nativeUi, publicHttpsEndpoints: ['http://example.org'] } },
    ]) {
      await fs.writeFile(file, JSON.stringify({ ...m, ...update }));
      await expect(validateNativePlugin(root, { checkEntryFiles: false })).rejects.toThrow();
    }
    await fs.writeFile(file, JSON.stringify(m));
    await fs.symlink(parent, path.join(root, 'bin'), 'junction');
    await expect(validateNativePlugin(root, { checkEntryFiles: false })).rejects.toThrow('SYMLINK');
  });

  // A real dependency-free crate keeps CI offline and exercises Cargo artifact discovery.
  async function fixture(name = 'demo') {
    const root = await createNativePlugin(name, 'slint', parent);
    await fs.writeFile(
      path.join(root, 'Cargo.toml'),
      `[package]\nname="custom-bin-${name}"\nversion="0.1.0"\nedition="2021"\n[workspace]\n`
    );
    await fs.writeFile(path.join(root, 'src/main.rs'), 'fn main() { println!("first"); }');
    execFileSync('cargo', ['generate-lockfile', '--offline'], { cwd: root, windowsHide: true });
    return root;
  }
  it.runIf(hasCargo)(
    'builds every app with the selected profile and respects CARGO_TARGET_DIR',
    async () => {
      const roots = [await fixture('alpha'), await fixture('beta')];
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        for (const release of [false, true]) {
          await main(['native', 'build-all', '--root', parent, ...(release ? ['--release'] : [])]);
          const summary = JSON.parse(log.mock.calls.at(-1)![0]);
          expect(summary.release).toBe(release);
          expect(summary.projects).toHaveLength(2);
          for (const [index, root] of roots.entries()) {
            const manifest = await validateNativePlugin(root);
            expect(summary.projects[index]).toMatchObject({
              id: manifest.id,
              binary: path.join(root, manifest.nativeUi.entry[process.platform]),
              release,
            });
            expect(path.dirname(summary.projects[index].source)).toBe(
              path.join(parent, 'shared target', release ? 'release' : 'debug')
            );
          }
        }
      } finally {
        log.mockRestore();
      }
    },
    30000
  );
  it.runIf(hasCargo)(
    'rebuilds into new images, retains the install path and removes its session',
    async () => {
      const root = await fixture();
      const attached: string[] = [];
      const dev = await devNativePlugin({
        rootPath: root,
        attach: async (s) => {
          attached.push(s.nativeEntry!);
        },
      });
      try {
        const initial = dev.devSession;
        const entry = (await validatePlugin(root)).nativeUi.entry[process.platform];
        await fs.writeFile(path.join(root, 'src/main.rs'), 'fn main() { println!("second"); }');
        await vi.waitFor(() => expect(attached.length).toBeGreaterThan(1), {
          timeout: 20000,
          interval: 100,
        });
        const next = JSON.parse(await fs.readFile(dev.sessionPath, 'utf8'));
        expect(next.sessionToken).toBe(initial.sessionToken);
        expect(next.nativeEntry).not.toEqual(initial.nativeEntry);
        expect(next.uiUrl).toBeUndefined();
        expect(execFileSync(path.join(root, entry), { encoding: 'utf8' }).trim()).toBe('first');
        expect(execFileSync(path.join(root, next.nativeEntry), { encoding: 'utf8' }).trim()).toBe(
          'second'
        );
      } finally {
        await dev.stop();
      }
      await expect(fs.access(dev.sessionPath)).rejects.toThrow();
    },
    30000
  );
  it.runIf(hasCargo)(
    'packs only declared files, validates extracted ZIPs and produces an installable Git tag without touching the index',
    async () => {
      const root = await fixture();
      await fs.mkdir(path.join(root, 'bin'));
      await fs.writeFile(path.join(root, 'bin/stale.exe'), 'stale');
      const packed = await packPlugin(root);
      const extracted = path.join(parent, 'extracted');
      await fs.mkdir(extracted);
      execFileSync('tar', ['-xf', packed.archive, '-C', extracted]);
      const manifest = await validatePlugin(extracted);
      const entry = manifest.nativeUi.entry[process.platform];
      expect(await fs.readdir(path.join(extracted, 'bin'))).toEqual([path.basename(entry)]);
      expect(await fs.readdir(extracted)).toEqual(
        expect.arrayContaining(['README.md', 'guyantools.plugin.json', 'bin'])
      );
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
      git('init', '-q');
      git('config', 'user.name', 'CLI fixture');
      git('config', 'user.email', 'fixture@example.invalid');
      git('config', 'tag.gpgSign', 'false');
      git('add', 'Cargo.toml');
      const originalIndex = git('ls-files', '--stage');
      const config = {
        rootPath: root,
        repository: 'https://example.org/plugin.git',
        marketplace: 'test',
        catalogMode: 'pull-request' as const,
        releaseAsset: true,
      };
      const plan = await publish({ config, dryRun: true });
      expect(plan.catalogEntry).toMatchObject({
        runtime: 'native-ui',
        trustLevel: 'trusted',
        nativeUi: manifest.nativeUi,
      });
      expect(plan.catalogEntry).not.toHaveProperty('workerRuntime');
      expect(git('tag')).toBe('');
      const result = await publish({ config, noPush: true });
      expect(git('ls-files', '--stage')).toBe(originalIndex);
      expect(git('rev-parse', 'v0.1.0^{}')).toBe(result.catalogEntry.resolvedCommit);
      expect(git('ls-tree', '-r', '--name-only', 'v0.1.0').split(/\r?\n/).sort()).toEqual(
        ['README.md', entry, 'guyantools.plugin.json'].sort()
      );
    },
    35000
  );
});
