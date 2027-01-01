import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateDesktopWidgetContributions,
  type PluginNativeUiDeclaration,
} from '@guyantools/plugin-sdk';
import {
  validateActivationPolicy,
  validateCapabilityDeclarations,
  validateCapabilityDependencies,
  validateCommandBindings,
  validateNativeUi,
  validatePluginSettings,
} from '@guyantools/plugin-vite';
import { permissions } from '../catalog.js';
import { contributionSchemas, desktopWidgetsSchema, mainWindowApprovalSchema } from './schema.js';

const backends = ['slint', 'gpui', 'wgpu'] as const;
export type NativeBackend = (typeof backends)[number];
export type NativeManifest = Record<string, any> & {
  id: string;
  version: string;
  runtime: 'native-ui';
  trustLevel: 'trusted';
  nativeUi: PluginNativeUiDeclaration;
};

const moduleRoot = path.dirname(fileURLToPath(import.meta.url));
const workspace = path.resolve(moduleRoot, '../../../../native_apps');
const filename = 'guyantools.plugin.json';
export const nativePermissions = [
  ...permissions.filter((permission) => permission !== 'autohotkey.execute'),
  'data.project.write',
  'data.settings.write',
];

export function nativeAppsRoot() {
  return path.join(workspace, 'apps');
}

export function isNativeManifest(value: Record<string, unknown>) {
  return value?.runtime === 'native-ui';
}

export function checkNativeManifest(m: Record<string, any>): asserts m is NativeManifest {
  if (!m || m.schemaVersion !== '1.1' || m.runtime !== 'native-ui' || m.trustLevel !== 'trusted')
    throw new Error('PLUGIN_NATIVE_MANIFEST_INVALID: expected schema 1.1, native-ui and trusted');
  if (typeof m.id !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/.test(m.id))
    throw new Error('PLUGIN_NATIVE_MANIFEST_INVALID: id');
  for (const field of ['name', 'version', 'displayName', 'pluginApiVersion', 'hostVersionRange'])
    if (typeof m[field] !== 'string' || !m[field].trim())
      throw new Error('PLUGIN_NATIVE_MANIFEST_INVALID: ' + field);
  for (const field of [
    'dev',
    'devServer',
    'uiUrl',
    'workerUrl',
    'sessionToken',
    'nativeEntry',
    'workerRuntime',
    'executionApiVersion',
    'bundledProcesses',
    'autoHotkey',
  ])
    if (field in m) throw new Error('PLUGIN_NATIVE_MANIFEST_INVALID: ' + field);
  if (
    !m.entry ||
    typeof m.entry !== 'object' ||
    Array.isArray(m.entry) ||
    Object.keys(m.entry).length
  )
    throw new Error('PLUGIN_NATIVE_MANIFEST_INVALID: entry must be {}');
  if (
    !Array.isArray(m.permissions) ||
    !m.permissions.includes('ui.native-window') ||
    m.permissions.some((p: string) => !nativePermissions.includes(p))
  )
    throw new Error('PLUGIN_NATIVE_MANIFEST_INVALID: check permissions and ui.native-window');
  if (!m.contributes || typeof m.contributes !== 'object' || Array.isArray(m.contributes))
    throw new Error('PLUGIN_NATIVE_MANIFEST_INVALID: contributes');
  validateNativeUi(m.nativeUi);
  for (const [platform, entry] of Object.entries(m.nativeUi.entry as Record<string, string>)) {
    if (!/^bin\/[a-zA-Z0-9._/-]+$/.test(entry) || (platform === 'win32' && !entry.endsWith('.exe')))
      throw new Error(
        'PLUGIN_NATIVE_ENTRY_INVALID: expected an executable under bin/ for ' + platform
      );
  }
  validateCommandBindings(m.id, m.permissions, m.contributes);
  validateDesktopWidgetContributions(
    m.contributes.desktopWidgets,
    m.permissions,
    m.nativeUi.windows,
    m.id,
    m.contributes.commands
  );
  validatePluginSettings(m.settings);
  validateCapabilityDeclarations(m.capabilities, m.id);
  validateCapabilityDependencies(m.dependencies);
  validateActivationPolicy(m);
}

export async function checkNativePath(root: string, entry: string, required = true) {
  let current = path.resolve(root);
  for (const segment of entry.split('/')) {
    current = path.join(current, segment);
    const stats = await fs.lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!stats) {
      if (!required) return;
      throw new Error('PLUGIN_NATIVE_ENTRY_MISSING: ' + entry);
    }
    if (stats.isSymbolicLink()) throw new Error('PLUGIN_NATIVE_ENTRY_SYMLINK: ' + entry);
  }
  if (!(await fs.stat(current)).isFile()) throw new Error('PLUGIN_NATIVE_ENTRY_INVALID: ' + entry);
}

export async function validateNativePlugin(
  root = process.cwd(),
  options: { checkEntryFiles?: boolean } = {},
  input?: Record<string, any>
): Promise<NativeManifest> {
  await checkNativePath(root, filename);
  const manifest = input ?? JSON.parse(await fs.readFile(path.join(root, filename), 'utf8'));
  checkNativeManifest(manifest);
  for (const entry of Object.values(manifest.nativeUi.entry))
    await checkNativePath(root, entry, options.checkEntryFiles !== false);
  return manifest;
}

