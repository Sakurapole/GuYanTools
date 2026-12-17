import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { PluginPermissionManager } from './permission_manager';
import { PluginLifecycleManager, validateMarketplaceSummary } from './lifecycle_manager';
import { GitPluginInstaller } from './git_installer';
import type { PluginRegistry } from './plugin_registry';
import type PluginManager from '../../core/plugin_core/plugin_manager';
import type { InstalledPluginRecord, MarketplacePluginSummary } from '@/contracts/plugin_host';
import { PluginManifestResolver, validatePluginManifest } from './manifest_resolver';

type ManifestInput = Record<string, unknown>;

type PluginManifestLike = Parameters<PluginPermissionManager['validateManifest']>[0];

function manifest(overrides: ManifestInput = {}): ManifestInput {
  return {
    schemaVersion: '1.0',
    id: 'guyantools.example',
    name: 'example',
    displayName: 'Example',
    version: '1.0.0',
    description: 'fixture',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.0.0',
    trustLevel: 'sandboxed',
    runtime: 'ui',
    entry: { ui: 'dist/index.html' },
    permissions: [],
    capabilities: [],
    contributes: {},
    ...overrides,
  };
}

describe('plugin manifest validation', () => {
  it('checks remote modules before marketplace permission matching and keeps them out of host URLs', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-remote-'));
    const widget = {
      id: 'player', title: 'Player', target: 'home', render: 'remote',
      entry: 'dist/widgets/player.js', remoteUiVersion: 1,
    };
    const input = manifest({
      schemaVersion: '1.1', runtime: 'worker', entry: { worker: 'dist/worker.html' },
      permissions: ['ui.contribute'], contributes: { widgets: [widget] },
    });
    for (const change of [
      { runtime: 'ui' }, { entry: { worker: 'dist/worker.js' } }, { permissions: [] as string[] },
      ...[{ entry: '../card.js' }, { entry: 'card.html' }, { remoteUiVersion: 2 },
        { actionId: 'run' }, { target: 'sidebar' }, { pageId: 'missing' }]
        .map(change => ({ contributes: { widgets: [{ ...widget, ...change }] } })),
    ]) expect(() => validatePluginManifest({ ...input, ...change })).toThrow(/PLUGIN_/);
    const resolve = () => new PluginManifestResolver().resolveFromDirectory(root);
    const module = path.join(root, widget.entry);
    try {
      await fs.writeJSON(path.join(root, 'guyantools.plugin.json'), input);
      await fs.outputFile(path.join(root, 'dist/worker.html'), '<html></html>');
      await expect(resolve()).rejects.toThrow(/entry not found.*player.js/);
      await fs.ensureDir(module);
      await expect(resolve()).rejects.toThrow(/not a file.*player.js/);
      await fs.rmdir(module);
      await fs.outputFile(module, 'export default {}');
      const result = await resolve();
      expect(result.resolvedEntryPaths).toEqual({ worker: path.join(root, 'dist/worker.html') });
      const summary = {
        id: result.manifest.id, version: result.manifest.version, resolvedCommit: 'abc1234',
        permissions: result.manifest.permissions,
      };
      validateMarketplaceSummary(result.manifest, 'abc1234', summary);
      expect(() => validateMarketplaceSummary(result.manifest, 'abc1234', { ...summary, permissions: [] }))
        .toThrow('PLUGIN_CATALOG_MISMATCH');
      await fs.rename(path.dirname(module), path.join(root, 'cards'));
      await fs.ensureSymlink(path.join(root, 'cards'), path.dirname(module), 'junction');
      await expect(resolve()).rejects.toThrow('PLUGIN_ENTRY_INVALID');
    } finally {
      await fs.remove(root);
    }
  });

  it('validates mixed cards before local registration and marketplace replacement', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-mixed-'));
    const source = path.join(root, 'source');
    const file = path.join(source, 'guyantools.plugin.json');
    const remote = {
      id: 'player', title: 'Player', render: 'remote', target: 'home',
      remoteUiVersion: 1, entry: 'dist/widgets/player.js',
    };
    const widgets = [
      { id: 'summary', title: 'Summary' },
      { id: 'html', title: 'HTML', render: 'custom', entry: 'dist/card.html' },
      remote,
    ];
    const mixed = manifest({
      schemaVersion: '1.1', hostVersionRange: '>=1.1.0', runtime: 'hybrid',
      entry: { ui: 'dist/index.html', worker: 'dist/worker.html' },
      permissions: ['ui.contribute'], contributes: { widgets },
    });
    // Only the checkout and persistence are fakes. Validate, activate and re-read real files.
    const saved: InstalledPluginRecord[] = [];
    const registry = {
      get: () => saved.at(-1),
      upsert: async (record: InstalledPluginRecord) => {
        saved.push(record);
        return record;
      },
    };
    const git = new GitPluginInstaller();
    const resolvedCommit = 'a'.repeat(40);
    git.install = async ({ destination }) => {
      await fs.copy(source, destination);
      return { resolvedCommit, packageSha256: 'b'.repeat(64) };
    };
    const lifecycle = new PluginLifecycleManager(
      registry as unknown as PluginRegistry, new PluginManifestResolver(),
      new PluginPermissionManager(), {} as PluginManager, path.join(root, 'plugins'), undefined, git
    );
    const checkout = {
      url: 'https://example.invalid/demo', ref: 'v1', refType: 'tag' as const, marketplaceId: 'test',
      expected: { id: 'guyantools.example', version: '1.0.0', resolvedCommit },
    };
    try {
      for (const name of ['index.html', 'worker.html', 'card.html', 'widgets/player.js'])
        await fs.outputFile(path.join(source, 'dist', name), 'fixture');
      await fs.writeJSON(file, mixed);
      const local = await lifecycle.registerLocalPlugin(file);
      expect(local.approvedPermissions).toEqual([]);
      expect(local.manifest.contributes.widgets).toEqual(widgets);
      const approved = await lifecycle.registerLocalPlugin(source, { approvedPermissions: ['ui.contribute'] });
      expect(approved.approvedPermissions).toEqual(['ui.contribute']);
      await expect(lifecycle.installFromGit({
        ...checkout, expected: { ...checkout.expected, permissions: [] },
      })).rejects.toThrow('PLUGIN_CATALOG_MISMATCH');
      const installed = await lifecycle.installFromGit(checkout);
      expect(installed.installSource.type).toBe('marketplace');
      expect(installed.approvedPermissions).toEqual([]);
      expect(installed.manifest.contributes.widgets).toEqual(widgets);
      for (const [patch, reason] of [
        [{ contributes: { widgets: [...widgets, { id: 'player', title: 'Duplicate' }] } }, /duplicate id/],
        [{ contributes: { widgets: [...widgets, { id: 'bad', title: 'Bad', render: 'future' }] } }, /widgets.bad.*render/],
        [{ runtime: 'ui' }, /PLUGIN_RUNTIME_INVALID/],
        [{ entry: { ui: 'dist/index.html' } }, /widgets.player.*entry.worker/],
        [{ hostVersionRange: '>=99.0.0' }, /PLUGIN_HOST_VERSION_UNSUPPORTED/],
      ] as const) {
        await fs.writeJSON(file, { ...mixed, ...patch });
        await expect(lifecycle.registerLocalPlugin(file)).rejects.toThrow(reason);
        await expect(lifecycle.installFromGit(checkout, undefined, installed)).rejects.toThrow(reason);
      }
      await fs.writeJSON(file, mixed);
      await fs.unlink(path.join(source, remote.entry));
      await expect(lifecycle.registerLocalPlugin(source)).rejects.toThrow(/ENTRY_MISSING.*widgets.player.entry/);
      await expect(lifecycle.installFromGit(checkout, undefined, installed)).rejects.toThrow(/ENTRY_MISSING.*widgets.player.entry/);
      expect(saved).toHaveLength(3);
      expect(registry.get()).toBe(installed);
      expect(await fs.pathExists(path.join(path.dirname(installed.resolvedEntryPaths.worker), 'widgets/player.js'))).toBe(true);
    } finally {
      await fs.remove(root);
    }
  });

  it('checks home widget identity, layout, permissions and command ownership', () => {
    const id = 'guyantools.example.load';
    const fixed = { id: 'clock', title: 'Clock', layout: 'fixed', size: { colSpan: 2, rowSpan: 2 } };
    const live = { id: 'stats', title: 'Stats', layout: 'responsive', dataCommandId: id };
    function check(widgets: unknown, permissions = ['ui.contribute', 'commands.execute']) {
      validatePluginManifest(manifest({ permissions, contributes: { widgets, commands: [{ id, title: 'Load' }] } }));
    }
    expect(() => check([fixed, live])).not.toThrow();
    for (const widgets of [
      {}, [fixed, fixed], [{ ...fixed, size: undefined }], [{ ...fixed, layout: 'unknown' }],
      [{ ...fixed, size: { colSpan: 0, rowSpan: 2 } }], [{ ...fixed, responsiveSizes: {} }],
      [{ ...live, responsiveSizes: { narrow: { colSpan: 13, rowSpan: 2 } } }],
      [{ ...live, dataCommandId: 'other.load' }], [{ ...live, actionId: 'guyantools.example.missing' }],
    ]) expect(() => check(widgets)).toThrow('PLUGIN_CONTRIBUTION_INVALID');
    expect(() => check([live], ['ui.contribute'])).toThrow('PLUGIN_PERMISSION_INVALID');
    expect(() => check([fixed], [])).toThrow('PLUGIN_PERMISSION_INVALID');
  });

  it('validates knowledge editor contributions against pages, entries and permissions', async () => {
    const { validatePluginManifest } = await import('./manifest_resolver');
    const editor = {
      id: 'excalidraw',
      title: 'Excalidraw',
      pageId: 'knowledge-editor',
      workerRequired: true,
      formats: [{
        id: 'excalidraw-json',
        displayName: 'Excalidraw JSON',
        extensions: ['.excalidraw', '.excalidraw.json'],
        mimeTypes: ['application/vnd.excalidraw+json'],
      }],
      capabilities: ['open', 'edit', 'save', 'export', 'derive'],
    };
    const base = {
      permissions: ['files.read', 'files.write'],
      entry: { ui: 'dist/index.html', worker: 'dist/worker.html' },
      contributes: {
        pages: [{ id: 'knowledge-editor', title: 'Editor', routePath: '/editor' }],
        knowledgeEditors: [editor],
      },
    };

    expect(() => validatePluginManifest(manifest(base))).not.toThrow();
    expect(() => validatePluginManifest(manifest({
      ...base,
      contributes: { ...base.contributes, knowledgeEditors: [{ ...editor, pageId: 'missing' }] },
    }))).toThrow('PLUGIN_KNOWLEDGE_EDITOR_INVALID');
    expect(() => validatePluginManifest(manifest({
      ...base,
      entry: { ui: 'dist/index.html' },
    }))).toThrow('PLUGIN_KNOWLEDGE_EDITOR_INVALID');
    expect(() => validatePluginManifest(manifest({
      ...base,
      permissions: ['files.read'],
    }))).toThrow('PLUGIN_KNOWLEDGE_EDITOR_INVALID');
    expect(() => validatePluginManifest(manifest({
      ...base,
      contributes: { ...base.contributes, knowledgeEditors: [{
        ...editor,
        formats: [{ ...editor.formats[0], extensions: ['excalidraw'] }],
      }] },
    }))).toThrow('PLUGIN_KNOWLEDGE_EDITOR_INVALID');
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
          workerRuntime: 'utility',
          entry: { worker: 'dist/worker.html' },
        })
      )
    ).toThrow('PLUGIN_RUNTIME_INVALID');
    expect(() =>
      validatePluginManifest(
        manifest({
          schemaVersion: '1.1',
          runtime: 'worker',
          entry: { worker: 'dist/worker.js' },
        })
      )
    ).toThrow('PLUGIN_ENTRY_INVALID');
  });

  it('allows native UI only through explicit trusted built-in validation', async () => {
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
      nativeUi,
      permissions: ['ui.native-window'],
      trustLevel: 'trusted',
    });
    expect(() => validatePluginManifest(nativeManifest)).toThrow('PLUGIN_NATIVE_UI_INVALID');
    expect(() => validatePluginManifest(nativeManifest, { allowTrustedNative: true })).not.toThrow();
    expect(() => validatePluginManifest({
      ...nativeManifest,
      nativeUi: { ...nativeUi, tokensVersion: '2.0.0' },
    }, { allowTrustedNative: true })).toThrow('PLUGIN_NATIVE_UI_INVALID');
    expect(() => validatePluginManifest({ ...nativeManifest, trustLevel: 'sandboxed' }, { allowTrustedNative: true }))
      .toThrow('PLUGIN_NATIVE_UI_INVALID');
    expect(() => validatePluginManifest(manifest({
      runtime: 'native-ui',
      nativeUi: { ...nativeUi, entry: { win32: '../widget.exe' } },
      permissions: ['ui.native-window'],
    }))).toThrow('PLUGIN_NATIVE_UI_INVALID');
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
    await fs.ensureDir(path.join(root, 'dist', 'index.html'));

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
    await fs.ensureSymlink(outsideFile, path.join(root, 'dist', 'index.html'), 'file');

    await expect(new PluginManifestResolver().resolveFromDirectory(root)).rejects.toThrow(
      'Plugin entry must not be a symbolic link'
    );
  });

  it('rejects an entry whose parent directory is a symlink outside the plugin', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-plugin-parent-link-'));
    const outside = path.join(root, '..', `${path.basename(root)}-outside`);
    await fs.ensureDir(outside);
    await fs.outputFile(path.join(outside, 'worker.html'), '<html></html>');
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
    schemaVersion: '1.1', hostVersionRange: '>=1.2.0', runtime: 'worker',
    workerRuntime: 'pooled', executionApiVersion: 1, entry: { worker: 'dist/worker.js' },
    permissions: ['ui.contribute', 'media.playback'],
    contributes: {
      pages: [{ id: 'main', title: 'Main' }],
      widgets: [{ id: 'panel', title: 'Panel', render: 'remote', target: 'home',
        pageId: 'main', entry: 'dist/widgets/panel.js', remoteUiVersion: 1 }],
    },
  });
  const resolve = () => new PluginManifestResolver().resolveFromDirectory(root);
  const file = path.join(root, 'guyantools.plugin.json');
  try {
    await fs.writeJSON(file, input);
    await fs.outputFile(path.join(root, 'dist/worker.js'), worker);
    const result = await resolve();
    expect(result.manifest).toMatchObject({ workerRuntime: 'pooled', executionApiVersion: 1,
      activationEvents: ['onCommand', 'onWidgetVisible', 'onPage', 'onEvent'] });
    expect(result.resolvedEntryPaths).toEqual({ worker: path.join(root, 'dist/worker.js') });
    await fs.writeJSON(file, { ...input, runtime: 'hybrid', activationEvents: ['onPage:main'] });
    await fs.outputFile(path.join(root, 'dist/assets/song.ogg'), 'music');
    await fs.writeJSON(path.join(root, 'dist/worker.bundle.json'), {
      executionApiVersion: 1, workerSha256: hash(worker), widgets: { panel: 'dist/widgets/panel.js' },
      assets: { 'dist/assets/song.ogg': hash('music') },
    });
    expect((await resolve()).manifest.activationEvents).toEqual(['onPage:main']);
    await fs.outputFile(path.join(root, 'dist/assets/song.ogg'), 'replaced');
    await expect(resolve()).rejects.toThrow('SHA-256 mismatch');
    await fs.outputFile(path.join(root, 'dist/worker.js'), '<html>not JS</html>');
    await expect(resolve()).rejects.toThrow('PLUGIN_ENTRY_INVALID');
    for (const change of [{ executionApiVersion: 2 }, { workerRuntime: 'browser' },
      { hostVersionRange: '>=1.1.0' }, { entry: { ui: 'dist/index.html', worker: 'dist/worker.js' } }]) {
      await fs.writeJSON(file, { ...input, ...change });
      await expect(resolve()).rejects.toThrow(/PLUGIN_(RUNTIME|HOST_VERSION|ENTRY)/);
    }
  } finally {
    await fs.remove(root);
  }
});
