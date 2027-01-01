import { createHash } from 'node:crypto';
import {
  POOLED_BUNDLE_INDEX,
  POOLED_WORKER_ENTRY,
  resolveActivationEvents,
  verifyPooledBundleIndex,
  validateAutoHotkey,
  validateBundledProcesses,
  validateCapabilityDeclarations,
  validateCapabilityDependencies,
  validateActivationPolicy,
  validateCommandBindings,
  validatePluginSettings,
  validateRemoteWidgetRuntime,
  validateNativeUi,
  validateNativeCoreDeclaration,
  validateBrowserContributions,
  validateStartupAnimationContributions,
  validateDesktopWidgetContributions,
} from '@guyantools/plugin-sdk';
import fs from 'fs-extra';
import path from 'path';
import type {
  PluginManifest,
  PluginBackgroundTaskContribution,
  PluginKnowledgeEditorCapability,
  PluginKnowledgeEditorFormatCapability,
  PluginKnowledgeEditorContribution,
  PluginPermission,
  PluginRuntimeKind,
  PluginTrustLevel,
  ResolvedPluginEntryPaths,
} from '@/contracts/plugin_host';
import { PLUGIN_UI_TOKENS_VERSION } from './theme_bridge';
import { readAutoHotkeyScript } from './services/autohotkey_script';

const DEFAULT_PLUGIN_API_VERSION = '1.0.0';
const DEFAULT_HOST_VERSION_RANGE = '>=1.0.0';
const DEFAULT_UI_API_VERSION = '1.0.0';

type PackageJsonLike = {
  name?: string;
  version?: string;
  description?: string;
  main?: string;
  guyanToolsPlugin?: Partial<PluginManifest> & { entry?: string | PluginManifest['entry'] };
};

function ensureArray<T>(value: T[] | undefined) {
  return Array.isArray(value) ? value : [];
}

const VALID_PERMISSIONS = new Set<PluginPermission>([
  'workspace.read',
  'data.user.read',
  'data.project.read',
  'data.project.write',
  'knowledge.read',
  'knowledge.write',
  'todo.read',
  'todo.write',
  'data.settings.read',
  'data.settings.write',
  'storage.self',
  'navigation.open',
  'ui.contribute',
  'ui.tray',
  'ui.main-window',
  'ui.native-window',
  'process.execute',
  'autohotkey.execute',
  'native.execute',
  'commands.execute',
  'system.dialog',
  'system.clipboard',
  'system.notifications',
  'system.metrics.read',
  'desktop.instances.manage',
  'system.shortcuts',
  'background.resident',
  'settings.self',
  'background.run',
  'network.fetch',
  'network.unrestricted',
  'downloads.manage',
  'jobs.manage',
  'files.read',
  'files.write',
  'tools.ffmpeg',
  'media.playback',
  'media.preview',
  'media.transcode',
  'media.tag',
  'secrets.self',
  'observability.logs',
  'models.execute',
  'android.devices.read',
  'android.sessions.read',
  'android.sessions.control',
  'android.audio.playback',
  'android.otg.control',
  'android.fastboot.read',
  'android.fastboot.reboot',
  'browser.page.read',
  'browser.selection.read',
  'browser.link.read',
  'browser.downloads.read',
  'browser.downloads.takeover',
]);

const VALID_KNOWLEDGE_EDITOR_CAPABILITIES = new Set<PluginKnowledgeEditorCapability>([
  'open',
  'edit',
  'save',
  'export',
  'derive',
]);
const VALID_KNOWLEDGE_EDITOR_FORMAT_CAPABILITIES = new Set<PluginKnowledgeEditorFormatCapability>([
  'open',
  'preview',
  'import',
  'export',
]);

function fail(code: string, message: string): never {
  throw new Error(`${code}: ${message}`);
}

