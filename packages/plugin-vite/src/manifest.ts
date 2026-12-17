import type { PluginWidgetContribution } from '@guyantools/plugin-sdk';
import fs from 'node:fs/promises';
import path from 'node:path';
import { POOLED_WORKER_ENTRY, validateCapabilityDeclarations, validateCapabilityDependencies, validateActivationPolicy, validateCommandBindings, validatePluginSettings, validateRemoteWidgetRuntime } from '@guyantools/plugin-sdk';

const DEV_FIELDS = ['dev', 'devServer', 'uiUrl', 'workerUrl'] as const;

export function validateProductionManifest(
  manifest: unknown
): asserts manifest is Record<string, any> {
  if (!manifest || typeof manifest !== 'object')
    throw new Error('PLUGIN_MANIFEST_INVALID: manifest must be an object');
  const value = manifest as Record<string, any>;
  if (value.trustLevel !== undefined && value.trustLevel !== 'sandboxed')
    throw new Error('PLUGIN_TRUST_UNSUPPORTED: third-party plugins must be sandboxed');
  validateActivationPolicy(manifest);
  validateCapabilityDeclarations(value.capabilities ?? [], value.id);
  validateCapabilityDependencies(value.dependencies);
  validatePluginSettings(value.settings);
  const allowedContributions = new Set([
    'pages', 'widgets', 'commands', 'menus', 'shortcuts', 'backgroundTasks', 'events', 'aiTools', 'extensions', 'quickLaunch', 'knowledgeEditors',
  ]);
  if (value.contributes !== undefined) {
    if (!value.contributes || typeof value.contributes !== 'object' || Array.isArray(value.contributes))
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: contributes must be an object');
    for (const key of Object.keys(value.contributes))
      if (!allowedContributions.has(key))
        throw new Error(`PLUGIN_CONTRIBUTION_INVALID: contributes.${key} is unsupported`);
    const commands = value.contributes.commands ?? [];
    if (!Array.isArray(commands)) throw new Error('PLUGIN_CONTRIBUTION_INVALID: commands must be an array');
    const commandIds = new Set<string>();
    for (const command of commands) {
      if (typeof command?.id !== 'string' || !command.id.startsWith(`${value.id}.`) || commandIds.has(command.id))
        throw new Error('PLUGIN_CONTRIBUTION_INVALID: invalid or duplicate command');
      commandIds.add(command.id);
    }
    validateCommandBindings(value.id, value.permissions, value.contributes);
    for (const field of ['menus', 'shortcuts', 'backgroundTasks']) {
      const entries = value.contributes[field] ?? [];
      if (!Array.isArray(entries)) throw new Error(`PLUGIN_CONTRIBUTION_INVALID: ${field} must be an array`);
      const ids = new Set<string>();
      for (const entry of entries) {
        const id = entry?.id;
        const commandId = field === 'backgroundTasks' ? id : entry?.commandId;
        if (typeof id !== 'string' || ids.has(id) || !commandIds.has(commandId) ||
          (field === 'backgroundTasks' &&
            (typeof entry.schedule !== 'string' || !/^every:[1-9]\d*m$/.test(entry.schedule) || entry.event !== undefined)))
          throw new Error(`PLUGIN_CONTRIBUTION_INVALID: ${field} references an invalid command`);
        ids.add(id);
      }
    }
    if ((value.contributes.backgroundTasks?.length ?? 0) > 0 &&
      (!value.permissions?.includes('background.run') || !value.permissions?.includes('commands.execute')))
      throw new Error('PLUGIN_PERMISSION_INVALID: backgroundTasks require background.run and commands.execute');
    const editors = value.contributes.knowledgeEditors ?? [];
    if (!Array.isArray(editors))
      throw new Error('PLUGIN_KNOWLEDGE_EDITOR_INVALID: knowledgeEditors must be an array');
    const pages = new Set((value.contributes.pages ?? []).map((page: any) => page?.id));
    const editorIds = new Set<string>();
    const capabilities = new Set(['open', 'edit', 'save', 'export', 'derive']);
    for (const editor of editors) {
      if (!editor || typeof editor.id !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/.test(editor.id) ||
        editorIds.has(editor.id) || typeof editor.title !== 'string' || typeof editor.pageId !== 'string' ||
        !pages.has(editor.pageId) || typeof editor.workerRequired !== 'boolean' ||
        !Array.isArray(editor.formats) || !Array.isArray(editor.capabilities) || !editor.capabilities.includes('open'))
        throw new Error('PLUGIN_KNOWLEDGE_EDITOR_INVALID: invalid editor declaration');
      editorIds.add(editor.id);
      if (editor.workerRequired && !value.entry?.worker)
        throw new Error('PLUGIN_KNOWLEDGE_EDITOR_INVALID: workerRequired editors require entry.worker');
      if (editor.capabilities.some((item: unknown) => !capabilities.has(String(item))))
        throw new Error('PLUGIN_KNOWLEDGE_EDITOR_INVALID: unsupported editor capability');
      if ((editor.capabilities.includes('edit') || editor.capabilities.includes('save')) &&
        (!value.permissions?.includes('files.read') || !value.permissions?.includes('files.write')))
        throw new Error('PLUGIN_KNOWLEDGE_EDITOR_INVALID: editing requires files.read and files.write');
      const formatIds = new Set<string>();
      for (const format of editor.formats) {
        if (!format || typeof format.id !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/.test(format.id) ||
          formatIds.has(format.id) || typeof format.displayName !== 'string' || !Array.isArray(format.extensions) ||
          format.extensions.length === 0 || format.extensions.some((extension: unknown) =>
            typeof extension !== 'string' || !/^[.][a-z0-9][a-z0-9.-]*$/.test(extension) || extension !== extension.toLowerCase()
          ) || (format.mimeTypes !== undefined && (!Array.isArray(format.mimeTypes) ||
            format.mimeTypes.some((mime: unknown) => typeof mime !== 'string' || mime.trim().length === 0))))
          throw new Error('PLUGIN_KNOWLEDGE_EDITOR_INVALID: invalid format declaration');
        formatIds.add(format.id);
      }
    }
  }
  validateRemoteWidgetRuntime(value);
  for (const field of DEV_FIELDS)
    if (field in value)
      throw new Error(`PLUGIN_MANIFEST_DEV_FIELD: ${field} is not allowed in production`);
  if (!value.entry || typeof value.entry !== 'object')
    throw new Error('PLUGIN_ENTRY_INVALID: manifest entry is required');
  for (const [kind, entry] of Object.entries(value.entry)) {
    if (typeof entry !== 'string' || path.isAbsolute(entry) || path.win32.isAbsolute(entry) ||
      entry.split(/[\\/]/).includes('..') || /^[a-z][a-z\d+.-]*:/i.test(entry))
      throw new Error(`PLUGIN_ENTRY_INVALID: entry.${kind} must be relative`);
  }
  if (value.workerRuntime !== 'pooled' && value.entry.worker !== undefined && !/\.html?$/i.test(value.entry.worker))
    throw new Error('PLUGIN_ENTRY_INVALID: entry.worker must be HTML');
}

