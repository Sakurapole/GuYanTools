import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { PluginPermissionManager } from './permission_manager';
import { hasPluginContractChanged, validateMarketplaceSummary } from './lifecycle_manager';
import type { MarketplacePluginSummary } from '@/contracts/plugin_host';
import { PluginManifestResolver, validatePluginManifest } from './manifest_resolver';

type ManifestInput = Record<string, unknown>;

type PluginManifestLike = Parameters<PluginPermissionManager['validateManifest']>[0];

function manifest(overrides: ManifestInput = {}): ManifestInput {
  return {
    schemaVersion: '1.1',
    id: 'guyantools.example',
    name: 'example',
    displayName: 'Example',
    version: '1.0.0',
    description: 'fixture',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.2.0',
    trustLevel: 'sandboxed',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
    permissions: [],
    capabilities: [],
    contributes: {},
    ...overrides,
  };
}

describe('plugin manifest validation', () => {
  it('binds AutoHotkey declarations to local files and the installed contract', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-ahk-install-'));
    const source = '#Requires AutoHotkey v2.0\nExitApp\n';
    const sha256 = createHash('sha256').update(source).digest('hex');
    const autoHotkey = { scripts: { clock: { path: 'scripts/clock.ahk', sha256 } } };
    const permissions = ['autohotkey.execute'];
    const resolve = () => new PluginManifestResolver().resolveFromDirectory(root);
    try {
      expect(() => validatePluginManifest(manifest({ autoHotkey }))).toThrow(
        'PLUGIN_AUTOHOTKEY_PERMISSION_REQUIRED'
      );
      expect(() => validatePluginManifest(manifest({ permissions }))).toThrow('PLUGIN_AUTOHOTKEY_INVALID');
      await fs.outputFile(path.join(root, 'dist/worker.js'), 'export async function activate() {}');
      await fs.writeJson(path.join(root, 'guyantools.plugin.json'), manifest({ permissions, autoHotkey }));
      await fs.outputFile(path.join(root, 'scripts/clock.ahk'), source);
      const { manifest: installed } = await resolve();
      expect(installed.autoHotkey).toEqual(autoHotkey);
      expect(hasPluginContractChanged(installed, { ...installed, autoHotkey: undefined })).toBe(true);
      await fs.writeFile(path.join(root, 'scripts/clock.ahk'), '; changed');
      await expect(resolve()).rejects.toThrow('PLUGIN_AUTOHOTKEY_HASH_MISMATCH');
    } finally {
      await fs.remove(root);
    }
  });

  it('rejects invalid desktop widget identities, package entries and missing permissions', () => {
    const row = { id: 'meter', title: 'Meter', render: 'remote', entry: 'dist/meter.js' };
    const check = (rows: unknown[], permissions = ['ui.contribute']) =>
      validatePluginManifest(manifest({ permissions, contributes: { desktopWidgets: rows } }));
    expect(() => check([row])).not.toThrow();
    expect(() => check([row], [])).toThrow('PLUGIN_PERMISSION_INVALID');
    expect(() => check([row, row])).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() => check([{ ...row, entry: 'dist/../escape.js' }])).toThrow('PLUGIN_ENTRY_INVALID');
    expect(() => check([{ ...row, maxSize: null }])).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() => check([{ ...row, render: 'native', windowId: 'meter' }])).toThrow(
      'PLUGIN_PERMISSION_INVALID'
    );
  });

  it('checks the desktop map against the shipped worker before activation', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-desktop-bundle-'));
    const worker = 'export async function activate() {}';
    const row = { id: 'meter', title: 'Meter', render: 'remote', entry: 'dist/worker.js' };
    const file = path.join(root, 'guyantools.plugin.json');
    const install = (entry: string) =>
      fs.writeJSON(
        file,
        manifest({
          permissions: ['ui.contribute'],
          activationEvents: ['onWidgetVisible:meter'],
          contributes: { desktopWidgets: [{ ...row, entry }] },
        })
      );
    const resolve = () => new PluginManifestResolver().resolveFromDirectory(root);
    try {
      await fs.outputFile(path.join(root, 'dist/worker.js'), worker);
      const index = {
        executionApiVersion: 1,
        workerSha256: createHash('sha256').update(worker).digest('hex'),
        widgets: {},
        assets: {},
      };
      const bundle = path.join(root, 'dist/worker.bundle.json');
      await fs.writeJSON(bundle, index);
      await install(row.entry);
      expect((await resolve()).manifest.activationEvents).toEqual(['onWidgetVisible:meter']);
      await fs.writeJSON(bundle, { ...index, desktopWidgets: { meter: row.entry } });
      expect((await resolve()).resolvedEntryPaths.worker).toBe(path.join(root, 'dist/worker.js'));
      await install('dist/other.js');
      await expect(resolve()).rejects.toThrow('PLUGIN_BUNDLE_INVALID');
    } finally {
      await fs.remove(root);
    }
  });

  it('allows optional splash editing only with private storage', () => {
    const check = (editable: unknown, permissions: string[]) =>
      validatePluginManifest(
        manifest({
          permissions,
          contributes: {
            splashAnimations: [
              { id: 'guyantools.example.custom', title: 'Custom', entry: 'splash.html', editable },
            ],
          },
        })
      );
    expect(() => check(false, ['ui.contribute'])).not.toThrow();
    expect(() => check(true, ['ui.contribute', 'storage.self'])).not.toThrow();
    expect(() => check(true, ['ui.contribute'])).toThrow('storage.self');
    expect(() => check(1, ['ui.contribute', 'storage.self'])).toThrow('editable');
  });

  it('requires a unique main-window page for the splash editor', () => {
    const check = (pageId: string, openMode: string) =>
      validatePluginManifest(
        manifest({
          permissions: ['ui.contribute', 'storage.self'],
          contributes: {
            pages: [{ id: pageId, title: 'Studio', openMode }],
            splashAnimations: [
              {
                id: 'guyantools.example.custom',
                title: 'Custom',
                entry: 'splash.html',
                editable: true,
                editorPageId: 'studio',
              },
            ],
          },
        })
      );
    expect(() => check('studio', 'main')).not.toThrow();
    expect(() => check('missing', 'main')).toThrow(/editorPageId/);
    expect(() => check('studio', 'window')).toThrow();
  });

  it('validates declarative startup animation contributions and their UI permission', () => {
    expect(() =>
      validatePluginManifest(
        manifest({
          permissions: ['ui.contribute'],
          contributes: {
            splashAnimations: [
              { id: 'guyantools.example.orbit', title: 'Orbit', entry: 'dist/splash.html', effect: 'orbit' },
            ],
          },
        })
      )
    ).not.toThrow();
    expect(() =>
      validatePluginManifest(
        manifest({
          contributes: {
            splashAnimations: [
              { id: 'guyantools.example.orbit', title: 'Orbit', entry: 'dist/splash.html', effect: 'orbit' },
            ],
          },
        })
      )
    ).toThrow('PLUGIN_PERMISSION_INVALID');
  });

  it('rejects legacy HTML workers before any package registration', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-remote-'));
    try {
      const input = manifest({
        runtime: 'worker',
        workerRuntime: 'browser',
        entry: { worker: 'dist/worker.html' },
        permissions: ['ui.contribute'],
      });
      await fs.writeJSON(path.join(root, 'guyantools.plugin.json'), input);
      await fs.ensureDir(path.join(root, 'dist'));
      await fs.writeFile(path.join(root, 'dist/worker.html'), '<html></html>');
      await expect(new PluginManifestResolver().resolveFromDirectory(root)).rejects.toThrow(
        'PLUGIN_RUNTIME_INCOMPATIBLE'
      );
    } finally {
      await fs.remove(root);
    }
  });

  it('rejects the removed native-hybrid runtime before registration', () => {
    expect(() => validatePluginManifest(manifest({ runtime: 'native-hybrid' }))).toThrow(
      'PLUGIN_RUNTIME_INVALID'
    );
  });

  it('resolves and hashes a native core artifact for a pooled worker', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-native-core-'));
    try {
      const bytes = Buffer.from('native core test');
      const digest = createHash('sha256').update(bytes).digest('hex');
      const manifestValue = manifest({
        runtime: 'worker',
        workerRuntime: 'pooled',
        permissions: ['native.execute'],
        nativeCore: {
          engine: 'native-process',
          protocolVersion: 1,
          methods: ['stats.summary'],
          artifacts: {
            'win32-x64-msvc': {
              path: 'native/win32-x64-msvc/core.exe',
              sha256: digest,
            },
          },
        },
      });
      await fs.outputFile(path.join(root, 'dist/worker.js'), 'export function activate() {}');
      await fs.outputFile(path.join(root, 'native/win32-x64-msvc/core.exe'), bytes);
      await fs.writeJSON(path.join(root, 'guyantools.plugin.json'), manifestValue);
      const result = await new PluginManifestResolver().resolveFromDirectory(root);
      expect(result.resolvedEntryPaths.nativeCore?.['win32-x64-msvc']).toContain('core.exe');
    } finally {
      await fs.remove(root);
    }
  });

  it('rejects legacy hybrid/custom-card packages before registration', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-mixed-'));
    try {
      const input = manifest({
        runtime: 'hybrid',
        entry: { ui: 'dist/index.html', worker: 'dist/worker.html' },
        permissions: ['ui.contribute'],
        contributes: {
          widgets: [{ id: 'html', title: 'HTML', render: 'custom', entry: 'dist/card.html' }],
        },
      });
      await fs.writeJSON(path.join(root, 'guyantools.plugin.json'), input);
      await fs.outputFile(path.join(root, 'dist/worker.html'), '<html></html>');
      await expect(new PluginManifestResolver().resolveFromDirectory(root)).rejects.toThrow(
        'PLUGIN_RUNTIME_INCOMPATIBLE'
      );
    } finally {
      await fs.remove(root);
    }
  });

  it('accepts pooled Remote UI knowledge editor contributions', async () => {
    const editor = {
      id: 'text',
      title: 'Text editor',
      pageId: 'editor',
      workerRequired: true,
      formats: [{ id: 'text', displayName: 'Text', extensions: ['.txt'] }],
      capabilities: ['open'],
    };
    expect(() =>
      validatePluginManifest(
        manifest({
          permissions: ['ui.contribute', 'files.read', 'files.write'],
          contributes: { pages: [{ id: 'editor', title: 'Editor' }], knowledgeEditors: [editor] },
        })
      )
    ).not.toThrow();
    expect(() =>
      validatePluginManifest(
        manifest({
          workerRuntime: 'browser',
          entry: { worker: 'dist/worker.html' },
          permissions: ['ui.contribute', 'files.read', 'files.write'],
          contributes: { pages: [{ id: 'editor', title: 'Editor' }], knowledgeEditors: [editor] },
        })
      )
    ).toThrow('PLUGIN_RUNTIME_INCOMPATIBLE');
  });

  it('accepts an optional boolean DevTools button declaration', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    const ui = { theme: 'guyantools', components: '@guyantools/plugin-ui' };
    for (const value of [undefined, false, true])
      expect(() =>
        validatePluginManifest(
          manifest({ uiApiVersion: '1.0.0', ui: { ...ui, showDevToolsButton: value } })
        )
      ).not.toThrow();
    expect(() =>
      validatePluginManifest(
        manifest({ uiApiVersion: '1.0.0', ui: { ...ui, showDevToolsButton: 'true' } })
      )
    ).toThrow('PLUGIN_UI_INVALID');
  });
  it('validates declared CUDA profiles and newer plugin Python requirements', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    const runtime = {
      pythonVersion: '3.12',
      entry: 'python/runner.py',
      dependencies: {
        common: [] as string[],
        cpu: ['torch==2.7.1'],
        cuda: ['torch==2.7.1'],
        profiles: [
          {
            id: 'cu128',
            label: 'CUDA 12.8',
            device: 'cuda',
            cudaVersion: '12.8',
            packages: ['torch==2.7.1'],
            indexUrl: 'https://download.pytorch.org/whl/cu128',
          },
        ],
      },
    };
    expect(() =>
      validatePluginManifest(manifest({ permissions: ['models.execute'], modelRuntime: runtime }))
    ).not.toThrow();
    for (const profiles of [
      [null],
      [{ ...runtime.dependencies.profiles[0], packages: ['--index-url'] }],
      [{ ...runtime.dependencies.profiles[0], indexUrl: 'https://user:password@example.test' }],
    ])
      expect(() =>
        validatePluginManifest(
          manifest({
            permissions: ['models.execute'],
            modelRuntime: { ...runtime, dependencies: { ...runtime.dependencies, profiles } },
          })
        )
      ).toThrow('PLUGIN_MODEL_RUNTIME_INVALID');
  });
  it('rejects unsafe model script paths and incomplete dependency groups', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    const modelRuntime = {
      pythonVersion: '3.10',
      entry: 'python/runner.py',
      dependencies: { common: ['numpy==1.26.4'], cpu: ['torch==2.5.1'], cuda: ['torch==2.5.1'] },
    };
    expect(() =>
      validatePluginManifest(
        manifest({
          permissions: ['models.execute'],
          modelRuntime,
        })
      )
    ).not.toThrow();
    expect(() =>
      validatePluginManifest(
        manifest({
          permissions: ['models.execute'],
          modelRuntime: { ...modelRuntime, entry: '../runner.py' },
        })
      )
    ).toThrow('PLUGIN_MODEL_RUNTIME_INVALID');
    expect(() =>
      validatePluginManifest(
        manifest({
          permissions: ['models.execute'],
          modelRuntime: { ...modelRuntime, dependencies: { common: [] } },
        })
      )
    ).toThrow('PLUGIN_MODEL_RUNTIME_INVALID');
  });
  it('exports a validator for the v1 manifest contract', async () => {
    const resolver = await import('./manifest_resolver');

    expect(resolver.validatePluginManifest).toBeTypeOf('function');
  });

  it('rejects malformed ids before a plugin can be installed', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');

    expect(() => validatePluginManifest(manifest({ id: 'bad id' }))).toThrow(
      'PLUGIN_MANIFEST_INVALID'
    );
  });

  it('rejects trusted runtime declarations for market plugins', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');

    expect(() => validatePluginManifest(manifest({ trustLevel: 'trusted' }))).toThrow(
      'PLUGIN_TRUST_UNSUPPORTED'
    );
  });

  it('requires capabilities to be declared separately from permissions', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');

    expect(() => validatePluginManifest(manifest({ capabilities: undefined }))).toThrow(
      'PLUGIN_CAPABILITIES_REQUIRED'
    );
  });

  it('requires a worker entry for worker runtimes', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');

    expect(() => validatePluginManifest(manifest({ runtime: 'worker', entry: {} }))).toThrow(
      'PLUGIN_ENTRY_INVALID'
    );
  });

  it('rejects Node utility and bare JavaScript workers from third-party manifests', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    expect(() =>
      validatePluginManifest(
        manifest({
          schemaVersion: '1.1',
          runtime: 'worker',
          workerRuntime: 'browser',
          entry: { worker: 'dist/worker.html' },
        })
      )
    ).toThrow('PLUGIN_RUNTIME_INCOMPATIBLE');
    expect(() =>
      validatePluginManifest(
        manifest({
          schemaVersion: '1.1',
          runtime: 'worker',
          workerRuntime: 'pooled',
          executionApiVersion: 1,
          entry: { worker: 'dist/worker.js' },
        })
      )
    ).not.toThrow();
  });

  it('allows an external process declaration without a bundled executable', () => {
    expect(() =>
      validatePluginManifest(
        manifest({
          permissions: ['process.execute'],
          bundledProcesses: {
            ncmdump: { external: true, platforms: {}, sha256: {}, flags: ['-d'] },
          },
        })
      )
    ).not.toThrow();
  });

  it('requires both process permission and a safe digest-pinned tool declaration', () => {
    const tool = (file: string) => ({
      convert: {
        platforms: { 'win32-x64': file },
        sha256: { 'win32-x64': 'a'.repeat(64) },
      },
    });
    const permissions = ['process.execute'];
    const bundledProcesses = tool('bin/tool.exe');
    expect(() => validatePluginManifest(manifest({ permissions, bundledProcesses }))).not.toThrow();
    expect(() => validatePluginManifest(manifest({ bundledProcesses }))).toThrow(
      'PLUGIN_PROCESS_PERMISSION_REQUIRED'
    );
    for (const file of [
      '../tool.exe',
      'bin/../tool.exe',
      'C:/tool.exe',
      'bin/test.cmd',
      'bin/nul.exe',
      'bin/a:stream.exe',
    ])
      expect(() =>
        validatePluginManifest(manifest({ permissions, bundledProcesses: tool(file) }))
      ).toThrow('PLUGIN_PROCESS_INVALID');
  });

  it('allows native UI only through explicit trusted native validation', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    const nativeUi = {
      backend: 'slint',
      protocolVersion: 1,
      tokensVersion: '1.0.0',
      entry: { win32: 'native/widget.exe' },
      windows: [{ id: 'widget', role: 'desktop-widget', transparent: true }],
    };
    const nativeManifest = manifest({
      runtime: 'native-ui',
      entry: {},
      workerRuntime: undefined,
      executionApiVersion: undefined,
      nativeUi,
      permissions: ['ui.native-window'],
      trustLevel: 'trusted',
    });
    expect(() => validatePluginManifest(nativeManifest)).toThrow('PLUGIN_NATIVE_UI_INVALID');
    expect(() =>
      validatePluginManifest(nativeManifest, { allowTrustedNative: true })
    ).not.toThrow();
    expect(() =>
      validatePluginManifest(
        {
          ...nativeManifest,
          nativeUi: { ...nativeUi, tokensVersion: '2.0.0' },
        },
        { allowTrustedNative: true }
      )
    ).toThrow('PLUGIN_NATIVE_UI_INVALID');
    expect(() =>
      validatePluginManifest(
        { ...nativeManifest, trustLevel: 'sandboxed' },
        { allowTrustedNative: true }
      )
    ).toThrow('PLUGIN_NATIVE_UI_INVALID');
    expect(() =>
      validatePluginManifest(
        manifest({
          runtime: 'native-ui',
          entry: {},
          workerRuntime: undefined,
          executionApiVersion: undefined,
          nativeUi: { ...nativeUi, entry: { win32: '../widget.exe' } },
          permissions: ['ui.native-window'],
        })
      )
    ).toThrow('PLUGIN_NATIVE_UI_INVALID');
  });

  it('rejects undeclared or ambiguous contributed commands before installation', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    const command = { id: 'guyantools.example.run', title: 'Run' };
    const base = { schemaVersion: '1.1', runtime: 'worker', entry: { worker: 'dist/worker.html' } };
    expect(() =>
      validatePluginManifest(
        manifest({
          ...base,
          contributes: { commands: [command, command] },
        })
      )
    ).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() =>
      validatePluginManifest(
        manifest({
          ...base,
          contributes: {
            commands: [command],
            menus: [{ id: 'menu', title: 'Menu', target: 'app', commandId: 'other.plugin.run' }],
          },
        })
      )
    ).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() =>
      validatePluginManifest(
        manifest({
          ...base,
          contributes: {
            commands: [command],
            backgroundTasks: [
              { id: 'guyantools.example.missing', title: 'Missing', schedule: '*/5 * * * *' },
            ],
          },
        })
      )
    ).toThrow('PLUGIN_CONTRIBUTION_INVALID');
  });

  it('accepts browser contributions and validates takeover permission', () => {
    const browser = [
      {
        id: 'takeover.download',
        title: 'Take over download',
        trigger: 'downloads.created',
        mode: 'takeover',
        commandId: 'guyantools.example.browser',
        fields: ['downloadUrl'],
      },
    ];
    const command = {
      id: 'guyantools.example.browser',
      title: 'Browser action',
      visibility: 'browser',
    };
    expect(() =>
      validatePluginManifest(
        manifest({
          permissions: ['commands.execute', 'browser.downloads.read', 'browser.downloads.takeover'],
          contributes: { commands: [structuredClone(command)], browser: structuredClone(browser) },
        })
      )
    ).not.toThrow();
    expect(() =>
      validatePluginManifest(
        manifest({
          permissions: ['commands.execute', 'browser.downloads.read'],
          contributes: { commands: [structuredClone(command)], browser: structuredClone(browser) },
        })
      )
    ).toThrow('browser.downloads.takeover');
  });

  it('accepts the UI contract fields introduced by manifest 1.1', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');

    expect(() =>
      validatePluginManifest(
        manifest({
          schemaVersion: '1.1',
          uiApiVersion: '1.0.0',
          ui: { theme: 'guyantools', components: '@guyantools/plugin-ui' },
        })
      )
    ).not.toThrow();
  });

  it('rejects development URLs in a production manifest', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');

    expect(() =>
      validatePluginManifest(
        manifest({
          dev: { uiUrl: 'http://127.0.0.1:5173/index.html' },
        })
      )
    ).toThrow('PLUGIN_MANIFEST_DEV_FIELD');
  });

  it('requires each declared entry to be a regular file', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-plugin-entry-'));
    await fs.writeJSON(path.join(root, 'guyantools.plugin.json'), manifest());
    await fs.ensureDir(path.join(root, 'dist', 'worker.js'));

    await expect(new PluginManifestResolver().resolveFromDirectory(root)).rejects.toThrow(
      'Plugin entry is not a file'
    );
  });

  it('rejects an entry symlink that points outside the plugin directory', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-plugin-symlink-'));
    const outsideFile = path.join(root, '..', `${path.basename(root)}-outside.html`);
    await fs.writeJSON(path.join(root, 'guyantools.plugin.json'), manifest());
    await fs.outputFile(outsideFile, '<html></html>');
    await fs.ensureDir(path.join(root, 'dist'));
    await fs.ensureSymlink(outsideFile, path.join(root, 'dist', 'worker.js'), 'file');

    await expect(new PluginManifestResolver().resolveFromDirectory(root)).rejects.toThrow(
      'Plugin entry must not be a symbolic link'
    );
  });

  it('rejects an entry whose parent directory is a symlink outside the plugin', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-plugin-parent-link-'));
    const outside = path.join(root, '..', `${path.basename(root)}-outside`);
    await fs.ensureDir(outside);
    await fs.outputFile(path.join(outside, 'worker.js'), 'export function activate() {}');
    await fs.writeJSON(
      path.join(root, 'guyantools.plugin.json'),
      manifest({
        schemaVersion: '1.1',
        runtime: 'worker',
        entry: { worker: 'dist/worker.html' },
      })
    );
    await fs.ensureSymlink(outside, path.join(root, 'dist'), 'dir');
    await expect(new PluginManifestResolver().resolveFromDirectory(root)).rejects.toThrow(
      'PLUGIN_ENTRY_INVALID'
    );
  });

  it('rejects duplicate capability ids and invalid host matches', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    const capability = {
      id: 'guyantools.example.source',
      kind: 'media-source',
      operations: ['resolve'],
      match: { hosts: ['https://example.com'] },
    };

    expect(() =>
      validatePluginManifest(manifest({ capabilities: [capability, capability] }))
    ).toThrow('PLUGIN_CAPABILITY_INVALID');
    expect(() => validatePluginManifest(manifest({ capabilities: [capability] }))).toThrow(
      'PLUGIN_CAPABILITY_INVALID'
    );
  });
});