function validateKnowledgeEditors(
  contributions: NonNullable<PluginManifest['contributes']>,
  manifest: Partial<PluginManifest>
) {
  const editors = contributions.knowledgeEditors ?? [];
  if (!Array.isArray(editors))
    fail('PLUGIN_KNOWLEDGE_EDITOR_INVALID', 'knowledgeEditors must be an array');
  const pages = new Set((contributions.pages ?? []).map((page) => page?.id));
  const editorIds = new Set<string>();
  for (const editor of editors as PluginKnowledgeEditorContribution[]) {
    if (
      !editor ||
      typeof editor !== 'object' ||
      typeof editor.id !== 'string' ||
      !/^[a-z0-9][a-z0-9.-]*$/.test(editor.id) ||
      editorIds.has(editor.id) ||
      typeof editor.title !== 'string' ||
      typeof editor.pageId !== 'string' ||
      !pages.has(editor.pageId) ||
      typeof editor.workerRequired !== 'boolean' ||
      !Array.isArray(editor.formats) ||
      !Array.isArray(editor.capabilities) ||
      !editor.capabilities.includes('open')
    )
      fail('PLUGIN_KNOWLEDGE_EDITOR_INVALID', 'invalid editor declaration');
    editorIds.add(editor.id);
    if (editor.workerRequired && !manifest.entry?.worker)
      fail('PLUGIN_KNOWLEDGE_EDITOR_INVALID', 'workerRequired editors require entry.worker');
    const capabilities = new Set(editor.capabilities);
    if (
      [...capabilities].some((capability) => !VALID_KNOWLEDGE_EDITOR_CAPABILITIES.has(capability))
    )
      fail('PLUGIN_KNOWLEDGE_EDITOR_INVALID', 'unsupported editor capability');
    if (
      (capabilities.has('edit') || capabilities.has('save')) &&
      (!manifest.permissions?.includes('files.read') ||
        !manifest.permissions?.includes('files.write'))
    )
      fail('PLUGIN_KNOWLEDGE_EDITOR_INVALID', 'editing requires files.read and files.write');
    const formatIds = new Set<string>();
    for (const format of editor.formats) {
      if (
        !format ||
        typeof format !== 'object' ||
        typeof format.id !== 'string' ||
        !/^[a-z0-9][a-z0-9.-]*$/.test(format.id) ||
        formatIds.has(format.id) ||
        typeof format.displayName !== 'string' ||
        !Array.isArray(format.extensions) ||
        format.extensions.length === 0 ||
        format.extensions.some(
          (extension) =>
            typeof extension !== 'string' ||
            !/^[.][a-z0-9][a-z0-9.-]*$/.test(extension) ||
            extension !== extension.toLowerCase()
        ) ||
        (format.mimeTypes !== undefined &&
          (!Array.isArray(format.mimeTypes) ||
            format.mimeTypes.some((mime) => typeof mime !== 'string' || mime.trim().length === 0))) ||
        (format.capabilities !== undefined &&
          (!Array.isArray(format.capabilities) ||
            format.capabilities.length === 0 ||
            new Set(format.capabilities).size !== format.capabilities.length ||
            format.capabilities.some(
              (capability) => !VALID_KNOWLEDGE_EDITOR_FORMAT_CAPABILITIES.has(capability)
            )))
      )
        fail('PLUGIN_KNOWLEDGE_EDITOR_INVALID', 'invalid format declaration');
      formatIds.add(format.id);
    }
  }
}

function validatePageOpenModes(contributions: NonNullable<PluginManifest['contributes']>) {
  const pages = contributions.pages ?? [];
  const windows = contributions.windows ?? [];
  for (const page of pages) {
    if (page.openMode !== undefined && !['main', 'window', 'both'].includes(page.openMode))
      fail('PLUGIN_CONTRIBUTION_INVALID', 'pages.openMode is invalid');
    if (page.openMode === 'main' && windows.some((window) => window.pageId === page.id))
      fail('PLUGIN_CONTRIBUTION_INVALID', 'main-only pages cannot declare a standalone window');
    if (
      (page.openMode === 'window' || page.openMode === 'both') &&
      !windows.some((window) => window.pageId === page.id)
    )
      fail(
        'PLUGIN_CONTRIBUTION_INVALID',
        'window pages require a matching contributes.windows entry'
      );
  }
}

