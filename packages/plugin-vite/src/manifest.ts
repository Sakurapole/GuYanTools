import fs from 'node:fs/promises';
import path from 'node:path';
import {
  POOLED_WORKER_ENTRY,
  validateAutoHotkey,
  validateBundledProcesses,
  validateCapabilityDeclarations,
  validateCapabilityDependencies,
  validateBrowserContributions,
  validateActivationPolicy,
  validateCommandBindings,
  validatePluginSettings,
  validateWorkerProtocol,
  validateWidgetContributions,
  validateStartupAnimationContributions,
  validateDesktopWidgetContributions,
} from '@guyantools/plugin-sdk';

const DEV_FIELDS = ['dev', 'devServer', 'uiUrl', 'workerUrl', 'sessionToken'] as const;

export function validateProductionManifest(
  manifest: unknown
): asserts manifest is Record<string, any> {
  if (!manifest || typeof manifest !== 'object')
    throw new Error('PLUGIN_MANIFEST_INVALID: manifest must be an object');
  const value = manifest as Record<string, any>;
  if (value.trustLevel !== undefined && value.trustLevel !== 'sandboxed')
    throw new Error('PLUGIN_TRUST_UNSUPPORTED: third-party plugins must be sandboxed');
  // The Vite pipeline is only for sandboxed JS workers. The native CLI uses Cargo.
  if (
    value.runtime !== 'worker' ||
    value.workerRuntime !== 'pooled' ||
    value.executionApiVersion !== 1
  )
    throw new Error(
      'PLUGIN_RUNTIME_INCOMPATIBLE: expected runtime=worker, workerRuntime=pooled and executionApiVersion=1'
    );
  validateWorkerProtocol(value);
  if (typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/.test(value.id))
    throw new Error('PLUGIN_MANIFEST_INVALID: invalid id');
  if (value.nativeUi !== undefined) throw new Error('PLUGIN_RUNTIME_INCOMPATIBLE: nativeUi');
  validateBundledProcesses(value);
  validateAutoHotkey(value);
  rejectLegacySurface(value);
  rejectLegacySurface(value.ui);
  rejectLegacySurface(value.contributes);
  validateActivationPolicy(manifest);
  validateCapabilityDeclarations(value.capabilities ?? [], value.id);
  validateCapabilityDependencies(value.dependencies);
  validatePluginSettings(value.settings);
  const allowedContributions = new Set([
    'pages',
    'windows',
    'widgets',
    'desktopWidgets',
    'commands',
    'menus',
    'tray',
    'shortcuts',
    'backgroundTasks',
    'events',
    'extensions',
    'quickLaunch',
    'browser',
    'knowledgeEditors',
    'splashAnimations',
  ]);
  if (value.contributes !== undefined) {
    if (
      !value.contributes ||
      typeof value.contributes !== 'object' ||
      Array.isArray(value.contributes)
    )
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: contributes must be an object');
    for (const key of Object.keys(value.contributes))
      if (!allowedContributions.has(key))
        throw new Error(`PLUGIN_CONTRIBUTION_INVALID: contributes.${key} is unsupported`);
    const commands = value.contributes.commands ?? [];
    if (!Array.isArray(commands))
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: commands must be an array');
    const commandIds = new Set<string>();
    for (const command of commands) {
      if (
        typeof command?.id !== 'string' ||
        !command.id.startsWith(`${value.id}.`) ||
        commandIds.has(command.id)
      )
        throw new Error('PLUGIN_CONTRIBUTION_INVALID: invalid or duplicate command');
      commandIds.add(command.id);
    }
    validateCommandBindings(value.id, value.permissions, value.contributes);
    validateBrowserContributions(value.contributes.browser, value.id, value.permissions ?? [], commandIds);
    validateStartupAnimationContributions(
      value.contributes.splashAnimations,
      value.id,
      value.permissions ?? [],
      value.contributes.pages
    );
    validateWidgetContributions(
      value.contributes.widgets,
      commandIds,
      value.permissions,
      new Set((value.contributes.pages ?? []).map((page: any) => page?.id)),
      new Set((value.contributes.windows ?? []).map((window: any) => window?.id))
    );
    validateDesktopWidgetContributions(
      value.contributes.desktopWidgets,
      value.permissions,
      undefined,
      value.id,
      value.contributes.commands
    );
    for (const field of ['menus', 'shortcuts', 'backgroundTasks']) {
      const entries = value.contributes[field] ?? [];
      if (!Array.isArray(entries))
        throw new Error(`PLUGIN_CONTRIBUTION_INVALID: ${field} must be an array`);
      const ids = new Set<string>();
      for (const entry of entries) {
        const id = entry?.id;
        const commandId = field === 'backgroundTasks' ? id : entry?.commandId;
        if (
          typeof id !== 'string' ||
          ids.has(id) ||
          !commandIds.has(commandId) ||
          (field === 'backgroundTasks' &&
            (typeof entry.schedule !== 'string' ||
              !/^every:[1-9]\d*m$/.test(entry.schedule) ||
              entry.event !== undefined))
        )
          throw new Error(`PLUGIN_CONTRIBUTION_INVALID: ${field} references an invalid command`);
        ids.add(id);
      }
    }
    if (
      (value.contributes.backgroundTasks?.length ?? 0) > 0 &&
      (!value.permissions?.includes('background.run') ||
        !value.permissions?.includes('commands.execute'))
    )
      throw new Error(
        'PLUGIN_PERMISSION_INVALID: backgroundTasks require background.run and commands.execute'
      );
    for (const page of value.contributes.pages ?? []) {
      rejectLegacySurface(page);
      if (['html', 'iframe', 'custom'].includes(page.render))
        throw new Error('PLUGIN_RUNTIME_INCOMPATIBLE: unsupported page renderer');
    }
    for (const widget of value.contributes.widgets ?? []) rejectLegacySurface(widget);
    if (value.contributes.knowledgeEditors !== undefined) {
      if (!Array.isArray(value.contributes.knowledgeEditors))
        throw new Error('PLUGIN_KNOWLEDGE_EDITOR_INVALID: knowledgeEditors must be an array');
      for (const editor of value.contributes.knowledgeEditors) rejectLegacySurface(editor);
    }
  }
  for (const field of DEV_FIELDS)
    if (field in value)
      throw new Error(`PLUGIN_MANIFEST_DEV_FIELD: ${field} is not allowed in production`);
}

function rejectLegacySurface(surface: unknown) {
  if (!surface || typeof surface !== 'object') return;
  for (const key of Object.keys(surface)) {
    if (/^(?:iframe|html)(?:url|entry|path|src)?$/i.test(key))
      throw new Error('PLUGIN_RUNTIME_INCOMPATIBLE: unsupported surface field ' + key);
  }
}

export async function copyProductionManifest(
  manifestPath: string,
  outDir: string,
  entries?: { ui?: never; worker?: string }
) {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  validateProductionManifest(manifest);
  if (entries)
    validateProductionManifest({ ...manifest, entry: { ...manifest.entry, ...entries } });
  if (!(await fs.lstat(path.join(outDir, 'worker.js')).catch(() => undefined))?.isFile())
    throw new Error('PLUGIN_BUILD_ENTRY_MISSING: ' + POOLED_WORKER_ENTRY);
  await fs.writeFile(
    path.join(outDir, 'guyantools.plugin.json'),
    JSON.stringify(manifest, null, 2) + '\n'
  );
}