describe('plugin permissions', () => {
  it('allows the generic network and media permissions for sandboxed plugins', () => {
    const manager = new PluginPermissionManager();

    expect(() =>
      manager.validateManifest(
        manifest({
          permissions: [
            'network.fetch',
            'downloads.manage',
            'jobs.manage',
            'tools.ffmpeg',
            'media.tag',
          ],
        }) as unknown as PluginManifestLike
      )
    ).not.toThrow();
  });

  it('does not convert capability declarations into permissions', () => {
    const manager = new PluginPermissionManager();

    expect(() =>
      manager.validateManifest(
        manifest({
          permissions: [],
          capabilities: [
            {
              id: 'guyantools.example.source',
              kind: 'media-source',
              operations: ['resolve'],
              match: { hosts: ['example.com'] },
            },
          ],
        }) as unknown as PluginManifestLike
      )
    ).not.toThrow();
  });

  it('enforces host/API compatibility and approved permission ownership', () => {
    const manager = new PluginPermissionManager();
    expect(() =>
      manager.validateCompatibility(manifest({ hostVersionRange: '>=2.0.0' }) as any)
    ).toThrow('PLUGIN_HOST_VERSION_UNSUPPORTED');
    expect(() =>
      manager.validateCompatibility(manifest({ pluginApiVersion: '2.0.0' }) as any)
    ).toThrow('PLUGIN_API_VERSION_UNSUPPORTED');
    expect(() =>
      manager.validateApprovedPermissions(manifest({ permissions: ['network.fetch'] }) as any, [
        'files.read',
      ])
    ).toThrow('PLUGIN_APPROVED_PERMISSION_INVALID');
  });

  it('rejects a marketplace summary that does not match the resolved plugin', () => {
    expect(() =>
      validateMarketplaceSummary(manifest() as any, 'abc1234', {
        id: 'guyantools.other',
        version: '1.0.0',
        resolvedCommit: 'abc1234',
      })
    ).toThrow('PLUGIN_CATALOG_MISMATCH');
  });

  it('rejects marketplace permission and capability summaries that differ from the manifest', () => {
    const expected: Pick<
      MarketplacePluginSummary,
      'id' | 'version' | 'resolvedCommit' | 'permissions' | 'capabilities'
    > = {
      id: 'guyantools.example',
      version: '1.0.0',
      resolvedCommit: 'abc1234',
      permissions: ['files.read'],
      capabilities: [],
    };

    expect(() =>
      validateMarketplaceSummary(
        manifest({ permissions: ['network.fetch'] }) as any,
        'abc1234',
        expected
      )
    ).toThrow('PLUGIN_CATALOG_MISMATCH');
    expect(() =>
      validateMarketplaceSummary(
        manifest({
          capabilities: [
            { id: 'guyantools.example.source', kind: 'media-source', operations: ['resolve'] },
          ],
        }) as any,
        'abc1234',
        { ...expected, permissions: [], capabilities: [] }
      )
    ).toThrow('PLUGIN_CATALOG_MISMATCH');
  });

  it('accepts semantically equal marketplace capability summaries with a different property order', () => {
    const capabilities = [
      { id: 'guyantools.example.source', kind: 'media-source', operations: ['resolve'] },
    ];
    expect(() =>
      validateMarketplaceSummary(manifest({ capabilities }) as any, 'abc1234', {
        id: 'guyantools.example',
        version: '1.0.0',
        resolvedCommit: 'abc1234',
        permissions: [],
        capabilities: [
          { kind: 'media-source', operations: ['resolve'], id: 'guyantools.example.source' },
        ],
      })
    ).not.toThrow();
  });
});