export function validatePluginManifest(
  input: unknown,
  options: { allowTrustedNative?: boolean } = {}
): asserts input is PluginManifest {
  if (!input || typeof input !== 'object') {
    fail('PLUGIN_MANIFEST_INVALID', 'manifest must be an object');
  }

  const manifest = input as Partial<PluginManifest>;
  const contributions = manifest.contributes;
  if (contributions !== undefined) {
    if (!contributions || typeof contributions !== 'object' || Array.isArray(contributions)) {
      fail('PLUGIN_CONTRIBUTION_INVALID', 'contributes must be an object');
    }
    const allowed = new Set([
      'pages',
      'windows',
      'widgets',
      'desktopWidgets',
      'commands',
      'menus',
      'shortcuts',
      'backgroundTasks',
      'events',
      'quickLaunch',
      'extensions',
      'knowledgeEditors',
      'tray',
      'browser',
      'splashAnimations',
    ]);
    for (const key of Object.keys(contributions)) {
      if (!allowed.has(key))
        fail('PLUGIN_CONTRIBUTION_INVALID', `contributes.${key} is unsupported`);
    }
    const commands = contributions.commands ?? [];
    if (!Array.isArray(commands))
      fail('PLUGIN_CONTRIBUTION_INVALID', 'contributes.commands must be an array');
    const commandIds = new Set<string>();
    for (const command of commands) {
      if (
        !command ||
        typeof command.id !== 'string' ||
        !command.id.startsWith(`${manifest.id}.`) ||
        commandIds.has(command.id)
      ) {
        fail(
          'PLUGIN_CONTRIBUTION_INVALID',
          'contributes.commands contains an invalid or duplicate id'
        );
      }
      commandIds.add(command.id);
    }
    validateCommandBindings(manifest.id, manifest.permissions, contributions);
    if (
      manifest.workerRuntime !== 'pooled' &&
      contributions.splashAnimations?.some((item) => item.editorPageId !== undefined)
    )
      fail('PLUGIN_CONTRIBUTION_INVALID', 'splash editors require a pooled Remote UI page');
    validateStartupAnimationContributions(
      contributions.splashAnimations,
      manifest.id,
      manifest.permissions ?? [],
      contributions.pages
    );
    validateBrowserContributions(
      contributions.browser,
      manifest.id,
      manifest.permissions ?? [],
      commandIds
    );
    validatePageOpenModes(contributions);
    validateDesktopWidgetContributions(
      contributions.desktopWidgets,
      manifest.permissions,
      manifest.nativeUi?.windows,
      manifest.id,
      contributions.commands
    );
    for (const field of ['menus', 'shortcuts', 'backgroundTasks'] as const) {
      const entries = contributions[field] ?? [];
      if (!Array.isArray(entries))
        fail('PLUGIN_CONTRIBUTION_INVALID', `contributes.${field} must be an array`);
      const ids = new Set<string>();
      for (const entry of entries) {
        const id = entry?.id;
        const commandId =
          field === 'backgroundTasks'
            ? id
            : entry && 'commandId' in entry
              ? entry.commandId
              : undefined;
        const backgroundTask =
          field === 'backgroundTasks' ? (entry as PluginBackgroundTaskContribution) : undefined;
        if (
          typeof id !== 'string' ||
          ids.has(id) ||
          !commandIds.has(commandId ?? '') ||
          (backgroundTask !== undefined &&
            (typeof backgroundTask.schedule !== 'string' ||
              !/^every:[1-9]\d*m$/.test(backgroundTask.schedule) ||
              backgroundTask.event !== undefined))
        ) {
          fail('PLUGIN_CONTRIBUTION_INVALID', `contributes.${field} references an invalid command`);
        }
        ids.add(id);
      }
    }
    if (
      (contributions.backgroundTasks?.length ?? 0) > 0 &&
      (!manifest.permissions?.includes('background.run') ||
        !manifest.permissions?.includes('commands.execute'))
    ) {
      fail(
        'PLUGIN_PERMISSION_INVALID',
        'backgroundTasks require background.run and commands.execute'
      );
    }
    validateKnowledgeEditors(contributions, manifest);
  }
  if (typeof manifest.id !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/.test(manifest.id)) {
    fail('PLUGIN_MANIFEST_INVALID', 'id must contain lowercase letters, numbers, dots, or hyphens');
  }

  const isNativeRuntime = manifest.runtime === 'native-ui';
  if (
    isNativeRuntime &&
    (manifest.trustLevel !== 'trusted' || options.allowTrustedNative !== true)
  ) {
    fail('PLUGIN_NATIVE_UI_INVALID', 'native UI requires trusted runtime authorization');
  }
  if (!isNativeRuntime && manifest.trustLevel !== 'sandboxed') {
    fail('PLUGIN_TRUST_UNSUPPORTED', 'market plugins must use sandboxed trust level');
  }

  if (
    !['1.0', '1.1'].includes(manifest.schemaVersion ?? '') ||
    typeof manifest.version !== 'string'
  ) {
    fail('PLUGIN_MANIFEST_INVALID', 'schemaVersion and version are required');
  }

  for (const field of ['dev', 'devServer', 'uiUrl', 'workerUrl', 'sessionToken', 'nativeEntry']) {
    if (field in manifest) {
      fail('PLUGIN_MANIFEST_DEV_FIELD', `${field} is only valid for local development sessions`);
    }
  }

  if (manifest.ui !== undefined) {
    if (
      !manifest.ui ||
      manifest.ui.theme !== 'guyantools' ||
      typeof manifest.ui.components !== 'string' ||
      manifest.ui.components.length === 0 ||
      (manifest.ui.showDevToolsButton !== undefined &&
        typeof manifest.ui.showDevToolsButton !== 'boolean')
    ) {
      fail('PLUGIN_UI_INVALID', 'ui must declare the guyantools theme and components package');
    }
    if (typeof manifest.uiApiVersion !== 'string') {
      fail('PLUGIN_UI_API_VERSION_REQUIRED', 'uiApiVersion is required when ui is declared');
    }
  }

  if (
    !Array.isArray(manifest.permissions) ||
    manifest.permissions.some(
      (permission) => !VALID_PERMISSIONS.has(permission as PluginPermission)
    )
  ) {
    fail('PLUGIN_PERMISSION_UNKNOWN', 'permissions must use the host allowlist');
  }

  validateBundledProcesses(manifest);
  validateAutoHotkey(manifest);
  if (manifest.nativeCore !== undefined) {
    validateNativeCoreDeclaration(manifest.nativeCore);
    if (manifest.runtime !== 'worker' || manifest.workerRuntime !== 'pooled') {
      fail('PLUGIN_NATIVE_CORE_RUNTIME_INVALID', 'nativeCore requires pooled worker runtime');
    }
    if (!manifest.permissions.includes('native.execute')) {
      fail('PLUGIN_PERMISSION_INVALID', 'nativeCore requires native.execute');
    }
  } else if (manifest.permissions.includes('native.execute')) {
    fail('PLUGIN_NATIVE_CORE_INVALID', 'native.execute requires nativeCore');
  }
  if (!Array.isArray(manifest.capabilities)) {
    fail(
      'PLUGIN_CAPABILITIES_REQUIRED',
      'capabilities must be declared separately from permissions'
    );
  }

  if (manifest.modelRuntime !== undefined) {
    const model = manifest.modelRuntime;
    const entryValid =
      typeof model.entry === 'string' &&
      model.entry.endsWith('.py') &&
      !path.isAbsolute(model.entry) &&
      !path.win32.isAbsolute(model.entry) &&
      !model.entry.split(/[\\/]/).includes('..') &&
      !/^[a-z][a-z\d+.-]*:/i.test(model.entry);
    const groups = model.dependencies;
    const dependenciesValid =
      groups &&
      (['common', 'cpu', 'cuda'] as const).every(
        (group) =>
          Array.isArray(groups[group]) &&
          groups[group].every(
            (item: string) =>
              typeof item === 'string' &&
              /^[a-zA-Z][a-zA-Z0-9_.-]*(?:[<>=!~]=?[a-zA-Z0-9.*+-]+)?$/.test(item)
          )
      );
    const indexesValid =
      !groups?.indexUrls ||
      (typeof groups.indexUrls === 'object' &&
        Object.values(groups.indexUrls).every(
          (url) => typeof url === 'string' && /^https:\/\/[^\s]+$/.test(url)
        ));
    const profilesValid =
      !groups?.profiles ||
      (Array.isArray(groups.profiles) &&
        groups.profiles.length > 0 &&
        groups.profiles.length <= 20 &&
        groups.profiles.every(
          (item) =>
            item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            /^[a-z0-9][a-z0-9.-]*$/.test(item.id) &&
            typeof item.label === 'string' &&
            item.label.length <= 100 &&
            ['cpu', 'cuda'].includes(item.device) &&
            (item.device === 'cpu' ||
              (typeof item.cudaVersion === 'string' && /^\d+\.\d+$/.test(item.cudaVersion))) &&
            Array.isArray(item.packages) &&
            item.packages.length > 0 &&
            item.packages.every(
              (packageName) =>
                typeof packageName === 'string' &&
                /^[a-zA-Z][a-zA-Z0-9_.-]*(?:==[a-zA-Z0-9.*+-]+)?$/.test(packageName)
            ) &&
            typeof item.indexUrl === 'string' &&
            /^https:\/\/[^\s]+$/.test(item.indexUrl) &&
            !new URL(item.indexUrl).username &&
            !new URL(item.indexUrl).password
        ) &&
        new Set(groups.profiles.map((item) => item.id)).size === groups.profiles.length);
    if (
      typeof model.pythonVersion !== 'string' ||
      !/^3\.(9|10|11|12|13|14)$/.test(model.pythonVersion) ||
      !entryValid ||
      !dependenciesValid ||
      !indexesValid ||
      !profilesValid ||
      groups.cpu.length === 0 ||
      groups.cuda.length === 0 ||
      !manifest.permissions.includes('models.execute')
    ) {
      fail(
        'PLUGIN_MODEL_RUNTIME_INVALID',
        'model runtime requires a safe Python entry, dependency groups and models.execute'
      );
    }
  }

  validateCapabilityDeclarations(manifest.capabilities, manifest.id);
  validateCapabilityDependencies(manifest.dependencies);
  const capabilityIds = new Set<string>();
  for (const capability of manifest.capabilities) {
    if (
      !capability ||
      typeof capability !== 'object' ||
      typeof capability.id !== 'string' ||
      !/^[a-z0-9][a-z0-9.-]*$/.test(capability.id)
    ) {
      fail('PLUGIN_CAPABILITY_INVALID', 'capability id is invalid');
    }
    if (capabilityIds.has(capability.id)) {
      fail('PLUGIN_CAPABILITY_INVALID', `duplicate capability id: ${capability.id}`);
    }
    capabilityIds.add(capability.id);
    if (
      !Array.isArray(capability.operations) ||
      capability.operations.length === 0 ||
      capability.operations.some(
        (operation) => typeof operation !== 'string' || operation.length === 0
      )
    ) {
      fail(
        'PLUGIN_CAPABILITY_INVALID',
        `capability ${capability.id} has invalid kind or operations`
      );
    }
    if (capability.match !== undefined) {
      const match = capability.match;
      if (!match || typeof match !== 'object') {
        fail('PLUGIN_CAPABILITY_INVALID', `capability ${capability.id} has an invalid match`);
      }
      if (
        match.hosts !== undefined &&
        (!Array.isArray(match.hosts) ||
          match.hosts.some(
            (host) => typeof host !== 'string' || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)
          ))
      ) {
        fail('PLUGIN_CAPABILITY_INVALID', `capability ${capability.id} has invalid host matches`);
      }
      if (
        match.schemes !== undefined &&
        (!Array.isArray(match.schemes) ||
          match.schemes.some(
            (scheme) => typeof scheme !== 'string' || !/^[a-z][a-z0-9+.-]*$/i.test(scheme)
          ))
      ) {
        fail('PLUGIN_CAPABILITY_INVALID', `capability ${capability.id} has invalid scheme matches`);
      }
      if (
        match.mimeTypes !== undefined &&
        (!Array.isArray(match.mimeTypes) ||
          match.mimeTypes.some(
            (mimeType) => typeof mimeType !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(mimeType)
          ))
      ) {
        fail(
          'PLUGIN_CAPABILITY_INVALID',
          `capability ${capability.id} has invalid mime type matches`
        );
      }
    }
  }

  const pooled = manifest.workerRuntime === 'pooled';
  const entry = manifest.entry;
  if (!entry || typeof entry !== 'object') {
    fail('PLUGIN_ENTRY_INVALID', 'entry must declare ui and/or worker paths');
  }
  if (manifest.runtime === 'ui' && typeof entry.ui !== 'string') {
    fail('PLUGIN_ENTRY_INVALID', 'ui runtime requires entry.ui');
  }
  if (manifest.runtime === 'worker' && typeof entry.worker !== 'string') {
    fail('PLUGIN_ENTRY_INVALID', 'worker runtime requires entry.worker');
  }
  if (
    manifest.runtime === 'hybrid' &&
    !pooled &&
    (typeof entry.ui !== 'string' || typeof entry.worker !== 'string')
  ) {
    fail('PLUGIN_ENTRY_INVALID', 'hybrid runtime requires entry.ui and entry.worker');
  }
  if (
    manifest.contributes?.windows?.length &&
    !['ui', 'worker', 'hybrid'].includes(manifest.runtime ?? '')
  ) {
    fail('PLUGIN_RUNTIME_INVALID', 'contributes.windows requires a UI-capable plugin runtime');
  }
  if (!['ui', 'worker', 'hybrid', 'native-ui'].includes(manifest.runtime ?? '')) {
    fail('PLUGIN_RUNTIME_INVALID', 'runtime must be ui, worker, hybrid, or native-ui');
  }
  if (manifest.runtime === 'native-ui') {
    const nativeUi = manifest.nativeUi;
    validateNativeUi(nativeUi, PLUGIN_UI_TOKENS_VERSION);
    if (!manifest.permissions?.includes('ui.native-window')) {
      fail('PLUGIN_PERMISSION_INVALID', 'native runtimes require ui.native-window');
    }
  } else if (manifest.nativeUi !== undefined) {
    fail('PLUGIN_NATIVE_UI_INVALID', 'nativeUi requires native-ui runtime');
  }
  if (!pooled && typeof entry.worker === 'string' && !/\.html?$/i.test(entry.worker)) {
    fail('PLUGIN_ENTRY_INVALID', 'entry.worker must be a sandboxed HTML document');
  }

  validateActivationPolicy(manifest);
  validatePluginSettings(manifest.settings);
  if (manifest.settings !== undefined) {
    if (
      !manifest.settings ||
      typeof manifest.settings !== 'object' ||
      Array.isArray(manifest.settings)
    ) {
      fail('PLUGIN_SETTINGS_INVALID', 'settings must be an object schema map');
    }
    for (const [key, schema] of Object.entries(manifest.settings)) {
      if (!/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(key)) {
        fail('PLUGIN_SETTINGS_INVALID', `settings key is invalid: ${key}`);
      }
      if (!schema || typeof schema !== 'object') {
        fail('PLUGIN_SETTINGS_INVALID', `settings.${key} must be an object`);
      }
      if (!['string', 'number', 'boolean', 'select'].includes(schema.type)) {
        fail('PLUGIN_SETTINGS_INVALID', `settings.${key}.type is invalid`);
      }
      if (typeof schema.title !== 'string' || schema.title.length === 0) {
        fail('PLUGIN_SETTINGS_INVALID', `settings.${key}.title is required`);
      }
      if (
        schema.type === 'select' &&
        (!Array.isArray(schema.options) || schema.options.length === 0)
      ) {
        fail('PLUGIN_SETTINGS_INVALID', `settings.${key}.options is required for select`);
      }
    }
  }

  if (manifest.dependencies !== undefined) {
    if (!Array.isArray(manifest.dependencies)) {
      fail('PLUGIN_DEPENDENCY_INVALID', 'dependencies must be an array');
    }
    for (const dependency of manifest.dependencies) {
      if (!dependency || typeof dependency !== 'object') {
        fail('PLUGIN_DEPENDENCY_INVALID', 'dependency must be an object');
      }
      if (
        typeof dependency.capability !== 'string' ||
        !/^[a-z0-9][a-z0-9.-]*$/i.test(dependency.capability)
      ) {
        fail('PLUGIN_DEPENDENCY_INVALID', 'dependency.capability is invalid');
      }
    }
  }

  // All sandboxed JavaScript plugins now use one execution contract. Legacy UI/HTML
  // workers remain incompatible. Knowledge editor contributions are valid when they
  // are backed by this pooled worker contract and mounted through Remote UI.
  const nativeRuntime = manifest.runtime === 'native-ui';
  if (
    !nativeRuntime &&
    (manifest.runtime !== 'worker' ||
      manifest.workerRuntime !== 'pooled' ||
      manifest.executionApiVersion !== 1 ||
      !manifest.entry?.worker ||
      Object.keys(manifest.entry).some((key) => key !== 'worker'))
  ) {
    fail('PLUGIN_RUNTIME_INCOMPATIBLE', 'JavaScript plugins must use pooled Worker and Remote UI');
  }
  validateRemoteWidgetRuntime(manifest);
}