export async function createNativePlugin(
  name: string,
  backend: NativeBackend = 'slint',
  cwd = process.cwd(),
  options: { sdkRoot?: string; pluginId?: string } = {}
) {
  if (
    !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(name)
  )
    throw new Error('PLUGIN_NATIVE_CREATE_INVALID_NAME');
  if (!backends.includes(backend)) throw new Error('PLUGIN_NATIVE_CREATE_INVALID_BACKEND');
  const id = options.pluginId ?? 'guyantools.' + name;
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(id)) throw new Error('PLUGIN_NATIVE_CREATE_INVALID_ID');
  const root = path.resolve(cwd, name);
  const bundled = path.resolve(moduleRoot, '../templates/native');
  const templates = await fs.access(path.join(bundled, filename)).then(
    () => bundled,
    () => path.join(workspace, 'templates')
  );
  const sdk = path.resolve(
    options.sdkRoot || process.env.GUYANTOOLS_NATIVE_SDK_ROOT || path.join(workspace, 'crates')
  );
  for (const dep of ['app-sdk', 'native-ui-kit-' + backend]) {
    await fs.access(path.join(sdk, dep, 'Cargo.toml')).catch(() => {
      throw new Error(
        'PLUGIN_NATIVE_SDK_MISSING: pass --sdk-root <native_apps/crates> or set GUYANTOOLS_NATIVE_SDK_ROOT'
      );
    });
  }
  const sdkPath = (path.relative(root, sdk) || '.').replaceAll('\\', '/');
  const files = await Promise.all(
    ['Cargo.toml', 'Cargo.lock', 'src/main.rs'].map(async (file) => {
      const src = await fs.readFile(path.join(templates, 'native-' + backend, file), 'utf8');
      return [
        file,
        src
          .replaceAll('guyantools-template-' + backend, 'guyantools-' + name)
          .replaceAll('../../crates', () => JSON.stringify(sdkPath).slice(1, -1)),
      ] as const;
    })
  );
  const manifest = JSON.parse(
    (await fs.readFile(path.join(templates, filename), 'utf8'))
      .replaceAll('__app__', name)
      .replaceAll('__backend__', backend)
      .replaceAll('guyantools.' + name, id)
  );
  manifest.$schema = './guyantools.native.plugin.schema.json';
  if (process.platform !== 'win32') manifest.nativeUi.entry = { [process.platform]: 'bin/' + name };
  checkNativeManifest(manifest);
  await fs.mkdir(cwd, { recursive: true });
  await fs.mkdir(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new Error('PLUGIN_CREATE_TARGET_EXISTS: ' + root);
    throw error;
  });
  await fs.mkdir(path.join(root, 'src'));
  for (const [file, data] of files) await fs.writeFile(path.join(root, file), data, { flag: 'wx' });
  await fs.writeFile(path.join(root, filename), JSON.stringify(manifest, null, 2) + '\n');
  await fs.writeFile(
    path.join(root, 'guyantools.native.plugin.schema.json'),
    JSON.stringify(nativeManifestSchema(), null, 2) + '\n'
  );
  await fs.writeFile(
    path.join(root, '.gitignore'),
    '/target/\n/bin/\n/.guyantools/native/\n/.guyantools/plugin.dev.json*\n/*.zip\n/catalog-entry.json\n/signature.json\n'
  );
  await fs.writeFile(
    path.join(root, 'README.md'),
    [
      '# ' + name,
      '',
      'GuYanTools Rust 插件，使用 ' + backend + '。',
      '',
      '在项目目录运行以下命令。',
      '',
      '```sh',
      'guyantools-plugin native doctor --source',
      'guyantools-plugin native dev',
      'guyantools-plugin native test',
      'guyantools-plugin native package',
      '```',
      '',
      '首次编译后，在插件管理中注册本目录，确认权限、启用并连接开发会话。',
      '',
    ].join('\n')
  );
  return root;
}

export function nativeManifestSchema() {
  const text = { type: 'string', minLength: 1 };
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    allOf: [mainWindowApprovalSchema],
    type: 'object',
    required: [
      'schemaVersion',
      'id',
      'name',
      'version',
      'displayName',
      'pluginApiVersion',
      'hostVersionRange',
      'trustLevel',
      'runtime',
      'entry',
      'permissions',
      'capabilities',
      'contributes',
      'nativeUi',
    ],
    properties: {
      schemaVersion: { const: '1.1' },
      id: { type: 'string', pattern: '^[a-z0-9][a-z0-9.-]*$' },
      name: text,
      version: text,
      displayName: text,
      pluginApiVersion: text,
      hostVersionRange: text,
      trustLevel: { const: 'trusted' },
      runtime: { const: 'native-ui' },
      entry: { type: 'object', maxProperties: 0 },
      nativeUi: {
        type: 'object',
        required: ['backend', 'protocolVersion', 'tokensVersion', 'entry', 'windows'],
        properties: {
          backend: { enum: backends },
          protocolVersion: { const: 1 },
          tokensVersion: { pattern: '^1[.]\\d+[.]\\d+$' },
          entry: {
            type: 'object',
            minProperties: 1,
            propertyNames: { enum: ['win32', 'linux', 'darwin'] },
            additionalProperties: { type: 'string', pattern: '^bin/' },
          },
          windows: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              required: ['id', 'role'],
              properties: {
                id: text,
                role: { enum: ['tool-window', 'desktop-widget', 'overlay'] },
              },
            },
          },
          publicHttpsEndpoints: {
            type: 'array',
            maxItems: 32,
            items: { type: 'string', pattern: '^https://' },
          },
        },
      },
      permissions: {
        type: 'array',
        contains: { const: 'ui.native-window' },
        items: { enum: nativePermissions },
        uniqueItems: true,
      },
      capabilities: { type: 'array' },
      contributes: { type: 'object', properties: {
        extensions: contributionSchemas.extensions,
        commands: contributionSchemas.commands,
        desktopWidgets: desktopWidgetsSchema(true),
      } },
      activationEvents: { type: 'array', items: text },
      dev: false,
      devServer: false,
      uiUrl: false,
      workerUrl: false,
      nativeEntry: false,
      sessionToken: false,
    },
  };
}
