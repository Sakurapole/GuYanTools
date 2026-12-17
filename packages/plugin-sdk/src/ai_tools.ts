import type { PluginCommandContribution } from './commands.js';

export interface PluginAiToolContribution {
  id: string;
  title: string;
  description: string;
  commandId: string;
  effect: 'read' | 'action';
}

// Model inputs use a deliberately small subset of the host command schema.
const sensitive =
  /password|passwd|secret|token|cookie|authorization|credential|apikey|privatekey|session|clipboard|grantid|filepath|directory|workspace|conversation|history|prompt|context|headers?|url|path/i;
function text(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= limit &&
    !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)
  );
}

export function validateAiToolContributions(
  entries: unknown,
  commands: readonly PluginCommandContribution[] | undefined,
  permissions: readonly string[] | undefined
): asserts entries is PluginAiToolContribution[] | undefined {
  if (entries === undefined) return;
  if (!Array.isArray(entries) || entries.length > 32)
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: aiTools must be an array of at most 32 tools');
  if (entries.length && (!Array.isArray(permissions) || !permissions.includes('commands.execute')))
    throw new Error('PLUGIN_PERMISSION_INVALID: aiTools require commands.execute');
  const ids = new Set<string>();
  const bindings = new Set<string>();
  for (const [index, entry] of (entries as PluginAiToolContribution[]).entries()) {
    const invalid = (field: string) =>
      new Error('PLUGIN_CONTRIBUTION_INVALID: aiTools[' + index + '] invalid ' + field);
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      Object.keys(entry).some(
        (key) => !['id', 'title', 'description', 'commandId', 'effect'].includes(key)
      ) ||
      !text(entry.id, 64) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(entry.id) ||
      ids.has(entry.id) ||
      !text(entry.title, 80) ||
      !text(entry.description, 320) ||
      !['read', 'action'].includes(entry.effect)
    )
      throw invalid('declaration');
    const command = commands?.find((item) => item.id === entry.commandId);
    if (!command || command.visibility !== 'automation' || bindings.has(command.id))
      throw invalid('automation command');
    if (
      entry.effect === 'read' &&
      !['number', 'integer', 'boolean'].includes(command.resultType ?? '')
    )
      throw invalid('read resultType');
    if ((command.arguments?.length ?? 0) > 12) throw invalid('arguments');
    for (const arg of command.arguments ?? []) {
      if (
        !/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(arg.name) ||
        Object.hasOwn(Object.prototype, arg.name) ||
        arg.name === 'prototype' ||
        sensitive.test(arg.name.replaceAll('_', '')) ||
        !['string', 'boolean', 'integer', 'number'].includes(arg.type) ||
        (arg.type === 'string' && (arg.minLength ?? 0) > 256)
      )
        throw invalid('argument');
    }
    ids.add(entry.id);
    bindings.add(command.id);
  }
}