function normalizeEntry(
  input: Partial<PluginManifest> & { entry?: string | PluginManifest['entry'] },
  packageJson?: PackageJsonLike
): PluginManifest['entry'] {
  const rawEntry = input.entry ?? packageJson?.main ?? 'index.html';
  if (typeof rawEntry === 'string') {
    return { ui: rawEntry };
  }
  return rawEntry;
}

function toManifestShape(
  input: Partial<PluginManifest> & { entry?: string | PluginManifest['entry'] },
  packageJson?: PackageJsonLike
): PluginManifest {
  const name = input.name ?? packageJson?.name ?? input.id ?? 'unknown-plugin';
  const entry = normalizeEntry(input, packageJson);

  return {
    schemaVersion: input.schemaVersion ?? '1.0',
    id: input.id ?? name,
    name,
    version: input.version ?? packageJson?.version ?? '0.0.0',
    displayName: input.displayName ?? name,
    description: input.description ?? packageJson?.description ?? '',
    pluginApiVersion: input.pluginApiVersion ?? DEFAULT_PLUGIN_API_VERSION,
    ...(input.uiApiVersion || input.ui
      ? {
          uiApiVersion: input.uiApiVersion ?? DEFAULT_UI_API_VERSION,
          ...(input.ui ? { ui: input.ui } : {}),
        }
      : {}),
    hostVersionRange: input.hostVersionRange ?? DEFAULT_HOST_VERSION_RANGE,
    trustLevel: (input.trustLevel ?? 'sandboxed') as PluginTrustLevel,
    runtime: (input.runtime ?? 'ui') as PluginRuntimeKind,
    ...(input.workerRuntime !== undefined ? { workerRuntime: input.workerRuntime } : {}),
    ...(input.executionApiVersion !== undefined
      ? { executionApiVersion: input.executionApiVersion }
      : {}),
    entry,
    ...(input.activationEvents !== undefined ? { activationEvents: input.activationEvents } : {}),
    ...(input.keepAlive !== undefined ? { keepAlive: input.keepAlive } : {}),
    ...(input.idleTimeoutMs !== undefined ? { idleTimeoutMs: input.idleTimeoutMs } : {}),
    permissions: ensureArray(input.permissions) as PluginPermission[],
    capabilities: ensureArray(input.capabilities),
    contributes: input.contributes ?? {},
    ...(input.settings ? { settings: input.settings } : {}),
    ...(input.modelRuntime ? { modelRuntime: input.modelRuntime } : {}),
    ...(input.bundledProcesses !== undefined ? { bundledProcesses: input.bundledProcesses } : {}),
    ...(input.autoHotkey !== undefined ? { autoHotkey: input.autoHotkey } : {}),
    ...(input.nativeUi ? { nativeUi: input.nativeUi } : {}),
    ...(input.nativeCore ? { nativeCore: input.nativeCore } : {}),
    ...(input.dependencies ? { dependencies: input.dependencies } : {}),
  };
}