describe('plugin settings schema validation', () => {
  it('accepts a well-formed settings schema', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    expect(() =>
      validatePluginManifest(
        manifest({
          settings: {
            quality: {
              type: 'select',
              title: '默认清晰度',
              default: '1080p',
              options: [
                { label: '1080P', value: '1080p' },
                { label: '720P', value: '720p' },
              ],
            },
            autoStart: { type: 'boolean', title: '自动开始', default: false },
          },
        })
      )
    ).not.toThrow();
  });

  it('rejects invalid settings schemas', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    expect(() =>
      validatePluginManifest(
        manifest({ settings: { 'bad-key!': { type: 'boolean', title: 'x' } } })
      )
    ).toThrow('PLUGIN_SETTINGS_INVALID');
    expect(() =>
      validatePluginManifest(manifest({ settings: { quality: { type: 'select', title: 'q' } } }))
    ).toThrow('PLUGIN_SETTINGS_INVALID');
    expect(() =>
      validatePluginManifest(manifest({ settings: { quality: { type: 'enum', title: 'q' } } }))
    ).toThrow('PLUGIN_SETTINGS_INVALID');
  });
});

it('resolves pooled pages, logical widget entries, lazy defaults and verified asset hashes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-pooled-'));
  const worker = 'export async function activate() {}';
  const hash = (text: string) => createHash('sha256').update(text).digest('hex');
  const input = manifest({
    schemaVersion: '1.1',
    hostVersionRange: '>=1.2.0',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
    permissions: ['ui.contribute', 'media.playback'],
    contributes: {
      pages: [{ id: 'main', title: 'Main' }],
      widgets: [
        {
          id: 'panel',
          title: 'Panel',
          render: 'remote',
          target: 'home',
          pageId: 'main',
          entry: 'dist/widgets/panel.js',
          remoteUiVersion: 1,
        },
      ],
    },
  });
  const resolve = () => new PluginManifestResolver().resolveFromDirectory(root);
  const file = path.join(root, 'guyantools.plugin.json');
  try {
    await fs.writeJSON(file, input);
    await fs.outputFile(path.join(root, 'dist/worker.js'), worker);
    const result = await resolve();
    expect(result.manifest).toMatchObject({
      workerRuntime: 'pooled',
      executionApiVersion: 1,
      activationEvents: ['onCommand', 'onWidgetVisible', 'onPage', 'onEvent'],
    });
    expect(result.resolvedEntryPaths).toEqual({ worker: path.join(root, 'dist/worker.js') });
    await fs.writeJSON(file, { ...input, activationEvents: ['onPage:main'] });
    await fs.outputFile(path.join(root, 'dist/assets/song.ogg'), 'music');
    await fs.writeJSON(path.join(root, 'dist/worker.bundle.json'), {
      executionApiVersion: 1,
      workerSha256: hash(worker),
      widgets: { panel: 'dist/widgets/panel.js' },
      assets: { 'dist/assets/song.ogg': hash('music') },
    });
    expect((await resolve()).manifest.activationEvents).toEqual(['onPage:main']);
    await fs.outputFile(path.join(root, 'dist/assets/song.ogg'), 'replaced');
    await expect(resolve()).rejects.toThrow('SHA-256 mismatch');
    await fs.outputFile(path.join(root, 'dist/worker.js'), '<html>not JS</html>');
    await expect(resolve()).rejects.toThrow('PLUGIN_ENTRY_INVALID');
    for (const change of [
      { executionApiVersion: 2 },
      { workerRuntime: 'browser' },
      { hostVersionRange: '>=1.1.0' },
      { entry: { ui: 'dist/index.html', worker: 'dist/worker.js' } },
    ]) {
      await fs.writeJSON(file, { ...input, ...change });
      await expect(resolve()).rejects.toThrow(/PLUGIN_(RUNTIME|HOST_VERSION|ENTRY)/);
    }
  } finally {
    await fs.remove(root);
  }
});
