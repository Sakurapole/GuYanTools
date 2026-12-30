const SENSITIVE_KEY = /(token|secret|password|cookie|authorization|credential|sessdata)/i;

export function validatePluginCommand(pluginId: string, commandId: string) {
  if (!commandId.startsWith(`${pluginId}.`) || commandId.length > 200)
    throw new Error('PLUGIN_COMMAND_DENIED');
  return commandId;
}

export function redactPluginLogMeta(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.slice(0, 4096);
  if (value instanceof Error)
    return {
      name: value.name.slice(0, 200),
      message: value.message.slice(0, 4096),
      ...(value.stack ? { stack: value.stack.slice(0, 4096) } : {}),
    };
  if (depth >= 5 && value && typeof value === 'object') return '[…]';
  if (Array.isArray(value)) return value.slice(0, 16).map((item) => redactPluginLogMeta(item, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const result = Object.create(null) as Record<string, unknown>;
  let count = 0;
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    if (++count > 16) break;
    result[key.slice(0, 200)] = SENSITIVE_KEY.test(key)
      ? '[REDACTED]'
      : redactPluginLogMeta(Object.getOwnPropertyDescriptor(value, key)?.value, depth + 1);
  }
  return result;
}