export class PluginManifestResolver {
  async resolveFromDirectory(
    directoryPath: string,
    options: { allowTrustedNative?: boolean } = {}
  ): Promise<{ manifest: PluginManifest; resolvedEntryPaths: ResolvedPluginEntryPaths }> {
    const pluginJsonPath = path.join(directoryPath, 'guyantools.plugin.json');
    const legacyPluginJsonPath = path.join(directoryPath, 'plugin.json');
    const packageJsonPath = path.join(directoryPath, 'package.json');

    let manifestSource: Partial<PluginManifest> | null = null;
    let packageJson: PackageJsonLike | undefined;

    if (await fs.pathExists(pluginJsonPath)) {
      manifestSource = await fs.readJSON(pluginJsonPath);
    } else if (await fs.pathExists(legacyPluginJsonPath)) {
      manifestSource = await fs.readJSON(legacyPluginJsonPath);
    }

    if (await fs.pathExists(packageJsonPath)) {
      packageJson = await fs.readJSON(packageJsonPath);
      if (!manifestSource && packageJson.guyanToolsPlugin) {
        manifestSource = packageJson.guyanToolsPlugin;
      }
    }

    if (!manifestSource) {
      if (!packageJson) {
        throw new Error(`No plugin manifest found in ${directoryPath}`);
      }

      manifestSource = {
        id: packageJson.name,
        name: packageJson.name,
        version: packageJson.version,
        displayName: packageJson.name,
        description: packageJson.description,
        entry: { ui: packageJson.main ?? 'index.html' },
      };
    }

    if (manifestSource.workerRuntime === 'pooled') {
      for (const field of ['dev', 'devServer', 'workerUrl', 'uiUrl', 'isolation']) {
        if (field in manifestSource)
          fail('PLUGIN_RUNTIME_INVALID', 'pooled cannot declare ' + field);
      }
    }
    if (manifestSource.runtime === 'native-ui') {
      for (const key of ['dev', 'devServer', 'uiUrl', 'workerUrl', 'sessionToken', 'nativeEntry']) {
        if (key in manifestSource)
          fail('PLUGIN_MANIFEST_DEV_FIELD', key + ' is only valid for development sessions');
      }
    }
    const manifest = toManifestShape(manifestSource, packageJson);
    validatePluginManifest(manifest, options);
    if (manifest.workerRuntime === 'pooled' && manifest.activationEvents === undefined)
      manifest.activationEvents = resolveActivationEvents(manifest)?.slice();
    const resolvedEntryPaths = await this.resolveEntryPaths(directoryPath, manifest);
    return { manifest, resolvedEntryPaths };
  }