export async function copyProductionManifest(
  manifestPath: string | undefined,
  outDir: string,
  entries: { ui?: string; worker?: string }
) {
  if (!manifestPath) return;
  const input = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as Record<string, any>;
  validateProductionManifest(input);
  const output = {
    ...input,
    entry: {
      ...(input.entry ?? {}),
      ...(entries.ui ? { ui: entries.ui } : {}),
      ...(entries.worker ? { worker: entries.worker } : {}),
    },
  };
  const widgets: PluginWidgetContribution[] = input.contributes?.widgets ?? [];
  const remote = widgets.filter(widget => widget.render === 'remote');
  if (input.workerRuntime === 'pooled') {
    validateProductionManifest(output);
    if (!(await fs.lstat(path.join(outDir, 'worker.js')).catch(() => undefined))?.isFile())
      throw new Error('PLUGIN_BUILD_ENTRY_MISSING: ' + POOLED_WORKER_ENTRY);
  } else if (remote.length) {
    for (const entry of [output.entry.worker, ...remote.map(widget => widget.entry)]) {
      const relative = entry.replace(/^\.\//, '');
      const file = path.join(outDir, relative.slice('dist/'.length));
      if (!relative.startsWith('dist/') || !(await fs.lstat(file).catch(() => undefined))?.isFile())
        throw new Error('PLUGIN_BUILD_ENTRY_MISSING: ' + entry);
    }
  }
  await fs.writeFile(
    path.join(outDir, 'guyantools.plugin.json'),
    `${JSON.stringify(output, null, 2)}\n`,
    'utf8'
  );
}