  async resolveEntryPaths(directoryPath: string, manifest: PluginManifest) {
    const resolvedEntryPaths: ResolvedPluginEntryPaths = {};
    const rootPath = path.resolve(directoryPath);
    const rootPrefix = `${rootPath}${path.sep}`;
    const realRoot = await fs.realpath(rootPath);
    const checkEntry = async (kind: string, relativeEntry: string) => {
      const field = manifest.id + ' ' + kind + ': ';
      const resolvedEntryPath = path.resolve(rootPath, relativeEntry);
      if (resolvedEntryPath !== rootPath && !resolvedEntryPath.startsWith(rootPrefix)) {
        fail('PLUGIN_ENTRY_INVALID', field + 'escapes the plugin directory');
      }
      if (!(await fs.pathExists(resolvedEntryPath))) {
        fail('PLUGIN_ENTRY_MISSING', field + 'Plugin entry not found: ' + resolvedEntryPath);
      }
      let parent = rootPath;
      for (const segment of path
        .relative(rootPath, resolvedEntryPath)
        .split(path.sep)
        .slice(0, -1)) {
        parent = path.join(parent, segment);
        if ((await fs.lstat(parent)).isSymbolicLink())
          fail('PLUGIN_ENTRY_INVALID', field + 'entry has a symbolic link parent');
      }
      const entryStats = await fs.lstat(resolvedEntryPath);
      if (entryStats.isSymbolicLink()) {
        fail(
          'PLUGIN_ENTRY_INVALID',
          field + 'Plugin entry must not be a symbolic link: ' + resolvedEntryPath
        );
      }
      if (!entryStats.isFile()) {
        fail('PLUGIN_ENTRY_INVALID', field + 'Plugin entry is not a file: ' + resolvedEntryPath);
      }
      const realEntry = await fs.realpath(resolvedEntryPath);
      const realRelative = path.relative(realRoot, realEntry);
      if (
        realRelative === '..' ||
        realRelative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(realRelative)
      ) {
        fail('PLUGIN_ENTRY_INVALID', field + 'escapes the plugin directory through a symlink');
      }
      return resolvedEntryPath;
    };
    for (const [kind, entry] of Object.entries(manifest.entry)) {
      if (entry)
        resolvedEntryPaths[kind as 'ui' | 'worker'] = await checkEntry('entry.' + kind, entry);
    }
    const splashAnimations = manifest.contributes.splashAnimations ?? [];
    if (splashAnimations.length) {
      resolvedEntryPaths.splashAnimations = {};
      for (const contribution of splashAnimations) {
        if (!contribution.entry) continue;
        resolvedEntryPaths.splashAnimations[contribution.id] = await checkEntry(
          'contributes.splashAnimations.' + contribution.id,
          contribution.entry
        );
      }
    }
    if (manifest.workerRuntime === 'pooled') {
      for (const script of Object.values(manifest.autoHotkey?.scripts ?? {}))
        await readAutoHotkeyScript(realRoot, script);
      const worker = await fs.readFile(resolvedEntryPaths.worker!);
      const source = worker.toString('utf8');
      if (/^\s*</.test(source) || !/\bexport\b/.test(source) || !/\bactivate\b/.test(source))
        fail('PLUGIN_ENTRY_INVALID', 'pooled entry.worker must export activate, not HTML');
      // Hand-authored modules may omit build metadata. A supplied index must match the package.
      const contents = await fs.readdir(path.dirname(resolvedEntryPaths.worker!));
      if (contents.includes(path.basename(POOLED_BUNDLE_INDEX))) {
        const index = await checkEntry('bundle', POOLED_BUNDLE_INDEX);
        await verifyPooledBundleIndex(
          await fs.readJson(index),
          manifest.contributes?.widgets,
          async (entry) => {
            const hash = createHash('sha256');
            if (entry === POOLED_WORKER_ENTRY) hash.update(worker);
            else {
              const file = await checkEntry('bundle', entry);
              for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
            }
            return hash.digest('hex');
          },
          manifest.contributes?.desktopWidgets
        );
      }
      if (manifest.nativeCore) {
        const platform =
          process.platform === 'win32'
            ? `win32-${process.arch}-msvc`
            : `${process.platform}-${process.arch}`;
        const artifact =
          manifest.nativeCore.artifacts[platform] ??
          manifest.nativeCore.artifacts[process.platform];
        if (!artifact) fail('PLUGIN_NATIVE_CORE_PLATFORM_UNSUPPORTED', platform);
        const resolvedEntryPath = await checkEntry('nativeCore', artifact.path);
        const digest = createHash('sha256')
          .update(await fs.readFile(resolvedEntryPath))
          .digest('hex');
        if (digest.toLowerCase() !== artifact.sha256.toLowerCase()) {
          fail('PLUGIN_NATIVE_CORE_HASH_MISMATCH', platform);
        }
        resolvedEntryPaths.nativeCore = { [platform]: resolvedEntryPath };
      }
      return resolvedEntryPaths;
    }
    // Widget modules are loaded by the worker and never become host runtime URLs.
    for (const widget of manifest.contributes?.widgets ?? []) {
      if (widget.render === 'remote' || widget.render === 'custom')
        await checkEntry('widgets.' + widget.id + '.entry', widget.entry);
    }
    for (const widget of manifest.contributes?.desktopWidgets ?? []) {
      if (widget.render === 'remote')
        await checkEntry('desktopWidgets.' + widget.id + '.entry', widget.entry!);
    }
    if (manifest.nativeUi) {
      const nativeEntries: Record<string, string> = {};
      for (const [platform, relativeEntry] of Object.entries(manifest.nativeUi.entry)) {
        const resolvedEntryPath = path.resolve(rootPath, relativeEntry);
        if (!resolvedEntryPath.startsWith(rootPrefix)) {
          fail(
            'PLUGIN_NATIVE_UI_INVALID',
            `nativeUi.entry.${platform} escapes the plugin directory`
          );
        }
        if (!(await fs.pathExists(resolvedEntryPath))) {
          throw new Error(`Native runtime entry not found: ${resolvedEntryPath}`);
        }
        const entryStats = await fs.lstat(resolvedEntryPath);
        if (!entryStats.isFile() || entryStats.isSymbolicLink()) {
          fail('PLUGIN_NATIVE_UI_INVALID', `nativeUi.entry.${platform} must be a regular file`);
        }
        const realEntry = await fs.realpath(resolvedEntryPath);
        const realRelative = path.relative(realRoot, realEntry);
        if (
          realRelative === '..' ||
          realRelative.startsWith(`..${path.sep}`) ||
          path.isAbsolute(realRelative)
        ) {
          fail('PLUGIN_NATIVE_UI_INVALID', `nativeUi.entry.${platform} escapes through a symlink`);
        }
        nativeEntries[platform] = resolvedEntryPath;
      }
      resolvedEntryPaths.native = nativeEntries;
    }

    return resolvedEntryPaths;
  }

  async resolveDirectory(inputPath: string) {
    const stats = await fs.stat(inputPath);
    if (stats.isDirectory()) {
      return inputPath;
    }

    if (!['guyantools.plugin.json', 'plugin.json'].includes(path.basename(inputPath))) {
      throw new Error('Local plugin input must be a plugin directory or guyantools.plugin.json');
    }

    return path.dirname(inputPath);
  }

  async resolveFromPath(inputPath: string, options: { allowTrustedNative?: boolean } = {}) {
    return this.resolveFromDirectory(await this.resolveDirectory(inputPath), options);
  }
}
